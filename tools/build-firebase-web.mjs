import { spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const buildId=randomUUID();
const command=process.platform==='win32'?'npm.cmd':'npm';
const result=spawnSync(command,['run','build','-w','frontend','--','--outDir','dist-firebase'],{env:{...process.env,VITE_FIREBASE_ONLY:'1',VITE_BUILD_ID:buildId},stdio:'inherit',shell:process.platform==='win32'});
if(result.status!==0)process.exit(result.status||1);
writeFileSync('frontend/dist-firebase/shopsuite-app.json',JSON.stringify({status:'ok',mode:'firebase-free',projectId:'your-firebase-project',version:JSON.parse(readFileSync('package.json','utf8')).version,buildId}));
