const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Code128Reader, Code39Reader } = require('@zxing/library');
const QRCode = require('qrcode');
process.env.EMI_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsuite-scanner-'));
process.env.AUTH_REQUIRED = '0';
app.setPath('userData', path.join(process.env.EMI_DATA_DIR, 'profile'));
let server, win;
function eanBits(value) {
  const L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
  const G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
  const parity = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
  let bits = '101';
  const left = value.length === 8 ? value.slice(0,4) : value.slice(1,7);
  for (let i=0;i<left.length;i++) bits += (value.length===8 || parity[Number(value[0])][i]==='L' ? L : G)[Number(left[i])];
  bits += '01010';
  for (const digit of value.slice(value.length===8?4:7)) bits += L[Number(digit)].replace(/[01]/g, b=>b==='0'?'1':'0');
  return bits+'101';
}
function code128Widths(text) {
  const values = [...text].map(char=>char.charCodeAt(0)-32);
  const checksum = (104 + values.reduce((sum,value,index)=>sum+value*(index+1),0)) % 103;
  return [104,...values,checksum,106].flatMap(value=>Array.from(Code128Reader.CODE_PATTERNS[value]));
}
function code39Widths(text) {
  return [...'*'+text+'*'].flatMap(char=>{
    const pattern = char==='*' ? Code39Reader.ASTERISK_ENCODING : Code39Reader.CHARACTER_ENCODINGS[Code39Reader.ALPHABET_STRING.indexOf(char)];
    return [...Array(9)].map((_,index)=>(pattern & (1 << (8-index))) ? 3 : 1).concat(1);
  });
}
app.whenReady().then(async()=>{
  try {
    const api = (await import('../backend/dist/app.js')).default;
    server = api.listen(0,'127.0.0.1'); await new Promise(resolve=>server.once('listening',resolve));
    win = new BrowserWindow({show:false,width:1100,height:1000,webPreferences:{backgroundThrottling:false}});
    const js = code=>win.webContents.executeJavaScript(code,true);
    const wait = async code=>{const end=Date.now()+15000;while(Date.now()<end){if(await js(`Boolean(${code})`))return;await new Promise(resolve=>setTimeout(resolve,50));}throw Error('Timeout: '+code);};
    const click = text=>js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing button');b.click();})()`);
    await win.loadURL(`http://127.0.0.1:${server.address().port}`);
    await wait("document.body.innerText.includes('Your shop at a glance')");
    await click('Products & stock'); await wait("document.querySelector('[aria-label=\"Filter by brand\"]')");
    await click('Add product');
    await js(`window.stoppedStreams=0;window.cameraConstraints=[];window.testCode=null;
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async constraints=>{
        window.cameraConstraints.push(constraints);const fixture=window.testCode;
        const canvas=document.createElement('canvas');canvas.width=1000;canvas.height=480;
        const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,1000,480);ctx.fillStyle='black';
        if(fixture.qr){const img=new Image();img.src=fixture.qr;await img.decode();ctx.drawImage(img,320,60,360,360);}
        else if(fixture.bits){for(let i=0;i<fixture.bits.length;i++)if(fixture.bits[i]==='1')ctx.fillRect(200+i*4,150,4,160);}
        else{let x=100;fixture.widths.forEach((width,index)=>{if(index%2===0)ctx.fillRect(x,150,width*3,160);x+=width*3;});}
        let output=canvas;
        if(fixture.rotate){output=document.createElement('canvas');output.width=480;output.height=1000;const rotated=output.getContext('2d');rotated.translate(480,0);rotated.rotate(Math.PI/2);rotated.drawImage(canvas,0,0);}
        const stream=output.captureStream(10),timer=setInterval(()=>output.getContext('2d').drawImage(output,0,0),100);
        const track=stream.getVideoTracks()[0],stop=track.stop.bind(track);let stopped=false;
        track.stop=()=>{if(!stopped){stopped=true;window.stoppedStreams++;}clearInterval(timer);stop();};return stream;
      }});void 0;`);
    await js(`window.nativeFeedbackCount=0;window.beepCount=0;window.vibrationPulses=[];
      const RealAudioContext=window.AudioContext;
      window.AudioContext=class extends RealAudioContext{createOscillator(){const oscillator=super.createOscillator(),start=oscillator.start.bind(oscillator);oscillator.start=(...args)=>{window.beepCount++;return start(...args);};return oscillator;}};
      Object.defineProperty(navigator,'vibrate',{configurable:true,value:duration=>{window.vibrationPulses.push(duration);return true;}});void 0;`);
    const cases = [
      { name:'EAN-13', text:'5901234123457', bits:eanBits('5901234123457') },
      { name:'EAN-8', text:'96385074', bits:eanBits('96385074') },
      { name:'UPC-A', text:'012345678905', bits:eanBits('0012345678905') },
      { name:'Code 128', text:'SHOPSUITE-12345', widths:code128Widths('SHOPSUITE-12345') },
      { name:'Code 39', text:'ZV12345', widths:code39Widths('ZV12345') },
      { name:'rotated EAN-13', text:'5901234123457', bits:eanBits('5901234123457'), rotate:true },
      { name:'QR code', text:'SHOPSUITE-QR-12345', qr:await QRCode.toDataURL('SHOPSUITE-QR-12345',{margin:4,width:360}) },
    ];
    for(const [index,fixture] of cases.entries()){
      await js(`window.testCode=${JSON.stringify(fixture)};window.ShopSuiteAndroid=${index<3?'({scanFeedback:()=>{window.nativeFeedbackCount++;}})':index===6?'({scanFeedback:()=>{throw Error("Native unavailable");}})':'undefined'};void 0;`);
      await click('Scan product barcode with camera');
      await wait("!document.querySelector('select[aria-label=\"Code type\"]')");
      const value=await js("[...document.querySelectorAll('[role=dialog] .shop-field')].find(f=>f.querySelector('span')?.textContent==='Item code / barcode').querySelector('input').value");
      assert.equal(value,fixture.text,fixture.name);
      console.log('PASS camera stream decode:',fixture.name, value);
    }
    assert.equal(await js('window.stoppedStreams'),cases.length);
    assert.equal(await js('window.nativeFeedbackCount'),3);
    assert.equal(await js('window.beepCount'),4);
    assert.deepEqual(await js('window.vibrationPulses'),[100,100,100,100]);
    await js('window.ShopSuiteAndroid=undefined;void 0;');
    await js(`window.testCode=${JSON.stringify(cases.at(-1))};`);
    await click('Scan product barcode with camera');
    await js("(()=>{const e=document.querySelector('select[aria-label=\"Code type\"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'barcode');e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await new Promise(resolve=>setTimeout(resolve,1200));
    assert.ok(await js("!!document.querySelector('select[aria-label=\"Code type\"]')"),'Barcode-only mode must ignore QR');
    await click('Cancel');
    await js(`window.testCode=${JSON.stringify(cases[3])};`);
    await click('Scan product barcode with camera');
    await js("(()=>{const e=document.querySelector('select[aria-label=\"Code type\"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'qr');e.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await new Promise(resolve=>setTimeout(resolve,1200));
    assert.ok(await js("!!document.querySelector('select[aria-label=\"Code type\"]')"),'QR-only mode must ignore barcode');
    await click('Cancel');
    assert.equal(await js('window.nativeFeedbackCount'),3);
    assert.equal(await js('window.beepCount'),4,'No beep on format mismatch or cancellation');
    assert.deepEqual(await js('window.vibrationPulses'),[100,100,100,100]);
    await js("window.testCode={bits:'0'};void 0;");
    await click('Scan product barcode with camera');
    await js("(()=>{const e=[...document.querySelectorAll('[role=dialog] .shop-field')].find(f=>f.querySelector('span')?.textContent==='Enter barcode manually').querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'MANUAL-123');e.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await click('Use barcode');
    assert.equal(await js('window.beepCount'),4,'No scan beep on manual entry');
    assert.ok(await js('window.cameraConstraints.every(c=>c.audio===false && c.video.facingMode.ideal===\'environment\' && c.video.width.ideal===1920)'));
    console.log('PASS: actual EAN-13, EAN-8, UPC-A, Code 128, Code 39, rotated barcode and QR decoding; format filters, camera cleanup, exactly one native/browser feedback per scan, native fallback, and no feedback on cancel/manual entry. No shop records changed.');
    win.destroy();server.close();app.exit(0);
  }catch(error){console.error(error);win?.destroy();server?.close();app.exit(1);}
});
