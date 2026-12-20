import { renderSmsTemplate,smsDate } from '../smsTemplates.js';
import { releaseSerials } from '../serials.js';
import { supplierAccounts, supplierAccount } from './supplierAccounts.js';
import { normalizeLines, totals } from './documents.js';
import { Router } from 'express';
import { randomUUID as uuid } from 'crypto';
import { addDoc, getAllDocs, getDocById, getBatch, collections } from '../db/localdb.js';
import { nextDocumentNumber } from './shop.js';

const router = Router();
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const money = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const modes = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Mandate'];
const positive = (v: unknown) => Number.isFinite(Number(v)) && Number(v) > 0;
const validDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(new Date(v).getTime()) && new Date(v).toISOString().slice(0,10) === v;
const day = (v: any) => v ? String(v).slice(0,10) : '';

router.get('/expenses', async (_req,res) => res.json(await getAllDocs('expenses')));
router.post('/expenses', async (req,res) => {
  const b=req.body;
  if(!String(b.description || '').trim() || !positive(b.amount) || !modes.includes(b.mode) || !validDate(b.date)) return res.status(400).json({error:'Enter an expense description, positive amount, payment mode and date'});
  const record={id:uuid(),description:String(b.description).trim(),category:String(b.category || 'Other'),amount:money(Number(b.amount)),mode:b.mode,date:b.date,created_at:new Date()};
  await addDoc('expenses',record);res.status(201).json(record);
});
router.get('/reconciliation', async (req,res) => {
  const date=String(req.query.date || today());
  if(!validDate(date)) return res.status(400).json({error:'Choose a valid date'});
  const [receipts,emis,expenses,supplierPayments,returns,closings] = await Promise.all(['invoice_payments','payments','expenses','supplier_payments','sales_returns','cash_closings'].map(n=>getAllDocs<any>(n)));
  const summary=modes.map(mode=>{
    const incoming=receipts.filter(p=>p.mode===mode && day(p.payment_date)===date).reduce((n,p)=>n+Number(p.amount),0)+emis.filter(p=>p.status==='Done' && !p.invoice_id && p.mode===mode && day(p.received_at)===date).reduce((n,p)=>n+Number(p.amount),0)+emis.filter(p=>p.late_fee_status==='paid' && p.late_fee_mode===mode && day(p.late_fee_paid_at)===date).reduce((n,p)=>n+Number(p.late_fee||0),0);
    const outgoing=expenses.filter(p=>p.mode===mode && p.date===date).reduce((n,p)=>n+Number(p.amount),0)+supplierPayments.filter(p=>!p.voided_at && p.mode===mode && p.date===date).reduce((n,p)=>n+Number(p.amount),0)+returns.filter(p=>p.mode===mode && p.date===date).reduce((n,p)=>n+Number(p.refund_amount || 0),0);
    const closing=closings.find(c=>c.date===date&&c.mode===mode);
    const expected=money(Number(closing?.opening || 0)+incoming-outgoing);
    return {mode,incoming:money(incoming),outgoing:money(outgoing),opening:closing?.opening || 0,expected,actual:closing?.actual ?? null,difference:closing ? money(closing.actual-expected) : null,notes:closing?.notes || ''};
  });
  res.json({date,summary,unclassified_installments:emis.filter(p=>p.status==='Done'&&!p.received_at).length});
});
router.post('/reconciliation', async (req,res)=>{
  const b=req.body;
  if(!validDate(b.date)||!modes.includes(b.mode)||b.actual===''||b.opening===''||!Number.isFinite(Number(b.opening))||!Number.isFinite(Number(b.actual))||Number(b.opening)<0||Number(b.actual)<0) return res.status(400).json({error:'Enter valid opening and closing amounts, mode and date'});
  const closing={id:`${b.date}-${b.mode.replace(/ /g,'-')}`,date:b.date,mode:b.mode,opening:money(Number(b.opening)),actual:money(Number(b.actual)),notes:String(b.notes||''),updated_at:new Date()};
  await addDoc('cash_closings',closing);res.status(201).json(closing);
});
router.get('/suppliers', async (_req,res)=>{
  const [purchases,payments]=await Promise.all([supplierAccounts(),getAllDocs<any>('supplier_payments')]);
  const keys=[...new Set(purchases.map(p=>String(p.supplier).trim().toLowerCase()))];
  res.json(keys.map(key=>{const bills=purchases.filter(p=>String(p.supplier).trim().toLowerCase()===key);const receipts=payments.filter(p=>!p.voided_at&&bills.some(b=>b.id===p.purchase_id));const total=money(bills.reduce((n,b)=>n+Number(b.total),0));const paid=money(receipts.reduce((n,p)=>n+Number(p.amount),0));return {key,name:bills[0].supplier,total,paid,balance:money(total-paid),purchases:bills.map(b=>({...b,paid:money(receipts.filter(p=>p.purchase_id===b.id).reduce((n,p)=>n+Number(p.amount),0)),balance:money(b.total-receipts.filter(p=>p.purchase_id===b.id).reduce((n,p)=>n+Number(p.amount),0))})),payments:receipts};}));
});
router.post('/supplier-payments', async(req,res)=>{
  const b=req.body;const purchase:any=await supplierAccount(String(b.purchase_id));
  if(!purchase) return res.status(404).json({error:'Supplier bill or old pending balance not found'});
  if(b.supplier && String(b.supplier).trim().toLowerCase() !== String(purchase.supplier).trim().toLowerCase()) return res.status(400).json({error:'Choose a balance belonging to the selected supplier'});
  const paid=(await getAllDocs<any>('supplier_payments')).filter(p=>!p.voided_at&&p.purchase_id===purchase.id).reduce((n,p)=>n+Number(p.amount),0);
  if(!positive(b.amount)||money(Number(b.amount))>money(purchase.total-paid)||!modes.includes(b.mode)||!validDate(b.date)) return res.status(400).json({error:'Payment must be positive and no more than the supplier bill balance; choose mode and date'});
  const receipt={id:uuid(),purchase_id:purchase.id,supplier:purchase.supplier,amount:money(Number(b.amount)),mode:b.mode,date:b.date,reference:String(b.reference||''),created_at:new Date()};await addDoc('supplier_payments',receipt);res.status(201).json(receipt);
});

