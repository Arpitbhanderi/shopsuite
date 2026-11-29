import assert from 'node:assert/strict';
import { build } from 'esbuild';
// Freeze collection listeners so this reproduces the period after a save when
// Firebase's cached snapshot still contains the previous invoice.
const store=new Map();
globalThis.__testStore=store;
Object.defineProperty(globalThis,'navigator',{value:{onLine:true},configurable:true});
globalThis.window={dispatchEvent(){}};globalThis.location={hostname:'localhost',origin:'https://test.invalid'};
globalThis.localStorage={getItem(){return null;},setItem(){}};
store.set('_spark_staff/test-owner',{name:'Owner',email:'test@example.invalid',role:'owner',active:true,version:1});
store.set('_spark_shop/main',{revision:1,sequences:{},updated_at:new Date().toISOString()});
const sdk=`
const store=globalThis.__testStore;
const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const snapshot=ref=>({id:ref.path.split('/').at(-1),exists:()=>store.has(ref.path),data:()=>clone(store.get(ref.path)),metadata:{fromCache:false}});
export const initializeApp=()=>({}),deleteApp=async()=>{};
const auth={currentUser:{uid:'test-owner'}};
export const getAuth=()=>auth,onAuthStateChanged=(a,cb)=>{queueMicrotask(()=>cb(a.currentUser));return ()=>{};},setPersistence=async()=>{},browserLocalPersistence={},inMemoryPersistence={};
export const signInWithEmailAndPassword=async()=>{},signOut=async()=>{},createUserWithEmailAndPassword=async()=>{},deleteUser=async()=>{},sendPasswordResetEmail=async()=>{},connectAuthEmulator=()=>{},connectFirestoreEmulator=()=>{};
export const limit=n=>({limit:n}),orderBy=field=>({orderBy:field}),serverTimestamp=()=>new Date().toISOString(),Timestamp={fromMillis:ms=>new Date(ms).toISOString()};
export const getFirestore=()=>({}),doc=(db,...parts)=>({path:parts.join('/'),kind:'doc'}),collection=(db,...parts)=>({path:parts.join('/'),kind:'collection'});
export const getDocFromServer=async ref=>snapshot(ref),where=(field,op,value)=>({field,value}),query=(ref,filter)=>({...ref,filter});
export const getDocsFromServer=async ref=>({docs:[...store].filter(([key,value])=>key.startsWith(ref.path+'/')&&!key.slice(ref.path.length+1).includes('/')&&(!ref.filter||value[ref.filter.field]===ref.filter.value)).map(([path])=>snapshot({path}))});
export const onSnapshot=(ref,...args)=>{if(ref.kind==='doc'){const cb=args.find(arg=>typeof arg==='function');cb(snapshot(ref));}return ()=>{};};
export const runTransaction=async(db,callback)=>{const ops=[];const result=await callback({get:async ref=>snapshot(ref),set:(ref,value)=>ops.push(()=>store.set(ref.path,clone(value))),update:(ref,value)=>ops.push(()=>store.set(ref.path,{...store.get(ref.path),...clone(value)})),delete:ref=>ops.push(()=>store.delete(ref.path))});ops.forEach(op=>op());return result;};
export const setDoc=async(ref,value)=>store.set(ref.path,clone(value)),writeBatch=()=>({});
export default {toDataURL:async()=>''};
`;
const bundle=await build({entryPoints:['frontend/src/firebase/client.ts'],bundle:true,write:false,format:'esm',platform:'node',define:{'import.meta.env.DEV':'false','import.meta.env.VITE_FIREBASE_EMULATORS':'"0"'},plugins:[{name:'frozen-firestore',setup(b){b.onResolve({filter:/^(firebase\/(app|auth|firestore)|qrcode)$/},()=>({path:'sdk',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:sdk,loader:'js'}));}}]});
const {firebaseAdapter}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const call=async(method,url,data={})=>(await firebaseAdapter({method,url,data,headers:{}})).data;
const bill=await call('post','/invoices',{number:'FRESH-1',customer_name:'Original customer',lines:[{description:'Original TV',quantity:1,rate:100,gst_rate:0}]});
const original=await call('get','/invoices');assert.equal(original[0].customer_name,'Original customer');
const printed=await call('get',`/invoices/${bill.id}/print?language=en`);assert.ok(printed.includes('Original TV'));
await call('put',`/invoices/${bill.id}`,{customer_name:'Updated customer',notes:'Updated delivery note',lines:[{description:'Updated TV',quantity:1,rate:150,gst_rate:0}]});
const updated=await call('get',`/invoices/${bill.id}/print?language=en`);for(const text of ['Updated customer','Updated TV','Updated delivery note','150.00'])assert.ok(updated.includes(text),text);assert.ok(!updated.includes('Original TV'));assert.equal((await call('get','/invoices'))[0].total,150);
// An edit from another device must also print correctly before listeners arrive.
await call('get','/invoices');
const path='_spark_shop/main/invoices/'+bill.id,remote=store.get(path);store.set(path,{...remote,customer_name:'Remote updated customer',notes:'Saved on another device'});
const remotePrint=await call('get',`/invoices/${bill.id}/print?language=en`);assert.ok(remotePrint.includes('Remote updated customer'));assert.ok(remotePrint.includes('Saved on another device'));
console.log('PASS: invoice edits and PDF renders are current with frozen snapshot listeners, including edits from another device; tests use an isolated in-memory Firebase SDK.');

