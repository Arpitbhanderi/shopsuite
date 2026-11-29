import { useEffect, useRef, useState } from 'react';
import api, { customerAPI, documentAPI, shopAPI } from '../services/api';
import { smartFilter } from '../services/smartSearch';
import {
  buildAudience,
  emptySegment,
  matchesSegment,
  overdueBalance,
  lastPurchase,
  personalize,
  phoneKey,
  sortAccounts,
} from '../services/customerSegments';
import { smsEncoding } from '../services/messageTemplates';
import { Empty, Field, Modal, errorText, money } from './ShopUI';
import SegmentFilters from './SegmentFilters';

const starters = {
  custom: 'Hi {name}, greetings from ShopSuite!',
  return: 'Hi {name}, it has been a while since your last purchase at ShopSuite. Visit us to explore what is new!',
  balance:
    'Hi {name}, your outstanding balance at ShopSuite is Rs. {balance}. Please contact the shop to arrange payment. Thank you.',
};
export default function BulkSms({ onClose, customerIds }: { onClose: () => void; customerIds?: string[] }) {
  const [rows, setRows] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [filters, setFilters] = useState({ ...emptySegment }),
    [search, setSearch] = useState(''),
    [audience, setAudience] = useState('all');
  const [selected, setSelected] = useState<Set<string>>(new Set()),
    [text, setText] = useState(starters.return),
    [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false),
    [queued, setQueued] = useState<Set<string>>(new Set()),
    [progress, setProgress] = useState('');
  const stop = useRef(false),
    running = useRef(false);
  useEffect(() => {
    let active = true;
    Promise.all([customerAPI.getAll(), documentAPI.getInvoices(), shopAPI.creditAccounts()])
      .then(([c, i, a]) => {
        if (active)
          setRows(buildAudience(c.data, i.data, a.data).filter((c) => !customerIds || customerIds.includes(c.id)));
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      stop.current = true;
    };
  }, []);
  const cities = Array.from(new Set(rows.map((r) => String(r.city || '').trim()).filter(Boolean))).sort();
  const filtered = sortAccounts(
    smartFilter(rows, search, (r) => `${r.name} ${r.mobile} ${r.city || ''}`).filter(
      (r) =>
        matchesSegment(r, filters) &&
        (audience === 'due'
          ? r.balance > 0
          : audience === 'overdue'
            ? !!r.credit && overdueBalance(r.credit) > 0
            : true),
    ),
    filters.sort,
  );
  const picked = filtered.filter((r) => selected.has(r.id) && !queued.has(r.id));
  const seen = new Set<string>();
  let invalid = 0,
    duplicates = 0;
  const recipients = picked.filter((r) => {
    const key = phoneKey(r.mobile);
    if (!key) {
      invalid++;
      return false;
    }
    if (seen.has(key) || rows.some((other) => queued.has(other.id) && phoneKey(other.mobile) === key)) {
      duplicates++;
      return false;
    }
    seen.add(key);
    return true;
  });
  const invalidText = recipients.some((r) => !personalize(text, r).trim() || personalize(text, r).length > 480);
  const parts = recipients.reduce((n, r) => n + smsEncoding(personalize(text, r)).parts, 0);
  async function send() {
    if (running.current || !review || !recipients.length || invalidText || recipients.length > 50) return;
    running.current = true;
    stop.current = false;
    setBusy(true);
    setError('');
    let count = 0;
    // Freeze the reviewed audience and text. Never automatically retry an uncertain request.
    const batch = recipients.map((r) => ({
      phone: phoneKey(r.mobile),
      customer_id: r.id,
      customer_name: r.name,
      text: personalize(text, r),
      source: 'Bulk customer SMS',
    }));
    try {
      for (const draft of batch) {
        if (stop.current) break;
        setProgress(`Queueing ${count + 1} of ${batch.length}…`);
        await api.post('/sms/messages', draft);
        count++;
        setQueued((prev) => new Set([...prev, draft.customer_id]));
      }
      setProgress(
        `${count} message${count === 1 ? '' : 's'} queued${stop.current ? ' before stopping' : ''}. Follow delivery status in SMS messages.`,
      );
    } catch (e) {
      setError(
        `${errorText(e)} Queueing stopped. ${count} confirmed queued. Check SMS history for the last attempted number before retrying; its outcome may be uncertain.`,
      );
      setProgress(`${count} confirmed queued.`);
    } finally {
      running.current = false;
      setBusy(false);
      setReview(false);
      window.dispatchEvent(new Event('shopsuite-sms-updated'));
    }
  }
  return (
    <Modal
      title="Bulk SMS campaign"
      wide
      onClose={() => {
        if (!running.current) onClose();
      }}
    >
      <div className="campaign-steps">
        <span className={!review ? 'active' : ''}>1 · Choose customers</span>
        <span className={review ? 'active' : ''}>2 · Review & queue</span>
      </div>
      {error && (
        <p role="alert" className="campaign-notice">
          {error}
        </p>
      )}
      {progress && (
        <p role="status" className="campaign-notice">
          {progress}
        </p>
      )}
      {loading ? (
        <Empty>Loading customers and purchase history…</Empty>
      ) : (
        <>
          {!review ? (
            <>
              <div className="campaign-presets">
                {[
                  ['all', 'All customers'],
                  ['due', 'Balance due'],
                  ['overdue', 'Overdue credit'],
                ].map(([id, label]) => (
                  <button key={id} aria-pressed={audience === id} onClick={() => setAudience(id)}>
                    {label}
                  </button>
                ))}
                <button
                  onClick={() => {
                    setFilters({ ...emptySegment, purchase: 'month' });
                    setAudience('all');
                  }}
                >
                  Inactive over 1 month
                </button>
              </div>
              <input
                className="campaign-search"
                aria-label="Search SMS customers"
                placeholder="Search name, phone or city"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <SegmentFilters value={filters} onChange={setFilters} cities={cities} />
              <div className="campaign-selection">
                <strong>
                  {recipients.length} recipients · {filtered.length} matching customers
                </strong>
                <div className="shop-actions">
                  <button
                    onClick={() => setSelected(new Set(filtered.filter((r) => !queued.has(r.id)).map((r) => r.id)))}
                  >
                    Select matching
                  </button>
                  <button onClick={() => setSelected(new Set())}>Clear selection</button>
                  <button
                    onClick={() => {
                      setFilters({ ...emptySegment });
                      setSearch('');
                      setAudience('all');
                    }}
                  >
                    Reset filters
                  </button>
                </div>
              </div>
              <div className="campaign-recipient-list">
                <table className="shop-table">
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>Customer</th>
                      <th>Last purchase</th>
                      <th>Khata balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${r.name}`}
                            disabled={queued.has(r.id) || !phoneKey(r.mobile)}
                            checked={selected.has(r.id)}
                            onChange={(e) =>
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(r.id);
                                else next.delete(r.id);
                                return next;
                              })
                            }
                          />
                        </td>
                        <td>
                          <strong>{r.name}</strong>
                          <small>
                            {r.mobile || 'No valid mobile'} · {r.city || 'No city'}
                            {queued.has(r.id) ? ' · Queued' : !phoneKey(r.mobile) ? ' · Invalid number' : ''}
                          </small>
                        </td>
                        <td>{lastPurchase(r) || 'No purchases'}</td>
                        <td>{money(r.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filtered.length && <Empty>No customers match these filters.</Empty>}
              </div>
              <Field label="Message starter">
                <select
                  defaultValue="return"
                  onChange={(e) => setText(starters[e.target.value as keyof typeof starters])}
                >
                  <option value="return">Welcome back</option>
                  <option value="balance">Balance reminder</option>
                  <option value="custom">General message</option>
                </select>
              </Field>
              <Field
                label="Campaign message"
                hint="Personalize with {name}, {balance}, {last_purchase} and {city}. Maximum 480 characters after personalization."
              >
                <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
              </Field>
            </>
          ) : (
            <>
              <div className="shop-stats">
                <div className="shop-stat">
                  <p>Unique numbers</p>
                  <strong>{recipients.length}</strong>
                </div>
                <div className="shop-stat">
                  <p>Total SMS parts</p>
                  <strong>{parts}</strong>
                </div>
                <div className="shop-stat">
                  <p>Skipped</p>
                  <strong>{invalid + duplicates}</strong>
                </div>
              </div>
              <p>Review each personalized message before queueing.</p>
              <div className="campaign-recipient-list">
                {recipients.map((r) => (
                  <article className="campaign-preview" key={r.id}>
                    <strong>
                      {r.name} · {phoneKey(r.mobile)}
                    </strong>
                    <div className="sms-message-bubble">{personalize(text, r)}</div>
                    <small>
                      {personalize(text, r).length}/480 characters · {smsEncoding(personalize(text, r)).parts} SMS parts
                    </small>
                  </article>
                ))}
              </div>
            </>
          )}
          <p className="campaign-limit">
            The sending phone pauses at 50 messages per day. Queue up to 50 recipients at a time; existing queued
            messages also use that allowance. Messages expire after 24 hours. Duplicate numbers are sent once per
            campaign.
          </p>
          {(invalid > 0 || duplicates > 0) && (
            <p role="status">
              Skipped {invalid} invalid numbers and {duplicates} duplicate or already queued numbers.
            </p>
          )}
          {invalidText && (
            <p role="alert" className="text-red-700">
              One or more personalized messages are empty or exceed 480 characters.
            </p>
          )}
          {recipients.length > 50 && (
            <p role="alert" className="text-red-700">
              Select 50 or fewer recipients for this batch.
            </p>
          )}
          <footer className="shop-modal-footer">
            {busy ? (
              <button
                onClick={() => {
                  stop.current = true;
                }}
              >
                Stop after current message
              </button>
            ) : (
              <button className="shop-secondary" onClick={() => (review ? setReview(false) : onClose())}>
                {review ? 'Back to audience' : 'Close'}
              </button>
            )}
            <button
              className="shop-primary"
              disabled={busy || !recipients.length || invalidText || recipients.length > 50}
              onClick={() => (review ? void send() : setReview(true))}
            >
              {busy ? 'Queueing…' : review ? `Queue ${recipients.length} SMS` : 'Review campaign'}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
