import { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import { useAccess } from '../services/access';
import {
  smsTemplates,
  defaultTemplateBody,
  templateBodyProblem,
  previewTemplateBody,
  setTemplateDefaults,
  smsEncoding,
  type SmsTemplateId,
  type SavedSmsTemplate,
} from '../services/messageTemplates';
import { Field, Modal, errorText } from './ShopUI';

const example = {
  invoice: 'INV-2026-001',
  date: '26 Oct 2026',
  total: '12000',
  paid: '1500',
  balance: '10500',
  due: '04 Nov 2026',
  product: 'Smart television',
  installment: '1 of 8',
  amount: '1500',
  count: '8',
  job: 'REP-0001',
  status: 'Ready',
  message: 'Your order is ready for collection.',
  terms: 'Offer subject to availability.',
};
export default function SmsTemplateEditor({ onClose }: { onClose: () => void }) {
  const { staff } = useAccess();
  const text = useRef<HTMLTextAreaElement>(null);
  const [records, setRecords] = useState<SavedSmsTemplate[]>([]),
    [drafts, setDrafts] = useState<Partial<Record<SmsTemplateId, string>>>({}),
    [selected, setSelected] = useState<SmsTemplateId>('invoice');
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [withPdf, setWithPdf] = useState(false);
  async function load() {
    setLoading(true);
    setError('');
    try {
      const r = await api.get<SavedSmsTemplate[]>('/sms/templates');
      setRecords(r.data);
      setTemplateDefaults(r.data);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  if (staff?.role !== 'owner') return null;
  const template = smsTemplates.find((t) => t.id === selected)!,
    saved = records.find((t) => t.id === selected),
    body = drafts[selected] ?? saved?.body ?? defaultTemplateBody(selected);
  const problem = templateBodyProblem(selected, body),
    preview = previewTemplateBody(
      selected,
      body,
      example,
      'Alex',
      withPdf ? 'https://your-firebase-project.web.app/document.html#' + 'a'.repeat(64) : '',
    ),
    stats = smsEncoding(preview);
  const changed = body !== (saved?.body ?? defaultTemplateBody(selected));
  function edit(value: string) {
    setDrafts((prev) => ({ ...prev, [selected]: value }));
    setNotice('');
  }
  function insert(key: string) {
    const field = text.current,
      start = field?.selectionStart ?? body.length,
      end = field?.selectionEnd ?? start,
      token = '{{' + key + '}}';
    edit(body.slice(0, start) + token + body.slice(end));
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + token.length, start + token.length);
    });
  }
  async function save(reset = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = reset
        ? await api.delete<SavedSmsTemplate>(`/sms/templates/${selected}`, {
            data: { expected_version: saved?.version || 0 },
          })
        : await api.put<SavedSmsTemplate>(`/sms/templates/${selected}`, {
            body,
            expected_version: saved?.version || 0,
          });
      const next = records.filter((t) => t.id !== selected).concat(r.data);
      setRecords(next);
      setTemplateDefaults(next);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[selected];
        return next;
      });
      setNotice(reset ? 'Original wording restored and saved.' : 'Default template saved for all shop devices.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Edit default SMS templates"
      wide
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p className="mb-4 text-sm text-slate-600">
        Saved wording is used for new messages on every shop device. Placeholders fill in customer names, amounts and
        dates. Queued and sent messages keep their original text.
      </p>
      {loading ? (
        <p>Loading saved templates...</p>
      ) : (
        <div className="sms-compose-grid">
          <div>
            <Field label="Default template">
              <select
                disabled={busy}
                value={selected}
                onChange={(e) => {
                  setSelected(e.target.value as SmsTemplateId);
                  setNotice('');
                  setError('');
                }}
              >
                {smsTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                    {drafts[t.id] !== undefined ? ' *' : ''}
                  </option>
                ))}
              </select>
            </Field>
            <p className="text-sm my-3">
              {saved?.body ? 'Using your saved wording.' : 'Using the original wording.'}
              {changed ? ' Unsaved changes.' : ''}
            </p>
            <Field
              label="Default wording"
              hint="Keep the required placeholders. Optional lines disappear when that detail is unavailable."
            >
              <textarea
                ref={text}
                aria-label="Default wording"
                rows={15}
                maxLength={900}
                disabled={busy}
                value={body}
                onChange={(e) => edit(e.target.value)}
              />
            </Field>
            <p className="text-sm mt-3 mb-2">Insert a placeholder:</p>
            <div className="shop-actions">
              <button disabled={busy} onClick={() => insert('customer_name')}>
                {'{{customer_name}} *'}
              </button>
              {template.fields.map((field) => (
                <button key={field.key} disabled={busy} onClick={() => insert(field.key)}>
                  {'{{' + field.key + '}}' + (field.required ? ' *' : '')}
                </button>
              ))}
              <button disabled={busy} onClick={() => insert('pdf_link')}>
                {'{{pdf_link}}'}
              </button>
            </div>
            <p className="text-sm mt-3 text-slate-500">
              * Required. A PDF link is included automatically when sending a PDF, even if its placeholder is omitted.
            </p>
          </div>
          <aside className="sms-preview-panel">
            <h3>Sample message preview</h3>
            <p className="sms-preview-note">Example details only - this preview sends no SMS.</p>
            <label className="shop-checkbox mb-3">
              <input type="checkbox" checked={withPdf} onChange={(e) => setWithPdf(e.target.checked)} />
              Preview with a PDF link
            </label>
            <div className="sms-message-bubble">{preview}</div>
            <p className="text-sm mt-3">
              {preview.length}/480 characters - {stats.parts} SMS parts ({stats.encoding})
            </p>
          </aside>
        </div>
      )}
      {problem && !loading && (
        <p role="alert" className="text-red-700 mt-3">
          {problem}
        </p>
      )}
      {preview.length > 480 && !loading && (
        <p role="alert" className="text-red-700 mt-3">
          This example exceeds 480 characters. Shorten the wording before saving.
        </p>
      )}
      {error && (
        <p role="alert" className="text-red-700 mt-3">
          {error}{' '}
          <button className="shop-secondary" disabled={busy} onClick={() => void load()}>
            Reload saved versions
          </button>
        </p>
      )}
      {notice && (
        <p role="status" className="mt-3">
          {notice}
        </p>
      )}
      <footer className="shop-modal-footer sms-template-footer">
        <button className="shop-secondary" disabled={busy} onClick={onClose}>
          Close
        </button>
        <button className="shop-secondary" disabled={loading || busy} onClick={() => void save(true)}>
          Restore original and save
        </button>
        <button
          className="shop-primary"
          disabled={loading || busy || !!problem || preview.length > 480 || !changed}
          onClick={() => void save()}
        >
          {busy ? 'Saving...' : 'Save default template'}
        </button>
      </footer>
    </Modal>
  );
}