const customer=await call('post','/customers',{name:'Credit customer',mobile:'9999999999'});
const credit=await call('post','/invoices',{customer_id:customer.id,sale_type:'credit',lines:[{description:'Credit product',quantity:1,rate:100}]});assert.equal(credit.number,'CDS-0001');assert.equal((await call('get','/shop/next-number/credit')).number,'CDS-0002');
const secondCredit=await call('post','/invoices',{customer_id:customer.id,sale_type:'credit',lines:[{description:'Credit product',quantity:1,rate:100}]});assert.equal(secondCredit.number,'CDS-0002');assert.equal((await call('get','/shop/next-number/invoices')).number,'INV-0001');
console.log('PASS: CDS credit sequence increments independently of normal invoice numbering through Firebase transactions.');

const high=await call('post','/invoices',{number:'INV-260721',customer_id:customer.id,sale_type:'credit',lines:[{description:'Historical bill',quantity:1,rate:100}]});
const metadata=store.get('_spark_shop/main');store.set('_spark_shop/main',{...metadata,revision:metadata.revision+1,sequences:{...metadata.sequences,'invoices:INV':4552}});
// Saving an old bill must use fresh transaction metadata and preserve the reset counter.
await call('post',`/invoices/${high.id}/payments`,{amount:10,mode:'Cash',payment_date:'2026-11-06'});
assert.equal(store.get('_spark_shop/main').sequences['invoices:INV'],4552);
assert.equal((await call('get','/shop/next-number/invoices')).number,'INV-4553');
await call('put',`/invoices/${high.id}`,{notes:'Content edit preserves the default counter'});
assert.equal(store.get('_spark_shop/main').sequences['invoices:INV'],4552);
const normal=await call('post','/invoices',{customer_id:customer.id,sale_type:'cash',lines:[{description:'New sale',quantity:1,rate:100}]});
assert.equal(normal.number,'INV-4553');assert.equal((await call('get','/shop/next-number/invoices')).number,'INV-4554');
await call('put',`/invoices/${normal.id}`,{number:'INV-4555'});
assert.equal((await call('get','/shop/next-number/invoices')).number,'INV-4556');
assert.equal((await call('get','/shop/next-number/credit')).number,'CDS-0003');
console.log('PASS: reset INV counter starts at 4553; payments and content edits retain it; new and manually edited invoice numbers advance the sequence.');
