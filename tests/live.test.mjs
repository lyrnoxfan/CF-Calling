import {before,after,afterEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {open} from 'node:fs/promises';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';

const port=process.env.TEST_LIVE_PORT||'8791';
const turnPort=Number(process.env.TEST_LIVE_TURN_PORT||3479);
if(!Number.isInteger(turnPort)||turnPort<1||turnPort>65535)throw Error('Invalid TEST_LIVE_TURN_PORT');
const base='http://localhost:'+port, relay=process.env.TEST_LIVE_RELAY==='1', desktop=process.env.TEST_LIVE_DESKTOP==='1';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const wrangler='node_modules/wrangler/bin/wrangler.js';
let temp,app,turn,browser,pa,pb,pc,rid;
const errors=[];
const opt=(...args)=>['--var',...args];
const api=(page,url,data)=>page.evaluate(async({url,data})=>{const r=await fetch(url,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});return {status:r.status,body:await r.json()}},{url,data});
const room=()=>`/api/r/${rid}`;
const close=async page=>{if(await page.locator('#liveDialog').isVisible())await page.locator('#liveCancel').click()};
const openTool=async(page,id)=>{await page.locator('#moreToggle').click();await page.locator(id).click();await page.locator('#livePeer option').first().waitFor({state:'attached'})};
const dialogStatus=(page,substring,timeout=30000)=>page.waitForFunction(s=>document.querySelector('#liveStatus').textContent.includes(s),substring,{timeout});
const openSession=async page=>{await page.locator('#liveStart').click();await pb.locator('#liveAccept').waitFor();await pb.locator('#liveAccept').click()};

before(async()=>{
 temp=mkdtempSync(join(tmpdir(),'blue-room-live-'));const secret=randomBytes(32).toString('hex');
 const cfg=['--var',`APP_SECRET:${secret}`,'--var','DEV_LOCAL:true'];
 const persist=join(temp,'state');execFileSync(process.execPath,[wrangler,'d1','migrations','apply','chat','--local','--persist-to',persist],{stdio:'pipe'});
 if(relay){const turnSecret=randomBytes(32).toString('hex');turn=spawn('turnserver',['-n','--no-cli','--no-tls','--no-dtls','--no-tcp-relay','--listening-ip=127.0.0.1','--relay-ip=127.0.0.1','--listening-port='+turnPort,'--min-port=55000','--max-port=55100','--realm=local.test','--use-auth-secret',`--static-auth-secret=${turnSecret}`,'--allow-loopback-peers','--no-multicast-peers','--relay-threads=1','--pidfile='+join(temp,'turn.pid'),'--log-file='+join(temp,'turn.log')],{stdio:'ignore'});
 for(const v of ['LIVE_RELAY_ENABLED:true',`LIVE_TURN_URL:turn:127.0.0.1:${turnPort}?transport=udp`,`LIVE_TURN_SECRET:${turnSecret}`])cfg.push(...opt(v));}
 app=spawn(process.execPath,[wrangler,'dev','--port',port,'--persist-to',persist,...cfg],{stdio:['ignore','pipe','pipe']});let logs='';app.stdout.on('data',d=>logs+=d);app.stderr.on('data',d=>logs+=d);
 let up=false;for(let i=0;i<60;i++){try{if((await fetch(base)).ok){up=true;break}}catch{}await wait(500)}assert.ok(up,logs);
 browser=await chromium.launch({headless:!desktop,args:['--no-sandbox','--no-proxy-server','--allow-loopback-in-peer-connection','--disable-gpu','--disable-features=WebRTCPipeWireCapturer','--auto-select-tab-capture-source-by-title=Live QA source']});
 [pa,pb,pc]=await Promise.all(Array.from({length:3},async()=>{
  const c=await browser.newContext();const p=await c.newPage();p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(()=>{const Native=RTCPeerConnection;window.livePCs=[];window.RTCPeerConnection=class extends Native{constructor(v){super(v);window.livePCs.push(this)}}});return p;
 }));
 for(const [i,p] of [pa,pb,pc].entries()){await p.goto(base);await p.locator('#nickname').fill(`在线用户${i}`);await p.locator('#entryForm button').click();await p.waitForFunction(()=>document.getElementById('connection').textContent.includes('已建立'))}
 const created=await api(pa,'/api/rooms',{name:'实时协作测试',password:'test-password-live'});assert.equal(created.status,201);rid=created.body.id;
 assert.equal((await api(pb,room()+'/join',{password:'test-password-live'})).status,200);
 await Promise.all([pa,pb].map(async p=>{await p.goto(base+'/?room='+rid);await p.waitForFunction(()=>document.getElementById('connection').textContent.includes('已建立')&&document.getElementById('count').textContent==='2 人在线')}));
 // Keep native createWritable/OPFS I/O; replace only the platform-specific save dialog.
 await pb.evaluate(opfsPicker);
},{timeout:60000});
after(async()=>{await browser?.close();app?.kill('SIGTERM');turn?.kill('SIGTERM');if(app&&app.exitCode===null)await new Promise(r=>app.once('exit',r));if(temp)rmSync(temp,{recursive:true,force:true});assert.deepEqual(errors,[])});