// One payment to a supplier (e.g. the weekly payment) spread over their unpaid
// bills and challans, oldest first, the same way khata payments are applied.
router.post('/supplier-payments/allocate', async (req, res) => {
  const b = req.body, supplier = String(b.supplier || '').trim(), key = supplier.toLowerCase();
  if (!supplier || !positive(b.amount) || !modes.includes(b.mode) || !validDate(b.date)) return res.status(400).json({ error: 'Choose the supplier, a positive amount, payment mode and date' });
  const [bills, payments] = await Promise.all([supplierAccounts(), getAllDocs<any>('supplier_payments')]);
  const paidOn = (id: string) => payments.filter((p) => !p.voided_at && p.purchase_id === id).reduce((n, p) => n + Number(p.amount), 0);
  const open = bills
    .filter((bill) => String(bill.supplier).trim().toLowerCase() === key)
    .map((bill) => ({ bill, balance: money(Number(bill.total) - paidOn(bill.id)) }))
    .filter((entry) => entry.balance > 0)
    .sort((x, y) => String(x.bill.date || '').localeCompare(String(y.bill.date || '')) || String(x.bill.created_at || '').localeCompare(String(y.bill.created_at || '')));
  const owed = money(open.reduce((n, entry) => n + entry.balance, 0));
  let left = money(Number(b.amount));
  if (!open.length) return res.status(400).json({ error: `Nothing is owed to ${supplier}. Record the bill or challan first.` });
  if (left > owed) return res.status(400).json({ error: `The payment is more than the ₹${owed} owed to ${open[0].bill.supplier}.` });
  const batch = getBatch(), receipts: any[] = [];
  for (const entry of open) {
    if (left <= 0) break;
    const amount = money(Math.min(left, entry.balance));
    left = money(left - amount);
    const receipt = { id: uuid(), purchase_id: entry.bill.id, supplier: entry.bill.supplier, amount, mode: b.mode, date: b.date, reference: String(b.reference || ''), notes: String(b.notes || ''), created_at: new Date() };
    batch.set(collections.supplierPayments().doc(receipt.id), receipt);
    receipts.push({ ...receipt, bill_reference: entry.bill.reference || '' });
  }
  await batch.commit();
  res.status(201).json({ receipts, owed_before: owed, owed_after: money(owed - Number(b.amount)) });
});

