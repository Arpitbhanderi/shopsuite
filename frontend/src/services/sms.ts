import { formatDateTime } from '../utils';
import type { SmsTemplateId, SmsFields } from './messageTemplates';
export interface SmsDraft {
  phone?: string;
  customer_id?: string;
  customer_name?: string;
  text?: string;
  source?: string;
  template?: SmsTemplateId;
  fields?: SmsFields;
  pdf_url?: string;
}
export function openSms(draft: SmsDraft = {}) {
  window.dispatchEvent(new CustomEvent('shopsuite-compose-sms', { detail: draft }));
}
export function smsTime(value: any) {
  const date = value?.toDate?.() || (value?.seconds ? new Date(value.seconds * 1000) : value ? new Date(value) : null);
  return date && !Number.isNaN(date.getTime()) ? formatDateTime(date) : '—';
}
export function smsMillis(value: any) {
  return value?.toMillis?.() || (value?.seconds ? value.seconds * 1000 : value ? new Date(value).getTime() : 0);
}