afterEach(async t=>{
 if(t.error)for(const p of [pa,pb])if(p)console.error('Live diagnostic',await p.evaluate(()=>({status:document.querySelector('#liveStatus')?.textContent, connections: window.livePCs.map(p=>({
   state:p.connectionState,gather:p.iceGatheringState,signal:p.signalingState,
   local:(p.localDescription?.sdp.match(/^a=candidate:/gm)||[]).length,
   remote:(p.remoteDescription?.sdp.match(/^a=candidate:/gm)||[]).length
  }))})).catch(()=>null));
 for(const p of [pa,pb])if(p)await close(p).catch(()=>{});
});

test('private room signal isolation, explicit acceptance and cancellation',async()=>{
 assert.equal((await api(pc,room()+'/live-relay',{})).status,403);
 assert.equal((await api(pa,'/api/r/lobby/live-relay',{})).status,503);
 await openTool(pa,'#liveScreenMenu');await pa.locator('#liveStart').click();await pb.locator('#liveAccept').waitFor();
 assert.equal(await pb.evaluate(()=>window.livePCs.length),0);assert.equal(await pc.locator('#liveDialog').isVisible(),false);await pb.locator('#liveCancel').click();await dialogStatus(pa,'对方已拒绝');await close(pa);
});

async function offerBytes(name, buffer, mode='direct'){
 await openTool(pa,'#liveFileMenu');await pa.locator('#liveMode').selectOption(mode);
 await pa.locator('#liveFile').setInputFiles({name,mimeType:'application/octet-stream',buffer});
 await openSession(pa);await pb.locator('#liveSave').waitFor({timeout:20000});
}
const opfsPicker=()=>{window.showSaveFilePicker=async({suggestedName})=>(await navigator.storage.getDirectory()).getFileHandle(suggestedName,{create:true})};

test('a dismissed old picker must not cancel a new transfer', {timeout:55000}, async()=>{
 await pb.evaluate(()=>{window.showSaveFilePicker=()=>new Promise((_,reject)=>{window.rejectOldPicker=reject})});
 try{
  await offerBytes('old.bin',Buffer.from('old'));await pb.locator('#liveSave').click();
  await pb.waitForFunction(()=>typeof window.rejectOldPicker==='function');
  await close(pa);
  // The data channel may close before the WebSocket end signal arrives.
  await pb.waitForFunction(()=>document.querySelector('#liveSetup').hidden===false);
  assert.match(await pb.textContent('#liveStatus'),/^(对方已结束传输|传输连接已结束(，未接收文件)?)$/);
  await close(pb);
  await offerBytes('new.bin',Buffer.from('new'));
  await pb.evaluate(async()=>{window.rejectOldPicker(new DOMException('用户取消','AbortError'));await new Promise(r=>setTimeout(r,0))});
  assert.equal(await pb.locator('#liveSave').isVisible(),true);
  await pb.evaluate(opfsPicker);await pb.locator('#liveSave').click();await dialogStatus(pa,'对方已保存');
 }finally{await pb.evaluate(opfsPicker)}
});

