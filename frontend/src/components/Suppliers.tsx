import { useEffect, useState } from 'react';
import { useRefreshKey } from '../services/liveRefresh';
import { smartFilter } from '../services/smartSearch';
import './Suppliers.css';
import { CalendarDays, ClipboardList, PackageCheck, Search, Truck, Wallet } from 'lucide-react';
import api from '../services/api';
import { useUIStore } from '../store';
import NumberInput from './NumberInput';
import { Empty, Field, Modal, Notice, Stat, errorText, money } from './ShopUI';

type Row = Record<string, any>;
interface Supplier extends Row {
  key: string;
  name: string;
  visits: Row[];
  tasks: Row[];
  returns: Row[];
  purchases: Row[];
  payments: Row[];
  balance: number;
  paid: number;
}
type Tab = 'checklist' | 'visits' | 'returns' | 'bills' | 'details';
const tabs: [Tab, string][] = [
  ['checklist', 'Next visit checklist'],
  ['visits', 'Visit history'],
  ['returns', 'Warranty & returns'],
  ['bills', 'Bills & payments'],
  ['details', 'Supplier details'],
];
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const modes = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Mandate'];
const closed = (r: Row) => ['Replaced', 'Credit received', 'Closed without replacement'].includes(r.status);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const displayDate = (v: string) =>
  v
    ? new Date(v + 'T12:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : 'Next visit';
function scheduled(s: Supplier) {
  if (s.next_visit) return s.next_visit;
  const index = days.indexOf(s.visit_day);
  if (index < 0) return '';
  const d = new Date(today() + 'T12:00:00Z');
  let offset = (((index + 1) % 7) - d.getUTCDay() + 7) % 7;
  if (offset === 0 && s.visits.some((v) => !v.voided_at && v.date === today())) offset = 7;
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
function remembered(key: string, fallback: string) {
  try {
    return sessionStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}
function CorrectionHistory({ record }: { record: Row }) {
  return record.edit_history?.length ? (
    <details className="supplier-corrections">
      <summary>Correction history ({record.edit_history.length})</summary>
      {[...record.edit_history].reverse().map((h: Row, i: number) => (
        <div key={i}>
          <strong>
            {new Date(h.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} · {h.by}
          </strong>
          <p>{h.reason}</p>
          {h.changes.map((c: Row, j: number) => (
            <p key={j}>
              <b>{c.field.replace(/_/g, ' ')}:</b> <span>{String(c.before) || '(blank)'}</span> →{' '}
              <span>{String(c.after) || '(blank)'}</span>
            </p>
          ))}
        </div>
      ))}
    </details>
  ) : null;
}

export default function Suppliers() {
  const { setCurrentPage } = useUIStore();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]),
    [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(() => remembered('supplier-view', ''));
  const [tab, setTab] = useState<Tab>(() => remembered('supplier-tab', 'checklist') as Tab);
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all'),
    [showDone, setShowDone] = useState(() => remembered('supplier-completed', 'false') === 'true'),
    [showRemoved, setShowRemoved] = useState(() => remembered('supplier-removed', 'false') === 'true');
  const [draft, setDraft] = useState<Row | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [formError, setFormError] = useState(''),
    [notice, setNotice] = useState('');
  const supplier = suppliers.find((s) => s.key === selected);
  const openTasks = (s: Supplier) => s.tasks.filter((t) => !t.voided_at && t.status === 'Open');
  const openReturns = (s: Supplier) => s.returns.filter((r) => !r.voided_at && !closed(r));
  const visible = (rows: Row[]) => rows.filter((r) => showRemoved || !r.voided_at);
  const visibleTasks =
    supplier?.tasks.filter((t) => (t.voided_at ? showRemoved : showDone || t.status === 'Open')) || [];
  async function load() {
    try {
      const r = await api.get<Supplier[]>('/suppliers');
      setSuppliers(r.data);
      setError('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }
  const refresh = useRefreshKey();
  useEffect(() => {
    void load();
  }, [refresh]);
  useEffect(() => {
    try {
      sessionStorage.setItem('supplier-view', selected);
      sessionStorage.setItem('supplier-tab', tab);
      sessionStorage.setItem('supplier-completed', String(showDone));
      sessionStorage.setItem('supplier-removed', String(showRemoved));
    } catch {
      /* View memory is optional. */
    }
  }, [selected, tab, showDone, showRemoved]);
  function select(s: Supplier, nextTab: Tab = 'checklist') {
    setSelected(s.key);
    setTab(nextTab);
    setShowDone(false);
  }
  function edit(kind: string, values: Row = {}) {
    setFormError('');
    setDraft({
      kind,
      supplier: supplier?.name || (suppliers.length === 1 ? suppliers[0].name : ''),
      date: today(),
      visitor: supplier?.contact || '',
      amount: '',
      mode: 'Cash',
      type: 'Order',
      priority: 'Normal',
      description: '',
      quantity: kind === 'return' ? 1 : '',
      unit: 'pcs',
      reason: 'Warranty',
      ...values,
      correction_reason: '',
      ...(values.id
        ? {
            expected_version: values.edit_version || '',
            expected_updated_at: values.updated_at || values.created_at || '',
            original_purchase_id: values.purchase_id,
            original_amount: values.amount,
          }
        : {}),
    });
  }
  function entryTools(row: Row, entity: string, kind: string) {
    return (
      <div className="supplier-entry-tools">
        <div className="shop-actions">
          {row.voided_at ? (
            <>
              <span className="shop-badge warning">Removed</span>
              <button
                disabled={busy}
                onClick={() =>
                  edit('void', {
                    ...row,
                    entity,
                    void: false,
                    label: row.description || row.item || row.visitor || money(row.amount),
                  })
                }
              >
                Restore entry
              </button>
            </>
          ) : (
            <>
              <button disabled={busy} onClick={() => edit(kind, { ...row, supplier: supplier?.name })}>
                {entity === 'payments' ? 'Correct payment' : 'Edit entry'}
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  edit('void', {
                    ...row,
                    entity,
                    void: true,
                    label: row.description || row.item || row.visitor || money(row.amount),
                  })
                }
              >
                Remove mistake
              </button>
            </>
          )}
        </div>
        <CorrectionHistory record={row} />
      </div>
    );
  }
  const change = (name: string, value: any) => setDraft((d) => (d ? { ...d, [name]: value } : d));
  async function action(work: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
      setNotice(message);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    setBusy(true);
    setFormError('');
    try {
      const endpoints: Row = {
        profile: '/suppliers/profile',
        visit: '/suppliers/visits',
        task: '/suppliers/tasks',
        return: '/suppliers/returns',
        opening: '/suppliers/opening-balance',
        payment: '/business/supplier-payments',
      };
      const payload =
        draft.kind === 'opening'
          ? Object.fromEntries(
              [
                'supplier',
                'amount',
                'date',
                'notes',
                'expected_updated_at',
                'expected_version',
                'correction_reason',
              ].map((k) => [k, draft[k]]),
            )
          : draft.kind === 'profile'
            ? Object.fromEntries(
                [
                  'id',
                  'key',
                  'name',
                  'contact',
                  'mobile',
                  'address',
                  'gstin',
                  'visit_day',
                  'next_visit',
                  'notes',
                  'expected_updated_at',
                  'expected_version',
                  'correction_reason',
                ].map((k) => [k, draft[k]]),
              )
            : draft;
      if (draft.kind === 'void') await api.put(`/suppliers/${draft.entity}/${draft.id}/void`, draft);
      else if (draft.kind === 'resolve' || (draft.kind === 'return' && draft.id))
        await api.put(`/suppliers/returns/${draft.id}`, draft);
      else if (draft.kind === 'visit' && draft.id) await api.put(`/suppliers/visits/${draft.id}`, draft);
      else if (draft.kind === 'payment' && draft.id) await api.put(`/suppliers/payments/${draft.id}`, draft);
      else await api.post(endpoints[draft.kind], payload);
      if (draft.kind === 'profile') setSelected(draft.name.trim().toLowerCase());
      else if (draft.kind !== 'void' && draft.supplier) setSelected(draft.supplier.trim().toLowerCase());
      setDraft(null);
      setNotice('Saved successfully.');
      await load();
    } catch (e) {
      setFormError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function checklist(s: Supplier) {
    return [
      `${s.name} — next visit checklist`,
      scheduled(s) ? `Expected: ${displayDate(scheduled(s))}` : '',
      ...openTasks(s).map(
        (t) =>
          `${t.type === 'Order' ? 'ORDER' : t.type.toUpperCase()}: ${t.description}${t.quantity ? ' — ' + t.quantity : ''}${t.due_date ? ' (by ' + displayDate(t.due_date) + ')' : ''}${t.notes ? '\n  ' + t.notes : ''}`,
      ),
      ...openReturns(s).map(
        (r) =>
          `REPLACEMENT: ${r.item} — ${r.quantity - r.received_quantity} ${r.unit} pending (${r.reason}), handed over ${displayDate(r.date)}${r.reference ? ', ref ' + r.reference : ''}${r.serial ? ', serial ' + r.serial : ''}`,
      ),
      `Outstanding bills: ${money(s.balance)}`,
      s.notes ? `Notes: ${s.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }
  const attention = suppliers
    .flatMap((s) => [
      ...openTasks(s)
        .filter((t) => t.priority === 'Urgent' || (t.due_date && t.due_date <= today()))
        .map((t) => ({
          s,
          tab: 'checklist' as Tab,
          title: t.description,
          label: t.type,
          date: t.due_date,
          urgent: t.priority === 'Urgent',
          id: t.id,
        })),
      ...openReturns(s)
        .filter((r) => r.expected_date && r.expected_date <= today())
        .map((r) => ({
          s,
          tab: 'returns' as Tab,
          title: r.item,
          label: 'Replacement due',
          date: r.expected_date,
          urgent: false,
          id: r.id,
        })),
      ...(scheduled(s) && scheduled(s) <= today()
        ? [
            {
              s,
              tab: 'checklist' as Tab,
              title: `Expected visit${s.contact ? ': ' + s.contact : ''}`,
              label: 'Visit',
              date: scheduled(s),
              urgent: false,
              id: 'visit-' + s.key,
            },
          ]
        : []),
    ])
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || (a.date || '').localeCompare(b.date || ''));
  const filtered = smartFilter(suppliers, search, (s) => `${s.name} ${s.contact || ''} ${s.mobile || ''}`).filter(
    (s) =>
      filter === 'all' ||
      (filter === 'balance' && s.balance > 0) ||
      (filter === 'returns' && openReturns(s).length > 0) ||
      (filter === 'notes' && openTasks(s).length > 0),
  );
  const formSupplier = suppliers.find((s) => s.name.toLowerCase() === String(draft?.supplier || '').toLowerCase());
  const unpaid =
    formSupplier?.purchases
      .map<Row>((p) => ({
        ...p,
        balance:
          p.balance +
          (draft?.kind === 'payment' && draft.id && p.id === draft.original_purchase_id
            ? Number(draft.original_amount)
            : 0),
      }))
      .filter((p) => p.balance > 0) || [];
  const bill = unpaid.find((p) => p.id === draft?.purchase_id);
  const formTitles: Row = {
    opening: 'Old pending balance',
    profile: draft?.name ? 'Supplier details' : 'Add supplier',
    visit: draft?.id ? 'Edit supplier visit' : 'Record supplier visit',
    task: draft?.id ? 'Edit checklist note' : 'Add order or reminder',
    return: draft?.id ? 'Edit warranty / stock handover' : 'Record warranty / stock handover',
    resolve: 'Update replacement',
    payment: draft?.id ? 'Correct supplier payment' : 'Record supplier payment',
    void: draft?.void ? 'Remove mistaken entry' : 'Restore entry',
  };

  return (
    <main className="shop-page supplier-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / Business</p>
          <h1>Suppliers &amp; visits</h1>
          <p>Your supplier notebook — remember every delivery, payment and promise.</p>
        </div>
        <div className="shop-actions">
          <button disabled={busy} onClick={() => void load()}>
            Refresh
          </button>
          <button
            onClick={() =>
              edit('profile', { name: '', contact: '', mobile: '', visit_day: '', next_visit: '', notes: '' })
            }
          >
            + Add supplier
          </button>
          <button disabled={!suppliers.length} onClick={() => edit('payment')}>
            + Record payment
          </button>
          <button className="shop-primary" disabled={!suppliers.length} onClick={() => edit('visit')}>
            + Record visit
          </button>
        </div>
      </header>
      {notice && <Notice message={notice} onDismiss={() => setNotice('')} />}
      {error && (
        <p role="alert" className="supplier-error">
          {error}
        </p>
      )}
      <div className="shop-stats">
        <Stat
          label="Suppliers"
          value={suppliers.length}
          hint={`${suppliers.filter((s) => scheduled(s) === today()).length} expected today`}
        />
        <Stat label="Outstanding balance" value={money(suppliers.reduce((n, s) => n + s.balance, 0))} />
        <Stat label="Open orders & notes" value={suppliers.reduce((n, s) => n + openTasks(s).length, 0)} />
        <Stat label="Pending replacements" value={suppliers.reduce((n, s) => n + openReturns(s).length, 0)} />
      </div>
      {loading ? (
        <Empty>Loading suppliers…</Empty>
      ) : !suppliers.length ? (
        <section className="shop-card supplier-welcome">
          <Truck size={38} />
          <h2>A notebook for every supplier</h2>
          <p>
            Add your suppliers, then keep their weekly visit notes, shopping list, payments and faulty items together.
          </p>
          <button className="shop-primary" onClick={() => edit('profile', { name: '' })}>
            Add your first supplier
          </button>
          <p className="supplier-muted">Suppliers from existing purchases appear here automatically.</p>
        </section>
      ) : (
        <>
          {!supplier && (
            <section className="shop-card">
              <div className="shop-toolbar">
                <h2>
                  Needs your attention <span className="supplier-count">{attention.length}</span>
                </h2>
                <span className="supplier-muted">Today, overdue and urgent</span>
              </div>
              {attention.length ? (
                <div className="supplier-attention">
                  {attention.map((a) => (
                    <button key={a.id} onClick={() => select(a.s, a.tab)}>
                      <span className={`supplier-dot ${a.urgent || a.date < today() ? 'late' : ''}`} />
                      <span>
                        <strong>{a.title}</strong>
                        <small>
                          {a.s.name} · {a.label}
                        </small>
                      </span>
                      <span className="supplier-due">
                        {a.urgent ? 'Urgent · ' : ''}
                        {a.date ? displayDate(a.date) : 'Next visit'}
                        <small>{a.date && a.date < today() ? 'Overdue' : 'View checklist →'}</small>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="supplier-clear">
                  <PackageCheck size={22} />
                  <span>
                    Nothing overdue. Your orders and undated notes stay on each supplier’s next visit checklist.
                  </span>
                </div>
              )}
            </section>
          )}
          <div className="supplier-workspace">
            <aside className="shop-card supplier-directory">
              <div className="shop-toolbar">
                <h2>Supplier notebook</h2>
                {supplier && <button onClick={() => setSelected('')}>Overview</button>}
              </div>
              <div className="supplier-directory-filters">
                <div className="supplier-search">
                  <Search size={16} />
                  <input
                    aria-label="Search suppliers"
                    placeholder="Name, contact or phone"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <select aria-label="Filter suppliers" value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="all">All suppliers</option>
                  <option value="balance">With balance due</option>
                  <option value="returns">Pending replacements</option>
                  <option value="notes">Open orders & notes</option>
                </select>
              </div>
              <div className="supplier-list">
                {filtered.map((s) => (
                  <button key={s.key} className={s.key === selected ? 'active' : ''} onClick={() => select(s)}>
                    <span className="supplier-avatar">{s.name.slice(0, 2).toUpperCase()}</span>
                    <span>
                      <strong>{s.name}</strong>
                      <small>{s.visit_day ? `Visits ${s.visit_day}` : s.contact || 'Visit day not set'}</small>
                      <small>
                        {openTasks(s).length} notes · {openReturns(s).length} replacements
                      </small>
                    </span>
                    <span className="supplier-list-balance">{money(s.balance)}</span>
                  </button>
                ))}
                {!filtered.length && <Empty>No suppliers match this filter.</Empty>}
              </div>
            </aside>
            <div className="supplier-main">
              {!supplier ? (
                <section className="shop-card supplier-welcome">
                  <ClipboardList size={34} />
                  <h2>Ready for the next supplier visit?</h2>
                  <p>
                    Choose a supplier to see what to order, what they owe you in replacements, and your complete visit
                    and payment history.
                  </p>
                  <div className="shop-actions">
                    <button onClick={() => edit('task')}>+ Add order or reminder</button>
                    <button onClick={() => edit('return')}>+ Record faulty items</button>
                  </div>
                </section>
              ) : (
                <>
                  <section className="shop-card supplier-summary">
                    <div>
                      <p className="shop-eyebrow">Supplier notebook</p>
                      <h2>{supplier.name}</h2>
                      <p>
                        {[supplier.contact, supplier.mobile].filter(Boolean).join(' · ') ||
                          'Add a contact and phone in supplier details'}
                      </p>
                    </div>
                    <div className="supplier-summary-meta">
                      <span>
                        <CalendarDays size={16} />
                        {scheduled(supplier) ? displayDate(scheduled(supplier)) : 'Next visit not set'}
                        {supplier.visit_day ? ` · ${supplier.visit_day}` : ''}
                      </span>
                      <strong>
                        <Wallet size={16} />
                        {money(supplier.balance)} outstanding
                      </strong>
                    </div>
                    <div className="shop-actions">
                      <button onClick={() => edit('visit')}>+ Record visit</button>
                      <button onClick={() => edit('payment')}>+ Record payment</button>
                      <button onClick={() => edit('task')}>+ Order / reminder</button>
                      <button
                        onClick={() =>
                          void action(
                            () => navigator.clipboard.writeText(checklist(supplier)),
                            'Checklist copied. You can paste it into a message. ',
                          )
                        }
                      >
                        Copy checklist
                      </button>
                      <label className="shop-checkbox">
                        <input
                          type="checkbox"
                          checked={showRemoved}
                          onChange={(e) => setShowRemoved(e.target.checked)}
                        />
                        Show removed entries
                      </label>
                    </div>
                  </section>
                  <div className="supplier-tabs" role="tablist" aria-label="Supplier sections">
                    {tabs.map(([id, title]) => (
                      <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                        {title}
                        {id === 'returns' && openReturns(supplier).length > 0
                          ? ` (${openReturns(supplier).length})`
                          : ''}
                      </button>
                    ))}
                  </div>
                  {tab === 'checklist' && (
                    <section className="shop-card">
                      <div className="shop-toolbar">
                        <div>
                          <h2>Things to tell {supplier.contact || supplier.name}</h2>
                          <p className="supplier-muted">Orders, promises and reminders for your next conversation.</p>
                        </div>
                        <label className="shop-checkbox">
                          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
                          Show completed
                        </label>
                      </div>
                      {visibleTasks.map((t) => (
                        <article className={`supplier-task ${t.status === 'Done' ? 'done' : ''}`} key={t.id}>
                          <input
                            aria-label={`Mark ${t.description} ${t.status === 'Done' ? 'open' : 'done'}`}
                            type="checkbox"
                            disabled={busy || !!t.voided_at}
                            checked={t.status === 'Done'}
                            onChange={() =>
                              void action(
                                () =>
                                  api.put(`/suppliers/tasks/${t.id}`, {
                                    status: t.status === 'Done' ? 'Open' : 'Done',
                                    expected_version: t.edit_version || '',
                                    expected_updated_at: t.updated_at || t.created_at || '',
                                  }),
                                t.status === 'Done' ? 'Note reopened.' : 'Marked complete.',
                              )
                            }
                          />
                          <div>
                            <span className={`shop-badge ${t.priority === 'Urgent' ? 'warning' : ''}`}>
                              {t.type}
                              {t.priority === 'Urgent' ? ' · Urgent' : ''}
                            </span>
                            <h3>
                              {t.description}
                              {t.quantity ? <span> · {t.quantity}</span> : null}
                            </h3>
                            {t.notes && <p>{t.notes}</p>}
                            <small
                              className={
                                t.due_date && t.due_date < today() && t.status === 'Open' ? 'supplier-overdue' : ''
                              }
                            >
                              {displayDate(t.due_date)}
                              {t.due_date && t.due_date < today() && t.status === 'Open' ? ' · Overdue' : ''}
                            </small>
                          </div>
                          {entryTools(t, 'tasks', 'task')}
                        </article>
                      ))}
                      {!visibleTasks.length && (
                        <Empty>No open notes. Add the items you need to order or questions for the next visit.</Empty>
                      )}
                      {openReturns(supplier).length > 0 && (
                        <div className="supplier-checklist-returns">
                          <strong>Also ask about {openReturns(supplier).length} pending replacement(s)</strong>
                          {openReturns(supplier).map((r) => (
                            <p key={r.id}>
                              {r.item} · {r.quantity - r.received_quantity} {r.unit} pending · {r.reason}
                            </p>
                          ))}
                          <button onClick={() => setTab('returns')}>View warranty & returns →</button>
                        </div>
                      )}
                    </section>
                  )}
                  {tab === 'visits' && (
                    <section className="shop-card">
                      <div className="shop-toolbar">
                        <h2>Visit history</h2>
                        <button onClick={() => edit('visit')}>+ Record visit</button>
                      </div>
                      {visible(supplier.visits).map((v) => {
                        const payments = visible(supplier.payments.filter((p) => p.visit_id === v.id));
                        const activePayments = payments.filter((p) => !p.voided_at);
                        return (
                          <article className="supplier-visit" key={v.id}>
                            <header>
                              <span className="supplier-avatar">
                                <Truck size={20} />
                              </span>
                              <div>
                                <h3>{v.visitor}</h3>
                                <small>
                                  {displayDate(v.date)}
                                  {v.reference ? ` · ${v.reference}` : ''}
                                </small>
                              </div>
                              <strong>
                                {activePayments.length
                                  ? money(activePayments.reduce((n, p) => n + p.amount, 0)) + ' paid'
                                  : 'No payment recorded'}
                              </strong>
                            </header>
                            <dl>
                              {v.brought && (
                                <>
                                  <dt>What they brought</dt>
                                  <dd>{v.brought}</dd>
                                </>
                              )}
                              {v.handed_over && (
                                <>
                                  <dt>What you handed over</dt>
                                  <dd>{v.handed_over}</dd>
                                </>
                              )}
                              {v.notes && (
                                <>
                                  <dt>Discussion / promises</dt>
                                  <dd>{v.notes}</dd>
                                </>
                              )}
                              {payments.length > 0 && (
                                <>
                                  <dt>Payment</dt>
                                  <dd>
                                    {payments.map((p) => (
                                      <div className="supplier-visit-payment" key={p.id}>
                                        <p>
                                          {money(p.amount)} · {p.mode} · Bill{' '}
                                          {supplier.purchases.find((b) => b.id === p.purchase_id)?.reference ||
                                            'Purchase'}
                                          {p.reference ? ` · ${p.reference}` : ''}
                                        </p>
                                        {entryTools(p, 'payments', 'payment')}
                                      </div>
                                    ))}
                                  </dd>
                                </>
                              )}
                              {v.next_visit && (
                                <>
                                  <dt>Next visit agreed</dt>
                                  <dd>{displayDate(v.next_visit)}</dd>
                                </>
                              )}
                            </dl>
                            {entryTools(v, 'visits', 'visit')}
                          </article>
                        );
                      })}
                      {!visible(supplier.visits).length && (
                        <Empty>No visits yet. Record who came, what they brought and what you discussed.</Empty>
                      )}
                    </section>
                  )}
                  {tab === 'returns' && (
                    <section className="shop-card">
                      <div className="shop-toolbar">
                        <h2>Warranty &amp; faulty stock</h2>
                        <button onClick={() => edit('return')}>+ Record handover</button>
                      </div>
                      <p className="supplier-info">
                        Track items physically handed to the supplier and what comes back. Use Purchases &amp; stock in
                        to update inventory; these notes do not change stock or bill balances. Record any agreed credit
                        against the supplier bill separately.
                      </p>
                      {visible(supplier.returns).map((r) => (
                        <article className="supplier-return" key={r.id}>
                          <header>
                            <div>
                              <span className={`shop-badge ${closed(r) ? '' : 'warning'}`}>{r.status}</span>
                              <h3>{r.item}</h3>
                              <p>
                                {r.quantity} {r.unit} handed over · {r.reason}
                              </p>
                            </div>
                            <button
                              disabled={!!r.voided_at}
                              onClick={() => edit('resolve', { ...r, resolved_date: r.resolved_date || today() })}
                            >
                              {closed(r) ? 'View / update' : 'Update replacement'}
                            </button>
                          </header>
                          <dl>
                            <dt>Handed over</dt>
                            <dd>
                              {displayDate(r.date)}
                              {r.handed_to ? ` · to ${r.handed_to}` : ''}
                            </dd>
                            {(r.serial || r.reference) && (
                              <>
                                <dt>Reference / serial</dt>
                                <dd>{[r.reference, r.serial].filter(Boolean).join(' · ')}</dd>
                              </>
                            )}
                            {r.customer && (
                              <>
                                <dt>Customer</dt>
                                <dd>{r.customer}</dd>
                              </>
                            )}
                            <dt>Received back</dt>
                            <dd>
                              {r.received_quantity} of {r.quantity} {r.unit}
                            </dd>
                            {!closed(r) && (
                              <>
                                <dt>Expected back</dt>
                                <dd className={r.expected_date && r.expected_date < today() ? 'supplier-overdue' : ''}>
                                  {displayDate(r.expected_date)}
                                  {r.expected_date && r.expected_date < today() ? ' · Overdue' : ''}
                                </dd>
                              </>
                            )}
                            {r.notes && (
                              <>
                                <dt>Handover notes</dt>
                                <dd>{r.notes}</dd>
                              </>
                            )}
                            {r.resolution && (
                              <>
                                <dt>Resolution / progress</dt>
                                <dd>
                                  {r.resolution}
                                  {r.resolved_date ? ` (${displayDate(r.resolved_date)})` : ''}
                                </dd>
                              </>
                            )}
                          </dl>
                          {entryTools(r, 'returns', 'return')}
                        </article>
                      ))}
                      {!visible(supplier.returns).length && (
                        <Empty>No warranty or faulty stock handovers recorded.</Empty>
                      )}
                    </section>
                  )}
                  {tab === 'bills' && (
                    <>
                      <section className="shop-card">
                        <div className="shop-toolbar">
                          <h2>Bills &amp; old pending balance</h2>
                          <div className="shop-actions">
                            <button
                              onClick={() =>
                                edit('opening', {
                                  ...supplier,
                                  supplier: supplier.name,
                                  amount: supplier.opening_amount ?? '',
                                  date: supplier.opening_date || today(),
                                  notes: supplier.opening_notes || '',
                                })
                              }
                            >
                              {supplier.opening_date ? 'Edit old pending balance' : '+ Add old pending balance'}
                            </button>
                            <button onClick={() => setCurrentPage('purchases')}>+ Purchase / stock in</button>
                            <button
                              disabled={!supplier.purchases.some((p) => p.balance > 0)}
                              onClick={() => edit('payment')}
                            >
                              Record payment
                            </button>
                          </div>
                        </div>
                        <div className="supplier-table-wrap">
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
                              {supplier.purchases.map((p) => (
                                <tr key={p.id}>
                                  <td>
                                    <strong>{p.reference || 'Purchase'}</strong>
                                    <small>{displayDate(p.date)}</small>
                                    {p.lines?.map((l: Row, i: number) => (
                                      <small key={i}>
                                        {l.product_name || l.description || 'Item'} · {l.quantity}
                                      </small>
                                    ))}
                                  </td>
                                  <td>{money(p.total)}</td>
                                  <td>{money(p.paid)}</td>
                                  <td>{money(p.balance)}</td>
                                  <td>
                                    <button
                                      disabled={p.balance <= 0}
                                      onClick={() => edit('payment', { purchase_id: p.id, amount: p.balance })}
                                    >
                                      {p.entry_type === 'opening_balance' ? 'Pay balance' : 'Pay bill'}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {!supplier.purchases.length && (
                          <Empty>
                            Add an old pending balance for earlier business, or add a purchase for new stock.
                          </Empty>
                        )}
                      </section>
                      <section className="shop-card">
                        <div className="shop-toolbar">
                          <h2>Payment history · {money(supplier.paid)} paid</h2>
                        </div>
                        {visible(supplier.payments).map((p) => (
                          <div className="shop-history" key={p.id}>
                            <span>
                              {displayDate(p.date)} · {p.mode}
                              <small>
                                Bill {supplier.purchases.find((b) => b.id === p.purchase_id)?.reference || 'Purchase'}
                                {p.reference ? ` · ${p.reference}` : ''}
                                {p.visit_id ? ' · Paid during visit' : ''}
                              </small>
                            </span>
                            <strong>{money(p.amount)}</strong>
                            {entryTools(p, 'payments', 'payment')}
                          </div>
                        ))}
                        {!visible(supplier.payments).length && <Empty>No payments recorded.</Empty>}
                      </section>
                    </>
                  )}
                  {tab === 'details' && (
                    <section className="shop-card">
                      <div className="shop-toolbar">
                        <h2>Supplier details &amp; standing notes</h2>
                        <button onClick={() => edit('profile', { ...supplier })}>Edit details</button>
                      </div>
                      <dl className="supplier-details">
                        <dt>Contact person</dt>
                        <dd>{supplier.contact || 'Not set'}</dd>
                        <dt>Phone</dt>
                        <dd>{supplier.mobile || 'Not set'}</dd>
                        <dt>Address</dt>
                        <dd>{supplier.address || 'Not set'}</dd>
                        <dt>GSTIN</dt>
                        <dd>{supplier.gstin || 'Not set'}</dd>
                        <dt>Regular visit day</dt>
                        <dd>{supplier.visit_day || 'Not set'}</dd>
                        <dt>Next expected visit</dt>
                        <dd>{scheduled(supplier) ? displayDate(scheduled(supplier)) : 'Not set'}</dd>
                        <dt>Notes / terms</dt>
                        <dd>
                          {supplier.notes ||
                            'Add payment terms, usual brands, order cut-off times or anything to remember.'}
                        </dd>
                      </dl>
                      <div className="supplier-profile-history">
                        <CorrectionHistory record={supplier} />
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
      {draft && (
        <Modal
          title={formTitles[draft.kind]}
          wide={['visit', 'return', 'profile'].includes(draft.kind)}
          onClose={() => {
            if (!busy) setDraft(null);
          }}
        >
          <form className="supplier-form" onSubmit={save}>
            {formError && (
              <p role="alert" className="supplier-error">
                {formError}
              </p>
            )}
            <fieldset disabled={busy}>
              {draft.kind === 'void' && (
                <>
                  <p className="supplier-info">
                    <strong>{draft.label}</strong>
                    <br />
                    {draft.void
                      ? 'This entry will be removed from active lists and totals. You can restore it using Show removed entries.'
                      : 'This entry will return to active lists and totals.'}
                    {draft.entity === 'payments' &&
                      ' The supplier bill balance and cashbook will recalculate. This corrects your records; it does not record a refund.'}
                    {draft.entity === 'visits' &&
                      ' Payments recorded during this visit stay in the payment ledger. Correct or remove those separately if needed.'}
                  </p>
                </>
              )}
              {draft.kind === 'visit' && draft.id && (
                <p className="supplier-info">
                  Edit the visit details below. Existing payments keep their own amounts and payment dates; use Correct
                  payment beside a receipt to fix them.
                </p>
              )}
              {draft.kind === 'profile' && draft.key && (
                <p className="supplier-info">
                  You can correct the company name too. Its bills, payments, visits and notes will stay together.
                </p>
              )}
              {draft.kind === 'payment' && draft.id && (
                <p className="supplier-info">
                  Correcting this receipt updates the bill balance and cashbook. Choosing another supplier moves the
                  payment to their selected bill and removes its link to the old visit.
                </p>
              )}
              {!['profile', 'resolve', 'void', 'opening'].includes(draft.kind) && (
                <Field label="Supplier">
                  <select
                    required
                    value={draft.supplier}
                    onChange={(e) => {
                      change('supplier', e.target.value);
                      change('purchase_id', '');
                      if (draft.kind === 'visit')
                        change('visitor', suppliers.find((s) => s.name === e.target.value)?.contact || '');
                    }}
                  >
                    <option value="">Choose supplier</option>
                    {suppliers.map((s) => (
                      <option key={s.key}>{s.name}</option>
                    ))}
                  </select>
                </Field>
              )}
              {draft.kind === 'payment' && !draft.id && (
                <p className="supplier-info">Record a payment on any date, even when the supplier has not visited.</p>
              )}
              {draft.kind === 'opening' && (
                <>
                  <p className="supplier-info">
                    Enter the unpaid amount carried forward from earlier business with {draft.supplier}. You do not need
                    old stock or purchase records. This adds to the supplier account without changing stock, purchase
                    totals or the cashbook.
                  </p>
                  <div className="shop-form-grid">
                    <Field
                      label="Old pending amount (₹)"
                      hint="Enter the original carried-forward amount. Later payments are deducted automatically."
                    >
                      <NumberInput
                        type="number"
                        required
                        min="0"
                        step="0.01"
                        value={draft.amount}
                        onChange={(e) => change('amount', e.target.value)}
                      />
                    </Field>
                    <Field label="Balance as of">
                      <input type="date" required value={draft.date} onChange={(e) => change('date', e.target.value)} />
                    </Field>
                  </div>
                  <Field label="Balance notes / reference">
                    <textarea rows={2} value={draft.notes || ''} onChange={(e) => change('notes', e.target.value)} />
                  </Field>
                  <CorrectionHistory record={draft} />
                </>
              )}
              {draft.kind === 'profile' && (
                <>
                  <div className="shop-form-grid">
                    <Field label="Supplier / company name">
                      <input
                        required
                        maxLength={150}
                        value={draft.name || ''}
                        onChange={(e) => change('name', e.target.value)}
                      />
                    </Field>
                    <Field label="Contact person">
                      <input value={draft.contact || ''} onChange={(e) => change('contact', e.target.value)} />
                    </Field>
                    <Field label="Phone">
                      <input type="tel" value={draft.mobile || ''} onChange={(e) => change('mobile', e.target.value)} />
                    </Field>
                    <Field label="GSTIN">
                      <input
                        value={draft.gstin || ''}
                        onChange={(e) => change('gstin', e.target.value.toUpperCase())}
                      />
                    </Field>
                    <Field label="Regular visit day">
                      <select value={draft.visit_day || ''} onChange={(e) => change('visit_day', e.target.value)}>
                        <option value="">Not fixed</option>
                        {days.map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Next expected visit" hint="Leave blank to use the regular weekly day.">
                      <input
                        type="date"
                        value={draft.next_visit || ''}
                        onChange={(e) => change('next_visit', e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field label="Address">
                    <textarea
                      rows={2}
                      value={draft.address || ''}
                      onChange={(e) => change('address', e.target.value)}
                    />
                  </Field>
                  <Field label="Standing notes / payment terms">
                    <textarea
                      rows={3}
                      value={draft.notes || ''}
                      placeholder="Brands supplied, credit period, order deadlines, usual arrangements…"
                      onChange={(e) => change('notes', e.target.value)}
                    />
                  </Field>
                </>
              )}
              {draft.kind === 'visit' && (
                <>
                  <div className="shop-form-grid">
                    <Field label="Visit date">
                      <input required type="date" value={draft.date} onChange={(e) => change('date', e.target.value)} />
                    </Field>
                    <Field label="Who came?">
                      <input
                        required
                        value={draft.visitor}
                        placeholder="Representative / delivery person name"
                        onChange={(e) => change('visitor', e.target.value)}
                      />
                    </Field>
                    <Field label="Bill / delivery reference">
                      <input value={draft.reference || ''} onChange={(e) => change('reference', e.target.value)} />
                    </Field>
                    <Field label="Next visit agreed">
                      <input
                        type="date"
                        value={draft.next_visit || ''}
                        onChange={(e) => change('next_visit', e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field label="What did they bring?">
                    <textarea
                      rows={3}
                      value={draft.brought || ''}
                      placeholder="Items, quantities, model numbers, replacement items…"
                      onChange={(e) => change('brought', e.target.value)}
                    />
                  </Field>
                  <Field label="What did you hand over?">
                    <textarea
                      rows={2}
                      value={draft.handed_over || ''}
                      placeholder="Faulty items, warranty pieces, documents…"
                      onChange={(e) => change('handed_over', e.target.value)}
                    />
                  </Field>
                  <p className="supplier-muted">
                    Add warranty / stock handovers in Warranty &amp; returns to keep them on the pending replacement
                    list.
                  </p>
                  <Field label="Discussion, promises & notes">
                    <textarea rows={3} value={draft.notes || ''} onChange={(e) => change('notes', e.target.value)} />
                  </Field>
                </>
              )}
              {(draft.kind === 'payment' || (draft.kind === 'visit' && !draft.id)) && (
                <section className="supplier-payment-form">
                  <h3>{draft.kind === 'visit' ? 'Payment made during this visit (optional)' : 'Payment details'}</h3>
                  {!unpaid.length && (
                    <p className="supplier-info">
                      {draft.supplier
                        ? 'No unpaid balance for this supplier. Add their old pending balance here, or record a new purchase.'
                        : 'Choose a supplier to see their unpaid bills.'}
                    </p>
                  )}
                  <div className="shop-form-grid">
                    <Field label="Amount paid (₹)">
                      <NumberInput
                        type="number"
                        min={draft.kind === 'payment' ? '0.01' : '0'}
                        step="0.01"
                        required={draft.kind === 'payment'}
                        max={bill?.balance}
                        value={draft.amount}
                        onChange={(e) => change('amount', e.target.value)}
                      />
                    </Field>
                    <Field label="Against bill / old pending balance">
                      <select
                        required={Number(draft.amount) > 0 || draft.kind === 'payment'}
                        value={draft.purchase_id || ''}
                        onChange={(e) => change('purchase_id', e.target.value)}
                      >
                        <option value="">Choose unpaid balance</option>
                        {unpaid.map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.reference || 'Purchase'} · {displayDate(p.date)} · {money(p.balance)} due
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Payment mode">
                      <select value={draft.mode} onChange={(e) => change('mode', e.target.value)}>
                        {modes.map((m) => (
                          <option key={m}>{m}</option>
                        ))}
                      </select>
                    </Field>
                    {draft.kind === 'payment' && (
                      <Field label="Payment date">
                        <input
                          type="date"
                          required
                          value={draft.date}
                          onChange={(e) => change('date', e.target.value)}
                        />
                      </Field>
                    )}
                    <Field label="Payment reference / transaction ID">
                      <input
                        value={draft.kind === 'visit' ? draft.payment_reference || '' : draft.reference || ''}
                        onChange={(e) =>
                          change(draft.kind === 'visit' ? 'payment_reference' : 'reference', e.target.value)
                        }
                      />
                    </Field>
                  </div>
                  <p className="supplier-muted">
                    Payments update this bill balance and your daily cashbook. Record separate payments if paying more
                    than one bill.
                  </p>
                </section>
              )}
              {draft.kind === 'task' && (
                <>
                  <div className="shop-form-grid">
                    <Field label="Type">
                      <select value={draft.type} onChange={(e) => change('type', e.target.value)}>
                        <option>Order</option>
                        <option>Follow up</option>
                        <option>Note</option>
                      </select>
                    </Field>
                    <Field label="Priority">
                      <select value={draft.priority} onChange={(e) => change('priority', e.target.value)}>
                        <option>Normal</option>
                        <option>Urgent</option>
                      </select>
                    </Field>
                  </div>
                  <Field label="Item to order / thing to remember">
                    <input
                      required
                      value={draft.description}
                      placeholder="e.g. Order 12W LED bulbs, ask about pending credit…"
                      onChange={(e) => change('description', e.target.value)}
                    />
                  </Field>
                  <div className="shop-form-grid">
                    <Field label="Quantity / specification">
                      <input
                        value={draft.quantity}
                        placeholder="e.g. 2 boxes, warm white"
                        onChange={(e) => change('quantity', e.target.value)}
                      />
                    </Field>
                    <Field label="Reminder date" hint="Leave blank to keep it on the next visit checklist.">
                      <input
                        type="date"
                        value={draft.due_date || ''}
                        onChange={(e) => change('due_date', e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field label="Extra notes">
                    <textarea rows={3} value={draft.notes || ''} onChange={(e) => change('notes', e.target.value)} />
                  </Field>
                </>
              )}
              {draft.kind === 'return' && (
                <>
                  <Field label="Item / model">
                    <input required value={draft.item || ''} onChange={(e) => change('item', e.target.value)} />
                  </Field>
                  <div className="shop-form-grid">
                    <Field label="Quantity handed over">
                      <NumberInput
                        type="number"
                        required
                        min="0.001"
                        step="any"
                        value={draft.quantity}
                        onChange={(e) => change('quantity', e.target.value)}
                      />
                    </Field>
                    <Field label="Unit">
                      <input
                        value={draft.unit}
                        placeholder="pcs / box / metre"
                        onChange={(e) => change('unit', e.target.value)}
                      />
                    </Field>
                    <Field label="Reason">
                      <select value={draft.reason} onChange={(e) => change('reason', e.target.value)}>
                        {['Warranty', 'Stock fault', 'Damaged stock', 'Wrong item', 'Other'].map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Handed over on">
                      <input required type="date" value={draft.date} onChange={(e) => change('date', e.target.value)} />
                    </Field>
                    <Field label="Expected replacement date">
                      <input
                        type="date"
                        value={draft.expected_date || ''}
                        onChange={(e) => change('expected_date', e.target.value)}
                      />
                    </Field>
                    <Field label="Handed to (person)">
                      <input value={draft.handed_to || ''} onChange={(e) => change('handed_to', e.target.value)} />
                    </Field>
                    <Field label="Bill / warranty reference">
                      <input value={draft.reference || ''} onChange={(e) => change('reference', e.target.value)} />
                    </Field>
                    <Field label="Serial number(s)">
                      <input value={draft.serial || ''} onChange={(e) => change('serial', e.target.value)} />
                    </Field>
                    <Field label="Customer name / phone (if applicable)">
                      <input value={draft.customer || ''} onChange={(e) => change('customer', e.target.value)} />
                    </Field>
                  </div>
                  <Field label="Fault, condition & agreement">
                    <textarea rows={3} value={draft.notes || ''} onChange={(e) => change('notes', e.target.value)} />
                  </Field>
                  <p className="supplier-info">
                    This creates a pending replacement record. Inventory and bill amounts are managed separately.
                  </p>
                </>
              )}
              {(draft.kind === 'resolve' || (draft.kind === 'return' && draft.id)) && (
                <>
                  <p className="supplier-info">
                    {draft.item} · {draft.quantity} {draft.unit} handed over on {displayDate(draft.date)} ·{' '}
                    {draft.reason}
                  </p>
                  <div className="shop-form-grid">
                    <Field label="Status">
                      <select
                        value={draft.status}
                        onChange={(e) => {
                          const status = e.target.value;
                          change('status', status);
                          if (status === 'Replaced') change('received_quantity', draft.quantity);
                          if (status === 'Pending') change('received_quantity', 0);
                        }}
                      >
                        {['Pending', 'Part received', 'Replaced', 'Credit received', 'Closed without replacement'].map(
                          (s) => (
                            <option key={s}>{s}</option>
                          ),
                        )}
                      </select>
                    </Field>
                    <Field label="Total quantity received back so far">
                      <NumberInput
                        type="number"
                        required
                        min="0"
                        max={draft.quantity}
                        step="any"
                        value={draft.received_quantity}
                        onChange={(e) => change('received_quantity', e.target.value)}
                      />
                    </Field>
                    <Field label="Expected date (remaining items)">
                      <input
                        type="date"
                        value={draft.expected_date || ''}
                        onChange={(e) => change('expected_date', e.target.value)}
                      />
                    </Field>
                    {closed(draft) && (
                      <Field label="Resolution date">
                        <input
                          required
                          type="date"
                          value={draft.resolved_date || ''}
                          onChange={(e) => change('resolved_date', e.target.value)}
                        />
                      </Field>
                    )}
                  </div>
                  <Field label="What came back / what was agreed">
                    <textarea
                      required={closed(draft)}
                      rows={3}
                      value={draft.resolution || ''}
                      placeholder="Replacement model, credit note reference and amount, remaining promise…"
                      onChange={(e) => change('resolution', e.target.value)}
                    />
                  </Field>
                  <p className="supplier-muted">
                    A credit or replacement status records your follow-up outcome. Update stock and supplier accounting
                    separately as needed.
                  </p>
                </>
              )}
              {draft.id && (
                <Field
                  label={draft.kind === 'void' ? 'Reason for removing / restoring' : 'Reason for correction'}
                  hint={
                    draft.kind === 'payment' ||
                    draft.kind === 'void' ||
                    (draft.kind === 'opening' && !!draft.opening_date)
                      ? 'Saved with the correction history.'
                      : 'Optional — saved with the correction history.'
                  }
                >
                  <input
                    required={
                      draft.kind === 'payment' ||
                      draft.kind === 'void' ||
                      (draft.kind === 'opening' && !!draft.opening_date)
                    }
                    value={draft.correction_reason || ''}
                    placeholder="e.g. Entered the wrong amount by mistake"
                    onChange={(e) => change('correction_reason', e.target.value)}
                  />
                </Field>
              )}
            </fieldset>
            <div className="shop-modal-footer">
              <button type="button" className="shop-secondary" disabled={busy} onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="submit" className="shop-primary" disabled={busy}>
                {busy ? 'Saving…' : draft.kind === 'void' ? (draft.void ? 'Remove entry' : 'Restore entry') : 'Save'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </main>
  );
}
