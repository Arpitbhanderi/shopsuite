import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
const credentials=JSON.parse(readFileSync('backend/firebaseServiceAccountKey.json','utf8'));
if(credentials.project_id!=='your-firebase-project'||process.env.FIRESTORE_EMULATOR_HOST)throw Error('Incorrect migration target');
initializeApp({credential:cert(credentials)});
const db=getFirestore(), meta=db.doc('_spark_shop/main');
if((await meta.get()).exists)throw Error('This shop was already migrated. Refusing to replace its shared records.');
const folder=path.join(process.env.APPDATA,'EMI Manager');
const source=path.join(folder,'emi-data.json'), raw=readFileSync(source,'utf8'), store=JSON.parse(raw);
const checksum=text=>createHash('sha256').update(text).digest('hex');
const backup=path.join(folder,'firebase-migration');mkdirSync(backup,{recursive:true});writeFileSync(path.join(backup,'before-firebase-'+Date.now()+'.json'),raw,{mode:0o600});
const sequences={},counts={};
const names=['customers','emis','payments','products','reminders','invoices','estimates','invoice_payments','purchases','stock_movements','repairs','shop_settings','sales_returns','expenses','cash_closings','supplier_payments','supplier_profiles','supplier_visits','supplier_tasks','supplier_returns'];
let batch=db.batch(),size=0;
for(const name of names){counts[name]=Object.keys(store[name]||{}).length;for(const [id,item] of Object.entries(store[name]||{})){
  const value=JSON.parse(JSON.stringify(item));
  if(name==='invoices'||name==='estimates'){value._number_key=String(value.number).toLowerCase();const match=String(value.number).match(/^(.*)-(\d+)$/);if(match&&Number(match[2])<1000000){const key=name+':'+match[1];sequences[key]=Math.max(sequences[key]||0,Number(match[2]));}}
  batch.set(meta.collection(name).doc(id),value);size++;
  if(size>=400){await batch.commit();batch=db.batch();size=0;}
}}
if(size)await batch.commit();
if(checksum(readFileSync(source,'utf8'))!==checksum(raw))throw Error('Local records changed during migration. Shared shop has not been activated; close the old app and repeat.');
const owner=JSON.parse(readFileSync('frontend/src/firebase/owner.json','utf8'));
await db.doc('_spark_staff/'+owner.uid).set({id:owner.uid,email:owner.email,name:'ShopSuite',role:'owner',active:true,version:1});
const differences=[];
for(const name of names){const snapshot=await meta.collection(name).get();if(snapshot.size!==counts[name])differences.push(name+' count');for(const item of snapshot.docs){const cloud=item.data();delete cloud._number_key;const local=store[name]?.[item.id];if(JSON.stringify(canonical(cloud))!==JSON.stringify(canonical(local)))differences.push(name+'/'+item.id);}}
if(differences.length)throw Error('Migration verification failed: '+differences.join(', '));
await meta.create({revision:0,updated_at:new Date().toISOString(),sequences,counts,source_checksum:checksum(raw),mode:'firebase-free'});
console.log('Migration verified:',JSON.stringify(counts));
console.log('All shared records match the local source; original files and a migration snapshot were preserved.');
function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));return value;}
