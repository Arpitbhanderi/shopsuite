import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, unlinkSync, renameSync } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getDataDir, getStoreSnapshot } from './localdb.js';

const folder = () => path.join(getDataDir(), 'backup-history');
const counts = (store: any) => Object.fromEntries(Object.entries(store).map(([name, records]) => [name, Object.keys(records as object).length]));
function writeSnapshot(record:any){const file=path.join(folder(),record.id+'.json');writeFileSync(file+'.tmp',JSON.stringify(record),'utf8');renameSync(file+'.tmp',file);}
export function createSnapshot(reason = 'Manual local snapshot', store = getStoreSnapshot()) {
  mkdirSync(folder(), {recursive:true});
  const record = {id:randomUUID(),created_at:new Date().toISOString(),reason,cloud_state:'local',counts:counts(store),store:JSON.parse(JSON.stringify(store))};
  writeSnapshot(record);
  const old=listSnapshots().slice(30);
  for(const item of old)unlinkSync(path.join(folder(),item.id+'.json'));
  return {id:record.id,created_at:record.created_at,reason,cloud_state:record.cloud_state,counts:record.counts};
}
export function readSnapshot(id: string) {
  if(!/^[a-f0-9-]{36}$/.test(id))return null;
  const file=path.join(folder(),id+'.json');
  if(!existsSync(file))return null;
  return JSON.parse(readFileSync(file,'utf8'));
}
export function listSnapshots(): any[] {
  if(!existsSync(folder()))return [];
  return readdirSync(folder()).filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(n=>{const {store,...meta}=JSON.parse(readFileSync(path.join(folder(),n),'utf8'));return meta;}).sort((a,b)=>b.created_at.localeCompare(a.created_at));
}
export function setSnapshotCloudState(id:string,state:string){const record=readSnapshot(id);if(record){record.cloud_state=state;writeSnapshot(record);}}
function canonical(v:any):any {if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v;}
export function previewSnapshot(id:string){
  const record=readSnapshot(id);if(!record)return null;
  const live=getStoreSnapshot();
  return {...Object.fromEntries(Object.entries(record).filter(([key])=>key!=='store')),collections:[...new Set([...Object.keys(live),...Object.keys(record.store)])].map(name=>{const current=live[name]||{},saved=record.store[name]||{};return {name,current:Object.keys(current).length,snapshot:Object.keys(saved).length,added:Object.keys(saved).filter(id=>!current[id]).length,removed:Object.keys(current).filter(id=>!saved[id]).length,changed:Object.keys(saved).filter(id=>current[id]&&JSON.stringify(canonical(current[id]))!==JSON.stringify(canonical(saved[id]))).length};})};
}
