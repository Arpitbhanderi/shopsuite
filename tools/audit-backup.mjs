import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync } from 'node:fs';
import { getStoreSnapshot } from '../backend/dist/db/localdb.js';
import { BACKUP_COLLECTIONS } from '../backend/dist/db/cloudBackup.js';
const key = JSON.parse(readFileSync(new URL('../backend/firebaseServiceAccountKey.json', import.meta.url), 'utf8'));
initializeApp({credential:cert(key),projectId:key.project_id});
const db=getFirestore();
const limit=setTimeout(()=>{console.log('AUDIT: Firebase read timed out after 30 seconds. Backup could not be verified.');process.exit(2);},30000);
try {
 const meta=await db.collection('backups').doc('meta').get();
 const local=getStoreSnapshot();
 console.log('Last cloud backup:',meta.data()?.updated_at || 'No metadata');
 for(const name of BACKUP_COLLECTIONS){const snap=await db.collection(name).get();const records=local[name]||{};let missing=0,different=0;for(const [id,data] of Object.entries(records)){const cloud=snap.docs.find(d=>d.id===id);if(!cloud)missing++;else if(JSON.stringify(canonical(data))!==JSON.stringify(canonical(cloud.data())))different++;}console.log(JSON.stringify({collection:name,local:Object.keys(records).length,cloud:snap.size,missing,different}));}
 clearTimeout(limit);process.exit(0);
}catch(e){console.log('AUDIT: Firebase read failed:',e.message);clearTimeout(limit);process.exit(1);}
function canonical(v){if(v?.toDate)return v.toDate().toISOString();if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,canonical(v[k])]));return v;}
