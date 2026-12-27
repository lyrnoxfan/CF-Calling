import {identityLabel} from './identity.js';
import {pickSelectedPair,pathLabel} from './live-path.js';
const el=id=>document.getElementById(id);
const CHUNK=16*1024, WINDOW=512*1024;
function checkSdp(s,sdp){
 const media=[...sdp.matchAll(/^m=(\w+)/gm)].map(m=>m[1]);
 if(media.length!==1||media[0]!== (s.kind==='screen'?'video':'application'))throw Error('收到不符合邀请类型的连接');
 const candidates=[...sdp.matchAll(/^a=candidate:.*? typ (\w+)/gm)].map(m=>m[1]);
 if(s.mode==='relay'&&!candidates.includes('relay'))throw Error('中继模式没有可用的 relay 候选：请检查 TURN 配置或改用 P2P 直连');
 if(candidates.some(c=>s.mode==='relay'?c!=='relay':c==='relay'))throw Error('收到的候选与所选连接方式不符，已拒绝');
}
const route=mode=>mode==='relay'?'服务器中继':'P2P 直连';
const bytes=n=>n.toLocaleString('zh-CN')+' 字节';
function size(n){
 if(n<1024)return bytes(Math.round(n));
 const units=['KiB','MiB','GiB','TiB','PiB'];
 let i=0,value=n/1024;
 while(value>=1024&&i<units.length-1){value/=1024;i++}
 return Number(value.toFixed(value>=100?0:1))+' '+units[i]
}
function eta(seconds){
 if(seconds<60)return Math.ceil(seconds)+' 秒';
 if(seconds<3600)return Math.ceil(seconds/60)+' 分钟';
 return Math.floor(seconds/3600)+' 小时 '+Math.floor(seconds%3600/60)+' 分钟'
}
function transferPace(s,at,now){
 if(at===s.total)return '';
 if(!s.sample)s.sample={at,now};
 const elapsed=now-s.sample.now;
 if(elapsed>=1000){
  const rate=(at-s.sample.at)*1000/elapsed;
  s.rate=s.rate?s.rate*0.65+rate*0.35:rate;
  s.sample={at,now}
 }
 if(!s.rate)return '';
 return size(s.rate)+'/秒 · 约剩 '+eta((s.total-at)/s.rate)
}
const filename=name=>name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'_').replace(/[. ]+$/,'').slice(0,150)||'download';
export class LiveTools {
 constructor({send,post}){
  this.send=send;this.post=post;this.peers=[];
  el('liveScreenMenu').onclick=()=>this.open('screen');el('liveFileMenu').onclick=()=>this.open('file');
  el('liveFile').onchange=()=>this.describeFile();
  el('liveMode').onchange=()=>this.describeRoute();
  el('liveMinimize').onclick=()=>this.minimize();
  el('liveRestore').onclick=()=>this.restore();
  el('liveDockStop').onclick=()=>{
   if(this.active)this.stop('已手动结束',true);
   this.dismissDock()
  };
  el('liveDialog').addEventListener('close',()=>{
   if(el('liveDialog').open||this.docked)return;
   if(this.active)this.stop('',true);
   this.status('')
  });
  el('livePeer').onchange=()=>{this.reselect=false;this.describeFile();this.setupStatus()};
  el('liveStart').onclick=()=>this.start().catch(e=>this.fail(e));
  el('liveAccept').onclick=()=>this.accept().catch(e=>this.fail(e));
  el('liveSave').onclick=()=>{const s=this.active;this.save(s).catch(e=>this.fail(e,s))};
  el('liveCancel').onclick=()=>{this.stop('已结束',true);el('liveDialog').close()};
  el('liveDialog').addEventListener('cancel',event=>{
   if(this.canMinimize()){event.preventDefault();this.minimize()}
   else this.stop('已结束',true)
  });
 }
 canMinimize(){
  const s=this.active;
  if(!s)return false;
  if(s.kind==='screen')return s.pc?.connectionState==='connected';
  return ['sending','receiving','finishing'].includes(s.phase)
 }
 minimize(){
  if(!this.canMinimize())return;
  this.docked=true;
  this.drawDock();
  el('liveDialog').close();
  el('liveRestore').focus()
 }
 restore(){
  this.dismissDock();
  if(!el('liveDialog').open)el('liveDialog').showModal()
 }
 dismissDock(){
  this.docked=false;el('liveDock').hidden=true;
  el('liveDockTitle').textContent=el('liveDockDetail').textContent=''
 }
 drawDock(){
  if(!this.docked)return;
  const s=this.active;
  el('liveDock').hidden=false;
  el('liveDockStop').textContent=!s?'关闭':s.kind==='file'?'取消传输':s.direction==='send'?'停止共享':'停止观看';
  el('liveDockTitle').textContent=el('liveTitle').textContent+(s?' · '+s.identity:'');
  const amount=s?.kind==='file'&&!el('liveTransfer').hidden?' · '+el('livePercent').textContent:'';
  el('liveDockDetail').textContent=el('liveStatus').textContent+amount
 }
 reset(){clearTimeout(this.lease);this.reselect=false;el('livePeer').replaceChildren();this.own=null;this.peers=[];this.relay=false;this.stop('聊天室连接已断开',false);this.draw()}
 status(text){
  const node=el('liveStatus');
  if(node.textContent!==text)node.textContent=text;
  el('liveMinimize').hidden=!this.canMinimize();
  this.drawDock()
 }
 describeRoute(){
  el('liveRouteHint').textContent=el('liveMode').value==='relay'
   ?'媒体和文件通过中继服务器传送，适合直连受限的网络。'
   :'直连时对方可能看到你的网络地址。'+(this.relay?'需要隐藏地址时可选择服务器中继。':'当前会话未开启服务器中继。')
 }
 describeFile(){
  const file=el('liveFile').files[0];
  el('liveFileSummary').textContent=file?filename(file.name)+' · '+size(file.size):'尚未选择文件';
  el('liveStart').disabled=!this.own||!el('livePeer').value||(this.kind==='file'&&!file)
 }
 setupStatus(){
  this.status(!this.own?'等待会话连接。':!this.peers.length?'暂无其他在线成员。请等待对方上线。':
   !el('livePeer').value?'请重新选择在线成员。':'选择在线成员，接受邀请后开始连接。')
 }
 ready(v){this.own=v.livePeer;this.relay=v.liveRelay;clearTimeout(this.lease);const lease=()=>{const left=this.leaseEnd-performance.now();if(left<=0)this.reset();else this.lease=setTimeout(lease,Math.min(left,2147483647))};this.leaseEnd=performance.now()+v.liveLease;lease();this.draw()}
 presence(peers,ownSid){const wasAvailable=!!this.peers.length,editing=!this.active&&el('liveDialog').open;this.peers=(peers||[]).filter(p=>p.id!==ownSid);if(this.active&&!this.peers.some(p=>p.peer===this.active.to))this.stop('对方已断开',false);this.draw();if(editing&&(wasAvailable!==!!this.peers.length||!el('livePeer').value))this.setupStatus()}
 open(kind){
  el('roomMore').hidden=true;el('moreToggle').setAttribute('aria-expanded','false');
  if(this.active&&this.docked){this.restore();return}
  this.dismissDock();
  this.kind=kind;
  this.draw();
  if(!this.active)this.setupStatus();
  if(!el('liveDialog').open)el('liveDialog').showModal()
 }
 draw(){const s=this.active,kind=s?.kind||this.kind, setup=!s;el('liveTitle').textContent=kind==='screen'?'屏幕共享':'大文件直传';el('liveHint').textContent=kind==='screen'?'仅共享画面，不含声音':'直接传送，不写入聊天记录';
 el('liveSetup').hidden=!setup;el('liveFileLabel').hidden=kind!=='file';el('liveStart').disabled=!this.own||!this.peers.length;el('liveAccept').hidden=s?.phase!=='incoming';el('liveSave').hidden=s?.phase!=='save';el('liveCancel').textContent=s?.phase==='incoming'?'拒绝':s?'结束':'关闭';el('liveRelayOption').disabled=!this.relay;if(!this.relay)el('liveMode').value='direct';
 const list=el('livePeer'), current=list.value;list.replaceChildren();for(const p of this.peers){const item=document.createElement('option');item.value=p.peer;item.textContent=identityLabel(p.nickname,p.id)+' · '+p.peer.slice(0,6);list.append(item)}if(this.peers.some(p=>p.peer===current))list.value=current;
 else if(current||this.reselect){
  this.reselect=true;
  const prompt=document.createElement('option');
  prompt.textContent='请重新选择成员';prompt.value='';prompt.disabled=true;
  list.prepend(prompt);list.value=''
 }
 this.describeRoute();
 el('liveRecipient').hidden=!s;
 if(s){
  el('liveDirection').textContent=s.direction==='send'?(kind==='screen'?'共享给':'发送给'):(kind==='screen'?'共享者':'发送人');
  el('liveIdentity').textContent=s.identity
 }
 this.describeFile();
 }
 signal(s,op,extra={}){this.send({type:'live',to:s.to,key:s.key,op,...extra})}
 renew(s){
  clearTimeout(s.timer);
  s.timer=setTimeout(()=>{if(this.active===s)this.stop('操作超时，请重新发起',true)},90_000)
 }
 create(fields){
  el('liveTransfer').hidden=true;
  const peer=this.peers.find(p=>p.peer===fields.to);
  const identity=peer?identityLabel(peer.nickname,peer.id)+' · '+peer.peer.slice(0,6):'';
  const s={...fields,identity,chain:Promise.resolve(),offset:0,ack:0};
  this.dismissDock();this.active=s;this.renew(s);this.draw();return s
 }
 async start(){if(this.active||!this.own)return;const to=el('livePeer').value,kind=this.kind,mode=el('liveMode').value,file=el('liveFile').files[0];if(!this.peers.some(p=>p.peer===to))return;if(kind==='file'&&!file)throw Error('请先选文件');if(!window.RTCPeerConnection)throw Error('浏览器不支持实时直连');if(mode==='relay'&&!this.relay)throw Error('当前会话未启用中继');if(kind==='screen'&&!navigator.mediaDevices?.getDisplayMedia)throw Error('此浏览器不能共享屏幕，请使用桌面浏览器');
  const s=this.create({to,key:crypto.randomUUID(),kind,mode,file,direction:'send',phase:'waiting'});this.status('等待对方接受 · '+route(mode));this.signal(s,'invite',{kind,mode});
 }
 async accept(){const s=this.active;if(s?.phase!=='incoming')return;if(s.kind==='file'&&!window.showSaveFilePicker)throw Error('此浏览器无法流式保存文件，请改用桌面版 Chrome 或 Edge');this.renew(s);s.phase='negotiating';this.draw();this.status('正在连接 · '+route(s.mode));this.signal(s,'accept')}
 async event(v){const {from,key,op}=v;const peer=this.peers.find(p=>p.peer===from);if(!peer)return;
  if(op==='invite'){if(this.active){this.signal({to:from,key},'end');return}if(v.mode==='relay'&&!this.relay){this.signal({to:from,key},'end');return}if(!window.RTCPeerConnection){this.signal({to:from,key},'end');return}
   const s=this.create({to:from,key,kind:v.kind,mode:v.mode,direction:'receive',phase:'incoming'});this.open(v.kind);this.status(`${identityLabel(peer.nickname,peer.id)} 邀请你${s.kind==='screen'?'观看屏幕':'接收文件'} · ${route(s.mode)}`);return;
  }
  const s=this.active;if(!s||s.to!==from||s.key!==key)return;
  if(op==='end'){
   this.stop(s.phase==='waiting'?'对方已拒绝或暂时无法接受':s.kind==='screen'?'屏幕共享已结束':'对方已结束传输',false);
   return
  }
  if(op==='accept'&&s.phase==='waiting'&&s.direction==='send'){
   this.renew(s);
   if(s.kind==='screen'){s.phase='capture';this.draw();el('liveCapture').hidden=false;el('liveCapture').onclick=()=>this.capture(s).catch(e=>this.fail(e,s));this.status('对方已接受。点击选择要共享的屏幕。');return}
   s.phase='negotiating';this.status('正在连接 · '+route(s.mode));await this.offer(s);return;
  }
  if(op==='offer'&&s.phase==='negotiating'&&s.direction==='receive'){
   checkSdp(s,v.sdp);this.renew(s);s.phase='answering';const pc=await this.connect(s);if(!pc)return;await pc.setRemoteDescription({type:'offer',sdp:v.sdp});await pc.setLocalDescription(await pc.createAnswer());await this.gather(s);if(this.active===s){checkSdp(s,pc.localDescription.sdp);this.signal(s,'answer',{sdp:pc.localDescription.sdp});this.checkRoute(s)};return;
  }
  if(op==='answer'&&s.phase==='offered'&&s.direction==='send'){
   checkSdp(s,v.sdp);
   s.phase='answering';
   await s.pc.setRemoteDescription({type:'answer',sdp:v.sdp});
   this.checkRoute(s)
  }
 }
 async capture(s){
  if(this.active!==s||s.phase!=='capture')return;
  s.phase='picking';el('liveCapture').hidden=true;
  this.status('请在浏览器中选择要共享的画面');
  const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:false});
  if(this.active!==s){stream.getTracks().forEach(t=>t.stop());return}
  s.stream=stream;
  const track=stream.getVideoTracks()[0];
  if(!track||track.readyState==='ended')throw Error('未获得可用的屏幕画面，请重试');
  if('contentHint' in track)track.contentHint='detail';
  this.status('正在连接 · '+route(s.mode));
  this.watchScreen(s,track);
  await this.offer(s)
 }
 screenStatus(s){
  if(this.active!==s||s.drop||s.pc?.connectionState!=='connected')return;
  const label=s.playBlocked?'点击播放以查看屏幕':s.screenTrack?.muted?'画面暂时中断，等待恢复':
   s.direction==='send'?'正在共享屏幕':'正在观看屏幕';
  this.status(label+' · '+this.route(s))
 }
 watchScreen(s,track){
  s.screenTrack=track;
  const current=()=>this.active===s&&s.screenTrack===track;
  track.addEventListener('ended',()=>{
   if(current())this.stop('屏幕共享已停止',true)
  },{once:true});
  track.onmute=track.onunmute=()=>{if(current())this.screenStatus(s)}
 }
 receiveScreen(s,track){
  if(this.active!==s||track.kind!=='video'||s.screenTrack){track.stop();return}
  if(track.readyState==='ended'){this.stop('屏幕共享已停止',true);return}
  this.watchScreen(s,track);
  const video=el('liveVideo');
  video.srcObject=new MediaStream([track]);video.hidden=false;
  video.onplaying=()=>{
   if(this.active===s){s.playBlocked=false;this.screenStatus(s)}
  };
  video.play().catch(e=>{
   if(this.active===s&&e.name==='NotAllowedError'){s.playBlocked=true;this.screenStatus(s)}
  })
 }
 async connect(s){if(!window.RTCPeerConnection)throw Error('浏览器不支持实时直连');const iceServers=s.mode==='relay'?(await this.post('live-relay')).iceServers:[{urls:'stun:stun.cloudflare.com:3478'}];if(this.active!==s)return;
  const pc=s.pc=new RTCPeerConnection({iceTransportPolicy:s.mode==='relay'?'relay':'all',iceServers});
  pc.onicecandidateerror=e=>{if(this.active===s&&!s.iceError&&e.errorCode)s.iceError='ICE '+e.errorCode+(e.errorText?' '+e.errorText:'')};
  pc.onconnectionstatechange=()=>{if(this.active!==s)return;const state=pc.connectionState;if(state==='connected'){const recovered=!!s.drop;clearTimeout(s.drop);s.drop=null;this.path(s);clearTimeout(s.pathTimer);s.pathTimer=setTimeout(()=>{if(this.active===s)this.path(s)},1500);if(s.kind==='screen'){clearTimeout(s.timer);this.screenStatus(s)}else if(recovered){if(['receiving','sending','finishing'].includes(s.phase)){s.lastPaint=0;this.progress(s);this.pump(s).catch(e=>this.fail(e,s))}else if(s.phase==='save')this.status(`${s.name} · ${bytes(s.total)} · ${route(s.mode)}`);else if(s.phase==='meta')this.status('等待对方选择保存位置')}}
   if(state==='disconnected'&&s.phase!=='completed'){this.status('连接中断，等待恢复…');s.rate=0;s.sample=null;el('liveSpeed').textContent='';clearTimeout(s.drop);s.drop=setTimeout(()=>{if(this.active===s)this.stop(s.kind==='screen'?'连接中断，屏幕共享已结束':'连接中断，文件传输已取消',true)},8000)}if(state==='failed'||state==='closed')this.stop('连接失败'+(s.iceError?'（'+s.iceError+'）':'')+'，可手动切换连接方式后重试',true)};
  if(s.kind==='file'&&s.direction==='receive')pc.ondatachannel=e=>{if(this.active!==s||e.channel.label!=='live-file'||s.dc||e.channel.ordered!==true||e.channel.maxRetransmits!=null||e.channel.maxPacketLifeTime!=null){e.channel.close();return}this.channel(s,e.channel)};
  if(s.kind==='screen'&&s.direction==='receive')pc.ontrack=e=>this.receiveScreen(s,e.track);
  return pc;
 }
 async offer(s){const pc=await this.connect(s);if(!pc)return;if(s.kind==='file')this.channel(s,pc.createDataChannel('live-file'));else pc.addTransceiver(s.stream.getVideoTracks()[0],{direction:'sendonly'});await pc.setLocalDescription(await pc.createOffer());await this.gather(s);if(this.active===s){checkSdp(s,pc.localDescription.sdp);s.phase='offered';this.signal(s,'offer',{sdp:pc.localDescription.sdp});this.status('正在连接 · '+route(s.mode))}}
 checkRoute(s){
  if(this.active!==s||s.mode!=='direct')return;
  // A peer-reflexive route may still work if only one side supplied candidates.
  const pc=s.pc;
  if([pc.localDescription,pc.remoteDescription].every(d=>d&&!/^a=candidate:/m.test(d.sdp))){
   this.stop('没有可用的直连地址。'+(this.relay?'请改用服务器中继重试。':'请检查网络和浏览器的 WebRTC 权限。'),false)
  }
 }
 async gather(s){
  const {pc}=s;
  if(this.active!==s||pc.iceGatheringState==='complete')return;
  // A blocked STUN server can keep both sides waiting in series. Allow direct
  // connections to proceed with host routes. Relay mode must wait for TURN.
  await new Promise(resolve=>{
   const done=()=>{
    clearTimeout(deadline);clearTimeout(fallback);
    pc.removeEventListener('icegatheringstatechange',change);
    delete s.finishGather;
    resolve()
   };
   const change=()=>{if(pc.iceGatheringState==='complete')done()};
   const deadline=setTimeout(done,15000);
   const fallback=s.mode==='direct'?setTimeout(()=>{
    if(/^a=candidate:.* typ (host|srflx)\b/m.test(pc.localDescription?.sdp||''))done()
   },5500):null;
   s.finishGather=done;
   pc.addEventListener('icegatheringstatechange',change)
  })
 }
 channel(s,dc){s.dc=dc;dc.binaryType='arraybuffer';dc.bufferedAmountLowThreshold=WINDOW/2;
  dc.onopen=()=>{
   if(this.active!==s||s.direction!=='send')return;
   try{
    s.phase='meta';this.renew(s);
    dc.send(JSON.stringify({op:'file',name:filename(s.file.name),size:s.file.size}));
    this.status('等待对方选择保存位置')
   }catch(e){this.fail(e,s)}
  };
  dc.onbufferedamountlow=()=>this.pump(s).catch(e=>this.fail(e,s));
  dc.onerror=()=>{
   if(this.active!==s)return;
   // A peer can close SCTP while the save picker is still open. No bytes
   // have been requested, so there is no ambiguous save result yet.
   const beforeSave=s.direction==='receive'&&['save','picking'].includes(s.phase);
   this.stop(beforeSave?'传输连接已结束，未接收文件':'传输通道异常，文件保存结果未确认',true)
  };
  dc.onclose=()=>{if(this.active===s)this.stop('传输连接已结束',true)};
  // Refuse messages beyond the agreed receive window before enqueuing writes.
  dc.onmessage=e=>{if(this.active!==s)return;const data=e.data;if(data instanceof ArrayBuffer){s.pending=(s.pending||0)+data.byteLength;if(data.byteLength<1||data.byteLength>CHUNK||s.pending>WINDOW){this.stop('文件分块无效',true);return}}
   else if(typeof data!=='string'||data.length>1024||((s.controls=(s.controls||0)+1)>16)){this.stop('文件协议无效',true);return}
   s.chain=s.chain.then(async()=>{if(this.active!==s)return;try{await this.fileMessage(s,data)}finally{if(typeof data==='string')s.controls--;else s.pending-=data.byteLength}}).catch(e=>this.fail(e,s));};
 }
 async fileMessage(s,data){const dc=s.dc;
  if(data instanceof ArrayBuffer){if(s.direction!=='receive'||s.phase!=='receiving'||s.offset+data.byteLength>s.total)throw Error('文件大小或接收状态不符');await s.writer.write(data);if(this.active!==s)return;s.offset+=data.byteLength;dc.send(JSON.stringify({op:'ack',offset:s.offset}));this.progress(s);return}
  const v=JSON.parse(data);if(s.direction==='receive'&&s.phase==='answering'&&v.op==='file'&&typeof v.name==='string'&&Number.isSafeInteger(v.size)&&v.size>=0){s.name=filename(v.name);s.total=v.size;s.phase='save';this.renew(s);this.status(`${s.name} · ${bytes(s.total)} · ${route(s.mode)}`);this.draw();return}
  if(s.direction==='send'&&s.phase==='meta'&&v.op==='ready'){s.phase='sending';s.total=s.file.size;clearTimeout(s.timer);this.progress(s);this.pump(s).catch(e=>this.fail(e,s));return}
  if(s.direction==='send'&&['sending','finishing'].includes(s.phase)&&v.op==='ack'&&Number.isSafeInteger(v.offset)&&v.offset>s.ack&&v.offset<=s.offset){s.ack=v.offset;this.progress(s);this.pump(s).catch(e=>this.fail(e,s));return}
  if(s.direction==='receive'&&s.phase==='receiving'&&v.op==='end'&&s.offset===s.total){await s.writer.close();s.writer=null;if(this.active!==s)return;s.phase='completed';clearTimeout(s.timer);clearTimeout(s.stalled);this.status('已保存 '+s.name+' · '+bytes(s.total));
   // The peer normally closes after receiving done. Also release an abandoned channel.
   s.timer=setTimeout(()=>{if(this.active===s)this.stop('',true)},10000);try{dc.send(JSON.stringify({op:'done'}))}catch{this.stop('',false)}return}
  if(s.direction==='send'&&s.phase==='finishing'&&s.ack===s.total&&v.op==='done'){this.stop('对方已保存 '+filename(s.file.name)+' · '+bytes(s.total),true);return}
  throw Error('文件协议或接收状态不符');
 }
 async save(s){if(this.active!==s||s?.phase!=='save')return;s.phase='picking';this.draw();const handle=await window.showSaveFilePicker({suggestedName:s.name});if(this.active!==s)return;const writer=await handle.createWritable();if(this.active!==s){await writer.abort();return}s.writer=writer;s.phase='receiving';clearTimeout(s.timer);s.dc.send(JSON.stringify({op:'ready'}));this.progress(s)}
 route(s){return s.path||route(s.mode)}
 async path(s){try{const pair=pickSelectedPair(await s.pc.getStats());if(this.active!==s||s.drop)return;const label=pathLabel(pair);if(!label)return;s.path=label;if(s.kind==='screen'&&s.phase!=='picking'){this.screenStatus(s)}else if(s.kind==='file'&&['receiving','sending','finishing'].includes(s.phase)){this.progress(s)}}catch{}}
 progress(s){
  const at=s.direction==='send'?s.ack:s.offset,now=performance.now();
  if(s.lastProgressAt!==at){s.lastProgressAt=at;s.lastActivity=now}
  if(!s.stalled&&at<s.total){
   const monitor=()=>{
    if(this.active!==s||s.phase==='completed'||s.lastProgressAt===s.total)return;
    if(performance.now()-s.lastActivity>=4000&&!s.drop){
     s.rate=0;s.sample=null;
     el('liveSpeed').textContent=s.direction==='send'?'等待对方确认…':'等待数据…'
    }
    s.stalled=setTimeout(monitor,2000)
   };
   s.stalled=setTimeout(monitor,4000)
  }
  if(!s.watchdog){
   s.watchdog=true;
   const check=()=>{
    if(this.active!==s||s.phase==='completed')return;
    const remaining=90000-(performance.now()-s.lastActivity);
    if(remaining<=0)this.stop('传输长时间无进展，已取消',true);
    else s.timer=setTimeout(check,remaining)
   };
   s.timer=setTimeout(check,90000)
  }
  if(s.drop||(at<s.total&&now-s.lastPaint<150))return;
  s.lastPaint=now;
  const percent=s.total?Math.floor(at/s.total*100):100;
  el('liveTransfer').hidden=false;
  const name=s.file?filename(s.file.name):s.name;
  if(el('liveName').textContent!==name)el('liveName').textContent=name;
  el('liveAmount').textContent=size(at)+' / '+size(s.total);
  el('liveSpeed').textContent=transferPace(s,at,now);
  el('livePercent').textContent=percent+'%';
  const progress=el('liveProgress');
  progress.value=percent;
  progress.setAttribute?.('aria-valuetext',percent+'%，'+bytes(at)+' / '+bytes(s.total));
  const label=at===s.total?(s.direction==='send'?'等待对方保存':'正在保存'):(s.direction==='send'?'发送':'接收');
  this.status(label+' · '+this.route(s))
 }
 async pump(s){if(this.active!==s||s.phase!=='sending'||s.pumping)return;s.pumping=true;try{
  while(this.active===s&&!s.drop&&s.offset<s.total&&s.offset-s.ack<WINDOW&&s.dc.bufferedAmount<WINDOW){const end=Math.min(s.offset+CHUNK,s.total,s.ack+WINDOW),part=await s.file.slice(s.offset,end).arrayBuffer();if(this.active!==s)return;s.dc.send(part);s.offset=end}
  if(this.active===s&&!s.drop&&s.offset===s.total){s.phase='finishing';s.dc.send(JSON.stringify({op:'end'}))}
 }finally{s.pumping=false}}
 fail(e,s=this.active){if(s!==this.active)return;this.stop(e.name==='AbortError'||e.name==='NotAllowedError'?'已取消或未授予权限':e.message,true)}
 stop(message,notify){
  const s=this.active;
  this.active=null;
  el('liveTransfer').hidden=true;
  el('liveFile').value='';
  el('liveFileSummary').textContent='尚未选择文件';
  for(const id of ['liveIdentity','liveName','liveAmount','liveSpeed','livePercent'])el(id).textContent='';
  el('liveCapture').hidden=true;el('liveCapture').onclick=null;
  const video=el('liveVideo');
  video.onplaying=null;
  if(video.srcObject){
   video.pause?.();
   if(document.fullscreenElement===video)document.exitFullscreen?.().catch(()=>{});
   if(document.pictureInPictureElement===video)document.exitPictureInPicture?.().catch(()=>{});
   video.srcObject=null
  }
  video.hidden=true;
  if(!s){if(message&&!this.docked)this.status(message);this.describeFile();return}
  if(notify)try{this.signal(s,'end')}catch{}
  for(const timer of [s.timer,s.drop,s.pathTimer,s.stalled])clearTimeout(timer);
  s.finishGather?.();
  if(s.screenTrack){
   s.screenTrack.onmute=s.screenTrack.onunmute=null;
   if(s.direction==='receive')s.screenTrack.stop()
  }
  s.stream?.getTracks().forEach(t=>t.stop());
  if(s.dc){
   s.dc.onopen=s.dc.onmessage=s.dc.onclose=s.dc.onerror=s.dc.onbufferedamountlow=null;
   s.dc.close()
  }
  if(s.pc){
   s.pc.ontrack=s.pc.ondatachannel=s.pc.onconnectionstatechange=s.pc.onicecandidateerror=null;
   s.pc.close()
  }
  s.writer?.abort().catch(()=>{});
  if(s.phase!=='completed')this.status(message);
  el('liveMinimize').hidden=true;
  this.draw();this.drawDock()
 }
}
