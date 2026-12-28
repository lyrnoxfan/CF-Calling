import {identityLabel,appendPerson,avatarInitial,avatarColor} from './identity.js';
import {roundTripMs,VideoBudget} from './live-path.js';
const $=id=>document.getElementById(id);
function label(id,value){
  const node=$(id);
  if(node&&node.textContent!==value)node.textContent=value
}
const expired=e=>[401,403,404].includes(e.status);
const retryable=e=>!e.status||e.status===408||e.status===429||e.status>=500;
const HEART_INTERVAL=12000, LEASE_TIMEOUT=43000, SETUP_TIMEOUT=20000, MEDIA_TIMEOUT=35000;

// Audio may arrive first. Keep the same player (and its audio) until a frame is visible.
function waitForPicture(figure,media,member){
  const waiting=document.createElement('div'),avatar=document.createElement('span'),hint=document.createElement('span');
  waiting.className='video-wait';
  avatar.className='person-avatar';
  avatar.setAttribute('aria-hidden','true');
  avatar.style.backgroundColor=avatarColor(member.id);
  avatar.textContent=avatarInitial(member.nickname||'访');
  hint.textContent='等待画面';
  waiting.append(avatar,hint);
  figure.append(waiting);
  let frame;
  const ready=()=>{
    waiting.remove();
    if(frame!=null)media.cancelVideoFrameCallback(frame);
    media.removeEventListener('emptied',ready);
    for(const event of ['loadeddata','resize','playing'])media.removeEventListener(event,check)
  };
  const check=()=>{if(media.videoWidth&&media.readyState>=2)ready()};
  media.addEventListener('emptied',ready);
  if(media.requestVideoFrameCallback)frame=media.requestVideoFrameCallback(ready);
  else for(const event of ['loadeddata','resize','playing'])media.addEventListener(event,check);
  return ready
}

