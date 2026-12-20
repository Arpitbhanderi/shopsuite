import { formatDate } from '../utils';
import ActionMenu from './ActionMenu';
import { useRefreshKey } from '../services/liveRefresh';
import { setTemplateDefaults } from '../services/messageTemplates';
import { reminderMessage } from '../services/customerMessages';
import { CustomerMessageActions } from './CustomerMessageActions';
import NumberInput from './NumberInput';
import { saveDownload } from '../services/download';
import { useEffect, useRef, useState } from 'react';
import { smartFilter } from '../services/smartSearch';
import api from '../services/api';
import { Empty, Field, Modal, Notice, Stat, errorText, money, today } from './ShopUI';

const modes = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Mandate'];
function ModeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Payment mode">
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {modes.map((m) => (
          <option key={m}>{m}</option>
        ))}
      </select>
    </Field>
  );
}
const titles = {
  cashbook: [
    'Daily cashbook & expenses',
    'Compare recorded collections and spending with your actual cash and settlement totals.',
  ],
  suppliers: ['Supplier balances', 'Track each supplier bill and record payments against its outstanding balance.'],
  reminders: ['Payment reminders', 'Review dues, copy a reminder message, and record your contact with the customer.'],
  backups: [
    'Backup history',
    'Keep dated local snapshots, check cloud status, and preview the changes a restore would make.',
  ],
};
export default function BusinessTools({ section }: { section: keyof typeof titles }) {
  const [date, setDate] = useState(today());
  const [data, setData] = useState<any>(null),
    [expenses, setExpenses] = useState<any[]>([]),
    [status, setStatus] = useState<any>(null);
  const [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [draft, setDraft] = useState<any>(null),
    [preview, setPreview] = useState<any>(null),
    [filter, setFilter] = useState('due'),
    [search, setSearch] = useState('');
  async function load() {
    setError('');
    try {
      if (section === 'cashbook') {
        const [r, e] = await Promise.all([
          api.get('/business/reconciliation', { params: { date } }),
          api.get('/business/expenses'),
        ]);
        setData(r.data);
        setExpenses(e.data);
      } else if (section === 'suppliers') setData((await api.get('/business/suppliers')).data);
      else if (section === 'reminders') {
        if (import.meta.env.VITE_FIREBASE_ONLY === '1') setTemplateDefaults((await api.get('/sms/templates')).data);
        setData((await api.get('/business/reminder-queue')).data);
      } else {
        const [h, s] = await Promise.all([api.get('/sync/history'), api.get('/sync/status')]);
        setData(h.data);
        setStatus(s.data);
      }
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => {
    setData(null);
    void load();
  }, [section, date]);
  // A data change reloads in place, keeping the list, search and filter on screen.
  const refresh = useRefreshKey(),
    refreshed = useRef(refresh);
  useEffect(() => {
    if (refreshed.current === refresh) return;
    refreshed.current = refresh;
    void load();
  }, [refresh]);
  useEffect(() => {
    if (section !== 'backups') return;
    const timer = setInterval(() => void load(), 10000);
    return () => clearInterval(timer);
  }, [section]);
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function download(id: string) {
    const result = await api.get(`/sync/history/${id}/download`, { responseType: 'blob' });
    await saveDownload(result.data, `shopsuite-backup-${id}.json`);
  }
  const reminderRows = smartFilter(
    Array.isArray(data) ? data : [],
    search,
    (r: any) => `${r.customer_name} ${r.mobile} ${r.reference}`,
  ).filter((r: any) =>
    filter === 'all' || filter === 'overdue'
      ? filter === 'all' || (r.due_date && r.due_date < today())
      : !r.due_date || r.due_date <= today(),
  );
  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / Business</p>
          <h1>{titles[section][0]}</h1>
          <p>{titles[section][1]}</p>
        </div>
        <div className="shop-actions">
          <button disabled={busy} onClick={() => void load()}>
            Refresh
          </button>
          {section === 'cashbook' && (
            <button
              className="shop-primary"
              onClick={() =>
                setDraft({ kind: 'expense', date, description: '', category: 'Other', amount: '', mode: 'Cash' })
              }
            >
              + Record expense
            </button>
          )}
          {section === 'backups' && (
            <>
              <button
                onClick={() =>
                  void act(async () => {
                    await api.post('/sync/snapshot');
                    setNotice('Local snapshot saved.');
                  })
                }
              >
                Save local snapshot
              </button>
              <button
                className="shop-primary"
                disabled={busy || !status?.enabled || status?.state === 'syncing'}
                onClick={() =>
                  void act(async () => {
                    const r = await api.post('/sync/now');
                    if (r.data.state === 'error') throw new Error(r.data.lastError);
                    setNotice(r.data.state === 'synced' ? 'Firebase backup completed.' : 'Firebase backup queued.');
                  })
                }
              >
                Back up to Firebase
              </button>
            </>
          )}
        </div>
      </header>
      {notice && <Notice message={notice} onDismiss={() => setNotice('')} />}{' '}
      {error && (
        <p role="alert" className="shop-card p-4 text-red-700">
          {error}
        </p>
      )}
      {!data ? (
        <Empty>Loading…</Empty>
      ) : (
        <>
          {section === 'cashbook' && (
            <>
              <div className="shop-toolbar">
                <Field label="Business date">
                  <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </Field>
              </div>
              {data.unclassified_installments > 0 && (
                <p className="shop-card p-4">
                  {data.unclassified_installments} older paid installments have no recorded receipt date and are
                  excluded from daily totals.
                </p>
              )}
              <section className="shop-card">
                <table className="shop-table">
                  <thead>
                    <tr>
                      <th>Mode</th>
                      <th>Opening</th>
                      <th>Collected</th>
                      <th>Spent / refunded</th>
                      <th>Expected closing</th>
                      <th>Actual closing</th>
                      <th>Difference</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.summary.map((r: any) => (
                      <tr key={r.mode}>
                        <td>
                          <strong>{r.mode}</strong>
                        </td>
                        <td>{money(r.opening)}</td>
                        <td>{money(r.incoming)}</td>
                        <td>{money(r.outgoing)}</td>
                        <td>{money(r.expected)}</td>
                        <td>{r.actual === null ? 'Not counted' : money(r.actual)}</td>
                        <td>{r.difference === null ? '—' : money(r.difference)}</td>
                        <td>
                          <button
                            onClick={() =>
                              setDraft({ kind: 'closing', date, ...r, actual: r.actual ?? '', notes: r.notes || '' })
                            }
                          >
                            Record closing
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="p-4 text-sm text-slate-500">
                  Cash closing is physical cash counted. For electronic payments, enter the settlement total plus any
                  opening amount. Exchange credits are excluded from collections.
                </p>
              </section>
              <section className="shop-card">
                <div className="shop-toolbar">
                  <h2>Expenses · {date}</h2>
                </div>
                <table className="shop-table">
                  <thead>
                    <tr>
                      <th>Description</th>
                      <th>Category</th>
                      <th>Mode</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenses
                      .filter((e) => e.date === date)
                      .map((e) => (
                        <tr key={e.id}>
                          <td>{e.description}</td>
                          <td>{e.category}</td>
                          <td>{e.mode}</td>
                          <td>{money(e.amount)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                {!expenses.some((e) => e.date === date) && <Empty>No expenses recorded for this date.</Empty>}
              </section>
            </>
          )}
          {section === 'suppliers' && (
            <>
              <div className="shop-stats">
                <Stat label="Supplier bills" value={data.reduce((n: number, s: any) => n + s.purchases.length, 0)} />
                <Stat label="Paid to suppliers" value={money(data.reduce((n: number, s: any) => n + s.paid, 0))} />
                <Stat label="Supplier balance" value={money(data.reduce((n: number, s: any) => n + s.balance, 0))} />
              </div>
              {data.map((s: any) => (
                <section key={s.key} className="shop-card">
                  <div className="shop-toolbar">
                    <h2>{s.name}</h2>
                    <strong>Balance {money(s.balance)}</strong>
                  </div>
                  <table className="shop-table">
                    <thead>
                      <tr>
                        <th>Bill / date</th>
                        <th>Total</th>
                        <th>Paid</th>
                        <th>Balance</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {s.purchases.map((p: any) => (
                        <tr key={p.id}>
                          <td>
                            {p.reference || 'Purchase'}
                            <small>{formatDate(p.date)}</small>
                          </td>
                          <td>{money(p.total)}</td>
                          <td>{money(p.paid)}</td>
                          <td>{money(p.balance)}</td>
                          <td>
                            <button
                              disabled={p.balance <= 0}
                              onClick={() =>
                                setDraft({
                                  kind: 'supplier',
                                  purchase_id: p.id,
                                  supplier: s.name,
                                  balance: p.balance,
                                  amount: p.balance,
                                  mode: 'Cash',
                                  date: today(),
                                  reference: '',
                                })
                              }
                            >
                              Pay supplier
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <details className="p-4">
                    <summary>Payment history · {s.payments.length}</summary>
                    {s.payments.map((p: any) => (
                      <div className="shop-history" key={p.id}>
                        <span>
                          {formatDate(p.date)} · {p.mode}
                          <small>{p.reference}</small>
                        </span>
                        <strong>{money(p.amount)}</strong>
                      </div>
                    ))}
                  </details>
                </section>
              ))}
              {!data.length && <Empty>Record a supplier purchase in Purchases & stock in to start its account.</Empty>}
            </>
          )}
          {section === 'reminders' && (
            <section className="shop-card">
              <div className="shop-toolbar">
                <div className="shop-search">
                  <input
                    aria-label="Search reminders"
                    value={search}
                    placeholder="Search customer, mobile or bill"
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <select aria-label="Reminder filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="due">Due now / no date</option>
                  <option value="overdue">Overdue</option>
                  <option value="all">All unpaid</option>
                </select>
              </div>
              <table className="shop-table">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Bill / installment</th>
                    <th>Due</th>
                    <th>Balance</th>
                    <th>Last contact</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {reminderRows.map((r: any) => (
                    <tr key={r.key}>
                      <td>
                        <strong>{r.customer_name}</strong>
                        <small>{r.mobile || 'No mobile recorded'}</small>
                      </td>
                      <td>{r.reference}</td>
                      <td>{r.due_date ? formatDate(r.due_date) : 'Not set'}</td>
                      <td>{money(r.amount)}</td>
                      <td>{r.last_contact ? `${formatDate(r.last_contact.date)} · ${r.last_contact.outcome}` : 'Not contacted'}</td>
                      <td>
                        <ActionMenu label={r.reference}>
                          <CustomerMessageActions
                            message={reminderMessage(r)}
                            document={
                              r.kind === 'Invoice'
                                ? { kind: 'invoices', id: r.target_id, number: r.reference }
                                : undefined
                            }
                          />
                          <button onClick={() => setPreview({ message: reminderMessage(r).text })}>View message</button>
                          <button
                            onClick={() =>
                              void act(async () => {
                                await navigator.clipboard.writeText(reminderMessage(r).text || '');
                                setNotice('Reminder copied. Paste it into your messaging app.');
                              })
                            }
                          >
                            Copy message
                          </button>
                          <button
                            onClick={() =>
                              setDraft({ kind: 'reminder', record: r, outcome: 'Called', date: today(), notes: '' })
                            }
                          >
                            Log contact
                          </button>
                        </ActionMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!reminderRows.length && <Empty>No unpaid dues in this view.</Empty>}
            </section>
          )}
          {section === 'backups' && (
            <>
              <section className="shop-card p-4">
                <strong>Firebase: {status?.state || 'Unknown'}</strong>
                <p>
                  Last successful sync:{' '}
                  {status?.lastSyncAt
                    ? new Date(status.lastSyncAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
                    : 'No sync recorded in this session'}
                </p>
                {status?.lastError && <p className="text-red-700">{status.lastError}</p>}
                <p className="mt-3 text-sm text-slate-500">
                  {import.meta.env.VITE_FIREBASE_ONLY === '1'
                    ? 'The latest 30 snapshots are stored in Firebase. Every successful shop save is already stored in Firestore.'
                    : 'The latest 30 snapshots are stored on this computer. Firebase keeps the current database mirror.'}{' '}
                  Download snapshots to keep a separate recovery copy. Preview shows changes without overwriting current
                  records.
                </p>
              </section>
              <section className="shop-card">
                <table className="shop-table">
                  <thead>
                    <tr>
                      <th>Snapshot</th>
                      <th>Reason</th>
                      <th>Records</th>
                      <th>Cloud sync for snapshot</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.map((s: any) => (
                      <tr key={s.id}>
                        <td>{new Date(s.created_at).toLocaleString('en-IN')}</td>
                        <td>{s.reason}</td>
                        <td>{Object.values(s.counts).reduce((n: number, v: any) => n + Number(v), 0)}</td>
                        <td>{s.cloud_state}</td>
                        <td>
                          <div className="shop-actions">
                            <button
                              onClick={() =>
                                void act(async () => setPreview((await api.get(`/sync/history/${s.id}/preview`)).data))
                              }
                            >
                              Preview restore
                            </button>
                            <button onClick={() => void act(() => download(s.id))}>Download</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!data.length && <Empty>Save a local snapshot to start backup history.</Empty>}
              </section>
            </>
          )}
        </>
      )}
      {draft && (
        <Modal
          title={
            draft.kind === 'expense'
              ? 'Record shop expense'
              : draft.kind === 'closing'
                ? `Record ${draft.mode} closing`
                : draft.kind === 'supplier'
                  ? `Pay ${draft.supplier}`
                  : 'Log customer contact'
          }
          onClose={() => setDraft(null)}
        >
          <div className="shop-form-grid">
            <Field label="Date">
              <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
            </Field>
            {draft.kind === 'expense' && (
              <>
                <Field label="Description">
                  <input
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </Field>
                <Field label="Category">
                  <select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
                    {['Rent', 'Electricity', 'Staff', 'Transport', 'Supplies', 'Other'].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </Field>
              </>
            )}
            {['expense', 'supplier'].includes(draft.kind) && (
              <>
                <Field label={draft.kind === 'supplier' ? `Amount · maximum ${money(draft.balance)}` : 'Amount'}>
                  <NumberInput
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={draft.balance}
                    value={draft.amount}
                    onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                  />
                </Field>
                <ModeField value={draft.mode} onChange={(v) => setDraft({ ...draft, mode: v })} />
              </>
            )}
            {draft.kind === 'closing' && (
              <>
                {['opening', 'actual'].map((k) => (
                  <Field key={k} label={k === 'opening' ? 'Opening amount' : 'Actual closing amount'}>
                    <NumberInput
                      type="number"
                      step="0.01"
                      min="0"
                      value={draft[k]}
                      onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                    />
                  </Field>
                ))}
              </>
            )}
            {draft.kind === 'supplier' && (
              <Field label="Payment reference">
                <input value={draft.reference} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} />
              </Field>
            )}
            {draft.kind === 'reminder' && (
              <>
                <Field label="Contact outcome">
                  <select value={draft.outcome} onChange={(e) => setDraft({ ...draft, outcome: e.target.value })}>
                    {['Called', 'Message sent', 'Follow up later'].map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </Field>
                <p>
                  {draft.record.customer_name} · {draft.record.reference}
                </p>
              </>
            )}
            {['closing', 'reminder'].includes(draft.kind) && (
              <Field label="Notes">
                <textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
              </Field>
            )}
          </div>
          <footer className="shop-modal-footer">
            <button
              className="shop-primary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const route =
                    draft.kind === 'expense'
                      ? '/business/expenses'
                      : draft.kind === 'closing'
                        ? '/business/reconciliation'
                        : draft.kind === 'supplier'
                          ? '/business/supplier-payments'
                          : '/business/reminder-log';
                  await api.post(
                    route,
                    draft.kind === 'reminder'
                      ? {
                          ...draft,
                          kind: draft.record.kind === 'Invoice' ? 'invoice' : 'payment',
                          target_id: draft.record.target_id,
                        }
                      : draft,
                  );
                  setDraft(null);
                  setNotice('Record saved.');
                })
              }
            >
              Save record
            </button>
          </footer>
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
        </Modal>
      )}
      {preview && (
        <Modal title={preview.message ? 'Customer reminder' : 'Restore preview'} wide onClose={() => setPreview(null)}>
          {preview.message ? (
            <p className="whitespace-pre-wrap">{preview.message}</p>
          ) : (
            <>
              <p className="mb-4">
                Changes that would occur if the current database were replaced by this snapshot. Current records are
                unchanged.
              </p>
              <table className="shop-table">
                <thead>
                  <tr>
                    <th>Collection</th>
                    <th>Current</th>
                    <th>Snapshot</th>
                    <th>Added</th>
                    <th>Removed</th>
                    <th>Changed</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.collections.map((c: any) => (
                    <tr key={c.name}>
                      {['name', 'current', 'snapshot', 'added', 'removed', 'changed'].map((k) => (
                        <td key={k}>{c[k]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <footer className="shop-modal-footer">
                <button onClick={() => void act(() => download(preview.id))}>Download snapshot</button>
              </footer>
            </>
          )}
        </Modal>
      )}
    </main>
  );
}
