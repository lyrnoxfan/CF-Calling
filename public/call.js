import {identityLabel} from './identity.js';
const $=id=>document.getElementById(id);
function gather(pc,timeout=8000){if(pc.iceGatheringState==='complete')return Promise.resolve();return new Promise(resolve=>{const timer=setTimeout(done,timeout);function done(){clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',on);resolve()}function on(){if(pc.iceGatheringState==='complete')done()}pc.addEventListener('icegatheringstatechange',on)})}
function connected(pc,timeout=20000){if(pc.connectionState==='connected')return Promise.resolve();return new Promise((resolve,reject)=>{const timer=setTimeout(()=>finish(new Error('媒体连接超时，请检查网络或配置 TURN')),timeout);function finish(e){clearTimeout(timer);pc.removeEventListener('connectionstatechange',on);e?reject(e):resolve()}function on(){if(pc.connectionState==='connected')finish();if(['failed','closed'].includes(pc.connectionState))finish(new Error('媒体连接失败'))}pc.addEventListener('connectionstatechange',on)})}
export class CallUI {
 constructor({post,notice,self,room,connected}){Object.assign(this,{post,notice,self,room});this.epoch=0;this.call=null;this.local=null;this.pub=null;this.sub=null;this.cap=null;this.joined=false;this.busy=false;this.syncing=false;this.again=false;this.subscribed=new Set();this.midMap=new Map();this.streams=new Map();this.retries=0;this.facing='user';// Idle rooms receive call-changed over WebSocket. Retain a slow reconciliation poll.
 this.poll=setInterval(()=>{
   if(navigator.onLine===false)return;
   if(!this.call&&connected?.()&&Date.now()-this.lastRefresh<60000)return;
   this.refresh().catch(()=>{})
 },7000);$('acceptCall').onclick=()=>this.join();$('declineCall').onclick=()=>this.decline();$('hangup').onclick=()=>this.leave();$('mute').onclick=()=>{const t=this.local?.getAudioTracks()[0];if(t){t.enabled=!t.enabled;this.devices()}};$('camera').onclick=()=>{const t=this.local?.getVideoTracks()[0];if(t){t.enabled=!t.enabled;this.devices()}};$('flip').onclick=()=>this.flip();$('callFullscreen').onclick=()=>this.toggleFullscreen();document.addEventListener('fullscreenchange',()=>this._onFsChange());this._fs=false;this._fsNative=false;}
 async op(name,b={}){return this.post('call-'+name,{callId:this.call?.id,...b},this.cap?{'x-call-cap':this.cap}:{})}
 async refresh(snapshot){
   if(!this.self())return;
   const rid=this.room(),ticket=this.refreshTicket=Symbol();
   const b=snapshot??await this.postState();
   if(ticket!==this.refreshTicket||rid!==this.room())return;
   // Reconcile once after the state → socket handoff, then rely on call-changed.
   this.lastRefresh=snapshot?0:Date.now();
   const c=b.call;if(!c){if(this.joined||this.call)this.cleanup();this.call=null;this.draw();return}if(this.call&&this.call.id!==c.id)this.cleanup();this.call=c;if(c.cap)this.cap=c.cap;if(this.joined&&!c.joined){this.cleanup();this.notice('通话授权或连接已过期，请重新加入')}this.draw();if(this.joined&&this.pub?.connectionState==='connected')await this.sync()}
 async postState(){const r=await fetch(`/api/r/${this.room()}/call-state`);const b=await r.json();if(!r.ok)throw new Error(b.error||'读取通话状态失败');return b}
 devices(){
   for(const [id,name,track] of [['mute','麦克风',this.local?.getAudioTracks()[0]],['camera','摄像头',this.local?.getVideoTracks()[0]]]){
     const button=$(id),enabled=!!track?.enabled;
     button.setAttribute('aria-pressed',String(enabled));
     button.querySelector('span:last-child').textContent=name+(enabled?'开':'关')
   }
 }
 draw(){
   const c=this.call;
   $('callPanel').hidden=!c||!!(c.target&&c.target!==this.self()?.id&&c.owner!==this.self()?.id);
   if($('callPanel').hidden)return;
   const elapsed=Math.max(0,Math.floor((Date.now()-c.created)/1000));
   $('callPanel').dataset.kind=c.kind;
   $('acceptCall').querySelector('span:last-child').textContent=c.invited?'接听':'加入通话';
   $('callInfo').textContent=(c.target?'一对一':'多人')+(c.kind==='video'?'视频':'语音')+' · '+c.members.length+' 人';
   $('callTime').textContent=Math.floor(elapsed/60)+':'+String(elapsed%60).padStart(2,'0');
   const caller=c.invited&&c.members.find(member=>member.id===c.owner);
   $('callState').textContent=this.status||(caller?identityLabel(caller.nickname,caller.id)+' 邀请你通话':c.invited?'收到通话邀请':'等待加入');
   $('acceptCall').hidden=this.joined||this.busy;
   $('declineCall').hidden=this.joined||this.busy||!c.invited;
   $('hangup').hidden=!this.busy&&!this.joined&&c.owner!==this.self()?.id;
   $('mute').hidden=!this.joined;
   $('camera').hidden=$('flip').hidden=!this.joined||c.kind!=='video';
   $('callFullscreen').hidden=!this.joined||c.kind!=='video';
   if(this.joined)this.devices()
 }
 async start(kind,target){
   if(this.busy)return;
   if(this.call){this.notice('已有通话，请加入或等待结束');return}
   const epoch=this.epoch,room=this.room();
   this.busy=true;
   try{
     const b=await this.post('call-start',{kind,target});
     if(epoch!==this.epoch){this.release(room,b.call.id,'cancel');return}
     this.refreshTicket=null;this.call=b.call;
   }catch(e){if(epoch===this.epoch)this.notice(e.message);return}
   finally{if(epoch===this.epoch)this.busy=false}
   await this.join()
 }
 async join(preferences){
   if(this.busy||this.joined||!this.call)return;
   const epoch=this.epoch,room=this.room(),call=this.call;
   const stale=()=>epoch!==this.epoch;
   this.busy=true;this.status='正在准备设备';this.draw();
   try{
     if(!navigator.mediaDevices||!window.RTCPeerConnection)throw new Error('此浏览器不支持音视频，或当前页面未使用 HTTPS');
     const local=await navigator.mediaDevices.getUserMedia({
       audio:{echoCancellation:true,noiseSuppression:true},
       video:call.kind==='video'?{width:{ideal:640},height:{ideal:360},frameRate:{ideal:20,max:24},facingMode:this.facing}:false
     });
     if(stale()){local.getTracks().forEach(t=>t.stop());return}
     if(preferences)for(const track of local.getTracks())track.enabled=preferences[track.kind]!==false;
     this.local=local;
     const b=await this.op('join');
     if(stale()){this.release(room,call.id,'leave',b.call.cap);return}
     this.refreshTicket=null;this.call=b.call;this.cap=b.call.cap;this.joined=true;this.ice=b.iceServers;
     this.status='正在连接媒体';this.localView();this.draw();
     this.heart=setInterval(()=>this.beat(),12000);
     const pub=this.pub=this.makePC();
     const tracks=local.getTracks().map(t=>({kind:t.kind,trans:pub.addTransceiver(t,{direction:'sendonly'})}));
     await pub.setLocalDescription(await pub.createOffer());
     await gather(pub);
     if(stale())return;
     const out=await this.op('publish',{sessionDescription:pub.localDescription.toJSON(),tracks:tracks.map(t=>({kind:t.kind,mid:t.trans.mid}))});
     if(stale())return;
     if(!out.sessionDescription)throw new Error('SFU 未返回发布 SDP');
     await pub.setRemoteDescription(out.sessionDescription);
     await connected(pub);
     if(stale())return;
     await this.op('ready');
     if(stale())return;
     this.status='媒体已连接';this.retries=0;
     this.busy=false;
     this.timer=setInterval(()=>this.draw(),1000);
     await this.refresh()
   }catch(e){
     if(stale())return;
     this.notice(e.name==='NotAllowedError'?'麦克风或摄像头权限被拒绝，文字聊天不受影响':e.name==='NotFoundError'?'未发现可用的麦克风或摄像头':e.message);
     const cancel=this.joined||call.owner===this.self()?.id;
     if(cancel)this.leave();else this.cleanup()
   }finally{if(!stale())this.busy=false;this.draw()}
 }
 makePC(){const pc=new RTCPeerConnection({iceServers:this.ice,bundlePolicy:'max-bundle'});pc.onconnectionstatechange=()=>{if(pc.connectionState==='connected'){this.status='媒体已连接';this.draw()}else if(pc.connectionState==='disconnected'){this.status='网络中断，等待恢复';this.draw();setTimeout(()=>{if(pc.connectionState==='disconnected')this.recover()},6000)}else if(pc.connectionState==='failed')this.recover()};return pc}
 async beat(){if(!this.joined)return;const epoch=this.epoch;try{const b=await this.op('heartbeat');if(epoch!==this.epoch)return;this.call=b.call;this.cap=b.call.cap;this.draw()}catch(e){if(epoch!==this.epoch)return;this.notice('通话心跳失败：'+e.message);this.recover()}}
 localView(){if(this.call.kind==='audio')return;const v=document.createElement('video');v.autoplay=true;v.muted=true;v.playsInline=true;v.srcObject=this.local;const f=document.createElement('figure'),cap=document.createElement('figcaption');cap.textContent=identityLabel(this.self().nickname,this.self().id)+'（我）';f.append(v,cap);f.id='localVideo';$('videos').append(f)}
 async sync(){const epoch=this.epoch;if(this.syncing){this.again=true;return}this.syncing=true;try{do{this.again=false;if(!this.joined||!this.call)break;const members=this.call.members.filter(m=>m.id!==this.self().id&&m.tracks.length);const current=new Set(members.map(m=>m.id));const removed=[...this.subscribed].some(v=>!current.has(v));if(removed){if(this.sub){this.sub.onconnectionstatechange=null;this.sub.close();this.sub=null}await this.op('reset-subscriber');if(epoch!==this.epoch)return;for(const [key] of this.streams){document.getElementById('peer-'+key)?.remove()}this.streams.clear();this.midMap.clear();this.subscribed.clear()}
 const fresh=members.filter(m=>!this.subscribed.has(m.id));if(!fresh.length)continue;if(!this.sub){this.sub=this.makePC();this.sub.ontrack=e=>{if(epoch!==this.epoch)return;const m=this.midMap.get(e.transceiver.mid);if(!m)return;let stream=this.streams.get(m.id);if(!stream){stream=new MediaStream();this.streams.set(m.id,stream);const f=document.createElement('figure'),v=document.createElement('video'),cap=document.createElement('figcaption');f.id='peer-'+m.id;v.autoplay=true;v.playsInline=true;v.controls=true;v.srcObject=stream;cap.textContent=identityLabel(m.nickname,m.id);f.append(v,cap);$('videos').append(f);v.play().catch(()=>{this.notice('请点击参会者画面的播放按钮以播放音频')})}stream.addTrack(e.track)}}
 const sub=this.sub;const result=await this.op('subscribe',{members:fresh.map(m=>m.id)});if(epoch!==this.epoch)return;if(result.requiresImmediateRenegotiation!==true||result.sessionDescription?.type!=='offer')throw new Error('SFU 未返回需要立即协商的接收端 offer');for(const track of result.tracks||[]){if(track.errorCode!==undefined&&track.errorCode!==null&&track.errorCode!==0&&track.errorCode!=='')throw new Error(`媒体订阅失败（${track.errorCode}）：${track.errorDescription||'未知错误'}`);const member=fresh.find(m=>m.tracks.some(t=>t.trackName===track.trackName));if(!member)throw new Error('SFU 返回了未请求的媒体轨道');this.midMap.set(track.mid,member)}await sub.setRemoteDescription(result.sessionDescription);await sub.setLocalDescription(await sub.createAnswer());await gather(sub);if(epoch!==this.epoch)return;await this.op('answer',{sessionDescription:sub.localDescription.toJSON()});await connected(sub);if(epoch!==this.epoch)return;fresh.forEach(m=>this.subscribed.add(m.id));this.status='音视频传输已连接';this.draw()
 }while(this.again)}catch(e){if(epoch===this.epoch){this.notice(e.message);await this.recover()}}finally{if(epoch===this.epoch)this.syncing=false}}
 async recover(){if(this.recovering||!this.joined||this.busy)return;const epoch=this.epoch,id=this.call.id;const preferences=Object.fromEntries(this.local.getTracks().map(t=>[t.kind,t.enabled]));this.recovering=true;this.status='尝试重新加入通话';this.draw();const retry=this.retries+1;try{await this.op('leave')}catch{}if(epoch!==this.epoch)return;this.cleanup();const next=this.epoch;if(retry<=2){await this.refresh().catch(()=>{});if(next===this.epoch&&this.call?.id===id){this.retries=retry;await this.join(preferences)}}else this.notice('无法恢复媒体连接，请检查网络后手动重新加入');this.recovering=false}
 async flip(){if(!this.local||!this.pub||this.flipping)return;const epoch=this.epoch;this.flipping=true;let fresh;try{const facing=this.facing==='user'?'environment':'user';const old=this.local.getVideoTracks()[0];if(!old)return;fresh=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:facing},width:{ideal:640},height:{ideal:360}}});if(epoch!==this.epoch){fresh.getTracks().forEach(t=>t.stop());return}const track=fresh.getVideoTracks()[0],sender=this.pub.getSenders().find(s=>s.track?.kind==='video');if(!sender)throw new Error('摄像头轨道不可用');track.enabled=old.enabled;await sender.replaceTrack(track);if(epoch!==this.epoch){track.stop();return}this.local.removeTrack(old);old.stop();this.local.addTrack(track);$('localVideo').querySelector('video').srcObject=this.local;this.facing=facing}catch(e){fresh?.getTracks().forEach(t=>t.stop());if(epoch===this.epoch)this.notice('无法切换摄像头：'+e.message)}finally{if(epoch===this.epoch)this.flipping=false}}
 async decline(){if(!this.call)return;try{await this.op('decline');await this.refresh()}catch(e){this.notice(e.message)}}
 release(room,callId,op,cap){
   const headers={'Content-Type':'application/json'};
   if(cap)headers['x-call-cap']=cap;
   return fetch('/api/r/'+room+'/call-'+op,{method:'POST',headers,body:JSON.stringify({callId}),keepalive:true})
     .then(r=>{if(!r.ok&&![403,404,409].includes(r.status))throw Error()})
     .catch(()=>{if(room===this.room()&&!this.call)this.notice('本地已停止，服务端将通过心跳超时清理')})
 }
 leave(){
   const c=this.call,room=this.room(),cap=this.cap;
   const op=this.joined?'leave':c&&c.owner===this.self()?.id&&!c.joined?'cancel':c?.invited&&this.busy?'decline':null;
   this.cleanup();this.call=null;this.draw();
   if(c&&op)this.release(room,c.id,op,cap)
 }
 cleanup(){
   this.epoch++;this.refreshTicket=null;this.cap=null;this.busy=false;
   this.flipping=false;this.syncing=false;this.recovering=false;this.again=false;
   this.exitFullscreen();this.joined=false;clearInterval(this.heart);clearInterval(this.timer);for(const pc of [this.pub,this.sub]){if(pc){pc.onconnectionstatechange=null;pc.ontrack=null;pc.close()}}this.pub=null;this.sub=null;this.local?.getTracks().forEach(t=>t.stop());this.local=null;this.streams.clear();this.midMap.clear();this.subscribed.clear();$('videos').replaceChildren();this.status='';}
  toggleFullscreen(){const panel=$('callPanel');if(this._fs){this.exitFullscreen();return}this._fs=true;panel.classList.add('is-fullscreen');this._setFsLabel(true);const req=panel.requestFullscreen||panel.webkitRequestFullscreen;this._fsNative=false;if(req){try{const r=req.call(panel);if(r&&r.then)r.then(()=>{this._fsNative=true}).catch(()=>{});else this._fsNative=true}catch(e){}}}
  exitFullscreen(){const panel=$('callPanel');this._fs=false;this._fsNative=false;panel.classList.remove('is-fullscreen');this._setFsLabel(false);if(document.fullscreenElement){try{const p=document.exitFullscreen?.();if(p&&p.catch)p.catch(()=>{})}catch(e){}}}
  _onFsChange(){if(!document.fullscreenElement&&this._fs&&this._fsNative)this.exitFullscreen()}
  _setFsLabel(on){const b=$('callFullscreen');if(!b)return;b.setAttribute('aria-pressed',on?'true':'false');const l=b.querySelector('span:last-child');if(l)l.textContent=on?'退出全屏':'全屏'}
 unload(){if(this.joined||this.busy)this.leave();else{this.cleanup();this.call=null;this.draw()}}
}
