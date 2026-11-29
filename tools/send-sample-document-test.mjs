// Explicitly requested live test: one SMS to the recipient of a confirmed test
// message. Uses synthetic emulator-generated PDFs; creates no shop sale/payment.
import { initializeApp,cert } from 'firebase-admin/app';
import { getFirestore,FieldValue,Timestamp } from 'firebase-admin/firestore';
import { readFileSync,writeFileSync,existsSync,mkdirSync } from 'node:fs';
import { randomUUID,randomBytes } from 'node:crypto';
if(!process.argv.includes('--send-test'))throw Error('Use --send-test and --recipient-from-message ID for an authorized live test');
const sourceId=process.argv[process.argv.indexOf('--recipient-from-message')+1];
if(!/^[a-f0-9-]{36}$/.test(sourceId || ''))throw Error('Supply the confirmed delivered test message ID');
initializeApp({credential:cert(JSON.parse(readFileSync('backend/firebaseServiceAccountKey.json','utf8')))});
const db=getFirestore(),reportFile='.test-data/customer-messages/live-test.json';
if(existsSync(reportFile)){
  const saved=JSON.parse(readFileSync(reportFile,'utf8'));
  const existing=await db.doc('_sms_messages/'+saved.message_id).get();
  if(existing.exists){console.log(JSON.stringify({message_id:existing.id,status:existing.data().status,reused:true}));process.exit(0);}
}
const previous=(await db.doc('_sms_messages/'+sourceId).get()).data();
if(previous?.status!=='delivered'||!/^\+[1-9]\d{7,14}$/.test(previous.phone || ''))throw Error('Recipient source must be the confirmed delivered test');
const owner=JSON.parse(readFileSync('frontend/src/firebase/owner.json','utf8'));
const gateway=(await db.doc('_sms_gateway/config').get()).data();if(!gateway?.enabled)throw Error('Gateway is disabled');
const shares=[];
for(const [file,kind,title] of [['invoice','invoices','TEST sample invoice - not a sale'],['emi-receipt','payments','TEST sample EMI receipt - not a payment']]){
  const pdf=readFileSync('.test-data/customer-messages/'+file+'.pdf');if(pdf.subarray(0,5).toString()!=='%PDF-')throw Error('Invalid test PDF');
  const id=randomBytes(32).toString('hex'),ref=db.doc('_document_shares/'+id),chunks=pdf.toString('base64').match(/.{1,200000}/g),batch=db.batch();
  batch.set(ref,{id,created_by:owner.uid,created_at:FieldValue.serverTimestamp(),expires_at:Timestamp.fromMillis(Date.now()+7*86400000-60000),revoked:false,title,file_name:'sample-'+file+'.pdf',kind,record_id:'sample-test-only',chunk_count:chunks.length});
  chunks.forEach((data,index)=>batch.set(ref.collection('chunks').doc(String(index)),{data,index}));await batch.commit();
  shares.push({id,url:'https://your-firebase-project.web.app/document.html#'+id,title});
}
const id=randomUUID(),text=`ShopSuite TEST only (not a sale).\nInvoice PDF: ${shares[0].url}\nEMI receipt PDF: ${shares[1].url}\nLinks valid 7 days.`;
if(text.length>480)throw Error('Test SMS too long');
await db.doc('_sms_messages/'+id).set({id,phone:previous.phone,text,customer_id:'',customer_name:'Requested PDF test',source:'Requested invoice + EMI PDF test',status:'queued',created_by:owner.uid,created_by_name:'Owner',created_at:FieldValue.serverTimestamp(),updated_at:FieldValue.serverTimestamp(),expires_at:Timestamp.fromMillis(Date.now()+86400000-60000),device_id:'',generation:'',error:''});
mkdirSync('.test-data/customer-messages',{recursive:true});writeFileSync(reportFile,JSON.stringify({message_id:id,shares},null,2));
console.log(JSON.stringify({message_id:id,status:'queued',documents:shares.length,characters:text.length}));
