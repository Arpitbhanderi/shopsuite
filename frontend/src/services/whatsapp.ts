import type { SmsDraft } from './sms';
import { prepareSms, smsToast } from './sendSms';
import { phoneKey } from './customerSegments';
import { customerAPI } from './api';
import { renderSmsTemplate } from './messageTemplates';

/** wa.me link for a mobile number (Indian 10-digit numbers get +91) and message. */
export function whatsappUrl(phone: string, text: string) {
  const number = phoneKey(phone).replace(/^\+/, '');
  if (!number) throw new Error('Add a valid mobile number to this customer before sending on WhatsApp.');
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

/** Opens WhatsApp with the message ready to send; staff press Send in WhatsApp. */
export function openWhatsAppUrl(url: string, text = '') {
  // The Android app hands https links to the WhatsApp app; the desktop app opens
  // them with the system. Navigating avoids pop-up blocking after async work.
  if ((window as any).ShopSuiteAndroid) {
    window.location.href = url;
    return;
  }
  const opened = window.open(url, '_blank', 'noopener');
  if (!opened && !(window as any).ShopSuiteDesktop) {
    void navigator.clipboard?.writeText(text).catch(() => {});
    smsToast('The browser blocked WhatsApp. The message was copied; allow pop-ups for this site and try again.', true);
  }
}

/** Same wording as SMS. The shop-computer mode has no saved SMS templates, so the built-in ones are used there. */
export async function prepareMessage(value: SmsDraft): Promise<SmsDraft> {
  try {
    return await prepareSms(value);
  } catch (error: any) {
    if (!error.response || error.response.status !== 404) throw error;
  }
  const customer =
    value.customer_id && !value.phone
      ? (await customerAPI.getAll()).data.find((c) => c.id === value.customer_id)
      : null;
  const draft = {
    ...value,
    phone: value.phone || customer?.mobile,
    customer_name: value.customer_name || customer?.name,
  };
  if (draft.template && draft.template !== 'custom')
    draft.text = renderSmsTemplate(draft.template, draft.fields, draft.customer_name, draft.pdf_url);
  if (!draft.phone) throw new Error('Add a mobile number to this customer before sending on WhatsApp.');
  if (!draft.text?.trim()) throw new Error('There is no message to send.');
  return draft;
}

export async function sendWhatsApp(value: SmsDraft) {
  try {
    const draft = await prepareMessage(value);
    openWhatsAppUrl(whatsappUrl(String(draft.phone), String(draft.text)), String(draft.text));
  } catch (error: any) {
    smsToast(error.response?.data?.error || error.message || 'Could not open WhatsApp.', true);
  }
}
