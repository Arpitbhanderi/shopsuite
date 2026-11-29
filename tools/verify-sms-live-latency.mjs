// Explicit live queue diagnostic: invalid, already-expired documents can never
// reach SmsManager. Every diagnostic document is removed in finally.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
if(!process.argv.includes('--live-diagnostic'))throw Error('Use --live-diagnostic to test the connected gateway without sending SMS');
initializeApp({credential:cert(JSON.parse(readFileSync('backend/firebaseServiceAccountKey.json','utf8')))});
const db=getFirestore(),results=[];
for(let i=0;i<3;i++){
  const ref=db.collection('_sms_messages').doc('latency-diagnostic-'+randomUUID());
  let stop=()=>{};
  try{
    const result=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{stop();reject(Error('Phone did not claim the diagnostic within 35 seconds'));},35000);
      stop=ref.onSnapshot(snapshot=>{
        const data=snapshot.data();if(data?.status!=='failed')return;
        clearTimeout(timer);resolve({milliseconds:data.updated_at.toMillis()-data.created_at.toMillis(),status:data.status});
      },error=>{clearTimeout(timer);reject(error);});
    });
    await ref.set({id:ref.id,phone:'',text:'',customer_id:'',customer_name:'Gateway diagnostic',source:'Expired diagnostic — never sends SMS',status:'queued',created_by:'diagnostic',created_by_name:'Diagnostic',created_at:FieldValue.serverTimestamp(),updated_at:FieldValue.serverTimestamp(),expires_at:Timestamp.fromMillis(Date.now()-60000),device_id:'',generation:'',error:''});
    const measurement=await result;results.push(measurement);console.log(JSON.stringify(measurement));
  }finally{stop();await ref.delete();}
}
mkdirSync('.test-data/sms-gateway',{recursive:true});writeFileSync('.test-data/sms-gateway/live-latency.json',JSON.stringify(results,null,2));
assert.ok(results.every(result=>result.milliseconds<5000),'Live queue pickup exceeded five seconds');
console.log('PASS: three live queue diagnostics claimed within five seconds; no SMS sent and all diagnostic records removed.');
