export type SmsTemplateId='custom'|'general'|'offer'|'invoice'|'quotation'|'payment'|'invoiceReminder'|'emiReceipt'|'emiReminder'|'emiPlan'|'balance'|'repair';
export type SmsFields=Record<string,string>;
type Field={key:string;label:string;required?:boolean;type?:'money'|'date'};
type Template={id:SmsTemplateId;label:string;title:string;fields:Field[];closing:string};
const f=(key:string,label:string,required=false,type?:Field['type']):Field=>({key,label,required,type});
export const smsTemplates:Template[]=[
 {id:'general',label:'General shop update',title:'SHOP UPDATE',fields:[f('message','Update',true)],closing:'Please contact the shop for details.'},
 {id:'offer',label:'Offer / announcement',title:'SPECIAL OFFER',fields:[f('message','Offer details',true),f('due','Valid until',false,'date'),f('terms','Terms')],closing:'Visit the shop for details.'},
 {id:'invoice',label:'Invoice details',title:'YOUR INVOICE',fields:[f('invoice','Invoice',true),f('date','Date',false,'date'),f('total','Total',true,'money'),f('paid','Paid',true,'money'),f('balance','Balance',true,'money'),f('due','Due date',false,'date')],closing:'Thank you for shopping with us!'},
 {id:'quotation',label:'Estimate / quotation',title:'YOUR QUOTATION',fields:[f('invoice','Quotation',true),f('total','Quoted total',true,'money'),f('due','Valid until',false,'date')],closing:'Contact us to confirm your order.'},
 {id:'payment',label:'Invoice payment received',title:'PAYMENT RECEIVED',fields:[f('invoice','Invoice',true),f('paid','Received',true,'money'),f('date','Payment date',false,'date'),f('mode','Mode'),f('balance','Balance',false,'money')],closing:'Thank you for your payment!'},
 {id:'invoiceReminder',label:'Invoice payment reminder',title:'PAYMENT REMINDER',fields:[f('invoice','Invoice',true),f('balance','Amount due',true,'money'),f('due','Due date',false,'date')],closing:'Please arrange payment. If already paid, contact the shop.'},
 {id:'emiReceipt',label:'EMI payment received',title:'EMI PAYMENT RECEIVED',fields:[f('product','Product'),f('installment','EMI',true),f('paid','Received',true,'money'),f('balance','Balance',true,'money'),f('due','Next due',false,'date')],closing:'Thank you for your payment!'},
 {id:'emiReminder',label:'EMI payment reminder',title:'EMI PAYMENT REMINDER',fields:[f('product','Product'),f('installment','EMI',true),f('amount','Amount due',true,'money'),f('due','Due date',true,'date')],closing:'Please pay by the due date. If already paid, contact the shop.'},
 {id:'emiPlan',label:'Installment plan details',title:'YOUR INSTALLMENT PLAN',fields:[f('product','Product'),f('count','Installments',true),f('amount','Monthly EMI',true,'money'),f('final','Final EMI',false,'money'),f('date','Starts',false,'date'),f('balance','Balance',true,'money'),f('due','Next due',false,'date')],closing:'Please retain your invoice and payment receipts.'},
 {id:'balance',label:'Credit account balance',title:'YOUR ACCOUNT BALANCE',fields:[f('balance','Balance due',true,'money')],closing:'Please contact the shop to arrange payment.'},
 {id:'repair',label:'Repair / collection update',title:'SERVICE UPDATE',fields:[f('job','Job no.',true),f('product','Device'),f('status','Status',true),f('due','Expected date',false,'date')],closing:'Please contact the shop for details.'},
];
const clean=(value:unknown,max=64)=>String(value ?? '').replace(/[\r\n\t]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
export function smsDate(value:any):string {
 if(!value)return '';
 const date=value?.toDate?.() || new Date(value?._seconds?value._seconds*1000:value);
 return Number.isNaN(date.getTime())?'':date.toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric'});
}
function value(field:Field,fields:SmsFields){
 const text=clean(fields[field.key],field.key==='message'?220:64);if(!text)return '';
 if(field.type==='money'){const number=Number(text.replace(/^(Rs\.?|INR)\s*/i,'').replace(/,/g,''));return Number.isFinite(number)&&number>=0?'Rs. '+number.toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}):text;}
 return text;
}
export function templateProblem(id:SmsTemplateId,fields:SmsFields):string {
 const template=smsTemplates.find(t=>t.id===id);if(!template)return '';
 for(const field of template.fields){const text=String(fields[field.key] ?? '').trim();if(field.required&&!text)return 'Enter '+field.label.toLowerCase()+'.';if(text&&field.type==='money'){const n=Number(text.replace(/^(Rs\.?|INR)\s*/i,'').replace(/,/g,''));if(!Number.isFinite(n)||n<0||n>999999999999.99)return 'Enter a valid '+field.label.toLowerCase()+'.';}}
 return '';
}
export function defaultTemplateBody(id:SmsTemplateId):string {
 const template=smsTemplates.find(t=>t.id===id);if(!template)return '';
 return `SHOPSUITE\n${template.title}\n\nHi {{customer_name}},\n\n`+template.fields.map(field=>field.key==='message'?'{{message}}':`${field.label}: {{${field.key}}}`).join('\n')+`\n\n${template.closing}\nDemo Town`;
}
export function templateBodyProblem(id:SmsTemplateId,body:string):string {
 const template=smsTemplates.find(t=>t.id===id);if(!template)return 'Choose a message template.';
 if(!body.trim()||body.length>900)return 'Enter default wording of 1-900 characters.';
 const allowed=new Set(['customer_name','pdf_link',...template.fields.map(field=>field.key)]);
 for(const match of body.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g))if(!allowed.has(match[1].trim()))return `Unknown placeholder: {{${match[1]}}}.`;
 const stripped=body.replace(/\{\{\s*[^{}]+?\s*\}\}/g,'');if(stripped.includes('{{')||stripped.includes('}}'))return 'Use complete placeholders, for example {{customer_name}}.';
 for(const key of ['customer_name',...template.fields.filter(field=>field.required).map(field=>field.key)])if(!new RegExp('\\{\\{\\s*'+key+'\\s*\\}\\}').test(body))return `Keep {{${key}}} so the message includes the correct details.`;
 return '';
}
export function renderSmsTemplate(id:SmsTemplateId,fields:SmsFields={},name='',pdfUrl='',body?:string):string {
 const template=smsTemplates.find(t=>t.id===id);if(!template)return '';
 if(body){
  const values:Record<string,string>={customer_name:clean(name,40)||'Customer',pdf_link:pdfUrl};
  template.fields.forEach(field=>{values[field.key]=value(field,fields);});
  const lines=body.split('\n').filter(line=>{const placeholders=[...line.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)];return !placeholders.length||placeholders.some(match=>!!values[match[1].trim()]);});
  let result=lines.join('\n').replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(_,key:string)=>values[key.trim()] || '').replace(/\n{3,}/g,'\n\n').trim();
  if(pdfUrl&&!result.includes(pdfUrl))result+='\n\nView / download PDF (7 days):\n'+pdfUrl;
  return result;
 }
 const title=id==='repair'&&fields.status==='Ready'?'READY FOR COLLECTION':id==='balance'&&Number(fields.balance)===0?'ACCOUNT SETTLED':template.title;
 const closing=id==='repair'&&fields.status==='Ready'?'Your device is ready. Please visit the shop to collect it.':id==='balance'&&Number(fields.balance)===0?'Your account is settled. Thank you!':template.closing;
 let rows=template.fields.filter(field=>value(field,fields)).map(field=>({text:field.key==='message'?value(field,fields):`${field.label}: ${value(field,fields)}`,required:!!field.required}));
 const header=`SHOPSUITE\n${title}\n\nHi${clean(name,40)?' '+clean(name,40):''},\n\n`;
 const link=pdfUrl?'\n\nView / download PDF (7 days):\n'+pdfUrl:'';
 const make=(footer=true)=>header+rows.map(r=>r.text).join('\n')+(footer?'\n\n'+closing+'\nDemo Town':'')+link;
 if(make().length<=480)return make();
 while(make().length>480&&rows.some(r=>!r.required)){const index=rows.map(r=>r.required).lastIndexOf(false);rows.splice(index,1);}
 return make().length<=480?make():make(false);
}
export function attachPdfLink(text:string,url:string):string {
 const suffix='\n\nView / download PDF (7 days):\n'+url;
 const lines=text.trim().split('\n');while(lines.length&&lines.join('\n').length+suffix.length>480)lines.pop();
 return lines.join('\n').trimEnd()+suffix;
}
export function smsEncoding(text:string){
 const basic="@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
 const extension='^{}\\[~]|€\f';let units=0;
 for(const c of text){if(basic.includes(c))units++;else if(extension.includes(c))units+=2;else return {encoding:'Unicode',parts:text.length?Math.ceil(text.length/(text.length<=70?70:67)):0};}
 return {encoding:'GSM-7',parts:units?Math.ceil(units/(units<=160?160:153)):0};
}
