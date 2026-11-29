const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const money = (value: number) => '₹' + Number(value || 0).toLocaleString('en-IN', {minimumFractionDigits:2, maximumFractionDigits:2});
function date(value: any) {
  if (!value) return 'Not recorded';
  const d = new Date(value._seconds ? value._seconds * 1000 : value);
  return Number.isNaN(d.getTime()) ? 'Not recorded' : d.toLocaleDateString('en-IN', {timeZone:'Asia/Kolkata'});
}

export function receiptNumber(id: string) { return 'EMI-' + id.toUpperCase(); }

export function receiptSnapshot(payment: any, plan: any, customer: any, payments: any[], business: any) {
  const remaining = payments.filter(p => p.id !== payment.id && p.status !== 'Done').sort((a,b) => a.payment_number-b.payment_number);
  return {
    number: receiptNumber(payment.id), customer: customer?.name || plan.customer_name,
    mobile: customer?.mobile || '', product: plan.product_name, installment: payment.payment_number,
    count: plan.total_emis, amount: payment.amount, received: payment.received_at || null,
    due: payment.payment_date, mode: payment.mode || 'Not recorded', reference: payment.reference_id || '',
    balance: remaining.reduce((sum,p) => sum + Number(p.amount || 0),0),
    next: remaining[0]?.payment_date || null, business,
  };
}

export function renderReceipt(receipt: any, paper = 'A5', historical = false) {
  const field = (label: string, value: unknown) => `<div class="field"><span>${escape(label)}</span><strong>${escape(value)}</strong></div>`;
  const b = receipt.business;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(receipt.number)}</title><style>
  @page{size:${paper === 'A4' ? 'A4' : 'A5'} portrait;margin:10mm}*{box-sizing:border-box}body{margin:0;font:14px Arial,sans-serif;color:#172033;background:#eef1f5}.page{background:white;max-width:650px;margin:16px auto;padding:26px;border:1px solid #d5dae1}header{text-align:center;border-bottom:2px solid #172033;padding-bottom:16px}h1{font-size:25px;margin:0 0 8px}h2{font-size:19px;text-align:center;margin:22px 0}.address{font-size:12px;line-height:1.6;overflow-wrap:anywhere}.field{display:flex;justify-content:space-between;gap:20px;padding:9px 0;border-bottom:1px solid #e7e9ee;break-inside:avoid}.field span{color:#555;flex-shrink:0}.field strong{text-align:right;overflow-wrap:anywhere;min-width:0}.amount{font-size:20px;padding:17px 0}footer{margin-top:22px;font-size:11px;color:#555;line-height:1.6}@media print{body{background:white}.page{margin:0;padding:0;border:0;max-width:none}}
  </style></head><body><main class="page"><header><h1>${escape(b.name)}</h1><div class="address">${escape(b.address_en || b.address)}<br>${escape(b.phone)}${b.gstin ? '<br>GSTIN: '+escape(b.gstin) : ''}</div></header><h2>EMI payment receipt</h2>
  ${field('Receipt number',receipt.number)}${field('Payment received',date(receipt.received))}${field('Customer',receipt.customer)}${receipt.mobile ? field('Mobile',receipt.mobile) : ''}${field('Product',receipt.product)}${field('Installment',`${receipt.installment} of ${receipt.count}`)}${field('Scheduled due date',date(receipt.due))}<div class="amount">${field('Amount received',money(receipt.amount))}</div>${field('Payment mode',receipt.mode)}${receipt.reference ? field('Transaction reference',receipt.reference) : ''}${field(historical ? 'Current remaining balance' : 'Balance after payment',money(receipt.balance))}${field(historical ? 'Current next due date' : 'Next due date',receipt.next ? date(receipt.next) : 'All installments paid')}
  <footer>Thank you for your payment. Please retain this receipt.${historical ? '<br>Older payment: balance and next due date reflect the current schedule.' : ''}<br>This receipt acknowledges an installment payment against the original sale.</footer></main><script>window.printReady=true;parent.postMessage({type:'shopsuite-print-ready'},parent.location.origin);</script></body></html>`;
}
