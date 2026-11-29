const {app,BrowserWindow}=require('electron');
const fs=require('fs'),path=require('path');
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.whenReady().then(async()=>{
 try{
  const svg=fs.readFileSync(path.join(__dirname,'../electron/assets/shopsuite.svg'),'utf8');
  const win=new BrowserWindow({show:false,width:1024,height:1024,transparent:true,frame:false,webPreferences:{offscreen:true}});
  win.setContentSize(1024,1024);
  await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}svg{display:block;width:100%;height:100%}</style>'+svg));
  await new Promise(r=>setTimeout(r,200));
  fs.writeFileSync(path.join(__dirname,'../electron/assets/shopsuite.png'),(await win.webContents.capturePage()).toPNG());
  win.destroy();app.exit(0);
 }catch(e){console.error(e);app.exit(1);}
});
