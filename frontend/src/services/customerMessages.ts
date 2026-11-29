import type { SmsDraft } from './sms';
import { renderSmsTemplate, smsDate, type SmsTemplateId, type SmsFields } from './messageTemplates';
function prepared(template: SmsTemplateId, fields: SmsFields, recipient: SmsDraft, source: string): SmsDraft {
  return { ...recipient, source, template, fields, text: renderSmsTemplate(template, fields, recipient.customer_name) };
}
export function documentMessage(record: any, customers: any[] = [], kind = 'invoices'): SmsDraft {
  const customer = customers.find((c) => c.id === record.customer_id);
  const recipient = {
    customer_id: record.customer_id,
    customer_name: record.customer_name || customer?.name,
    phone: record.customer_mobile || customer?.mobile,
  };
  const fields = {
    invoice: String(record.number || ''),
    date: smsDate(record.issue_date),
    total: String(record.total ?? ''),
    paid: String(record.paid_amount ?? 0),
    balance: String(record.remaining_amount ?? 0),
    due: smsDate(kind === 'estimates' ? record.valid_until : record.due_date),
  };
  return prepared(
    kind === 'estimates' ? 'quotation' : 'invoice',
    fields,
    recipient,
    `${kind === 'estimates' ? 'Quotation' : 'Invoice'} ${record.number}`,
  );
}
export function installmentMessage(emi: any, payments: any[], payment?: any, customer?: any): SmsDraft {
  const list = payments.filter((p) => p.emi_id === emi.id),
    pending = list.filter((p) => p.status === 'Remaining').sort((a, b) => a.payment_number - b.payment_number);
  const balance = pending.reduce((n, p) => n + Number(p.amount || 0), 0);
  const fields: SmsFields = {
    product: String(emi.product_name || ''),
    count: String(emi.total_emis || ''),
    amount: String(payment?.amount ?? emi.emi_amount ?? ''),
    date: smsDate(emi.emi_start_date),
    balance: String(balance),
    due: smsDate(payment?.status === 'Remaining' ? payment.payment_date : pending[0]?.payment_date),
  };
  if (payment) {
    fields.installment = `${payment.payment_number} of ${emi.total_emis}`;
    fields.paid = String(payment.amount);
  }
  const sorted = list.slice().sort((a, b) => a.payment_number - b.payment_number);
  const final = sorted[sorted.length - 1];
  if (!payment && final && Number(final.amount) !== Number(emi.emi_amount)) fields.final = String(final.amount);
  return prepared(
    payment ? (payment.status === 'Done' ? 'emiReceipt' : 'emiReminder') : 'emiPlan',
    fields,
    { customer_id: emi.customer_id, customer_name: customer?.name || emi.customer_name, phone: customer?.mobile },
    payment
      ? `EMI ${payment.payment_number} ${payment.status === 'Done' ? 'receipt' : 'reminder'}`
      : 'Installment plan',
  );
}
export function accountMessage(account: any): SmsDraft {
  return prepared(
    'balance',
    { balance: String(account.balance ?? 0) },
    { customer_id: account.id, customer_name: account.name, phone: account.mobile },
    'Credit account balance',
  );
}
export function repairMessage(job: any): SmsDraft {
  return prepared(
    'repair',
    {
      job: String(job.number || ''),
      product: String(job.device || ''),
      status: String(job.status || ''),
      due: ['Ready', 'Delivered', 'Cancelled'].includes(job.status) ? '' : smsDate(job.promised_date),
    },
    { customer_name: job.customer_name, phone: job.mobile },
    `Repair ${job.number}`,
  );
}
export function paymentMessage(invoice: any, payment: any, customers: any[] = []): SmsDraft {
  return prepared(
    'payment',
    {
      invoice: String(invoice.number),
      paid: String(payment.amount),
      date: smsDate(payment.payment_date),
      mode: payment.mode || '',
    },
    { ...documentMessage(invoice, customers) },
    `Payment for ${invoice.number}`,
  );
}
export function reminderMessage(record: any): SmsDraft {
  return prepared(
    record.kind === 'Invoice' ? 'invoiceReminder' : 'emiReminder',
    {
      invoice: record.reference || '',
      product: record.product_name || '',
      installment: record.installment || record.reference || '',
      balance: String(record.amount),
      amount: String(record.amount),
      due: smsDate(record.due_date),
    },
    { phone: record.mobile, customer_name: record.customer_name },
    record.reference,
  );
}
export async function savedDocumentMessage(kind: string, id: string): Promise<SmsDraft> {
  const { customerAPI, documentAPI, paymentAPI, emiAPI } = await import('./api');
  if (kind === 'payments') {
    const [p, e, c] = await Promise.all([paymentAPI.getAll(), emiAPI.getAll(), customerAPI.getAll()]);
    const payment = p.data.find((p) => p.id === id),
      emi = e.data.find((e) => e.id === payment?.emi_id);
    return payment && emi
      ? installmentMessage(
          emi,
          p.data,
          payment,
          c.data.find((c) => c.id === emi.customer_id),
        )
      : {};
  }
  const [d, c] = await Promise.all([
    kind === 'estimates' ? documentAPI.getEstimates() : documentAPI.getInvoices(),
    customerAPI.getAll(),
  ]);
  const record = d.data.find((d) => d.id === id);
  return record ? documentMessage(record, c.data, kind) : {};
}
