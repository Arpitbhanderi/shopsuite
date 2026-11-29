import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const root = path.resolve('.');
// Reuse the same shop calculations in the browser; this adapter has no server,
// filesystem, credentials, sockets or privileged Firebase Admin SDK.
// Every patch must match the backend source exactly. A silent miss would ship a
// browser engine that skips loading records, so a miss stops the build.
function patch(text, from, to, all = false) {
  if (!text.includes(from)) throw new Error(`Firebase engine build: backend source changed, cannot find:\n  ${from}\nUpdate tools/build-firebase-engine.mjs.`);
  return all ? text.replaceAll(from, to) : text.replace(from, to);
}
let core = readFileSync('backend/src/db/localdb.ts', 'utf8').split('class DocSnapshot')[1];
if (!core) throw new Error('Firebase engine build: class DocSnapshot not found in localdb.ts');
core = 'class DocSnapshot' + core;
core = patch(core, 'const data = coll(this.collectionName)[this.id];', 'await loadDoc(this.collectionName,this.id); const data = coll(this.collectionName)[this.id];');
core = patch(core, 'coll(this.collectionName)[this.id] = normalize(data);', 'await loadDoc(this.collectionName,this.id); coll(this.collectionName)[this.id] = normalize(data);');
core = patch(core, 'const existing = coll(this.collectionName)[this.id];', 'await loadDoc(this.collectionName,this.id); const existing = coll(this.collectionName)[this.id];');
core = patch(core, 'delete coll(this.collectionName)[this.id];', 'await loadDoc(this.collectionName,this.id); delete coll(this.collectionName)[this.id];');
core = patch(core, 'let entries = Object.entries(coll(this.collectionName))', 'await loadQuery(this.collectionName,this.filters); let entries = Object.entries(coll(this.collectionName))');
core = patch(core, 'private ops: Array<() => void> = [];', 'private ops: Array<() => void> = []; private names = new Set<string>();');
core = patch(core, 'this.ops.push(() => {', 'this.names.add(ref.collectionName+"/"+ref.id); this.ops.push(() => {', true);
core = patch(core, 'this.ops.forEach((op) => op());', 'await Promise.all([...this.names].map(key=>loadDoc(...key.split("/") as [string,string]))); this.ops.forEach((op) => op());');
const head = `type DocData = Record<string, any>;
type Stage = { store: Record<string, Record<string, any>>; load: (name:string)=>Promise<void>; loadWhere?: (name:string,field:string,value:any)=>Promise<void>; loadDoc:(name:string,id:string)=>Promise<void>; query:(name:string,field:string,value:any)=>Promise<any[]>;sequences:Record<string,number> };
let current: Stage;
export function setStage(stage: Stage) { current = stage; }
async function load(name:string) { await current.load(name); }
// An equality filter is answered by a Firestore query (only matching records are
// read); any remaining filters, ordering and limits are applied to that subset.
async function loadQuery(name:string,filters:Array<[string,any,any]>) {
  const equal=filters.find(([,op,value])=>op==='=='&&['string','number','boolean'].includes(typeof value));
  if(equal&&current.loadWhere)await current.loadWhere(name,equal[0],equal[2]);else await current.load(name);
}
async function loadDoc(name:string,id:string) { await current.loadDoc(name,id); }
export async function getDocsByField(name:string,field:string,value:any){return current.query(name,field,value);}
export async function getNumber(kind:string,prefix:string){return prefix+'-'+String((current.sequences[kind+':'+prefix]||0)+1).padStart(4,'0');}
function coll(name:string):Record<string,any> { return current.store[name] ||= {}; }
function save() {}
function randomUUID(){ return crypto.randomUUID(); }
function normalize(value:any):any { if(value instanceof Date)return value.toISOString();if(Array.isArray(value))return value.map(normalize);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined).map(([k,v])=>[k,normalize(v)]));return value; }
function comparable(value:any):any { return value instanceof Date?value.toISOString():value; }
function matches(data:any,[field,op,expected]:[string,any,any]):boolean { const a=comparable(data[field]), b=comparable(expected);switch(op){case '==':return a===b;case '!=':return a!==b;case '<':return a<b;case '<=':return a<=b;case '>':return a>b;case '>=':return a>=b;case 'in':return Array.isArray(b)&&b.includes(a);default:throw Error('Unsupported query');} }
`;
const modules = {
  express: `export function Router(){const routes=[];const router={routes};for(const method of ['get','post','put','delete'])router[method]=(pattern,handler)=>routes.push({method:method.toUpperCase(),pattern,handler});return router;}`,
  crypto: `export const randomUUID=()=>globalThis.crypto.randomUUID();`,
  fs: `import template from '../backend/templates/chotu-bill.html?raw';import csv from '../items.csv?raw';export function existsSync(file){return file.endsWith('items.csv')||file.endsWith('chotu-bill.html');}export function readFileSync(file){if(file.endsWith('chotu-bill.html'))return template;if(file.endsWith('items.csv'))return csv;throw Error('Unsupported file');}`,
  path: `export default {dirname:()=>'/app/backend/src/routes',resolve:()=>'/app',join:(...parts)=>parts.join('/')};`,
  url: `export const fileURLToPath=()=>'/app/backend/src/routes/documents.ts';`,
  localdb: head + core,
};
await build({entryPoints:['frontend/firebase-engine-entry.ts'],outfile:'frontend/src/firebase/business-engine.js',bundle:true,format:'esm',platform:'browser',target:'es2020',logLevel:'warning',plugins:[{
  name:'browser-shop-engine',setup(b){
    b.onLoad({filter:/backend[\\/]src[\\/]routes[\\/](shop|documents)\.ts$/},args=>{
      let text=readFileSync(args.path,'utf8');
      if(args.path.endsWith('shop.ts')){
        text=patch(text,'collections }','collections, getNumber }');
        const start=text.indexOf('  const docs = await getAllDocs<any>(kind');
        const end=text.indexOf('\n}',start);
        if(start<0||end<0)throw Error('Document numbering implementation changed; update browser adapter');
        text=text.slice(0,start)+"  return getNumber(kind==='credit'?'invoices':kind,prefix);"+text.slice(end);
      }else{
        text=patch(text,'getBatch }','getBatch, getDocsByField }');
        text=patch(text,'const records = await getAllDocs<any>(collection);',"const records = await getDocsByField(collection,'_number_key',doc.number.toLowerCase());");
      }
      return {contents:text,loader:'ts',resolveDir:path.dirname(args.path)};
    });
    b.onResolve({filter:/^(express|crypto|fs|path|url)$/},args=>({path:args.path,namespace:'shop'}));
    b.onResolve({filter:/db\/localdb\.js$/},()=>({path:'localdb',namespace:'shop'}));
    b.onResolve({filter:/\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.replace('?raw','')),namespace:'raw'}));
    b.onLoad({filter:/.*/,namespace:'raw'},args=>({contents:'export default '+JSON.stringify(readFileSync(args.path,'utf8')),loader:'js'}));
    b.onLoad({filter:/.*/,namespace:'shop'},args=>({contents:modules[args.path],loader:'ts',resolveDir:path.join(root,'frontend')}));
  }
}]});
writeFileSync('frontend/src/firebase/business-engine.d.ts',`export function dispatch(method:string,url:string,body:any,stage:any,staff:any):Promise<{status:number;data:any;headers:Record<string,string>}>;\n`);
console.log('Firebase browser shop engine built from existing business routes.');