router.get('/reminder-queue', async(_req,res)=>{
  const [invoices,emis,payments,customers,logs]=await Promise.all([getAllDocs<any>('invoices'),getAllDocs<any>('emis'),getAllDocs<any>('payments'),getAllDocs<any>('customers'),getAllDocs<any>('reminders')]);
  const items:any[]=[];
  for(const i of invoices.filter(i=>!i.deleted_at&&!i.returned_at&&!i.emi_id&&!i.installment_plan_id&&i.sale_type!=='bajaj'&&Number(i.remaining_amount)>0))items.push({key:`invoice:${i.id}`,kind:'Invoice',reference:i.number,customer_name:i.customer_name,mobile:i.customer_mobile||customers.find(c=>c.id===i.customer_id)?.mobile,amount:i.remaining_amount,due_date:i.due_date||'',target_id:i.id});
  // Razorpay charges these itself; a failed charge (pending/halted) or a paused plan still needs a reminder.
  const charging=(e:any)=>!!e.razorpay?.subscription_id&&['created','authenticated','active'].includes(e.razorpay?.status);
  for(const p of payments.filter(p=>p.status==='Remaining')){const e=emis.find(e=>e.id===p.emi_id);if(!e||charging(e))continue;const c=customers.find(c=>c.id===e.customer_id);const fee=p.late_fee_status==='due'&&!p.late_fee_autopay?.addon_id?Number(p.late_fee||0):0;items.push({key:`payment:${p.id}`,kind:'Installment',reference:`${e.product_name} · installment ${p.payment_number}`,customer_name:e.customer_name||c?.name,mobile:c?.mobile,amount:money(Number(p.amount)+fee),late_fee:fee,autopay_status:e.razorpay?.subscription_id?e.razorpay.status:'',due_date:day(p.payment_date),target_id:p.id,product_name:e.product_name,installment:`${p.payment_number} of ${e.total_emis}`});}
  res.json(items.sort((a,b)=>(a.due_date||'9999').localeCompare(b.due_date||'9999')).map(i=>({...i,message:renderSmsTemplate(i.kind==='Invoice'?'invoiceReminder':'emiReminder',{invoice:i.reference,installment:i.installment || i.reference,product:i.product_name || '',balance:String(i.amount),amount:String(i.amount),due:smsDate(i.due_date)},i.customer_name),last_contact:logs.filter(l=>l.key===i.key).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)))[0]||null})));
});
router.post('/reminder-log',async(req,res)=>{
  const b=req.body;if(!['invoice','payment'].includes(b.kind)||!['Called','Message sent','Follow up later'].includes(b.outcome)||!validDate(b.date))return res.status(400).json({error:'Choose a reminder outcome and date'});
  const target=await getDocById(b.kind==='invoice'?'invoices':'payments',String(b.target_id));if(!target)return res.status(404).json({error:'Reminder record not found'});
  const record={id:uuid(),key:`${b.kind}:${b.target_id}`,outcome:b.outcome,date:b.date,notes:String(b.notes||''),created_at:new Date()};await addDoc('reminders',record);res.status(201).json(record);
});