function gather(pc,timeout=8000){if(pc.iceGatheringState==='complete')return Promise.resolve();return new Promise(resolve=>{const timer=setTimeout(done,timeout);function done(){clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',on);resolve()}function on(){if(pc.iceGatheringState==='complete')done()}pc.addEventListener('icegatheringstatechange',on)})}
function connected(pc,timeout=20000){if(pc.connectionState==='connected')return Promise.resolve();return new Promise((resolve,reject)=>{const timer=setTimeout(()=>finish(new Error('媒体连接超时，请检查网络或配置 TURN')),timeout);function finish(e){clearTimeout(timer);pc.removeEventListener('connectionstatechange',on);e?reject(e):resolve()}function on(){if(pc.connectionState==='connected')finish();if(['failed','closed'].includes(pc.connectionState))finish(new Error('媒体连接失败'))}pc.addEventListener('connectionstatechange',on)})}
export class CallUI {
 constructor({post,notice,self,room,connected,recording,beforeCapture}){
 Object.assign(this,{post,notice,self,room,recording,beforeCapture});
 this.epoch=0;this.call=null;this.local=null;this.pub=null;this.sub=null;this.cap=null;
 this.joined=false;this.busy=false;this.syncing=false;this.again=false;
 this.subscribed=new Map();this.midMap=new Map();this.streams=new Map();
 this.retries=0;this.facing='user';
 if($('callShare'))$('callShare').onclick=()=>this.toggleDisplay();
 if($('foldCall'))$('foldCall').onclick=()=>this.fold(!this.folded);
 // Idle rooms receive call-changed over WebSocket. Retain a slow reconciliation poll.
 this.poll=setInterval(()=>{
   // Only an explicit update may supersede a read slower than the poll period.
   if(navigator.onLine===false||this.stateRequest)return;
   if(!this.call&&connected?.()&&Date.now()-this.lastRefresh<60000)return;
   this.refresh().catch(()=>{})
 },7000);$('acceptCall').onclick=()=>this.join();$('declineCall').onclick=()=>this.decline();$('hangup').onclick=()=>this.leave();$('mute').onclick=()=>{const t=this.local?.getAudioTracks()[0];if(t){t.enabled=!t.enabled;this.devices()}};$('camera').onclick=()=>{const t=this.local?.getVideoTracks()[0];if(t){t.enabled=!t.enabled;this.devices()}};$('flip').onclick=()=>this.flip();$('callFullscreen').onclick=()=>this.toggleFullscreen();for(const event of ['fullscreenchange','webkitfullscreenchange'])document.addEventListener(event,()=>this._onFsChange());
 window.addEventListener('online',()=>{
   if(!this.joined||this.busy)return;
   if(this.beatFailures||Date.now()-this.lastBeat>=HEART_INTERVAL)this.beat();
   if(this.pubRetry){
     clearTimeout(this.pubRetry);this.pubRetry=null;this.recovering=false
   }
   if(this.subRetry){clearTimeout(this.subRetry);this.subRetry=null}
   if(!this.pub||this.pub.connectionState==='failed'||this.pub.resetOnReconnect)this.recover();
   else this.refresh().catch(()=>{})
 });
 document.addEventListener('visibilitychange',()=>{
   if(document.hidden||!this.joined)return;
   if(Date.now()-this.lastBeat>=HEART_INTERVAL)this.beat();
   this.sampleLatency()
 });
 this._fs=false;this._fsNative=false;
 if($('callRetry'))$('callRetry').onclick=()=>{
   this.manualRetry=false;this.subFailures=0;
   this.receiverIssue='正在重新连接接收端';this.draw();this.sync()
 }
 }
 async op(name,b={},signal){
   const send=abort=>this.post('call-'+name,{callId:this.call?.id,...b},this.cap?{'x-call-cap':this.cap}:{},abort);
   // Join needs its late capability. Heartbeat and decline own their deadlines.
   const session=this.session?.signal;
   if(signal||!session)return send(signal);
   // Heartbeats can still succeed while an individual media response stalls.
   const request=new AbortController();
   const cancel=()=>request.abort();
   if(session.aborted)cancel();
   else session.addEventListener('abort',cancel,{once:true});
   const timeout=setTimeout(()=>request.abort(new Error('媒体协商超时，请重试')),MEDIA_TIMEOUT);
   try{return await send(request.signal)}
   finally{
     clearTimeout(timeout);
     session.removeEventListener('abort',cancel)
   }
 }
 cancelStateRead(){
   this.stateRequest?.abort();
   this.stateRequest=null
 }
 async refresh(snapshot){
   if(!this.self())return;
   this.cancelStateRead();
   let b=snapshot;
   if(!b){
     const rid=this.room(),request=this.stateRequest=new AbortController();
     const stale=()=>request!==this.stateRequest||rid!==this.room();
     const timer=setTimeout(()=>request.abort(new Error('读取通话状态超时，请重试')),15000);
     try{
       b=await this.postState(request.signal);
       if(stale())return;
       if(request.signal.aborted)throw request.signal.reason
     }catch(e){
       if(stale())return;
       const reason=request.signal.reason??e;
       if(expired(e)&&(this.joined||this.busy||this.call))this.endLocally('当前会话已失效，通话已停止');
       throw reason
     }finally{
       clearTimeout(timer);
       if(this.stateRequest===request)this.stateRequest=null
     }
   }
   // Reconcile once after the state → socket handoff, then rely on call-changed.
   this.lastRefresh=snapshot?0:Date.now();
   const c=b.call;
   if(!c){
     if(this.joined||this.call)this.endLocally();
     return
   }
   if(this.call&&this.call.id!==c.id)this.cleanup();
   this.call=c;
   if(this.focusedMember&&!c.members.some(m=>m.id===this.focusedMember))this.focusMember(null);
   if(c.cap)this.cap=c.cap;
   if(this.joined&&!c.joined){
     this.cleanup();
     this.notice('通话授权或连接已过期，请重新加入')
   }
   this.draw();
   if(this.joined&&!this.busy&&!this.recovering&&this.pub?.connectionState==='connected')await this.sync()
 }
 async postState(signal){
   const r=await fetch(`/api/r/${this.room()}/call-state`,{cache:'no-store',signal});
   if(!r.ok){
     const b=await r.json().catch(()=>null);
     throw Object.assign(new Error(b?.error||'读取通话状态失败'),{status:r.status})
   }
   return r.json()
 }
 endLocally(message){
   this.cleanup();this.call=null;this.draw();
   if(message)this.notice(message)
 }
 fold(compact){
   const toggle=$('foldCall');
   if(!toggle)return;
   this.folded=compact&&this.joined&&!this._fs;
   $('callPanel').classList.toggle('is-folded',this.folded);
   toggle.setAttribute('aria-expanded',String(!this.folded));
   toggle.title=this.folded?'展开通话面板':'收起通话面板';
   toggle.setAttribute('aria-label',toggle.title);
   // Keep the media elements mounted and playing when the controls are compact.
   $('videos').inert=this.folded
 }
 canUseMic(){
   if(!this.recording?.())return true;
   this.notice('请先停止录音，再接听或发起通话');
   return false
 }
 devices(){
   for(const [id,name,track] of [['mute','麦克风',this.local?.getAudioTracks()[0]],['camera','摄像头',this.local?.getVideoTracks()[0]]]){
     const button=$(id),available=!!track&&track.readyState!=='ended',enabled=available&&track.enabled;
     button.disabled=!available;
     button.setAttribute('aria-pressed',String(enabled));
     const span=button.querySelector('span:last-child'),value=name+(!available?'断开':enabled?'开':'关');
     button.title=available?(enabled?'关闭':'打开')+name:value;
     if(span.textContent!==value)span.textContent=value;
     if(id==='camera'&&$('cameraOff')){
       $('cameraOff').hidden=enabled;
       label('cameraOffText',available?'摄像头已关闭':'摄像头已断开')
     }
   }
 }
 draw(){
   const c=this.starting||this.call;
   $('callPanel').hidden=!c||!!(c.target&&c.target!==this.self()?.id&&c.owner!==this.self()?.id);
   if($('callPanel').hidden)return;
   const elapsed=this.connectedAt===undefined?0:Math.max(0,Math.floor((performance.now()-this.connectedAt)/1000));
   $('callPanel').dataset.kind=c.kind;
   const elsewhere=c.joined&&!this.joined&&!this.busy;
   const waiting=this.joined&&c.target&&c.members.length===1;
   const problem=this.signalIssue||this.publisherIssue||this.receiverIssue;
   $('callPanel').dataset.phase=problem?'recovering':this.busy||waiting?'connecting':this.joined?'active':'invited';
   const action=$('acceptCall').querySelector('span:last-child'),verb=c.invited?'接听':'加入通话';
   if(action.textContent!==verb)action.textContent=verb;
   const preparing=this.busy&&!this.joined;
   $('callPanel').classList.toggle('preparing',preparing);
   const incoming=c.invited&&!this.joined&&!this.busy&&!elsewhere;
   const caller=incoming&&c.members.find(member=>member.id===c.owner);
   const kind=c.kind==='video'?'视频':'语音';
   $('callPanel').classList.toggle('incoming',!!incoming);
   $('callerAvatar').hidden=!incoming;
   if(incoming){
     label('callerAvatar',avatarInitial(caller?.nickname||'访'));
     $('callerAvatar').style.backgroundColor=avatarColor(c.owner)
   }
   const heading=this.display?'正在共享屏幕':(c.target?'一对一':'多人')+kind;
   const peer=c.target&&(c.owner===this.self()?.id?c.target:c.owner);
   const detail=preparing?(peer?' #'+peer.slice(0,8):''):' · '+c.members.length+' 人';
   label('callInfo',incoming?caller?.nickname||'收到通话邀请':heading+detail);
   $('callTime').hidden=!!incoming||preparing;
   label('callTime',Math.floor(elapsed/60)+':'+String(elapsed%60).padStart(2,'0'));
   const invite=incoming?'#'+c.owner.slice(0,8)+' · 邀请你'+kind+'通话':'等待加入';
   label('callState',problem||(elsewhere?'已在其他页面加入':waiting&&!this.busy?'正在等待对方加入':this.status||invite));
   $('acceptCall').disabled=$('declineCall').disabled=!!this.declining;
   const decline=$('declineCall').querySelector('span'),declineText=this.declining?'拒绝中…':'拒绝';
   if(decline.textContent!==declineText)decline.textContent=declineText;
   $('acceptCall').hidden=elsewhere||this.joined||this.busy;
   $('declineCall').hidden=elsewhere||this.joined||this.busy||!c.invited;
   const hangup=$('hangup').querySelector('span'),hangupText=preparing?'取消':'挂断';
   if(hangup.textContent!==hangupText)hangup.textContent=hangupText;
   $('hangup').hidden=elsewhere||(!this.busy&&!this.joined&&c.owner!==this.self()?.id);
   $('flip').disabled=this.flipping||this.recovering||!this.pub;
   if(this.pub?.connectionState!=='connected'&&$('callLatency'))$('callLatency').hidden=true;
   if($('callRetry'))$('callRetry').hidden=!this.joined||!this.manualRetry;
   $('mute').hidden=!this.joined;
   $('camera').hidden=$('flip').hidden=!this.joined||c.kind!=='video';
   const share=$('callShare');
   if(share){
     share.hidden=!this.joined||c.kind!=='video'||!navigator.mediaDevices?.getDisplayMedia;
     share.disabled=!!(this.switching||this.flipping||(!this.display&&(!this.pub||this.recovering||this.busy)));
     share.setAttribute('aria-pressed',String(!!this.display));
     const shareText=this.display?'停止共享':'共享屏幕';
     share.title=shareText;
     const caption=share.querySelector('span');
     if(caption.textContent!==shareText)caption.textContent=shareText;
     $('callPanel').classList.toggle('sharing',!!this.display);
     if(this.display||this.switching)$('camera').hidden=$('flip').hidden=true
   }
   $('callFullscreen').hidden=!this.joined||c.kind!=='video';
   if($('foldCall'))$('foldCall').hidden=!this.joined||this._fs;
   if(this.joined)this.devices()
 }
 // Keep the request alive for its call id or capability. Even after local
 // cleanup we need the late response to release any slot the server reserved.
 async awaitSetup(request){
   const epoch=this.epoch,joining=!!this.call;
   const timer=setTimeout(()=>{
     if(epoch!==this.epoch)return;
     this.leave();
     this.notice(joining?'加入通话超时，已关闭本地设备':'发起通话超时，请重试')
   },SETUP_TIMEOUT);
   try{return await request}finally{clearTimeout(timer)}
 }
 async start(kind,target){
   if(this.busy||!this.canUseMic())return;
   if(this.call){this.notice('已有通话，请加入或等待结束');return}
   const epoch=this.epoch,room=this.room();
   // Render the pending dial separately from server snapshots until we know its id.
   this.starting={kind,target,owner:this.self()?.id};
   this.busy=true;this.status='正在发起通话';this.draw();
   try{
     const b=await this.awaitSetup(this.post('call-start',{kind,target}));
     if(epoch!==this.epoch){this.release(room,b.call.id,'cancel');return}
     this.cancelStateRead();this.call=b.call;
   }catch(e){if(epoch===this.epoch)this.notice(e.message);return}
   finally{
     if(epoch===this.epoch){
       this.starting=null;this.busy=false;this.status='';this.draw()
     }
   }
   await this.join()
 }
 async join(preferences){
   if(this.busy||this.declining||this.joined||!this.call||!this.canUseMic())return;
   const epoch=this.epoch,room=this.room(),call=this.call;
   const stale=()=>epoch!==this.epoch;
   this.busy=true;this.status='正在准备设备';this.draw();
   try{
     if(!navigator.mediaDevices||!window.RTCPeerConnection)throw new Error('此浏览器不支持音视频，或当前页面未使用 HTTPS');
     this.beforeCapture?.();
     const local=await navigator.mediaDevices.getUserMedia({
       audio:{echoCancellation:true,noiseSuppression:true},
       video:call.kind==='video'?{width:{ideal:640},height:{ideal:360},frameRate:{ideal:20,max:24},facingMode:this.facing}:false
     });
     if(stale()){local.getTracks().forEach(t=>t.stop());return}
     if(preferences)for(const track of local.getTracks())track.enabled=preferences[track.kind]!==false;
     this.local=local;
     for(const track of local.getTracks())this.watchDevice(track);
     this.status='正在加入通话';this.draw();
     const b=await this.awaitSetup(this.op('join'));
     if(stale()){this.release(room,call.id,'leave',b.call.cap);return}
     this.cancelStateRead();this.call=b.call;this.cap=b.call.cap;this.joined=true;this.ice=b.iceServers;
     this.status='正在连接媒体';this.localView();this.draw();
     this.session=new AbortController();
     this.lastBeat=Date.now();this.armExpiry();this.scheduleBeat(HEART_INTERVAL);
     await this.publish();
     if(stale())return;
     this.status='媒体已连接';this.retries=0;this.busy=false;
     this.timer=setInterval(()=>this.draw(),1000);
     this.latencyTimer=setInterval(()=>this.sampleLatency(),5000);
     this.sampleLatency();
     if(this.pub?.resetOnReconnect)this.recover();
     // State polling is independent of a successful publish.
     await this.refresh().catch(()=>{})
   }catch(e){
     if(stale())return;
     this.notice(e.name==='NotAllowedError'?'麦克风或摄像头权限被拒绝，文字聊天不受影响':e.name==='NotFoundError'?'未发现可用的麦克风或摄像头':e.message);
     const cancel=this.joined||(call.owner===this.self()?.id&&!call.joined&&e.status!==409);
     if(cancel)this.leave();else this.cleanup()
   }finally{if(!stale())this.busy=false;this.draw()}
 }
 watchDevice(track){
   track.addEventListener?.('ended',()=>{
     if(!this.local?.getTracks().includes(track))return;
     this.devices();
     this.notice(track.kind==='audio'?'麦克风已断开，对方听不到你的声音':'摄像头已断开，可以尝试切换镜头')
   },{once:true})
 }
 async publish(){
   const pub=this.pub=this.makePC('pub');
   const tracks=this.local.getTracks().map(device=>{
     const track=device.kind==='video'&&this.display?this.display:device;
     return {kind:track.kind,trans:pub.addTransceiver(track,{direction:'sendonly'})}
   });
   await pub.setLocalDescription(await pub.createOffer());
   await gather(pub);
   if(pub!==this.pub)return;
   const out=await this.op('publish',{
     sessionDescription:pub.localDescription.toJSON(),
     tracks:tracks.map(t=>({kind:t.kind,mid:t.trans.mid}))
   });
   if(pub!==this.pub)return;
   if(!out.sessionDescription)throw new Error('SFU 未返回发布 SDP');
   await pub.setRemoteDescription(out.sessionDescription);
   await connected(pub);
   if(pub!==this.pub)return;
   await this.op('ready');
   if(pub===this.pub&&pub.connectionState==='failed')throw new Error('发送连接已断开')
 }
 makePC(role){
   const pc=new RTCPeerConnection({iceServers:this.ice,bundlePolicy:'max-bundle'});
   const issue=role==='pub'?'publisherIssue':'receiverIssue';
   const lost=()=>{
     if(this[role]!==pc||!this.joined)return;
     if(role==='pub'){
       // A slow ready acknowledgement can outlast the disconnect grace period.
       if(this.busy||this.recovering)pc.resetOnReconnect=true;
       else this.recover()
     }
     else if(this.syncing)pc.resetOnReconnect=true;
     else this.retrySubscriber()
   };
   pc.onconnectionstatechange=()=>{
     if(this[role]!==pc)return;
     clearTimeout(pc.disconnectTimer);
     if(pc.connectionState==='connected'){
       if(pc.restoreFailed)return;
       pc.resetOnReconnect=false;
       this[issue]='';
       this.draw()
     }else if(pc.connectionState==='disconnected'||pc.connectionState==='failed'){
       this[issue]=role==='pub'?'发送连接中断，正在恢复':'接收连接中断，正在恢复';
       this.draw();
       if(pc.connectionState==='failed')lost();
       else pc.disconnectTimer=setTimeout(()=>{
         if(pc.connectionState==='disconnected')lost()
       },6000)
     }
   };
   return pc
 }
 closePC(role){
   const pc=this[role];
   if(!pc)return;
   this[role]=null;
   if(role==='pub'){
     // replaceTrack can still be pending when a failed publisher is closed.
     pc.pendingVideo?.stop();
     pc.pendingVideo=null;
     this.switching=this.flipping=false;
   }
   clearTimeout(pc.disconnectTimer);
   pc.onconnectionstatechange=pc.ontrack=null;
   pc.close()
 }
 async tuneVideo(pc,ms,reports){
   const sender=pc.getSenders?.().find(s=>s.track?.kind==='video');
   if(!sender?.getParameters||!sender.setParameters)return;
   let loss=null;
   for(const r of reports.values()){
     if(r.type==='remote-inbound-rtp'&&Number.isFinite(r.fractionLost))loss=Math.max(loss??0,r.fractionLost)
   }
   const limited=(pc.budget??=new VideoBudget()).sample(ms,loss);
   const sharing=!!this.display,profile=limited?'limited':sharing?'screen':'normal';
   if((pc.profile===profile&&pc.sharing===sharing)||this.flipping||this.switching)return;
   const params=sender.getParameters();
   if(params.encodings?.length!==1)return;
   Object.assign(params.encodings[0],{
     maxBitrate:limited?300000:sharing?1600000:900000,
     maxFramerate:limited?10:sharing?15:20,
     scaleResolutionDownBy:limited&&!sharing?1.5:1
   });
   try{await sender.setParameters(params);pc.profile=profile;pc.sharing=sharing}catch{/* Browser manages pacing. */}
 }
 async toggleDisplay(){
   if(this.switching||this.flipping||!this.joined||(!this.display&&!this.pub))return;
   const epoch=this.epoch,pc=this.pub,restoring=!!this.display;
   this.switching=true;this.draw();
   let fresh;
   try{
     const camera=this.local.getVideoTracks()[0];
     if(restoring){
       this.display.stop();this.display=null;
       camera.enabled=this.cameraWasOn;
       const sender=pc?.getSenders().find(s=>s.track?.kind==='video');
       if(pc&&!sender)throw Error('视频通道不可用');
       if(sender)await sender.replaceTrack(camera);
     }else{
       fresh=await navigator.mediaDevices.getDisplayMedia({
         audio:false,video:{width:{ideal:1280},frameRate:{ideal:12,max:15}}
       });
       const track=fresh.getVideoTracks()[0];
       if(pc!==this.pub||epoch!==this.epoch||!track)return;
       const sender=pc.getSenders().find(s=>s.track?.kind==='video');
       if(!sender)throw Error('视频通道不可用');
       pc.pendingVideo=track;
       await sender.replaceTrack(track);
       if(epoch!==this.epoch||pc!==this.pub)return;
       this.cameraWasOn=camera.enabled;camera.enabled=false;
       this.display=track;fresh=null;
       track.onended=()=>{if(this.display===track)this.toggleDisplay()}
     }
   }catch(e){
     if(epoch===this.epoch&&pc===this.pub&&(restoring||e.name!=='NotAllowedError')){
       if(restoring&&pc){
         // ICE can reconnect, but a stopped display track can never resume.
         pc.restoreFailed=pc.resetOnReconnect=true;
         this.recover()
       }
       this.notice('切换屏幕共享失败，请重试')
     }
   }finally{
     fresh?.getTracks().forEach(t=>t.stop());
     if(epoch===this.epoch&&pc===this.pub){
       if(pc)pc.pendingVideo=null;
       this.switching=false;
       if(this.pub)this.pub.profile=null;
       this.draw();
       if(this.display?.readyState==='ended')this.toggleDisplay()
     }
   }
 }
 async sampleLatency(){
   const pc=this.pub,badge=$('callLatency');
   if(!badge||(document.hidden&&!this.display)||this.sampling===pc)return;
   if(pc?.connectionState!=='connected'||!pc.getStats){badge.hidden=true;return}
   this.sampling=pc;
   try{
     const reports=await pc.getStats(),ms=roundTripMs(reports);
     if(pc!==this.pub)return;
     await this.tuneVideo(pc,ms,reports);
     if(pc!==this.pub)return;
     badge.hidden=ms===null||pc.connectionState!=='connected';
     badge.dataset.limited=String(pc.profile==='limited');
     if(!badge.hidden)label('callLatency',(pc.profile==='limited'?'流畅模式 · ':'')+ms+' ms')
   }catch{if(pc===this.pub)badge.hidden=true}
   finally{if(this.sampling===pc)this.sampling=null}
 }
 scheduleBeat(delay){
   clearTimeout(this.heart);
   this.heart=setTimeout(()=>this.beat(),delay)
 }
 armExpiry(){
   clearTimeout(this.expiry);
   this.expiry=setTimeout(()=>this.endLocally('无法续期，已关闭本地麦克风和摄像头，请重新加入'),LEASE_TIMEOUT)
 }
 async beat(){
   if(!this.joined||this.beating)return;
   const epoch=this.epoch;
   const controller=this.beating=new AbortController();
   const timeout=setTimeout(()=>controller.abort(),8000);
   try{
     const b=await this.op('heartbeat',{},controller.signal);
     if(epoch!==this.epoch)return;
     if(b.call?.id!==this.call?.id||!b.call?.joined||!b.call.cap){
       this.endLocally('通话已结束或授权已过期');return
     }
     // A delayed heartbeat must not roll back a newer membership snapshot.
     this.cap=b.call.cap;this.lastBeat=Date.now();this.beatFailures=0;this.signalIssue='';
     this.armExpiry();this.scheduleBeat(HEART_INTERVAL);this.draw()
   }catch(e){
     if(epoch!==this.epoch)return;
     if(!retryable(e)){this.endLocally('通话已结束或授权已过期');return}
     this.signalIssue='网络波动，正在恢复通话连接';
     this.beatFailures=(this.beatFailures||0)+1;
     this.scheduleBeat(this.beatFailures===1?2000:4000);this.draw()
   }finally{
     clearTimeout(timeout);
     if(this.beating===controller)this.beating=null
   }
 }
 localView(){
   if(this.call.kind==='audio')return;
   const video=document.createElement('video'),figure=document.createElement('figure');
   video.autoplay=true;video.muted=true;video.playsInline=true;video.srcObject=this.local;
   const cap=document.createElement('figcaption');
   cap.textContent=identityLabel(this.self().nickname,this.self().id)+'（我）';
   const off=document.createElement('div'),text=document.createElement('span');
   off.id='cameraOff';off.className='camera-off';off.hidden=true;
   text.id='cameraOffText';
   off.append($('camera').querySelector('svg').cloneNode(true),text);
   figure.id='localVideo';figure.append(video,off,cap);
   $('videos').append(figure)
 }
 closeSubscriber(){
   this.closePC('sub');
   for(const [id,stream] of this.streams){
     const figure=$('peer-'+id);
     const media=figure?.querySelector('video,audio');
     if(media){media.pause();media.srcObject=null}
     for(const track of stream.getTracks())track.stop();
     figure?.remove()
   }
   this.streams.clear();this.midMap.clear();this.subscribed.clear()
 }
 focusMember(id){
   // The subscriber can be rebuilt even when the selected member stays in the call.
   this.focusedMember=id;
   for(const button of $('videos').querySelectorAll('.focus-video')){
     const figure=button.parentElement,active=id!=null&&figure.id==='peer-'+id;
     figure.classList.toggle('focused',active);
     button.setAttribute('aria-pressed',String(active));
     button.textContent=active?'还原':'放大';
     button.setAttribute('aria-label',button.textContent+' '+figure.querySelector('video').getAttribute('aria-label'))
   }
   $('videos').scrollTop=0
 }
 receive(sub,event){
   if(sub!==this.sub)return;
   const member=this.midMap.get(event.transceiver.mid);
   if(!member)return;
   let stream=this.streams.get(member.id);
   if(!stream){
     stream=new MediaStream();this.streams.set(member.id,stream);
     const voice=this.call.kind==='audio';
     const figure=document.createElement('figure'),cap=document.createElement('figcaption');
     const media=document.createElement(voice?'audio':'video');
     figure.id='peer-'+member.id;
     media.autoplay=true;media.playsInline=true;media.controls=true;
     const identity=identityLabel(member.nickname,member.id);
     media.setAttribute('aria-label',identity);
     let showControls;
     if(voice){
       appendPerson(cap,member);
       figure.append(cap,media)
     }else{
       const name=document.createElement('bdi'),code=document.createElement('small');
       name.textContent=member.nickname||'匿名用户';
       code.textContent='#'+member.id.slice(0,8);
       cap.title=identity;
       cap.append(name,code);
       figure.append(media,cap);
       showControls=waitForPicture(figure,media,member);
       const pin=document.createElement('button');
       pin.type='button';pin.className='focus-video';pin.textContent='放大';
       pin.setAttribute('aria-label','放大 '+identity);
       pin.setAttribute('aria-pressed','false');
       pin.onclick=()=>this.focusMember(this.focusedMember===member.id?null:member.id);
       figure.append(pin)
     }
     $('videos').append(figure);
     if(this.focusedMember===member.id)this.focusMember(member.id);
     stream.addTrack(event.track);
     media.srcObject=stream;
     media.play().catch(e=>{
       if(this.sub===sub&&e.name==='NotAllowedError'){
         showControls?.();
         this.fold(false);this.notice('点击对方的播放按钮即可收听')
       }
     })
   }else stream.addTrack(event.track);
   event.track.addEventListener('ended',()=>{
     if(this.sub!==sub)return;
     // Don't close a subscriber while its offer is in flight. An ended track
     // cannot resume, even if ICE reconnects before we receive the answer.
     if(this.syncing)sub.trackEnded=true;
     else this.retrySubscriber()
   },{once:true})
 }
 async subscribe(fresh){
   if(!this.sub){
     const pc=this.sub=this.makePC('sub');
     pc.ontrack=event=>this.receive(pc,event)
   }
   const sub=this.sub;
   const result=await this.op('subscribe',{members:fresh.map(m=>m.id)});
   if(sub!==this.sub)return;
   if(result.requiresImmediateRenegotiation!==true||result.sessionDescription?.type!=='offer')throw new Error('接收端未返回协商请求');
   const expected=new Map();
   for(const member of fresh)for(const track of member.tracks)expected.set(track.trackName,member);
   for(const track of result.tracks||[]){
     if(track.errorCode)throw new Error('媒体订阅失败');
     const member=expected.get(track.trackName);
     if(!member||track.mid==null)throw new Error('接收端返回了意外的媒体轨道');
     expected.delete(track.trackName);
     this.midMap.set(String(track.mid),member)
   }
   if(expected.size)throw new Error('对方的媒体轨道尚未全部就绪');
   await sub.setRemoteDescription(result.sessionDescription);
   await sub.setLocalDescription(await sub.createAnswer());
   await gather(sub);
   if(sub!==this.sub)return;
   await this.op('answer',{sessionDescription:sub.localDescription.toJSON()});
   if(sub!==this.sub)return;
   await connected(sub);
   if(sub!==this.sub)return;
   for(const m of fresh)this.subscribed.set(m.id,m.revision);
   this.connectedAt??=performance.now();
   this.status=this.call.kind==='audio'?'语音已连接':'音视频已连接'
 }
 retrySubscriber(){
   if(!this.joined||this.subRetry||this.manualRetry)return;
   this.closeSubscriber();this.resetSub=true;
   this.subFailures=(this.subFailures||0)+1;
   if(this.subFailures>3){
     this.fold(false);
     this.manualRetry=true;
     this.receiverIssue='暂时无法接收对方的媒体'
   }else{
     this.receiverIssue='正在重新连接接收端';
     this.subRetry=setTimeout(()=>{
       this.subRetry=null;
       this.sync()
     },[1500,3500,7000][this.subFailures-1])
   }
   this.draw()
 }
 async sync(){
   if(this.subRetry||this.manualRetry||!this.joined||!this.call||navigator.onLine===false)return;
   if(this.syncing){this.again=true;return}
   const epoch=this.epoch;
   this.syncing=true;
   try{
     do{
       this.again=false;
       const members=this.call.members.filter(m=>m.id!==this.self().id&&m.tracks.length);
       const removed=[...this.subscribed].some(([id,revision])=>!members.some(m=>m.id===id&&m.revision===revision));
       if(removed||this.resetSub){
         this.closeSubscriber();
         await this.op('reset-subscriber');
         if(epoch!==this.epoch)return;
         this.resetSub=false;
         if(this.again)continue
       }
       const fresh=members.filter(m=>!this.subscribed.has(m.id));
       if(fresh.length)await this.subscribe(fresh);
       if(epoch!==this.epoch)return;
       if(this.sub?.trackEnded||this.sub?.resetOnReconnect||this.sub?.connectionState==='failed'){
         throw new Error('接收连接失败')
       }
       if(!this.sub||this.sub.connectionState==='connected'){
         this.receiverIssue='';this.subFailures=0
       }
       if(!members.length)this.status='媒体已连接';
       this.draw()
     }while(this.again)
   }catch(e){
     if(epoch===this.epoch){
       if(e.status===401||e.status===404)this.endLocally('通话已结束或授权已过期');
       else this.retrySubscriber()
     }
   }finally{if(epoch===this.epoch)this.syncing=false}
 }
 async recover(){
   if(this.recovering||!this.joined||this.busy)return;
   const epoch=this.epoch;
   if(navigator.onLine===false){
     // The disconnect timer has already fired. ICE may stay disconnected until reset.
     if(this.pub)this.pub.resetOnReconnect=true;
     this.publisherIssue='等待网络恢复';this.draw();return
   }
   this.recovering=true;this.publisherIssue='正在恢复发送连接';
   this.closePC('pub');this.draw();
   try{
     // Reset only the publisher. Reuse the same tracks so mute stays in effect.
     await this.op('reset-publisher');
     if(epoch!==this.epoch)return;
     await this.publish();
     if(epoch!==this.epoch)return;
     if(this.pub?.resetOnReconnect)throw Error('发送连接需要重新建立');
     this.retries=0;this.publisherIssue='';this.recovering=false;
     this.draw();this.refresh().catch(()=>{})
   }catch(e){
     if(epoch!==this.epoch)return;
     // A connected transport is unusable if the server did not acknowledge ready.
     this.closePC('pub');this.publisherIssue='正在恢复发送连接';this.draw();
     if(retryable(e)&&(navigator.onLine===false||++this.retries<3)){
       this.pubRetry=setTimeout(()=>{this.pubRetry=null;this.recovering=false;this.recover()},this.retries>1?5000:2000);
       return
     }
     this.notice('无法恢复发送连接，已停止本地通话');
     this.leave()
   }
 }
 async flip(){
   if(!this.local||!this.pub||this.flipping||this.recovering||this.display||this.switching)return;
   const pub=this.pub;
   this.flipping=true;this.draw();
   let fresh;
   try{
     const facing=this.facing==='user'?'environment':'user';
     const old=this.local.getVideoTracks()[0];
     if(!old)return;
     fresh=await navigator.mediaDevices.getUserMedia({
       audio:false,video:{facingMode:{ideal:facing},width:{ideal:640},height:{ideal:360}}
     });
     if(pub!==this.pub)return;
     const track=fresh.getVideoTracks()[0],sender=pub.getSenders().find(s=>s.track?.kind==='video');
     if(!sender||!track)throw Error('摄像头轨道不可用');
     track.enabled=false;
     pub.pendingVideo=track;
     await sender.replaceTrack(track);
     if(pub!==this.pub)return;
     track.enabled=old.enabled;
     this.watchDevice(track);
     this.local.removeTrack(old);old.stop();
     this.local.addTrack(track);
     fresh=null;
     $('localVideo').querySelector('video').srcObject=this.local;
     this.facing=facing
   }catch(e){
     if(pub===this.pub)this.notice('无法切换摄像头：'+e.message)
   }finally{
     fresh?.getTracks().forEach(t=>t.stop());
     if(pub===this.pub){
       pub.pendingVideo=null;this.flipping=false;this.draw()
     }
   }
 }
 async decline(){
   if(!this.call?.invited||this.joined||this.busy||this.declining)return;
   const epoch=this.epoch;
   this.declining=true;this.draw();
   try{
     await this.op('decline',{},AbortSignal.timeout(15000));
     if(epoch!==this.epoch)return;
     if(this.call.target)this.endLocally();
     else await this.refresh()
   }catch(e){
     if(epoch===this.epoch)this.notice(e.name==='TimeoutError'?'拒绝请求超时，请重试':e.message)
   }finally{
     if(epoch===this.epoch){this.declining=false;this.draw()}
   }
 }
 release(room,callId,op,cap){
   const headers={'Content-Type':'application/json'};
   if(cap)headers['x-call-cap']=cap;
   return fetch('/api/r/'+room+'/call-'+op,{method:'POST',headers,body:JSON.stringify({callId}),keepalive:true})
     .then(r=>{if(!r.ok&&![403,404,409].includes(r.status))throw Error()})
     .catch(()=>{if(room===this.room()&&!this.call)this.notice('本地已停止，服务端将通过心跳超时清理')})
 }
 leave(){
   if(this.starting){
     // Only the late call-start response can identify the invitation to cancel.
     if(this.call?.owner===this.self()?.id&&!this.call?.joined)this.call=null;
     this.cleanup();this.draw();return
   }
   const c=this.call,room=this.room(),cap=this.cap;
   const op=this.joined?'leave':c&&c.owner===this.self()?.id&&!c.joined?'cancel':c?.invited&&this.busy?'decline':null;
   this.cleanup();this.call=null;this.draw();
   if(c&&op)this.release(room,c.id,op,cap)
 }
 cleanup(){
   this.epoch++;this.starting=null;this.declining=false;this.cancelStateRead();this.cap=null;this.busy=false;this.connectedAt=undefined;
   this.flipping=false;this.syncing=false;this.recovering=false;this.again=false;this.focusedMember=null;
   this.exitFullscreen();this.fold(false);this.joined=false;
   for(const timer of [this.heart,this.expiry,this.subRetry,this.pubRetry])clearTimeout(timer);
   clearInterval(this.timer);clearInterval(this.latencyTimer);
   this.beating?.abort();this.beating=null;this.session?.abort();this.session=null;
   this.subRetry=this.pubRetry=null;
   this.resetSub=this.manualRetry=false;
   this.retries=this.subFailures=this.beatFailures=0;
   this.closePC('pub');this.closeSubscriber();
   this.display?.stop();this.display=null;this.switching=false;
   this.local?.getTracks().forEach(t=>t.stop());this.local=null;this.ice=null;
   $('videos').replaceChildren();
   if($('callLatency'))$('callLatency').hidden=true;
   this.status=this.signalIssue=this.publisherIssue=this.receiverIssue=''
 }
  toggleFullscreen(){const panel=$('callPanel');if(this._fs){this.exitFullscreen();return}this._fs=true;panel.classList.add('is-fullscreen');this._setFsLabel(true);const req=panel.requestFullscreen||panel.webkitRequestFullscreen;this._fsNative=false;if(req){try{const r=req.call(panel);if(r&&r.then)r.then(()=>{this._fsNative=true}).catch(()=>{});else this._fsNative=true}catch(e){}}}
  exitFullscreen(){const panel=$('callPanel');this._fs=false;this._fsNative=false;panel.classList.remove('is-fullscreen');this._setFsLabel(false);if((document.fullscreenElement||document.webkitFullscreenElement)===panel){try{const p=(document.exitFullscreen||document.webkitExitFullscreen)?.call(document);if(p&&p.catch)p.catch(()=>{})}catch(e){}}}
  _onFsChange(){if(!document.fullscreenElement&&!document.webkitFullscreenElement&&this._fs&&this._fsNative)this.exitFullscreen()}
  _setFsLabel(on){if($('foldCall'))$('foldCall').hidden=on||!this.joined;const b=$('callFullscreen');if(!b)return;b.setAttribute('aria-pressed',on?'true':'false');const l=b.querySelector('span:last-child');if(l)l.textContent=on?'退出全屏':'全屏'}
 unload(){if(this.joined||this.busy)this.leave();else{this.cleanup();this.call=null;this.draw()}}
}