test('saved file remains confirmed locally if the final acknowledgement cannot be sent', {timeout:40000},async()=>{
 const name='ack-lost.bin', input=Buffer.from('saved even if peer cannot be notified');
 await pb.evaluate(()=>{
  window.liveOriginalSend=RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send=function(data){
   if(typeof data==='string'&&JSON.parse(data).op==='done')throw new DOMException('test connection closed','InvalidStateError');
   return window.liveOriginalSend.call(this,data);
  };
 });
 try{
  await offerBytes(name,input);await pb.locator('#liveSave').click();await dialogStatus(pb,'已保存 '+name);
  const actual=await pb.evaluate(async name=>{const f=await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile();return f.text()},name);
  assert.equal(actual,input.toString());
  assert.equal((await pa.locator('#liveStatus').textContent()).includes('对方已保存'),false);
 }finally{await pb.evaluate(()=>{RTCDataChannel.prototype.send=window.liveOriginalSend;delete window.liveOriginalSend})}
});

for(const mode of ['direct','relay'])test(`${mode}: interrupted write preserves destination and can be restarted`,{skip:mode==='relay'&&!relay,timeout:65000},async()=>{
 const name='interrupted.'+mode;
 await pb.evaluate(async name=>{
  const handle=await (await navigator.storage.getDirectory()).getFileHandle(name,{create:true});
  const initial=await handle.createWritable();await initial.write('original');await initial.close();
  window.showSaveFilePicker=async()=>({createWritable:async()=>{
   const writer=await handle.createWritable();return {
    write:async data=>{await writer.write(data);window.liveWriteStarted=true;await new Promise(r=>{window.releaseLiveWrite=r})},
    abort:async()=>{await writer.abort();window.liveWriteAborted=true}, close:()=>writer.close()
   };
  }});
 },name);
 const input=randomBytes(1024*1024+29);
 try{
  await offerBytes(name,input,mode);await pb.locator('#liveSave').click();await pb.waitForFunction(()=>window.liveWriteStarted===true);
  assert.equal(await pb.isVisible('#liveTransfer'),true);
  assert.equal(await pb.textContent('#liveName'),name);
  assert.equal(await pb.textContent('#livePercent'),'0%');
  await pb.evaluate(()=>window.livePCs.at(-1).close());
  await pb.waitForFunction(()=>window.liveWriteAborted===true);await dialogStatus(pb,'传输连接已结束');await pb.evaluate(()=>window.releaseLiveWrite?.());
  const read=()=>pb.evaluate(async name=>{const f=await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile();return f.text()},name);
  assert.equal(await read(),'original');
  await pb.evaluate(opfsPicker);await close(pb);await close(pa);
  await offerBytes(name,input,mode);await pb.locator('#liveSave').click();await dialogStatus(pa,'对方已保存');
  const saved=await pb.evaluate(async name=>{const f=await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile();return [f.size,[...new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('')]},name);
  assert.deepEqual(saved,[input.length,createHash('sha256').update(input).digest('hex')]);
 }finally{await pb.evaluate(()=>{window.releaseLiveWrite?.();delete window.liveWriteStarted;delete window.liveWriteAborted});await pb.evaluate(opfsPicker)}
});

for(const mode of ['direct','relay'])test(`${mode}: streaming byte-for-byte file and no persisted chat attachment`,{skip:mode==='relay'&&!relay,timeout:120000},async()=>{
 const size=mode==='direct'?64*1024*1024+23:2*1024*1024+19;
 const filename='unknown-format.'+mode;const origin=join(temp,filename);
 const input=await open(origin,'w');const hash=createHash('sha256');for(let at=0;at<size;){const part=randomBytes(Math.min(1024*1024,size-at));await input.write(part);hash.update(part);at+=part.length}await input.close();
 await openTool(pa,'#liveFileMenu');await pa.locator('#liveMode').selectOption(mode);await pa.locator('#liveFile').setInputFiles(origin);await openSession(pa);await pb.locator('#liveSave').waitFor({timeout:20000});
 const pair=await pb.evaluate(async()=>{const stats=await window.livePCs.at(-1).getStats();const tr=[...stats.values()].find(v=>v.type==='transport'&&v.selectedCandidatePairId);const v=stats.get(tr.selectedCandidatePairId);return [stats.get(v.localCandidateId).candidateType,stats.get(v.remoteCandidateId).candidateType]});
 if(mode==='relay')assert.deepEqual(pair,['relay','relay']);else assert.equal(pair.includes('relay'),false);
 await pb.locator('#liveSave').click();await dialogStatus(pa,'对方已保存',90000);await dialogStatus(pb,'已保存');
 const result=await pb.evaluate(async name=>{const file=await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile();const h=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());return [file.size,[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('')]},filename);assert.deepEqual(result,[size,hash.digest('hex')]);
 assert.equal((await api(pa,room()+'/history')).body.messages.length,0);
 await close(pa);await close(pb);
});

for(const mode of ['direct','relay'])test(`${mode}: real desktop screen-capture API sends live video and stops on demand`,{skip:!desktop||(mode==='relay'&&!relay),timeout:45000},async()=>{
 const page=await pa.context().newPage();await page.setContent('<title>Live QA source</title><h1>Live screen capture QA</h1><p>Virtual desktop Chromium tab</p>');await pa.bringToFront();
 await openTool(pa,'#liveScreenMenu');await pa.locator('#liveMode').selectOption(mode);await openSession(pa);await pa.bringToFront();await pa.locator('#liveCapture').click();
 await pb.waitForFunction(()=>{const v=document.getElementById('liveVideo');return v.videoWidth>0&&v.currentTime>0});
 await pa.locator('#liveCancel').click();await dialogStatus(pb,'屏幕共享已结束');assert.equal(await pb.locator('#liveVideo').isVisible(),false);await close(pb);await page.close();
});

test('desktop shortcut shares a simulated screen over WebRTC and stops the source track', {timeout:45000}, async()=>{
 // Only the OS picker is substituted. Both peers use real browser tracks, codecs and ICE.
 await pa.evaluate(()=>{
  const devices=navigator.mediaDevices, original=devices.getDisplayMedia;
  devices.getDisplayMedia=async options=>{
   window.pickerOptions=options;
   const canvas=document.createElement('canvas');
   canvas.width=320;canvas.height=180;
   const ctx=canvas.getContext('2d');
   let frame=0;
   const timer=setInterval(()=>{
    ctx.fillStyle=frame++%2?'#187c64':'#126a51';
    ctx.fillRect(0,0,320,180);
   },100);
   const stream=canvas.captureStream(10);
   window.sharedTrack=stream.getVideoTracks()[0];
   window.cleanCapture=()=>{clearInterval(timer);window.sharedTrack.stop()};
   return stream;
  };
  window.restorePicker=()=>{devices.getDisplayMedia=original;window.cleanCapture?.()};
 });
 try{
  await pa.click('#shareScreen');await pa.locator('#livePeer option').first().waitFor({state:'attached'});
  await pa.selectOption('#liveMode','direct');await openSession(pa);
  await pa.locator('#liveCapture').waitFor();
  assert.equal(await pa.evaluate(()=>window.pickerOptions),undefined);
  await pa.click('#liveCapture');
  await pb.waitForFunction(()=>{const v=document.querySelector('#liveVideo');return v.videoWidth>0&&v.currentTime>0});
  assert.deepEqual(await pa.evaluate(()=>window.pickerOptions),{video:true,audio:false});
  await pa.click('#liveCancel');await dialogStatus(pb,'屏幕共享已结束');
  assert.equal(await pa.evaluate(()=>window.sharedTrack.readyState),'ended');
  assert.equal(await pb.isVisible('#liveVideo'),false);
 }finally{await pa.evaluate(()=>window.restorePicker())}
});

test('empty direct files complete only after the receiver saves them',{timeout:40000},async()=>{
 await offerBytes('empty.bin',Buffer.alloc(0));
 assert.equal(await pa.isVisible('#liveTransfer'),false);
 await pb.click('#liveSave');await dialogStatus(pa,'对方已保存');
 assert.equal(await pb.evaluate(async()=>{
  const file=await (await (await navigator.storage.getDirectory()).getFileHandle('empty.bin')).getFile();
  return file.size
 }),0);
 assert.equal(await pa.locator('#liveFile').evaluate(input=>input.files.length),0);
});

// The second peer replaces the hosted SFU only. Chromium negotiates both real
// connections, encodes the virtual devices and decodes their returned tracks.
for(const kind of ['audio','video'])test(kind+' call transmits and receives RTP before hangup',{timeout:55000},async t=>{
 const media=await chromium.launch({headless:!desktop,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--allow-loopback-in-peer-connection','--autoplay-policy=no-user-gesture-required']});
 t.after(()=>media.close());
 const page=await media.newPage();
 await page.route('**/app.js',route=>route.fulfill({contentType:'text/javascript',body:''}));
 await page.goto(base);
 const result=await page.evaluate(async kind=>{
  const {CallUI}=await import('/call.js');
  const rx=new RTCPeerConnection(),tx=new RTCPeerConnection(),incoming=[],notices=[];
  const peer={id:'peer',nickname:'回环',tracks:[]};
  const call={id:'local',owner:'self',kind,created:Date.now(),members:[peer],joined:true,cap:'test'};
  const gather=async pc=>{
   if(pc.iceGatheringState!=='complete')await new Promise(resolve=>{
    pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete')resolve()}
   });
   return pc.localDescription.toJSON()
  };
  rx.ontrack=e=>incoming.push(e.track);
  const post=async (op,data)=>{
   if(op==='call-join')return {call,iceServers:[]};
   if(op==='call-publish'){
    await rx.setRemoteDescription(data.sessionDescription);
    await rx.setLocalDescription(await rx.createAnswer());
    return {sessionDescription:await gather(rx)}
   }
   if(op==='call-ready'){
    peer.tracks=incoming.map(track=>({kind:track.kind,trackName:'peer-'+track.kind}));
    return {}
   }
   if(op==='call-subscribe'){
    const trans=incoming.map(track=>tx.addTransceiver(track,{direction:'sendonly'}));
    await tx.setLocalDescription(await tx.createOffer());
    return {sessionDescription:await gather(tx),requiresImmediateRenegotiation:true,
     tracks:trans.map((tr,i)=>({mid:tr.mid,trackName:peer.tracks[i].trackName}))}
   }
   if(op==='call-answer'){await tx.setRemoteDescription(data.sessionDescription);return {}}
   if(op==='call-heartbeat')return {call};
   throw Error(op)
  };
  const ui=new CallUI({self:()=>({id:'self',nickname:'本机'}),room:()=> 'lobby',post,notice:v=>notices.push(v)});
  clearInterval(ui.poll);ui.postState=async()=>({call});ui.call=call;
  ui.release=()=>{};
  try{
   await ui.join();
   if(!ui.sub)throw Error('subscribe failed '+notices.join(','));
   const tracks=ui.local.getTracks();
   const received=async pc=>[...await pc.getStats()].map(([,v])=>v)
    .filter(v=>v.type==='inbound-rtp'&&v.packetsReceived>0&&(v.kind!=='video'||v.framesDecoded>0))
    .map(v=>v.kind).sort();
   let published=[],subscribed=[];
   for(let i=0;i<70;i++){
    published=await received(rx);subscribed=await received(ui.sub);
    if(subscribed.length===tracks.length&&published.length===tracks.length)break;
    await new Promise(r=>setTimeout(r,150))
   }
   if(kind==='video'){
     const camera=ui.local.getVideoTracks()[0],mic=ui.local.getAudioTracks()[0];
     camera.enabled=false;mic.enabled=false;
     const canvas=document.createElement('canvas');
     canvas.width=360;canvas.height=640;
     const screen=canvas.captureStream(10);
     navigator.mediaDevices.getDisplayMedia=async()=>screen;
     const sender=ui.pub.getSenders().find(s=>s.track.kind==='video');
     await ui.toggleDisplay();
     if(sender.track!==screen.getVideoTracks()[0]||mic.enabled)throw Error('screen replacement failed');
     canvas.getContext('2d').fillRect(0,0,360,640);
     const focus=document.querySelector('.focus-video');
     focus.click();
     if(!document.querySelector('#videos .focused'))throw Error('video not focused');
     focus.click();
     await ui.toggleDisplay();
     if(sender.track!==camera||camera.enabled||mic.enabled||screen.active)throw Error('camera privacy state lost');
     const next=canvas.captureStream(10);
     navigator.mediaDevices.getDisplayMedia=async()=>next;
     await ui.toggleDisplay();
     if(sender.track!==next.getVideoTracks()[0])throw Error('repeat capture failed');
     tracks.push(...next.getTracks())
   }
   ui.leave();
   return {published,subscribed,stopped:tracks.every(t=>t.readyState==='ended'),notices}
  }finally{ui.cleanup();rx.close();tx.close()}
 },kind);
 const expected=kind==='audio'?['audio']:['audio','video'];
 assert.deepEqual(result.published,expected,JSON.stringify(result));
 assert.deepEqual(result.subscribed,expected,JSON.stringify(result));
 assert.ok(result.stopped)
});
