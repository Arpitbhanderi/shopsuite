import { replaceStore, withStore, stagedContext, appendAudit, type StoreContext, type Store } from './localdb.js';
import type { Request, Response, NextFunction } from 'express';
import { createHash, randomUUID } from 'crypto';
type BufferedReply = { status: number; headers: Record<string, any>; body: Buffer };

/** The records a staged request changed, for the audit trail. */
function changedRecords(context: StoreContext, base: Store) {
  const details: any[] = [];
  for (const name of context.cloned || Object.keys(context.store)) {
    if (name === '_requests') continue;
    const now = context.store[name] || {}, old = base[name] || {};
    for (const id of new Set([...Object.keys(now), ...Object.keys(old)])) {
      if (JSON.stringify(now[id]) === JSON.stringify(old[id])) continue;
      const after = now[id], before = old[id];
      details.push({
        path: name + '/' + id,
        op: after === undefined ? 'delete' : before === undefined ? 'create' : 'update',
        label: String((after || before)?.number || (after || before)?.name || '').slice(0, 80),
        fields: after && before ? [...new Set([...Object.keys(after), ...Object.keys(before)])].filter((field) => JSON.stringify(after[field]) !== JSON.stringify(before[field])).slice(0, 30) : [],
      });
    }
  }
  return details;
}

// One shop computer owns the data. Writes are queued, staged and committed once.
export async function hubRequest(req: Request, res: Response, next: NextFunction) {
  if (process.env.HUB_MODE !== '1') return next();
  if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
  const context = stagedContext();
  const base = context.base!;
  const key=req.get('X-Request-ID');
  const fingerprint=createHash('sha256').update(JSON.stringify([(req as any).staff?.id,req.method,req.originalUrl,req.body])).digest('hex');
  if(key&&!/^[a-f0-9-]{36}$/i.test(key))return res.status(400).json({error:'Invalid request identifier'});
  const prior=key?base._requests?.[key]:null;
  if(prior){if(prior.fingerprint!==fingerprint)return res.status(409).json({error:'Request identifier was reused for a different operation'});return res.status(prior.status).type('json').send(prior.body);}
  const originalEnd=res.end.bind(res);
  try{
    const reply=await withStore(context,()=>new Promise<BufferedReply>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Operation timed out')),25000);
      (res as any).end=(body:any,encoding:any)=>{clearTimeout(timer);resolve({status:res.statusCode,headers:res.getHeaders(),body:Buffer.isBuffer(body)?body:Buffer.from(body||'',typeof encoding==='string'?encoding as BufferEncoding:'utf8')});return res;};
      try{next();}catch(error){clearTimeout(timer);reject(error);}
    }));
    if(reply.status<400&&context.dirty){
      const id=key||randomUUID();
      const details=changedRecords(context,base);
      if(key){
        context.store._requests={...(context.store._requests||{})};
        context.store._requests[key]={fingerprint,status:reply.status,body:reply.body.toString('utf8'),at:Date.now()};
        const keys=Object.keys(context.store._requests).sort((a,b)=>context.store._requests[a].at-context.store._requests[b].at);
        keys.slice(0,Math.max(0,keys.length-1000)).forEach(k=>delete context.store._requests[k]);
      }
      replaceStore(context.store,true);
      appendAudit({id,staff_id:(req as any).staff?.id,staff_name:(req as any).staff?.name,role:(req as any).staff?.role,action:req.method+' '+req.originalUrl.split('?')[0],at:new Date().toISOString(),changed_count:details.length,paths:details.slice(0,500).map(d=>d.path),details:details.slice(0,500)});
    }
    (res as any).end=originalEnd;originalEnd(reply.body);
  }catch(error:any){(res as any).end=originalEnd;res.status(503).json({error:'Nothing was saved. Please retry.',detail:error.message});}
}
