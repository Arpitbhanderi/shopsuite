import api, { customerAPI } from './api';
import type { SmsDraft } from './sms';
import { renderSmsTemplate, setTemplateDefaults, templateProblem, type SavedSmsTemplate } from './messageTemplates';

export function smsToast(text: string, error = false, busy = false) {
  window.dispatchEvent(new CustomEvent('shopsuite-sms-toast', { detail: { text, error, busy } }));
}

const pending = new Set<string>();
export interface SmsDocument {
  kind: 'invoices' | 'estimates' | 'payments';
  id: string;
  number: string;
  message: SmsDraft;
  channel?: 'sms' | 'whatsapp';
}
export function sendDocumentSms(document: SmsDocument) {
  window.dispatchEvent(new CustomEvent('shopsuite-share-document', { detail: document }));
}
export async function prepareSms(value: SmsDraft): Promise<SmsDraft> {
  const [templates, customers] = await Promise.all([
    api.get<SavedSmsTemplate[]>('/sms/templates'),
    value.customer_id && !value.phone ? customerAPI.getAll() : Promise.resolve({ data: [] }),
  ]);
  setTemplateDefaults(templates.data);
  const customer = customers.data.find((c) => c.id === value.customer_id);
  const draft = {
    ...value,
    phone: value.phone || customer?.mobile,
    customer_name: value.customer_name || customer?.name,
  };
  if (draft.template && draft.template !== 'custom') {
    const problem = templateProblem(draft.template, draft.fields || {});
    if (problem) throw new Error(problem);
    draft.text = renderSmsTemplate(draft.template, draft.fields, draft.customer_name, draft.pdf_url);
  }
  if (!draft.phone) throw new Error('Add a mobile number to this customer before sending an SMS.');
  if (!draft.text?.trim()) throw new Error('Write a message using New SMS first.');
  if (draft.text.length > 480) throw new Error('The message exceeds 480 characters. Shorten the default template.');
  return draft;
}

export async function sendCustomerSms(value: SmsDraft) {
  const key = JSON.stringify(value);
  if (pending.has(key)) return;
  pending.add(key);
  smsToast('Sending SMS…', false, true);
  try {
    await api.post('/sms/messages', await prepareSms(value));
    smsToast('SMS queued for sending.');
    window.dispatchEvent(new Event('shopsuite-sms-updated'));
  } catch (error: any) {
    smsToast(error.response?.data?.error || error.message || 'Could not send SMS. Try again.', true);
  } finally {
    pending.delete(key);
  }
}