router.post('/invoices/:id/partial-return',async(req,res)=>{
  const invoice:any=await getDocById('invoices',req.params.id);const b=req.body;
  if(!invoice||invoice.deleted_at)return res.status(404).json({error:'Invoice not found'});
  if(invoice.emi_id||invoice.installment_plan_id||invoice.returned_at)return res.status(409).json({error:'This invoice cannot be returned here'});
  if(!String(b.reason||'').trim()||!validDate(b.date)||!modes.includes(b.mode)||!Array.isArray(b.lines)||!b.lines.length)return res.status(400).json({error:'Choose returned items, reason, refund mode and date'});
  const previous=(await getAllDocs<any>('sales_returns')).filter(r=>r.invoice_id===invoice.id);
  const quantities=new Map<number,number>();
  for(const l of b.lines){const index=Number(l.index);if(!Number.isInteger(index)||!invoice.lines[index]||!positive(l.quantity))return res.status(400).json({error:'Invalid returned item or quantity'});quantities.set(index,(quantities.get(index)||0)+Number(l.quantity));}
  const stock=new Map<string,number>();const returnedLines:any[]=[];let credit=0;let taxCredit=0;
  const lineTotal=invoice.lines.reduce((n:number,l:any)=>n+Number(l.line_total),0);
  for(const [index,quantity] of quantities){const line=invoice.lines[index];const already=previous.reduce((n,r)=>n+(r.lines||[]).filter((l:any)=>l.index===index).reduce((s:number,l:any)=>s+Number(l.quantity),0),0);if(quantity>Number(line.quantity)-already+0.000001)return res.status(400).json({error:`Return quantity exceeds remaining sold quantity for ${line.description}`});const amount=money(Number(line.line_total)*quantity/Number(line.quantity)*(lineTotal ? Number(invoice.total)/lineTotal : 0));credit+=amount;returnedLines.push({index,quantity,description:line.description,product_id:line.product_id||'',hsn_code:line.hsn_code || '',gst_rate:line.gst_rate || 0,tax_amount:money(Number(line.tax_amount || 0)*quantity/Number(line.quantity)),amount});if(line.product_id)stock.set(line.product_id,(stock.get(line.product_id)||0)+quantity);}
  const allReturned=invoice.lines.every((l:any,index:number)=>previous.reduce((n,r)=>n+(r.lines||[]).filter((x:any)=>x.index===index).reduce((s:number,x:any)=>s+Number(x.quantity),0),0)+(quantities.get(index)||0)>=Number(l.quantity)-0.000001);
  credit=allReturned ? money(Number(invoice.total)-Number(invoice.returned_total||0)) : Math.min(money(credit),money(Number(invoice.total)-Number(invoice.returned_total||0)));
  for(const [index,quantity] of quantities){const line=invoice.lines[index];taxCredit+=Number(line.tax_amount ?? Math.max(0,Number(line.line_total)-(Number(line.quantity)*Number(line.rate)-Number(line.discount||0))))*quantity/Number(line.quantity);}
  taxCredit=allReturned ? money(Number(invoice.tax_total||0)-Number(invoice.returned_tax||0)) : Math.min(money(taxCredit),money(Number(invoice.tax_total||0)-Number(invoice.returned_tax||0)));
  const returnedTotal=money(Number(invoice.returned_total||0)+credit);
  const refundable=money(Math.max(0,Number(invoice.paid_amount)-(Number(invoice.total)-returnedTotal)));
  const returnId=uuid();const batch=getBatch();let replacement:any=null;let applied=0;let extra=0;
  if(b.exchange){
    const lines=b.exchange.lines;if(!Array.isArray(lines)||!lines.length)return res.status(400).json({error:'Select replacement items'});
    const raw:any[]=[];for(const l of lines){const p:any=await getDocById('products',String(l.product_id));if(!p||p.deleted_at||!positive(l.quantity)||!Number.isFinite(Number(l.rate))||Number(l.rate)<0)return res.status(400).json({error:'Choose valid replacement items and prices'});const quantity=Number(l.quantity),rate=Number(l.rate);stock.set(p.id,(stock.get(p.id)||0)-quantity);raw.push({id:uuid(),product_id:p.id,description:p.name,quantity,rate,discount:0,gst_rate:l.gst_rate ?? p.gst_rate ?? 0,price_includes_gst:l.price_includes_gst ?? p.price_includes_gst ?? false,hsn_code:p.hsn_code||'',cost_price:p.cost_price||0});}
    const normalized=normalizeLines(raw);const summary=totals(normalized);
    const total=summary.total;applied=Math.min(refundable,total);extra=money(Number(b.exchange.amount_received||0));if(!Number.isFinite(extra)||extra<0||extra>money(total-applied))return res.status(400).json({error:'Additional amount received must not exceed replacement balance'});
    replacement={id:uuid(),number:await nextDocumentNumber('invoices'),customer_id:invoice.customer_id||'',customer_name:invoice.customer_name,customer_mobile:invoice.customer_mobile||'',customer_address:invoice.customer_address||'',issue_date:b.date,title:'Invoice',sale_type:total>applied+extra?'credit':'cash',status:'issued',lines:normalized,...summary,gst_type:invoice.gst_type || 'unspecified',customer_gstin:invoice.customer_gstin || '',discount:0,total,paid_amount:money(applied+extra),remaining_amount:money(total-applied-extra),payment_status:total===applied+extra?'paid':applied+extra>0?'partial':'pending',exchange_return_id:returnId,notes:`Exchange against ${invoice.number}`,created_at:new Date(),updated_at:new Date()};
    if(replacement.remaining_amount>0&&!replacement.customer_id)return res.status(400).json({error:'A walk-in exchange must be fully paid. Select a customer on the original sale to allow credit.'});
    batch.set(collections.invoices().doc(replacement.id),replacement);
    for(const [amount,mode] of [[applied,'Exchange credit'],[extra,b.mode]] as [number,string][]){if(amount>0){const id=uuid();batch.set(collections.invoicePayments().doc(id),{id,invoice_id:replacement.id,customer_id:replacement.customer_id,amount,mode,payment_date:b.date,notes:`Exchange ${invoice.number}`,created_at:new Date()});}}
  }
  for(const [id,change] of stock){const p:any=await getDocById('products',id);if(!p||Number(p.stock)+change<0)return res.status(400).json({error:'Replacement item has insufficient stock'});batch.update(collections.products().doc(id),{stock:Number(p.stock)+change,updated_at:new Date()});if(change){const movementId=uuid();batch.set(collections.stockMovements().doc(movementId),{id:movementId,product_id:id,product_name:p.name,quantity:change,reason:replacement?'Exchange':'Partial return',reference:invoice.number,date:b.date,created_at:new Date()});}}
  const paid=money(Number(invoice.paid_amount)-refundable);const remaining=money(Math.max(0,Number(invoice.total)-returnedTotal-paid));
  const record={id:returnId,number:`RET-${Date.now()}`,invoice_id:invoice.id,invoice_number:invoice.number,gst_type:invoice.gst_type || 'unspecified',customer_gstin:invoice.customer_gstin || '',customer_mobile:invoice.customer_mobile || '',customer_address:invoice.customer_address || '',customer_id:invoice.customer_id||'',customer_name:invoice.customer_name||'Walk-in customer',amount:credit,tax_amount:taxCredit,refund_amount:money(refundable-applied),exchange_credit:applied,exchange_invoice_id:replacement?.id||'',lines:returnedLines,reason:String(b.reason),mode:b.mode,date:b.date,created_at:new Date()};
  // Returned TVs etc. go back into serial stock: the serials named in the request,
  // or every serial of a line that is now fully returned.
  await releaseSerials(batch, invoice.id, [...quantities].map(([index, quantity]) => {
    const line = invoice.lines[index];
    const named = b.lines.filter((l: any) => Number(l.index) === index).flatMap((l: any) => Array.isArray(l.serials) ? l.serials : []);
    const already = previous.reduce((n, r) => n + (r.lines || []).filter((l: any) => l.index === index).reduce((s: number, l: any) => s + Number(l.quantity), 0), 0);
    const full = already + quantity >= Number(line.quantity) - 0.000001;
    return { product_id: String(line.product_id || ''), serials: named.length ? named : full ? line.serials || [] : [] };
  }));
  // All validation finishes before this one atomic database commit.
  batch.set(collections.invoices().doc(invoice.id),{...invoice,returned_total:returnedTotal,returned_tax:money(Number(invoice.returned_tax||0)+taxCredit),paid_amount:paid,refunded_total:money(Number(invoice.refunded_total||0)+refundable),remaining_amount:remaining,payment_status:remaining===0?'paid':paid>0?'partial':'pending',...(allReturned?{returned_at:new Date(),status:'cancelled'}:{}),updated_at:new Date()});
  batch.set(collections.salesReturns().doc(returnId),record);
  await batch.commit();res.status(201).json({return:record,invoice:replacement});
});
export default router;
