import assert from 'node:assert/strict';
import {smsTemplates,renderSmsTemplate,templateProblem,smsEncoding,attachPdfLink,defaultTemplateBody,templateBodyProblem} from '../backend/dist/smsTemplates.js';
const fields={invoice:'INV-2026-001',date:'26 Oct 2026',total:'12000',paid:'1500',balance:'7500',due:'04 Nov 2026',product:'Smart television',installment:'3 of 8',amount:'1500',count:'8',job:'REP-0001',status:'Ready',message:'Your order is ready for collection.'};
const url='https://your-firebase-project.web.app/document.html#'+'a'.repeat(64);
for(const template of smsTemplates){
 assert.equal(templateProblem(template.id,fields),'');
 for(const link of ['',url]){
  const text=renderSmsTemplate(template.id,fields,'Alex',link);
  assert.ok(text.startsWith('SHOPSUITE\n'));assert.ok(text.includes('\n\nHi Alex,\n\n'));assert.ok(text.length<=480,template.id+' length '+text.length);
  if(link)assert.ok(text.endsWith(link));
  assert.ok(!text.includes('undefined'));assert.ok(!text.includes('NaN'));
  for(const field of template.fields.filter(f=>f.required)){if(field.key!=='message')assert.ok(text.includes(field.label+':'),template.id+' lost '+field.key);}
 }
}
assert.ok(renderSmsTemplate('balance',{balance:'0'},'Alex').includes('ACCOUNT SETTLED'));
assert.ok(renderSmsTemplate('repair',fields,'Alex').includes('READY FOR COLLECTION'));
assert.ok(templateProblem('invoice',{invoice:'INV-1',total:'wrong',paid:'0',balance:'0'}).includes('valid total'));
assert.ok(templateProblem('emiReminder',{...fields,due:''}).includes('due date'));
assert.equal(smsEncoding('A'.repeat(160)).parts,1);assert.equal(smsEncoding('A'.repeat(161)).parts,2);
assert.equal(smsEncoding('^'.repeat(80)).parts,1);assert.equal(smsEncoding('^'.repeat(81)).parts,2);
assert.equal(smsEncoding('ઝ'.repeat(71)).parts,2);assert.equal(smsEncoding('ઝ').encoding,'Unicode');
const custom=attachPdfLink('SHOPSUITE\nInvoice details\n'+'Example line\n'.repeat(100),url);assert.ok(custom.length<=480);assert.ok(custom.endsWith(url));
console.log('PASS: all SMS templates, greetings, required details, PDF links within 480 characters, settled/ready states, input checks and GSM/Unicode segment counts.');

for(const template of smsTemplates){const body=defaultTemplateBody(template.id);assert.equal(templateBodyProblem(template.id,body),'');const text=renderSmsTemplate(template.id,fields,'Alex',url,body);assert.ok(text.includes('Hi Alex,'));assert.ok(text.includes(url));assert.ok(!text.includes('{{'));}
assert.ok(templateBodyProblem('invoice',defaultTemplateBody('invoice').replace('{{balance}}','')).includes('balance'));
assert.ok(templateBodyProblem('invoice',defaultTemplateBody('invoice')+'{{unknown}}').includes('Unknown'));
const saved=defaultTemplateBody('invoice').replace('YOUR INVOICE','THANK YOU FOR YOUR PURCHASE');
assert.ok(renderSmsTemplate('invoice',{...fields,due:''},'Alex','',saved).includes('THANK YOU FOR YOUR PURCHASE'));
assert.ok(!renderSmsTemplate('invoice',{...fields,due:''},'Alex','',saved).includes('Due date:'));
console.log('PASS: editable default bodies, required/unknown placeholders, optional lines, formatted amounts and automatic PDF links.');
