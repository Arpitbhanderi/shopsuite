import customers from '../backend/src/routes/customers';
import emis from '../backend/src/routes/emis';
import payments from '../backend/src/routes/payments';
import reports from '../backend/src/routes/reports';
import documents from '../backend/src/routes/documents';
import shop from '../backend/src/routes/shop';
import business from '../backend/src/routes/business';
import suppliers from '../backend/src/routes/suppliers';
import visits from '../backend/src/routes/visits';
import { setStage } from '../backend/src/db/localdb.js';
const mounted = [['/customers',customers],['/emis',emis],['/payments',payments],['/reports',reports],['',documents],['/shop',shop],['/business',business],['/suppliers',suppliers],['/visits',visits]] as const;
export async function dispatch(method:string,url:string,body:any,stage:any,staff:any) {
  setStage(stage);
  const parsed = new URL(url,'https://shop.invalid');
  for(const [prefix, router] of mounted) {
    if(prefix && !parsed.pathname.startsWith(prefix+'/') && parsed.pathname!==prefix)continue;
    const subpath=parsed.pathname.slice(prefix.length)||'/';
    for(const route of (router as any).routes) {
      if(route.method!==method)continue;
      const keys:string[]=[];
      const pattern=route.pattern.replace(/:([a-zA-Z]+)/g,(_match:string,key:string)=>{keys.push(key);return '([^/]+)';});
      const match=subpath.match(new RegExp('^'+pattern+'/?$'));if(!match)continue;
      const req:any={method,path:subpath,originalUrl:url,body,staff,params:Object.fromEntries(keys.map((key,index)=>[key,decodeURIComponent(match[index+1])])),query:Object.fromEntries(parsed.searchParams)};
      const reply:any={status:200,data:null,headers:{}};
      const res:any={status(code:number){reply.status=code;return res;},json(data:any){reply.data=JSON.parse(JSON.stringify(data));return res;},send(data:any){reply.data=data;return res;},type(type:string){reply.headers['Content-Type']=type;return res;},header(key:string,value:string){reply.headers[key]=value;return res;},setHeader(key:string,value:string){reply.headers[key]=value;return res;}};
      await route.handler(req,res);return reply;
    }
  }
  return {status:404,data:{error:'This shop operation is unavailable'},headers:{}};
}
