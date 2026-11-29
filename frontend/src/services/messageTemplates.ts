import {
  renderSmsTemplate as renderOriginal,
  type SmsTemplateId,
  type SmsFields,
} from '../../../backend/src/smsTemplates';
export {
  smsTemplates,
  templateProblem,
  smsDate,
  attachPdfLink,
  smsEncoding,
  defaultTemplateBody,
  templateBodyProblem,
} from '../../../backend/src/smsTemplates';
export type { SmsTemplateId, SmsFields } from '../../../backend/src/smsTemplates';
export interface SavedSmsTemplate {
  id: SmsTemplateId;
  body: string | null;
  version: number;
}
let defaults: SavedSmsTemplate[] = [];
export function setTemplateDefaults(records: SavedSmsTemplate[]) {
  defaults = records;
}
export function previewTemplateBody(id: SmsTemplateId, body: string, fields: SmsFields, name: string, pdfUrl = '') {
  return renderOriginal(id, fields, name, pdfUrl, body);
}
export function renderSmsTemplate(id: SmsTemplateId, fields: SmsFields = {}, name = '', pdfUrl = '') {
  return renderOriginal(id, fields, name, pdfUrl, defaults.find((template) => template.id === id)?.body || undefined);
}
