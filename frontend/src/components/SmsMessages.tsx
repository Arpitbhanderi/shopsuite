import BulkSms from './BulkSms';
import { smartFilter } from '../services/smartSearch';
import { MessageSquare, Send, Smartphone, RefreshCw, Users } from 'lucide-react';
import SmsTemplateEditor from './SmsTemplateEditor';
import {
  smsTemplates,
  renderSmsTemplate,
  templateProblem,
  smsEncoding,
  setTemplateDefaults,
  type SavedSmsTemplate,
  type SmsTemplateId,
} from '../services/messageTemplates';
import { useEffect, useRef, useState } from 'react';
import api, { customerAPI } from '../services/api';
import { useAccess } from '../services/access';
import { openSms, smsMillis, smsTime, type SmsDraft } from '../services/sms';
import { Empty, Field, Modal, Stat, errorText } from './ShopUI';
import type { Customer } from '../types/index';
import { smsToast } from '../services/sendSms';

export function SmsComposer() {
  const { staff } = useAccess();
  const sequence = useRef(0);
  const [defaultsReady, setDefaultsReady] = useState(false),
    [editingDefaults, setEditingDefaults] = useState(false);
  const [draft, setDraft] = useState<SmsDraft | null>(null),
    [customers, setCustomers] = useState<Customer[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const prepare = (value: SmsDraft): SmsDraft => {
    const template = value.template || (value.text ? 'custom' : 'general');
    return {
      ...value,
      template,
      fields: value.fields || {},
      text:
        template === 'custom'
          ? value.text || ''
          : renderSmsTemplate(template, value.fields, value.customer_name, value.pdf_url),
    };
  };
  useEffect(() => {
    const handler = (event: Event) => {
      const next = (event as CustomEvent<SmsDraft>).detail || {};
      const request = ++sequence.current;
      setDefaultsReady(false);
      setDraft(next);
      setError('');
      Promise.all([customerAPI.getAll(), api.get<SavedSmsTemplate[]>('/sms/templates')])
        .then(([r, t]) => {
          if (request !== sequence.current) return;
          setCustomers(r.data);
          setTemplateDefaults(t.data);
          const customer = r.data.find((c) => c.id === next.customer_id);
          setDraft(
            prepare({
              ...next,
              phone: next.phone || customer?.mobile,
              customer_name: next.customer_name || customer?.name,
            }),
          );
          setDefaultsReady(true);
        })
        .catch((e) => {
          if (request === sequence.current) setError(errorText(e));
        });
    };
    window.addEventListener('shopsuite-compose-sms', handler);
    return () => window.removeEventListener('shopsuite-compose-sms', handler);
  }, []);
  if (!draft || !staff || !['owner', 'manager', 'cashier'].includes(staff.role)) return null;
  if (!defaultsReady)
    return (
      <Modal title="Send customer SMS" onClose={() => setDraft(null)}>
        {error ? <p role="alert">{error} Close and reopen the message to retry.</p> : <p>Loading saved templates...</p>}
      </Modal>
    );
  const selected = smsTemplates.find((t) => t.id === draft.template),
    problem = templateProblem(draft.template || 'custom', draft.fields || {}),
    stats = smsEncoding(draft.text || '');
  const update = (value: Partial<SmsDraft>) => setDraft(prepare({ ...draft, ...value }));
  return (
    <Modal
      title="Send customer SMS"
      wide
      onClose={() => {
        if (!busy) setDraft(null);
      }}
    >
      <>
        {editingDefaults && (
          <SmsTemplateEditor
            onClose={() => {
              setEditingDefaults(false);
              setDraft((current) => (current ? prepare(current) : null));
            }}
          />
        )}
        <div className="sms-compose-grid">
          <div>
            <Field label="Customer">
              <select
                value={draft.customer_id || ''}
                onChange={(e) => {
                  const customer = customers.find((c) => c.id === e.target.value);
                  update({
                    customer_id: customer?.id || '',
                    customer_name: customer?.name || '',
                    phone: customer?.mobile || '',
                  });
                }}
              >
                <option value="">Enter a number manually</option>
                {customers.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name} - {c.mobile}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Customer name">
              <input
                value={draft.customer_name || ''}
                maxLength={80}
                onChange={(e) => update({ customer_name: e.target.value })}
              />
            </Field>
            <Field label="Mobile number" hint="Use 10 digits for India, or include +country code.">
              <input
                type="tel"
                value={draft.phone || ''}
                onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
              />
            </Field>
            <Field label="Message template">
              <select
                value={draft.template || 'custom'}
                onChange={(e) => update({ template: e.target.value as SmsTemplateId })}
              >
                <option value="custom">Custom text</option>
                {smsTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            {staff.role === 'owner' && (
              <button className="shop-secondary mb-3" onClick={() => setEditingDefaults(true)}>
                Edit default templates
              </button>
            )}
            {selected && (
              <div className="shop-form-grid">
                {selected.fields.map((field) => (
                  <Field key={field.key} label={field.label + (field.required ? ' *' : '')}>
                    {field.key === 'message' ? (
                      <textarea
                        aria-label="Update text"
                        rows={4}
                        maxLength={220}
                        value={draft.fields?.[field.key] || ''}
                        onChange={(e) => update({ fields: { ...draft.fields, [field.key]: e.target.value } })}
                      />
                    ) : (
                      <input
                        aria-label={field.label}
                        inputMode={field.type === 'money' ? 'decimal' : undefined}
                        maxLength={64}
                        value={draft.fields?.[field.key] || ''}
                        onChange={(e) => update({ fields: { ...draft.fields, [field.key]: e.target.value } })}
                      />
                    )}
                  </Field>
                ))}
              </div>
            )}
            <Field label="Message" hint="Editing this text switches to Custom text.">
              <textarea
                rows={12}
                maxLength={480}
                value={draft.text || ''}
                onChange={(e) => setDraft({ ...draft, template: 'custom', text: e.target.value })}
              />
            </Field>
            <p className="text-sm text-slate-500">
              {draft.text?.length || 0}/480 characters - {stats.parts} SMS {stats.parts === 1 ? 'part' : 'parts'} (
              {stats.encoding}). Long or Unicode messages use more of your SIM allowance.
            </p>
          </div>
          <aside className="sms-preview-panel">
            <img
              className="sms-brand-banner"
              width={2172}
              height={724}
              src="/shopsuite-message-banner.png"
              alt="ShopSuite - Electronics, Appliances, Electric"
            />
            <h3>SMS text preview</h3>
            <p className="sms-preview-note">
              Only the text below is sent by SMS. The banner appears on the linked PDF page.
            </p>
            <div className="sms-message-bubble" aria-label="SMS text preview">
              {draft.text || 'Your message will appear here.'}
            </div>
          </aside>
        </div>
        {(draft.text?.length || 0) > 480 && (
          <p role="alert" className="text-red-700 mt-3">
            This message exceeds 480 characters. Shorten the wording or edit it as Custom text.
          </p>
        )}
        {problem && (
          <p role="status" className="text-sm text-slate-500 mt-3">
            {problem}
          </p>
        )}
        {error && (
          <p role="alert" className="text-red-700 mt-3">
            {error}
          </p>
        )}
        <footer className="shop-modal-footer">
          <button className="shop-secondary" disabled={busy} onClick={() => setDraft(null)}>
            Cancel
          </button>
          <button
            className="shop-primary"
            disabled={busy || !draft.phone || !draft.text?.trim() || !!problem || (draft.text?.length || 0) > 480}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await api.post('/sms/messages', draft);
                setDraft(null);
                smsToast('SMS queued for sending.');
                window.dispatchEvent(new Event('shopsuite-sms-updated'));
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Sending?' : 'Send SMS'}
          </button>
        </footer>
      </>
    </Modal>
  );
}

export default function SmsMessages() {
  const { staff } = useAccess();
  const owner = staff?.role === 'owner';
  const [editingDefaults, setEditingDefaults] = useState(false),
    [bulk, setBulk] = useState(false),
    [query, setQuery] = useState(''),
    [status, setStatus] = useState('all');
  const [gateway, setGateway] = useState<any>(null),
    [messages, setMessages] = useState<any[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [local, setLocal] = useState<any>(null);
  const [now, setNow] = useState(Date.now());
  const firebase = import.meta.env.VITE_FIREBASE_ONLY === '1';
  async function load() {
    setNow(Date.now());
    const native = (window as any).ShopSuiteAndroid;
    if (native?.smsGatewayState) {
      try {
        setLocal(JSON.parse(native.smsGatewayState()));
      } catch (e) {
        setError(errorText(e));
      }
    }
  }
  useEffect(() => {
    let active = true,
      stop: (() => void) | undefined;
    if (firebase)
      void import('../firebase/client')
        .then((module) => {
          if (active)
            stop = module.watchSmsState(
              (state) => {
                setGateway(state.gateway);
                setMessages(state.messages);
                setLoading(false);
              },
              (e) => {
                setError(errorText(e));
                setLoading(false);
              },
            );
        })
        .catch((e) => setError(errorText(e)));
    else setLoading(false);
    void load();
    const timer = setInterval(() => void load(), 15000);
    return () => {
      active = false;
      stop?.();
      clearInterval(timer);
    };
  }, []);
  async function act(work: () => Promise<any>) {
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
  const messageStatus = (m: any) =>
    m.status === 'queued' && smsMillis(m.expires_at) < now
      ? 'expired'
      : m.status === 'sending' && now - smsMillis(m.updated_at) > 600000
        ? 'uncertain'
        : m.status;
  const visible = smartFilter(
    messages.filter((m) => status === 'all' || messageStatus(m) === status),
    query,
    (m) => `${m.customer_name} ${m.phone} ${m.text} ${m.source || ''}`,
  );
  const recent = gateway?.last_seen && now - smsMillis(gateway.last_seen) < 180000;
  return (
    <main className="shop-page messaging-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">CUSTOMER ENGAGEMENT</p>
          <h1>
            <MessageSquare size={28} /> SMS messages
          </h1>
          <p>Reach the right customers, follow up on dues and bring shoppers back.</p>
        </div>
        <div className="shop-actions">
          {owner && firebase && (
            <button className="shop-secondary" onClick={() => setEditingDefaults(true)}>
              Edit templates
            </button>
          )}
          <button aria-label="Refresh SMS status" onClick={() => void load()}>
            <RefreshCw size={16} />
            Refresh
          </button>
          <button className="shop-secondary" disabled={!firebase || !gateway?.enabled} onClick={() => openSms()}>
            <Send size={16} />
            New SMS
          </button>
          <button className="shop-primary" disabled={!firebase || !gateway?.enabled} onClick={() => setBulk(true)}>
            <Users size={17} />
            Bulk campaign
          </button>
        </div>
      </header>
      {editingDefaults && <SmsTemplateEditor onClose={() => setEditingDefaults(false)} />}
      {bulk && <BulkSms onClose={() => setBulk(false)} />}
      {error && (
        <p role="alert" className="campaign-notice">
          {error}
        </p>
      )}
      {!firebase ? (
        <Empty>
          SMS sending uses the hosted shop app and its connected Android phone. Open the hosted app to create a
          campaign.
        </Empty>
      ) : (
        <>
          <div className="shop-stats">
            <Stat label="Messages in recent history" value={messages.length} />
            <Stat label="Waiting to send" value={messages.filter((m) => messageStatus(m) === 'queued').length} />
            <Stat
              label="Sent / delivered"
              value={messages.filter((m) => ['sent', 'delivered'].includes(m.status)).length}
            />
            <Stat
              label="Need attention"
              value={messages.filter((m) => ['failed', 'expired', 'uncertain'].includes(messageStatus(m))).length}
            />
          </div>
          <div className="messaging-top-grid">
            <section className="messaging-hero">
              <div className="messaging-icon">
                <Users size={24} />
              </div>
              <p className="shop-eyebrow">RECONNECT WITH YOUR CUSTOMERS</p>
              <h2>One message. The right audience.</h2>
              <p>
                Find customers whose last purchase was over a month ago, choose a custom date range, or follow up on
                outstanding balances.
              </p>
              <button className="shop-primary" disabled={!gateway?.enabled} onClick={() => setBulk(true)}>
                Create a bulk campaign
              </button>
              <div className="messaging-tags">
                <span>Purchase history</span>
                <span>Custom dates</span>
                <span>Credit reminders</span>
              </div>
            </section>
            <section className="shop-card gateway-card">
              <div className="gateway-heading">
                <Smartphone size={22} />
                <h2>Sending phone</h2>
                <span className={`shop-badge ${recent && gateway?.enabled ? '' : 'warning'}`}>
                  {gateway?.enabled ? (recent ? 'Connected' : 'Waiting for phone') : 'Not connected'}
                </span>
              </div>
              <strong>{gateway?.label || 'Android SMS gateway'}</strong>
              <p>Last phone check: {smsTime(gateway?.last_seen)}</p>
              {gateway?.health && <p>{gateway.health}</p>}
              <p className="campaign-limit">50 messages per day | Queue expires in 24 hours</p>
              <details>
                <summary>Connection & phone settings</summary>
                <p>
                  Install the latest APK and sign in as the owner on the sending phone. Choose "Use this phone" and keep
                  the SMS SIM selected in Android settings.
                </p>
                {owner && (
                  <div className="shop-actions">
                    {local ? (
                      <button
                        className="shop-primary"
                        disabled={busy}
                        onClick={() =>
                          void act(() => api.put('/sms/gateway', { enabled: true, label: 'Shop Android phone' }))
                        }
                      >
                        {gateway?.enabled && gateway.device_id !== local.device_id
                          ? 'Replace with this phone'
                          : 'Use this phone / reconnect'}
                      </button>
                    ) : (
                      <p>Connect from the latest Android app on the sending phone.</p>
                    )}
                    {gateway?.enabled && (
                      <button
                        disabled={busy}
                        onClick={() => void act(() => api.put('/sms/gateway', { enabled: false }))}
                      >
                        Disable gateway
                      </button>
                    )}
                    {local && (
                      <button
                        onClick={() => {
                          (window as any).ShopSuiteAndroid?.openSmsBatterySettings?.();
                        }}
                      >
                        Phone battery settings
                      </button>
                    )}
                  </div>
                )}
              </details>
              {local?.error && (
                <p role="status" className="text-red-700">
                  {local.error}
                </p>
              )}
            </section>
          </div>
          <section className="shop-card">
            <div className="shop-toolbar">
              <div>
                <h2>Message activity</h2>
                <small>Latest 100 messages | {visible.length} shown</small>
              </div>
              <div className="shop-actions">
                <input
                  aria-label="Search messages"
                  placeholder="Search customer, number or text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <select aria-label="Filter SMS status" value={status} onChange={(e) => setStatus(e.target.value)}>
                  {['all', 'queued', 'sending', 'sent', 'delivered', 'failed', 'cancelled', 'expired', 'uncertain'].map(
                    (s) => (
                      <option value={s} key={s}>
                        {s === 'all'
                          ? 'All statuses'
                          : s === 'uncertain'
                            ? 'Outcome uncertain'
                            : s.charAt(0).toUpperCase() + s.slice(1)}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </div>
            <div className="shop-table-wrap">
              <table className="shop-table sms-activity-table">
                <thead>
                  <tr>
                    <th>Customer / number</th>
                    <th>Message</th>
                    <th>Status</th>
                    <th>Queued / staff</th>
                    <th>Result</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((m) => {
                    const state = messageStatus(m);
                    return (
                      <tr key={m.id}>
                        <td>
                          <strong>{m.customer_name || 'Manual number'}</strong>
                          <small>{m.phone}</small>
                        </td>
                        <td>
                          <details>
                            <summary>
                              {m.text?.slice(0, 90)}
                              {m.text?.length > 90 ? '...' : ''}
                            </summary>
                            <p className="whitespace-pre-wrap">{m.text}</p>
                          </details>
                          <small>{m.source}</small>
                        </td>
                        <td>
                          <span
                            className={`shop-badge ${['failed', 'expired', 'uncertain'].includes(state) ? 'warning' : ''}`}
                          >
                            {state === 'uncertain' ? 'Outcome uncertain' : state}
                          </span>
                        </td>
                        <td>
                          {smsTime(m.created_at)}
                          <small>{m.created_by_name}</small>
                        </td>
                        <td>
                          {m.error || '-'}
                          {state === 'uncertain' && (
                            <small>
                              Check the phone before creating another SMS. This attempt will not be resent
                              automatically.
                            </small>
                          )}
                          {m.status === 'sent' && <small>Carrier accepted; delivery report not yet received.</small>}
                        </td>
                        <td>
                          {m.status === 'queued' && (
                            <button
                              disabled={busy}
                              onClick={() => void act(() => api.post(`/sms/messages/${m.id}/cancel`))}
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {!visible.length && (
              <Empty>
                {loading
                  ? 'Loading messages...'
                  : messages.length
                    ? 'No messages match your filters.'
                    : 'Your messages will appear here. Start with a new SMS or a bulk campaign.'}
              </Empty>
            )}
          </section>
        </>
      )}
    </main>
  );
}
