import {workspace} from './workspace.js';
import {createAlerts,createOutbox,quoteOf,splitQuote} from './messaging.js';
import {LiveTools} from './live.js';
import {identityLabel,avatarInitial,avatarColor,segmenter,appendPerson} from './identity.js';
import {CallUI} from './call.js';
const $=id=>document.getElementById(id);
let self,room=new URL(location.href).searchParams.get('room')||localStorage.getItem('chat-room')||'lobby';if(!/^[a-zA-Z0-9-]{1,80}$/.test(room))room='lobby';
let ws,reconnect,heartbeat,next=null,connected=false,selected=null,roomGeneration=0,messages=new Map(),uploadTask=null,rec=null,recStream=null,chunks=[],recordBlob=null,recordStarted=0,recordTimer;
export function notice(s){$('notice').textContent=s}
export async function api(path,options={}){const res=await fetch(path,{...options,headers:{...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});let b;try{b=await res.json()}catch{throw Object.assign(new Error('服务器响应格式异常'),{status:res.ok?502:res.status})}if(!res.ok){const e=new Error(b.error||'请求失败');e.status=res.status;if(b.diagnostics){e.diagnostics=b.diagnostics;console.error('SFU 诊断信息',b.diagnostics)}throw e}return b}
const endpoint=(op,arg='')=>`/api/r/${room}/${op}${arg?'/'+encodeURIComponent(arg):''}`;
export const post=(op,b={},headers={},signal)=>api(endpoint(op),{method:'POST',headers,body:JSON.stringify(b),signal});
let microphoneRequest=null;
const call=new CallUI({
  post,notice,connected:()=>connected,self:()=>self,room:()=>room,
  recording:()=>!!(microphoneRequest||rec),
  beforeCapture:()=>{
    stopVoice();
    $('recordPreview').pause()
  }
});
const live=new LiveTools({post,send:v=>{if(ws?.readyState!==1)throw Error('会话连接未建立');ws.send(JSON.stringify(v))}});

// 输入中提示只走 WebSocket 广播，不写入 D1；每条连接至少间隔 2 秒才发一次。
const typingPeers=new Map();let typingSentAt=0;
function sendTyping(){if(!connected||ws?.readyState!==1||!$('messageText').value.trim())return;const t=Date.now();if(t-typingSentAt<2000)return;typingSentAt=t;try{ws.send(JSON.stringify({type:'typing'}))}catch{}}
function renderTyping(){const el=$('typing');if(!el)return;const labels=[...typingPeers.values()].map(v=>v.label);if(!labels.length){el.hidden=true;el.textContent='';return}el.hidden=false;el.textContent=labels.length===1?labels[0]+' 正在输入…':labels.slice(0,2).join('、')+(labels.length>2?` 等 ${labels.length} 人`:'')+' 正在输入…'}
function showTyping(v){if(!v||typeof v.id!=='string'||v.id===self?.id)return;const prev=typingPeers.get(v.id);if(prev)clearTimeout(prev.timer);typingPeers.set(v.id,{label:identityLabel(v.nickname,v.id),timer:setTimeout(()=>{typingPeers.delete(v.id);renderTyping()},4000)});renderTyping()}
function clearTyping(id){const entry=typingPeers.get(id);if(!entry)return;clearTimeout(entry.timer);typingPeers.delete(id);renderTyping()}
function resetTyping(){for(const entry of typingPeers.values())clearTimeout(entry.timer);typingPeers.clear();typingSentAt=0;renderTyping()}
const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
const time=v=>clock.format(v);
const size=v=>v>=1024**2?(v/1024**2).toFixed(1)+' MB':Math.ceil(v/1024)+' KB';
let followLatest=true,pinnedWidth=0,pinnedHeight=0,pinnedContent=0;
const newBelow=new Set();
function refreshJumpButton(atBottom=false){
  if(atBottom)newBelow.clear();
  const button=$('unread'),list=$('messages');
  const distance=list.scrollHeight-list.scrollTop-list.clientHeight;
  const hidden=atBottom||(!newBelow.size&&distance<Math.max(300,list.clientHeight*0.7));
  if(button.hidden!==hidden)button.hidden=hidden;
  const label=newBelow.size?(newBelow.size>99?'99+':newBelow.size)+' 条新消息':'回到底部';
  if($('unreadCount').textContent!==label){
    $('unreadCount').textContent=label;
    button.setAttribute('aria-label',newBelow.size?label+'，回到底部':label);
    button.classList.toggle('has-new',newBelow.size>0)
  }
}
function trackArrival(m,isNew){
  if(m.deleted)newBelow.delete(m.id);
  else if(isNew&&!m.mine)newBelow.add(m.id)
}
function rememberLayout(list){
  pinnedWidth=list.clientWidth;pinnedHeight=list.clientHeight;pinnedContent=list.scrollHeight
}
function shouldFollow(list){
  if(!followLatest||!$('unread').hidden)return false;
  // A late preview can resize in the same frame as a scroll toward history.
  // A position above both the old and new bottom isn't a layout clamp.
  const oldBottom=pinnedContent-pinnedHeight,newBottom=list.scrollHeight-list.clientHeight;
  if(list.clientWidth===pinnedWidth&&list.scrollTop+2<Math.min(oldBottom,newBottom))followLatest=false;
  return followLatest
}
function bottom(){
  const e=$('messages');
  followLatest=true;e.scrollTop=e.scrollHeight;refreshJumpButton(true);
  rememberLayout(e)
}
function nearBottom(){const e=$('messages');return e.scrollHeight-e.scrollTop-e.clientHeight<100}
let sessionId;
function identity(){
  if(sessionId&&sessionId!==self.id){
    const current=self;
    clearIdentity();
    self=current;
  }
  $('profileInitial').textContent=avatarInitial(self.nickname||'我');
  $('profileName').textContent=self.nickname;
  $('contactHint').textContent=self.account?'好友关系跟随当前账号。':'匿名身份过期后无法找回私聊。';
  const label=self.account?'账号':'匿名';
  $('renameMobile').textContent=label;
  $('renameMobile').setAttribute('aria-label',label+'身份，修改昵称');
  $('profileId').textContent=label+' · #'+self.id.slice(0,8);
  sessionId=self.id; $('identity').textContent=identityLabel(self.nickname,self.id)+' · '+label+'会话';$('nickname').value=self.nickname }
function newEl(tag,cls,value){const e=document.createElement(tag);if(cls)e.className=cls;if(value!==undefined)e.textContent=value;return e}
async function mediaURL(m,signal){return (await api(`/api/r/${room}/download/${m.id}`,{signal})).url}
function localDay(value){const d=new Date(value);return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`}
function dayLabel(value){const d=new Date(value),today=new Date(),yesterday=new Date();yesterday.setDate(today.getDate()-1);if(localDay(d)===localDay(today))return '今天';if(localDay(d)===localDay(yesterday))return '昨天';return new Intl.DateTimeFormat('zh-CN',{year:d.getFullYear()===today.getFullYear()?undefined:'numeric',month:'long',day:'numeric'}).format(d)}
function messageKey(m){return JSON.stringify([m.id,m.authorId,m.nickname,m.created,m.kind,m.deleted,m.text,m.filename,m.size,m.duration,m.mine])}
// Reference artwork is locally bundled; Unicode text remains the wire format for older clients.
const referenceEmoji=new Map([["😀","000.png"],["🥺","001.png"],["😍","002.png"],["😠","003.png"],["😎","004.png"],["😭","005.png"],["😊","006.png"],["🤐","007.png"],["😴","008.png"],["😣","009.png"],["🥵","010.png"],["😡","011.png"],["😜","012.png"],["😁","013.png"],["😲","014.png"],["☹️","015.png"],["😟","016.png"],["🤣","017.png"],["🥹","018.png"],["🤭","019.png"],["☺️","020.png"],["😯","021.png"],["😕","022.png"],["😑","023.png"],["😰","024.png"],["😄","025.png"],["❓","026.png"],["🤫","027.png"],["😵","028.png"],["😢","029.png"],["💀","030.png"],["🤯","031.png"],["🫢","032.png"],["😓","033.png"],["😮‍💨","034.png"],["🙏","035.png"],["😬","036.png"],["😚","037.png"],["🤗","038.png"],["😔","039.png"],["😞","040.png"],["😏","041.png"],["😘","042.png"],["😆","043.png"],["😷","044.png"],["😳","045.png"],["😂","046.png"],["😱","047.png"],["😌","048.png"],["😒","049.png"],["🙋","050.png"],["🙈","051.png"],["😋","052.png"],["😈","053.png"],["🫣","054.png"],["🫠","055.png"],["💋","056.png"],["❤️","057.png"],["💔","058.png"],["🧍","059.png"],["👍","060.png"],["👎","061.png"],["🤝","062.png"],["✌️","063.png"],["🤞","064.png"],["🤙","065.png"],["✊","066.png"],["👌","067.png"],["🍺","068.png"],["☕","069.png"],["🎂","070.png"],["🌹","071.png"],["🥀","072.png"],["🔪","073.png"],["💣","074.png"],["💩","075.png"],["🌙","076.png"],["🌞","077.png"],["🎉","078.png"],["🎁","079.png"],["🧧","080.png"],["🀅","081.png"],["🧨","082.png"],["🎆","083.png"],["🧯","084.png"],["🐷","085.png"],["🐧","086.png"]]);
function renderTextWithEmoji(node,text){const pieces=segmenter?segmenter.segment(text):text;let plain='';const flush=()=>{if(plain){node.append(document.createTextNode(plain));plain=''}};for(const piece of pieces){const part=segmenter?piece.segment:piece;const asset=referenceEmoji.get(part);if(asset){flush();const img=document.createElement('img');img.className='inline-emoji';img.src='/emoji-ref/'+asset;img.alt=part;img.draggable=false;node.append(img)}else plain+=part}flush()}
function messageLabel(m){return identityLabel(m.nickname,m.authorId)}
// Tickets live for only a minute. Request them near the viewport, not for every
// attachment on every history page. One observer serves the entire message list.
const previews=new WeakMap();
const previewObserver=window.IntersectionObserver&&new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(!isIntersecting)continue;
    previewObserver.unobserve(target);
    if(target.isConnected)previews.get(target)?.();
    previews.delete(target);
  }
},{root:$('messages'),rootMargin:'400px 0px'});
function preparePreview(article,el,m){
  const status=newEl('div','preview-status'),caption=newEl('span',''),retry=newEl('button','','重试');
  const name={image:'图片',video:'视频',audio:'语音'}[m.kind];
  retry.type='button';
  retry.setAttribute('aria-label','重试加载'+name);
  status.append(caption,retry);
  caption.setAttribute('role','status');
  const show=phase=>{
    status.dataset.phase=phase;
    status.hidden=phase==='ready';
    retry.hidden=phase!=='error';
    if(phase!=='ready')caption.textContent=phase==='error'?name+'加载失败':'正在加载'+name+'…';
    el.hidden=phase!=='ready';
  };
  show('loading');
  let lastRetry=0,position=0;
  async function load(){
    show('loading');
    try{
      const url=await mediaURL(m);
      if(!article.isConnected)return;
      el.src=url;
      // Browsers may wait for a gesture before loading audio or video metadata.
      if(m.kind!=='image')show('ready');
    }catch{
      if(article.isConnected)show('error')
    }
  }
  retry.onclick=load;
  el.addEventListener(m.kind==='image'?'load':'loadedmetadata',()=>{
    show('ready');
    if(position&&Number.isFinite(position))el.currentTime=position;
    position=0;
  });
  el.onerror=()=>{
    if(!article.isConnected)return;
    position=el.currentTime||position;
    if(Date.now()-lastRetry<30000){show('error');return}
    lastRetry=Date.now();load();
  };
  if(previewObserver){previews.set(article,load);previewObserver.observe(article)}else load();
  return status;
}
let viewing=null;
function clearMedia(){
  viewing?.abort();
  viewing=null;
  const el=$('mediaStage').firstElementChild;
  if(el){
    el.pause?.();el.removeAttribute('src');el.load?.();el.remove()
  }
  $('mediaName').textContent=$('mediaAuthor').textContent='';
  $('retryMedia').onclick=null
}
async function openMedia(article,m){
  if(!article.isConnected)return;
  clearMedia();
  const task=viewing=new AbortController(),dialog=$('lightbox');
  task.messageId=m.id;
  const current=()=>viewing===task&&dialog.open;
  const video=m.kind==='video',kind=video?'视频':'图片';
  const el=document.createElement(video?'video':'img');
  el.id=video?'fullVideo':'fullImage';
  if(video){
    article.querySelector('video')?.pause();
    el.controls=true;el.playsInline=true
  }else el.alt=m.filename||'放大的聊天图片';
  function show(phase){
    dialog.dataset.phase=$('mediaFeedback').dataset.phase=phase;
    $('mediaFeedback').hidden=phase==='ready';
    $('mediaStatus').textContent=phase==='ready'?'':phase==='error'?kind+'加载失败':'正在加载'+kind+'…';
    $('retryMedia').hidden=phase!=='error';
    el.hidden=phase!=='ready'
  }
  $('mediaName').textContent=m.filename||kind;
  $('mediaAuthor').textContent=messageLabel(m);
  $('retryMedia').onclick=()=>openMedia(article,m);
  $('mediaStage').append(el);
  show('loading');
  if(!dialog.open)dialog.showModal();
  else $('closeLightbox').focus();
  el.onerror=()=>{if(current())show('error')};
  el.onload=()=>{if(current())show('ready')};
  const timeout=setTimeout(()=>task.abort(),15000);
  try{
    const url=await mediaURL(m,task.signal);
    if(!current())return;
    el.src=url;
    // Some mobile browsers need a tap on the controls before fetching metadata.
    if(video)show('ready')
  }catch{if(current())show('error')}
  finally{clearTimeout(timeout)}
}
$('closeLightbox').onclick=()=>$('lightbox').close();
$('lightbox').addEventListener('close',()=>{if(!$('lightbox').open)clearMedia()});
function renderText(bubble,text){
  const quote=splitQuote(text);
  if(!quote){renderTextWithEmoji(bubble,text);return}
  const card=newEl('blockquote','quote-card');
  card.append(newEl('strong','',quote.author),newEl('span','',quote.excerpt));
  bubble.append(card);
  renderTextWithEmoji(bubble,quote.body)
}
function personRow(peer,style){
  const row=newEl('button',style),name=peer.nickname||'匿名用户',me=peer.id===self?.id;
  row.type='button';
  appendPerson(row,peer,me);
  row.setAttribute('aria-label',identityLabel(name,peer.id)+(me?'（我）':''));
  return row
}
let activeVoice=null;
function stopVoice(){
  const audio=activeVoice;
  activeVoice=null;
  if(!audio)return;
  audio.pause();
  if(audio.readyState)audio.currentTime=0;
}
function voiceTime(value){
  const seconds=Math.floor(value);
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
}
function voicePlayer(audio,m,feedback){
  const card=newEl('div','audio-card'),controls=newEl('div','voice-controls');
  const toggle=newEl('button','voice-toggle'),wave=newEl('div','voice-wave');
  const seek=newEl('input','voice-seek'),timer=newEl('span','voice-time'),stop=newEl('button','voice-stop');
  toggle.type=stop.type='button';
  stop.setAttribute('aria-label','停止语音');
  stop.onclick=()=>{
    if(activeVoice===audio)stopVoice();
    draw()
  };
  seek.type='range';seek.min=0;seek.step=0.1;
  seek.setAttribute('aria-label','语音进度');
  // Match the decorative bars in the Android player. The fill tracks playback.
  const bars=[5,10,7,15,20,12,6,10,16,9,13,19,11,6,10,14,8,5].map(height=>{
    const bar=newEl('i','');
    bar.style.height=height+'px';
    wave.append(bar);
    return bar
  });
  wave.append(seek);
  controls.append(toggle,wave,timer,stop);
  card.append(audio,feedback,controls);
  if(m.size)card.title='语音 · '+size(m.size);
  function draw(){
    const duration=Number.isFinite(audio.duration)?audio.duration:m.duration;
    const playing=!audio.paused&&!audio.ended;
    const started=!audio.ended&&(playing||activeVoice===audio||audio.currentTime>0);
    const position=started?audio.currentTime:0;
    const total=duration>0?voiceTime(duration):'–:––';
    toggle.dataset.playing=String(playing);
    toggle.setAttribute('aria-label',playing?'暂停语音':started?'继续播放语音':'播放语音');
    timer.textContent=started?voiceTime(position):total;
    stop.hidden=!started;
    seek.hidden=!started;
    seek.disabled=!(duration>0&&audio.readyState);
    seek.max=duration||0;seek.value=position;
    seek.setAttribute('aria-valuetext',voiceTime(position)+' / '+total);
    const progress=duration>0?position/duration:0;
    bars.forEach((bar,i)=>bar.classList.toggle('played',i+0.5<=progress*bars.length));
  }
  function select(){
    if(activeVoice!==audio){stopVoice();activeVoice=audio}
  }
  toggle.onclick=async()=>{
    if(menuMessage?.id===m.id)return;
    if(!audio.paused){audio.pause();return}
    if(rec){notice('请先结束录音，再播放语音');return}
    $('recordPreview').pause();
    select();
    try{await audio.play()}
    catch(error){
      // Source errors refresh through preparePreview. A pause cancels play().
      if(error.name!=='AbortError'&&!audio.error&&audio.isConnected)notice('无法播放语音，请重试');
    }
  };
  wave.onclick=()=>{if(seek.hidden)toggle.click()};
  timer.onclick=()=>toggle.click();
  seek.oninput=()=>{select();audio.currentTime=seek.valueAsNumber;draw()};
  seek.onpointerdown=event=>event.stopPropagation();
  audio.onended=()=>{if(activeVoice===audio)activeVoice=null;draw()};
  audio.addEventListener('error',()=>{if(activeVoice===audio)activeVoice=null});
  for(const event of ['loadedmetadata','durationchange','timeupdate','play','pause','emptied'])audio.addEventListener(event,draw);
  draw();
  return card
}
function fileSymbol(){
  const icon=newEl('span','file-icon');
  icon.setAttribute('aria-hidden','true');
  icon.append($('fileGlyph').content.cloneNode(true));
  return icon
}
function appendPreview(article,bubble,m){
  const image=m.kind==='image',audio=m.kind==='audio';
  const el=document.createElement(image?'img':audio?'audio':'video');
  if(image){
    el.className='media-image';
    el.alt=m.filename||'聊天图片';
    el.setAttribute('role','button');
    el.tabIndex=0;
    el.setAttribute('aria-label','查看原图：'+el.alt);
    el.onclick=()=>openMedia(article,m);
    el.onkeydown=ev=>{
      if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();el.click()}
    }
  }else{
    el.controls=!audio;
    el.preload='metadata';
  }
  const feedback=preparePreview(article,el,m);
  if(audio){
    bubble.append(voicePlayer(el,m,feedback));
    return
  }
  if(!image){
    el.className='media-video';el.playsInline=true;
    const large=newEl('button','enlarge','放大视频');
    large.type='button';large.onclick=()=>openMedia(article,m);
    bubble.append(large)
  }
  const details=[m.filename,m.size&&size(m.size),m.duration&&Math.round(m.duration)+' 秒'];
  bubble.append(el,feedback,newEl('small','',details.filter(Boolean).join(' · ')))
}
function messageSender(m){
  const sender=newEl('span','nickname');
  const name=newEl('bdi','sender-name',m.nickname||'匿名用户');
  sender.append(name);
  if(m.authorId)sender.append(newEl('span','sender-id',' · #'+m.authorId.slice(0,8)));
  return sender
}
function renderMessage(m){const label=messageLabel(m);const e=newEl('article','message'+(m.mine?' mine':''));e.dataset.id=m.id;const avatar=newEl('span','message-avatar',avatarInitial(m.nickname));avatar.style.backgroundColor=avatarColor(m.authorId||m.nickname||'?');avatar.setAttribute('aria-hidden','true');avatar.title=label;const content=newEl('div','message-content'),meta=newEl('div','meta');meta.append(messageSender(m),newEl('time','',time(m.created)));content.append(meta);const bubble=newEl('div','bubble'+(m.deleted?' deleted':''));if(m.deleted)bubble.textContent='消息已删除';else if(m.kind==='text')renderText(bubble,m.text||'');else if(m.kind==='file'){const card=newEl('div','file-card'),icon=fileSymbol(),info=newEl('div','file-info'),a=newEl('a','',m.filename||'文件');a.href='#';a.onclick=async ev=>{ev.preventDefault();try{const link=document.createElement('a');link.href=await mediaURL(m);if(!e.isConnected)return;link.download=m.filename||'download';link.click()}catch(e){notice(e.message)}};info.append(a,newEl('small','',size(m.size)));card.append(icon,info);bubble.append(card)}else appendPreview(e,bubble,m);
  content.append(bubble,newEl('time','message-time',time(m.created)));e.append(avatar,content);if(!m.deleted){bubble.tabIndex=0;bubble.setAttribute('aria-haspopup','menu');bubble.setAttribute('aria-label',`${label}：${m.text||m.filename||'媒体消息'}。长按或按菜单键打开操作`);let press;const stop=()=>clearTimeout(press);bubble.addEventListener('pointerdown',ev=>{if(ev.button!==0)return;press=setTimeout(()=>{if(e.isConnected)openMessageMenu(m,bubble)},500)});for(const event of ['pointerup','pointercancel','pointermove','pointerleave'])bubble.addEventListener(event,stop);bubble.oncontextmenu=ev=>{ev.preventDefault();stop();openMessageMenu(m,bubble)};bubble.onkeydown=ev=>{if(ev.key==='ContextMenu'||ev.key==='F10'&&ev.shiftKey){ev.preventDefault();openMessageMenu(m,bubble)}}}return e}
const renderedMessages=new Map(),renderedDividers=new Map(),announcedMessages=new Set();let renderedOrder=[];
function orderedMessages(){return [...messages.values()].sort((a,b)=>a.created-b.created||(a.id<b.id?-1:a.id>b.id?1:0))}
function sameGroup(a,b){return !!a&&!!b&&!a.deleted&&!b.deleted&&!!a.authorId&&a.authorId===b.authorId&&a.mine===b.mine&&a.nickname===b.nickname&&localDay(a.created)===localDay(b.created)&&Math.abs(a.created-b.created)<300000}
function applyMessageClass(node,m,prev,next){node.className='message'+(m.mine?' mine':'');if(sameGroup(prev,m))node.classList.add('grouped');if(!sameGroup(m,next))node.classList.add('group-end')}
function refreshGroupAt(index){for(let i=Math.max(0,index-1);i<=Math.min(renderedOrder.length-1,index+1);i++){const m=messages.get(renderedOrder[i]),node=renderedMessages.get(m.id)?.node;if(node)applyMessageClass(node,m,messages.get(renderedOrder[i-1]),messages.get(renderedOrder[i+1]))}}
function renderMessages(){const list=$('messageList'),items=orderedMessages(),desired=[],live=new Set(),days=new Set();let prev=null;for(const [itemIndex,m] of items.entries()){const day=localDay(m.created);if(!days.has(day)){let divider=renderedDividers.get(day);if(!divider){divider=newEl('div','date-divider',dayLabel(m.created));divider.dataset.day=day;renderedDividers.set(day,divider)}desired.push(divider);days.add(day)}let cached=renderedMessages.get(m.id),key=messageKey(m),node=cached?.key===key?cached.node:renderMessage(m);if(cached&&node!==cached.node&&cached.node.isConnected)cached.node.replaceWith(node);applyMessageClass(node,m,prev,items[itemIndex+1]);renderedMessages.set(m.id,{key,node});desired.push(node);live.add(m.id);prev=m}for(let i=0;i<desired.length;i++){const current=list.children[i];if(current!==desired[i])list.insertBefore(desired[i],current||null)}while(list.children.length>desired.length)list.lastElementChild.remove();for(const id of renderedMessages.keys())if(!live.has(id))renderedMessages.delete(id);for(const day of renderedDividers.keys())if(!days.has(day))renderedDividers.delete(day);renderedOrder=items.map(m=>m.id);$('empty').hidden=!loaded||items.length>0}
function announceMessage(m){if(!m||m.deleted||announcedMessages.has(m.id))return;announcedMessages.add(m.id);if(announcedMessages.size>500)announcedMessages.delete(announcedMessages.values().next().value);const kind={image:'图片',video:'视频',audio:'语音',file:'文件'}[m.kind];$('messageAnnouncements').textContent=m.kind==='text'?`新消息，${messageLabel(m)}：${m.text}`:`${messageLabel(m)}发送了${kind||'消息'}`}
// Only a complete history snapshot may advance the pagination cursor. A live
// deletion is final, even if an earlier GET or send acknowledgement arrives late.
let loaded=false,olderRequest=null,syncRequest=null,entryRequest=null;
let attempts=0,openTimer,syncRetry;
const drafts=new Map(),pendingDeletes=new Set();
const visited=new Map(),directRooms=new Set();
const navigation=workspace({api,onExpired:handleAuth,openRoom:id=>{if(room!==id)switchRoom(id)},closeDrawer});
function conversationAvatar(node,id,name){
  node.dataset.tone=directRooms.has(id)?'direct':'group';
  node.textContent=avatarInitial(name||'聊')
}
function updateRoomBadge(id,item){
  if(!item)return;
  const badge=item.querySelector('.room-badge');
  if(id===room){badge?.remove();return}
  const {pending,failed}=outbox.summary(id);
  const label=failed?failed+' 条失败':pending?pending+' 条待发':drafts.has(id)?'草稿':'';
  if(!label){badge?.remove();return}
  const tag=badge||newEl('small','room-badge');
  tag.textContent=label;
  tag.classList.toggle('is-failed',failed>0);
  if(!badge)item.append(tag)
}
function refreshInactiveBadge(id){
  // An HTTP response can arrive after switching rooms. Keep keyboard focus on the same row.
  const item=id==='lobby'?$('lobby'):[...$('recentList').children].find(row=>row.dataset.room===id);
  updateRoomBadge(id,item);
  navigation.filter()
}
function renderRecent(){
  updateRoomBadge('lobby',$('lobby'));
  const list=$('recentList');
  list.replaceChildren();
  for(const [id,name] of [...visited].reverse()){
    if(id==='lobby')continue;
    const item=newEl('button','nav-item recent-room'),label=newEl('span','recent-label');
    item.type='button';item.dataset.room=id;
    label.append(newEl('strong','',name),newEl('small','',directRooms.has(id)?'双人私聊':id));
    const avatar=newEl('span','tile-avatar');
    avatar.setAttribute('aria-hidden','true');
    conversationAvatar(avatar,id,name);
    item.append(avatar,label);
    if(id===room){
      item.classList.add('is-current');
      item.setAttribute('aria-current','page');
      item.append(newEl('i','current-dot'));
    }else updateRoomBadge(id,item);
    item.onclick=()=>{closeDrawer();if(room!==id)switchRoom(id)};
    list.append(item)
  }
  navigation.filter()
}
function restoreDraft(){
  const draft=drafts.get(room);
  if(!draft)return;
  drafts.delete(room);
  const input=$('messageText');
  input.readOnly=false;input.value=draft.text;
  if(draft.replyId){
    restoringReply=draft.replyId;
    $('replyName').textContent='正在核对引用';
    $('replyText').textContent='等待同步消息…';
    $('replyDraft').hidden=false;
  }
  input.oninput()
}
function resolveReply(){
  if(!restoringReply)return;
  const source=messages.get(restoringReply);
  clearReply();
  if(!source||source.deleted){notice('原消息已删除或不在最近的历史中，已保留回复正文');return}
  showReply(source)
}
const alerts=createAlerts($('backgroundAlerts'),notice);
function postText(rid,text,clientId){
  return api('/api/r/'+rid+'/send',{method:'POST',body:JSON.stringify({text,clientId}),signal:AbortSignal.timeout(15000)});
}
const outbox=createOutbox({send:postText,container:$('pending'),settled:refreshInactiveBadge,delivered:m=>putMessage(m,{announce:true})});
function mergeMessage(m){
  outbox.acknowledge(m);
  // A broadcast or history page can confirm the send even if the HTTP reply was lost.
  if(uploadTask&&m.mine&&uploadTask.room===room&&m.client_id===uploadTask.clientId){
    uploadTask=null;hideUpload()
  }
  if(messages.get(m.id)?.deleted&&!m.deleted)return null;
  if(pendingDeletes.delete(m.id)||m.deleted){
    removeSearchResult(m.id);
    const article=renderedMessages.get(m.id)?.node;
    if(article)previewObserver?.unobserve(article);
    if(activeVoice&&article?.contains(activeVoice))stopVoice();
    m={...m,deleted:1,text:null,filename:null,mime:null,duration:null,size:null};
    if(viewing?.messageId===m.id)$('lightbox').close();
    if(deleting?.id===m.id)$('deleteDialog').close();
    if(forwarding?.id===m.id)$('forwardDialog').close();
    if(replying?.id===m.id)clearReply();
    if(menuMessage?.id===m.id)closeMessageMenu();
  }
  messages.set(m.id,m);
  return m
}
function putMessage(value,{announce=false}={}){
  const cached=renderedMessages.get(value.id),key=messageKey(value);
  if(cached?.key===key)return;
  const stick=nearBottom(),m=mergeMessage(value);
  if(!m)return;
  const last=messages.get(renderedOrder.at(-1));
  if(cached){
    const node=renderMessage(m);
    cached.node.replaceWith(node);
    renderedMessages.set(m.id,{key:messageKey(m),node});
    refreshGroupAt(renderedOrder.indexOf(m.id));
  }else if(!last||last.created<m.created||(last.created===m.created&&last.id<m.id)){
    const list=$('messageList'),node=renderMessage(m),day=localDay(m.created);
    if(!last||localDay(last.created)!==day){
      const divider=newEl('div','date-divider',dayLabel(m.created));
      divider.dataset.day=day;renderedDividers.set(day,divider);list.append(divider);
    }
    list.append(node);renderedMessages.set(m.id,{key:messageKey(m),node});
    renderedOrder.push(m.id);refreshGroupAt(renderedOrder.length-1);
    if(announce&&stick&&!document.hidden&&matchMedia('(prefers-reduced-motion: no-preference)').matches){
      node.dataset.arrival='';
      node.addEventListener('animationend',()=>delete node.dataset.arrival,{once:true})
    }
  }else renderMessages();
  $('empty').hidden=true;
  if(stick)bottom();
  else{trackArrival(m,!cached);refreshJumpButton()}
  if(announce&&!cached){announceMessage(m);if(!m.mine&&!m.deleted)alerts.notify()}
}
async function loadPage(cursor,task){
  const timeout=setTimeout(()=>task.abort(),15000);
  try{return await api(endpoint('history')+(cursor?'?before='+encodeURIComponent(cursor):''),{signal:task.signal})}
  finally{clearTimeout(timeout)}
}
// The welcome illustration is only accurate after a successful snapshot.
function historyStatus(phase){
  const status=$('historyStatus');
  status.hidden=!phase;
  status.dataset.phase=phase||'';
  $('historyLabel').textContent=({
    loading:'正在同步消息…',offline:'联网后将同步消息',error:'消息同步失败'
  })[phase]||'';
  $('retryHistory').hidden=phase!=='error';
  $('empty').hidden=!loaded||messages.size>0
}
function olderStatus(phase){
  const button=$('older');
  button.dataset.phase=phase;
  button.disabled=phase==='loading';
  button.textContent=phase==='error'?'加载失败，点击重试':phase==='loading'?'正在加载…':'加载更早消息'
}
function history(){
  if(olderRequest)return olderRequest.promise;
  if(!next)return Promise.resolve(false);
  const task=olderRequest=new AbortController();
  olderStatus('loading');
  task.promise=loadPage(next,task).then(page=>{
    if(task!==olderRequest)return false;
    const scroller=$('messages'),offset=scroller.scrollHeight-scroller.scrollTop;
    for(const m of page.messages)mergeMessage(m);
    next=page.next;olderStatus('idle');renderMessages();$('older').hidden=!next;
    scroller.scrollTop=scroller.scrollHeight-offset;
    return true
  }).catch(e=>{
    if(task===olderRequest){
      if([401,403,404].includes(e.status)){olderStatus('idle');handleAuth(e)}
      else olderStatus('error')
    }
    return false
  }).finally(()=>{
    if(task===olderRequest){olderRequest=null;if(!syncRequest)pendingDeletes.clear()}
  });
  return task.promise
}
async function resync(){
  clearTimeout(syncRetry);syncRequest?.abort();
  if(!loaded)historyStatus('loading');
  const task=syncRequest=new AbortController(),oldest=loaded&&renderedOrder[0],batch=[];
  let cursor=null;
  try{
    do{
      const page=await loadPage(cursor,task);
      if(task!==syncRequest)return;
      // Keep only new or changed rows while checking older pages for missed deletions.
      for(const m of page.messages){if(renderedMessages.get(m.id)?.key!==messageKey(m))batch.push(m)}
      cursor=page.next;
      if(!oldest||page.messages.some(m=>m.id===oldest))break;
    }while(cursor);
    const stick=!loaded||nearBottom(),top=$('messages').scrollTop;
    if(!oldest)next=cursor;
    for(const m of batch){
      const fresh=!messages.has(m.id),merged=mergeMessage(m);
      if(!stick&&merged)trackArrival(merged,fresh)
    }
    if(batch.length)renderMessages();
    loaded=true;historyStatus();resolveReply();$('older').hidden=!next;
    if(stick)bottom();else{$('messages').scrollTop=top;refreshJumpButton()}
  }catch(e){
    if(task!==syncRequest)return;
    if(loaded||[401,403,404].includes(e.status)){
      historyStatus();handleAuth(e)
    }else historyStatus('error');
    if(connected&&(!e.status||e.status>=500||e.status===429))syncRetry=setTimeout(resync,5000);
  }finally{if(task===syncRequest){syncRequest=null;if(!olderRequest)pendingDeletes.clear()}}
}
function handleAuth(e){
  notice(e.message);
  if(e.status===401){clearIdentity();showEntry(e.message);return}
  const missingDirect=e.status===404&&room.startsWith('dm-');
  if(e.status!==403&&!missingDirect)return;
  // A rejected room grant must invalidate device requests as well as the socket.
  // Ordinary offline reconnects still keep the call and its mute settings.
  outbox.activate(null);disconnect();roomGeneration++;loaded=false;next=null;
  call.unload();cancelUpload();alerts.close();
  if(missingDirect||microphoneRequest)cancelRecording();
  else if(rec?.state==='recording')rec.stop();
  else if(recordBlob)$('recordPreview').pause();
  live.dismissDock();$('liveDialog').close();$('leaveConversation').close('stay');
  closeMessageMenu();clearReply();
  for(const id of ['searchDialog','forwardDialog','deleteDialog'])$(id).close();
  clearConversationView();
  if(missingDirect){
    visited.delete(room);directRooms.delete(room);drafts.delete(room);renderRecent();
    $('messageText').value='';$('messageText').readOnly=true;$('messageText').oninput();
    $('roomName').textContent='无法打开私聊';$('empty').hidden=true;
    localStorage.removeItem('chat-room')
  }else showRoomPrompt('resume')
}
function status(kind,label){$('connection').className='connection '+kind;$('connection').textContent=label}
function disconnect(){
  connected=false;clearTimeout(reconnect);clearInterval(heartbeat);clearTimeout(openTimer);clearTimeout(syncRetry);
  entryRequest?.abort();syncRequest?.abort();olderRequest?.abort();
  entryRequest=syncRequest=olderRequest=null;pendingDeletes.clear();olderStatus('idle');historyStatus();
  if(ws){const old=ws;ws=null;old.close()}
  live.reset();resetTyping();selected=null;online=[];$('dialDialog').close();showTarget(null);$('members').replaceChildren();$('count').textContent='在线人数未知';
  status('disconnected','已断开连接')
}
function showOffline(){disconnect();if(!loaded)historyStatus('offline');status('disconnected','网络已离线，等待恢复…')}
window.addEventListener('offline',showOffline);
function retryConnection(){
  if(navigator.onLine===false){showOffline();return}
  clearTimeout(reconnect);
  const delay=Math.min(30000,1500*2**Math.min(attempts++,5))*(0.8+Math.random()*0.2);
  status('disconnected',`连接中断，${Math.ceil(delay/1000)} 秒后重试…`);
  reconnect=setTimeout(enter,delay)
}
function onSocketEvent(v){
  if(v.type==='message'){clearTyping(v.message?.authorId);putMessage(v.message,{announce:true})}
  if(v.type==='typing')showTyping(v);
  if(v.type==='deleted'){
    const m=messages.get(v.id);
    if(m)putMessage({...m,deleted:1,text:null});
    else{
      removeSearchResult(v.id);
      if(syncRequest||olderRequest)pendingDeletes.add(v.id)
    }
  }
  if(v.type==='ready'&&v.livePeer)live.ready(v);
  if(v.type==='live'){const active=live.active;live.event(v).catch(e=>live.fail(e,active||live.active))}
  if(v.type==='presence'){
    live.presence(v.livePeers,self?.id);renderMembers(v.members);
    for(const id of typingPeers.keys())if(!v.members.some(m=>m.id===id))clearTyping(id);
    $('count').textContent=v.count+' 人在线';
  }
  if(v.type==='call-changed')call.refresh().catch(e=>notice(e.message))
}
function connect(){
  const url=new URL(endpoint('ws'),location.href);
  url.protocol=location.protocol==='https:'?'wss:':'ws:';
  const socket=ws=new WebSocket(url);
  let awaitingPong=false;
  function lost(){
    if(ws!==socket)return;
    disconnect();retryConnection();
    // HTTP history is still useful on networks that block WebSocket upgrades.
    if(!loaded&&navigator.onLine!==false)resync();
  }
  openTimer=setTimeout(lost,12000);
  socket.onopen=()=>{
    if(ws!==socket)return;
    clearTimeout(openTimer);connected=true;status('connected','实时连接已建立');
    // Fetch after the upgrade so nothing can fall between the snapshot and live events.
    resync();
    heartbeat=setInterval(()=>{
      if(ws!==socket)return;
      if(awaitingPong||socket.readyState!==1){lost();return}
      try{socket.send('ping');awaitingPong=true}catch{lost()}
    },25000)
  };
  socket.onmessage=ev=>{
    if(ws!==socket)return;
    let v;try{v=JSON.parse(ev.data)}catch{return}
    if(v?.type==='pong'){awaitingPong=false;attempts=0;return}
    if(v?.type)onSocketEvent(v)
  };
  socket.onclose=lost;
  socket.onerror=()=>{if(ws===socket)status('disconnected','网络连接失败，等待重试…')}
}
let online=[];
function showTarget(target){
  $('callTarget').hidden=!target;
  $('targetName').textContent=target?target.nickname||'匿名用户':'';
  $('targetCode').textContent=target?'#'+target.id.slice(0,8):''
}
function renderMembers(members){
  online=members;
  const target=members.find(m=>m.id===selected);
  if(!target)selected=null;
  showTarget(target);
  if($('dialDialog').open)drawPeople();
  const list=$('members'),active=list.contains(document.activeElement)?document.activeElement.dataset.peer:null;
  const rows=members.map(m=>{
    const row=personRow(m,'member-person');
    row.dataset.peer=m.id;
    row.title=m.id===self.id?'当前身份':'选择此人发起一对一通话';
    row.disabled=m.id===self.id;
    row.classList.toggle('selected',selected===m.id);
    row.setAttribute('aria-pressed',String(selected===m.id));
    row.onclick=()=>{
      selected=selected===m.id?null:m.id;
      document.querySelector('.memberbar').classList.remove('members-open');
      $('count').setAttribute('aria-expanded','false');
      renderMembers(members);$('count').focus({preventScroll:true});notice('')
    };
    return row
  });
  list.replaceChildren(...rows);
  if(active)(rows.find(row=>row.dataset.peer===active)||$('count')).focus({preventScroll:true})
}
async function enter(){
  disconnect();
  if(navigator.onLine===false){showOffline();return}
  const task=entryRequest=new AbortController();
  status('connecting','正在连接…');
  const timeout=setTimeout(()=>task.abort(),15000);
  try{
    const b=await api(endpoint('state'),{signal:task.signal});
    if(entryRequest!==task)return;
    if(b.room.direct)directRooms.add(room);
    $('directBadge').hidden=!b.room.direct;
    $('share').hidden=!!b.room.direct;
    const initial=$('conversationInitial');
    initial.hidden=room==='lobby';
    if(!initial.hidden)conversationAvatar(initial,room,b.room.name);
    $('roomName').textContent=b.room.name;$('roomCode').hidden=!!b.room.direct||b.room.kind!=='private';
    $('lobby').classList.toggle('is-current',room==='lobby');
    $('roomCode').textContent='房号 '+room;$('roomCode').setAttribute('aria-label','房号 '+room+'，点击复制');
    localStorage.setItem('chat-room',room);
    const url=new URL(location.href);url.searchParams.set('room',room);window.history.replaceState({},'',url);
    visited.delete(room);visited.set(room,b.room.name);renderRecent();
    notice('');$('messageText').readOnly=false;restoreDraft();outbox.activate(room);connect();call.refresh(b).catch(e=>notice(e.message));
  }catch(e){
    if(entryRequest!==task)return;
    if(!e.status||e.status>=500||e.status===429)retryConnection();
    else{status('disconnected','未进入会话');handleAuth(e)}
  }finally{clearTimeout(timeout);if(entryRequest===task)entryRequest=null}
}
function clearConversationView(){
    stopVoice();
    $('lightbox').close();
    previewObserver?.disconnect();
    messages.clear();renderedMessages.clear();renderedDividers.clear();announcedMessages.clear();renderedOrder=[];
    $('messageList').replaceChildren();$('pending').replaceChildren();$('messageAnnouncements').textContent='';
    historyStatus();$('older').hidden=true;refreshJumpButton(true);$('roomCode').hidden=true;
    $('directBadge').hidden=true;$('share').hidden=true;
    $('conversationInitial').hidden=true;$('conversationInitial').textContent='';
    $('roomName').textContent=room==='lobby'?'公共大厅':'正在打开会话';
    $('searchInput').value='';$('searchResults').replaceChildren();
    $('replyText').textContent='';$('replyName').textContent='';deleting=null;deleteRequests.clear();
}
function clearIdentity(){
  closeRoomPrompt();
  disconnect();roomGeneration++;loaded=false;next=null;
  live.dismissDock();$('liveDialog').close();$('leaveConversation').close('stay');
  call.unload();call.call=null;call.draw();
  cancelUpload();cancelRecording();alerts.close();
  for(const id of ['searchDialog','lightbox','forwardDialog','deleteDialog'])$(id).close();
  navigation.inbox();outbox.activate(null);outbox.clear();drafts.clear();visited.clear();directRooms.clear();
  clearReply();closeMessageMenu();renderRecent();clearConversationView();
  $('messageText').readOnly=false;$('messageText').value='';$('messageText').oninput();
  $('profileName').textContent='未登录';$('profileId').textContent='';$('profileInitial').textContent='我';
  $('identity').textContent='';$('forwardRoom').replaceChildren();$('forwardPreview').textContent='';
  self=null;sessionId=null;
}
function confirmLeave(){
  const effects=[];
  function warn(icon,description){
    const row=newEl('li',''),glyph=$(icon).querySelector('svg').cloneNode(true);
    glyph.setAttribute('aria-hidden','true');
    row.append(glyph,newEl('span','',description));
    effects.push(row)
  }
  if(call.joined)warn('hangup',call.display?'挂断通话并停止屏幕共享':'挂断当前通话');
  if(live.active&&live.active.phase!=='completed'){
    if(live.active.kind==='file')warn('liveFileMenu','结束文件直传');
    else warn('shareScreen','结束屏幕共享')
  }
  if(uploadTask)warn('uploadStatus',uploadTask.uploaded?'附件可能已发送，请返回原会话确认':'取消附件上传');
  if(rec||recordBlob)warn('record','丢弃未发送的录音');
  else if(microphoneRequest)warn('record','取消录音请求');
  if(!effects.length)return true;
  const dialog=$('leaveConversation');
  $('leaveConsequence').replaceChildren(...effects);
  dialog.returnValue='stay';
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='leave'),{once:true});
    dialog.showModal()
  })
}
let switching=false;
async function switchRoom(rid){
  if(switching||rid===room&&connected)return;
  if(call.busy){notice('正在协商通话，请等待设备准备完成或失败后再切换会话');return}
  switching=true;
  try{
    const generation=roomGeneration;
    if(!await confirmLeave()||roomGeneration!==generation)return;
    if(live.active)live.stop('会话已切换',true);
    live.dismissDock();$('liveDialog').close();
    call.leave();cancelUpload();cancelRecording();closeMessageMenu();
    outbox.activate(null);alerts.close();
    $('forwardDialog').close();$('deleteDialog').close();
    if($('searchDialog').open)$('searchDialog').close();
    if($('lightbox').open)$('lightbox').close();
    const input=$('messageText');
    // Retain only the message id, not a copy of someone else's text.
    const replyId=replying?.id||restoringReply;
    if(input.value||replyId)drafts.set(room,{text:input.value,replyId});
    clearReply();
    closeRoomPrompt();
    disconnect();roomGeneration++;room=rid;attempts=0;loaded=false;next=null;
    clearConversationView();
    input.readOnly=drafts.has(room);input.value='';input.oninput();
  }finally{switching=false}
  await enter()
}
// One active prompt owns its request. A dismissed prompt cannot navigate a later conversation.
let roomPrompt;
function closeRoomPrompt(){
  if(!roomPrompt)return;
  const {dialog,request}=roomPrompt;
  roomPrompt=null;
  request?.abort();
  dialog.querySelector('form').reset();
  dialog.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
  dialog.close()
}
function showRoomPrompt(mode){
  closeRoomPrompt();
  const create=mode==='create',join=mode==='join';
  const dialog=$(join?'joinRoomDialog':'private'),form=dialog.querySelector('form');
  const error=form.querySelector('.error'),submit=form.querySelector('[type=submit]');
  const prompt={dialog};
  roomPrompt=prompt;
  const glyph=$(create?'newRoom':'joinShortcut').querySelector('svg');
  dialog.querySelector('.room-dialog-icon').replaceChildren(glyph.cloneNode(true));
  const action=create?'创建群聊':join?'加入群聊':'重新进入';
  function busy(pending){
    form.setAttribute('aria-busy',String(pending));
    for(const input of form.querySelectorAll('input'))input.readOnly=pending;
    submit.disabled=pending;
    submit.textContent=pending?(create?'正在创建…':'正在加入…'):action
  }
  if(!join){
    $('privateTitle').textContent=create?'新建群聊':'重新进入群聊';
    const roomNumber='房号 '+room+' · ';
    $('privateHint').textContent=create?'房号可用 3–24 位字母、数字或连字符。口令至少 8 个字符。':roomNumber+'访问已过期，请重新输入群聊口令。';
    $('roomLabel').hidden=$('customRoomLabel').hidden=!create;
    dialog.classList.toggle('creating',create);
    $('roomInput').required=create;
    $('password').autocomplete=create?'new-password':'off'
  }
  error.textContent='';
  form.oninput=()=>{
    error.textContent='';
    form.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid')
  };
  busy(false);
  const cancel=async()=>{
    closeRoomPrompt();
    if(mode==='resume'&&room!=='lobby'){
      const generation=roomGeneration;
      await switchRoom('lobby');
      // Choosing to keep a voice draft leaves this room locked.
      if(roomGeneration===generation&&!roomPrompt)showRoomPrompt('resume')
    }
  };
  dialog.oncancel=event=>{event.preventDefault();cancel()};
  $(join?'joinRoomCancel':'privateCancel').onclick=cancel;
  form.onsubmit=async event=>{
    event.preventDefault();
    if(prompt!==roomPrompt||prompt.request)return;
    const code=join?$('joinRoomCode').value.trim():room;
    const password=$(join?'joinRoomPassword':'password').value;
    const custom=create?$('customRoomId').value.trim():'';
    function invalid(input,message){
      input.setAttribute('aria-invalid','true');
      error.textContent=message;
      input.focus()
    }
    if(join&&!/^[a-zA-Z0-9-]{1,80}$/.test(code))return invalid($('joinRoomCode'),'请输入有效的房号');
    if(create&&!$('roomInput').value.trim())return invalid($('roomInput'),'请输入群聊名称');
    if(custom&&!/^[a-zA-Z0-9-]{3,24}$/.test(custom))return invalid($('customRoomId'),'房号需为 3–24 位字母、数字或连字符');
    if(custom.toLowerCase()==='lobby')return invalid($('customRoomId'),'该房号不可用，请换一个');
    if(create&&password.trim().length<8)return invalid($('password'),'房间口令至少 8 个字符');
    const body=create?{name:$('roomInput').value,password,roomId:custom||undefined}:{password};
    error.textContent='';
    const request=prompt.request=new AbortController();
    const timeout=setTimeout(()=>request.abort(),15000);
    busy(true);
    let result;
    try{
      result=await api(create?'/api/rooms':'/api/r/'+encodeURIComponent(code)+'/join',{
        method:'POST',body:JSON.stringify(body),signal:request.signal,
      });
    }catch(e){
      if(prompt!==roomPrompt)return;
      prompt.request=null;busy(false);
      if(e.status===401){handleAuth(e);return}
      if(custom&&e.status===409)return invalid($('customRoomId'),e.message);
      error.textContent=request.signal.aborted
        ?create?'创建超时，群聊可能已创建，请先确认后再试':'加入超时，请重试'
        :e.message;
      return
    }finally{clearTimeout(timeout)}
    if(prompt!==roomPrompt)return;
    prompt.request=null;
    closeRoomPrompt();
    if(mode==='resume')await enter();
    else await switchRoom(create?result.id:code)
  };
  dialog.showModal()
}
const searchKind={image:'图片',video:'视频',audio:'语音',file:'文件'};
function renderHighlight(node,value,query){const lower=value.toLowerCase(),needle=query.toLowerCase();let at=0,index;while(needle&&(index=lower.indexOf(needle,at))>=0){if(index>at)node.append(document.createTextNode(value.slice(at,index)));node.append(newEl('mark','',value.slice(index,index+needle.length)));at=index+needle.length}if(at<value.length)node.append(document.createTextNode(value.slice(at)))}
let searchRequest=null;
// A search can include messages outside the loaded history. Track deletions
// for the lifetime of this query, independently of history pagination.
const searchDeletes=new Set();
function updateSearchCount(){
  const count=$('searchResults').childElementCount;
  $('searchEmpty').hidden=count>0;
  $('searchSummary').textContent=count?'找到 '+count+' 条消息 · 点击查看上下文':''
}
function removeSearchResult(id){
  if(!$('searchDialog').open)return;
  if(searchRequest){searchDeletes.add(id);return}
  const row=[...$('searchResults').children].find(el=>el.dataset.id===id);
  if(!row)return;
  const focus=row===document.activeElement&&(row.nextElementSibling||row.previousElementSibling||$('searchInput'));
  row.remove();updateSearchCount();
  if(focus)focus.focus({preventScroll:true})
}
function resetSearch(){
  searchRequest?.abort();searchRequest=null;
  searchDeletes.clear();
  $('searchSubmit').disabled=false;$('searchSubmit').textContent='搜索';
  $('searchResults').removeAttribute('aria-busy');
  $('searchResults').replaceChildren();
  $('searchError').textContent=$('searchSummary').textContent='';
  $('searchEmpty').hidden=true
}
function renderSearchResults(results,query){
  const box=$('searchResults');
  const content=document.createDocumentFragment();
  for(const r of results){
    if(searchDeletes.has(r.id)||messages.get(r.id)?.deleted)continue;
    const item=newEl('button','search-result');
    item.dataset.id=r.id;
    item.type='button';
    const avatar=newEl('span','person-avatar',avatarInitial(r.nickname));
    avatar.style.backgroundColor=avatarColor(r.authorId||r.nickname||'?');
    avatar.setAttribute('aria-hidden','true');
    const info=newEl('span','search-match'),meta=newEl('span','search-result-meta');
    const stamp=newEl('time','',dayLabel(r.created)+' '+time(r.created));
    stamp.dateTime=new Date(r.created).toISOString();
    const author=newEl('span','search-result-name',r.mine?'我':r.nickname||'匿名用户');
    author.dir='auto';author.title=identityLabel(r.nickname,r.authorId);
    meta.append(author);
    if(!r.mine&&r.authorId)meta.append(newEl('span','search-result-id','#'+r.authorId.slice(0,8)));
    meta.append(stamp);
    const body=newEl('span','search-result-text');
    if(r.kind!=='text')body.append(newEl('span','search-result-kind',searchKind[r.kind]||'媒体'));
    const snippet=newEl('bdi','');
    renderHighlight(snippet,r.snippet||r.filename||'',query);
    body.append(snippet);info.append(meta,body);item.append(avatar,info);
    item.onclick=()=>{
      $('searchDialog').close();
      jumpToMessage(r.id).catch(e=>notice(e.message))
    };
    content.append(item)
  }
  box.replaceChildren(content);box.scrollTop=0;updateSearchCount()
}
function openSearch(){
  const dialog=$('searchDialog');
  if(!dialog.open){
    resetSearch();
    $('searchScope').textContent=$('roomName').textContent;
    dialog.showModal()
  }
  $('searchInput').focus();$('searchInput').select()
}
async function jumpToMessage(id){const gen=roomGeneration;if(!messages.has(id)){let pages=0;while(next&&pages++<12){if(!await history()||gen!==roomGeneration)return;if(messages.has(id))break}}const node=renderedMessages.get(id)?.node;if(!node){notice('这条消息不在可加载的历史范围内');return}node.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});node.classList.add('is-target');setTimeout(()=>node.classList.remove('is-target'),2400)}
$('searchMenu').onclick=()=>{$('roomMore').hidden=true;$('moreToggle').setAttribute('aria-expanded','false');openSearch()};
$('searchClose').onclick=()=>$('searchDialog').close();
$('searchInput').oninput=resetSearch;
$('searchDialog').addEventListener('close',()=>{
  if($('searchDialog').open)return;
  resetSearch();$('searchScope').textContent=''
});
$('searchForm').onsubmit=async ev=>{
  ev.preventDefault();
  const query=$('searchInput').value.trim();
  if(!query||searchRequest)return;
  resetSearch();
  const gen=roomGeneration,request=searchRequest=new AbortController();
  const current=()=>searchRequest===request&&gen===roomGeneration&&$('searchDialog').open;
  $('searchSubmit').disabled=true;
  $('searchResults').setAttribute('aria-busy','true');
  $('searchSummary').textContent='正在搜索…';
  const timeout=setTimeout(()=>request.abort(),15000);
  try{
    const result=await api(endpoint('search')+'?q='+encodeURIComponent(query),{signal:request.signal});
    if(current())renderSearchResults(result.results||[],query)
  }catch(e){
    if(!current())return;
    $('searchSummary').textContent='';
    $('searchError').textContent=request.signal.aborted?'搜索超时，请重试':e.status?e.message:'无法连接，请检查网络后重试';
    $('searchSubmit').textContent='重试'
  }finally{
    clearTimeout(timeout);
    if(searchRequest===request){
      searchRequest=null;searchDeletes.clear();
      $('searchSubmit').disabled=false;$('searchResults').removeAttribute('aria-busy')
    }
  }
};
function closeDrawer(){
  document.body.classList.remove('drawer-open');
  $('menuToggle').setAttribute('aria-expanded','false');$('menuToggle').setAttribute('aria-label','打开导航菜单');
}
$('count').onclick=()=>{const bar=document.querySelector('.memberbar'),open=bar.classList.toggle('members-open');$('count').setAttribute('aria-expanded',String(open))};$('menuToggle').onclick=()=>{navigation.inbox();renderRecent();const open=document.body.classList.toggle('drawer-open');$('menuToggle').setAttribute('aria-expanded',String(open));$('menuToggle').setAttribute('aria-label',open?'关闭导航菜单':'打开导航菜单')};$('drawerBackdrop').onclick=closeDrawer;$('newRoom').onclick=()=>{closeDrawer();showRoomPrompt('create')};$('lobby').onclick=()=>{closeDrawer();switchRoom('lobby')};
const welcomeTitle=$('entryTitle').textContent,welcomeHint=$('entryHint').textContent;
let identityRequest;
function identityBusy(busy){
  $('entryForm').setAttribute('aria-busy',String(busy));
  $('nickname').readOnly=busy;
  $('entryCancel').disabled=$('saveIdentity').disabled=busy;
  $('saveIdentity').textContent=busy?'正在保存…':self?'保存昵称':'进入聊天'
}
function showEntry(error=''){
  identityRequest?.abort();identityRequest=null;
  const dialog=$('entry'),editing=!!self;
  dialog.classList.toggle('editing',editing);
  $('editIdentity').hidden=!editing;
  $('editCode').textContent=editing?$('profileId').textContent:'';
  $('editInitial').textContent=editing?avatarInitial(self.nickname):'';
  $('editInitial').style.backgroundColor=editing?avatarColor(self.id):'';
  $('entryTitle').textContent=editing?'修改昵称':welcomeTitle;
  $('entryHint').textContent=editing?'历史消息仍会显示原昵称。':welcomeHint;
  $('nickname').value=self?.nickname||localStorage.getItem('chat-nickname')||'';
  $('entryError').textContent=error;
  identityBusy(false);
  if(!dialog.open)dialog.showModal();
  if(editing){$('nickname').focus();$('nickname').select()}
}
$('rename').onclick=()=>{closeDrawer();showEntry()};
$('entryCancel').onclick=()=>{if(self&&!identityRequest)$('entry').close()};
$('nickname').oninput=()=>{$('entryError').textContent=''};
$('entryForm').onsubmit=async ev=>{
  ev.preventDefault();
  if(identityRequest)return;
  const nickname=$('nickname').value.trim();
  if(!nickname){$('entryError').textContent='请输入昵称';$('nickname').focus();return}
  const request=identityRequest=new AbortController();
  const timeout=setTimeout(()=>request.abort(),15000);
  $('entryError').textContent='';identityBusy(true);
  try{
    const path=self?'/api/session/nickname':'/api/session';
    const result=await api(path,{method:'POST',body:JSON.stringify({nickname,sessionId:self?.id}),signal:request.signal});
    if(identityRequest!==request)return;
    self=result;localStorage.setItem('chat-nickname',self.nickname);
    identity();$('entry').close()
  }catch(e){
    if(identityRequest!==request)return;
    if(self&&e.status===401){handleAuth(e);return}
    if(self&&e.status===409){clearIdentity();location.reload();return}
    $('entryError').textContent=request.signal.aborted?'保存超时，请重试':e.message;
    return
  }finally{
    clearTimeout(timeout);
    if(identityRequest===request){identityRequest=null;identityBusy(false)}
  }
  await enter()
};
$('share').onclick=async()=>{$('roomMore').hidden=true;$('moreToggle').setAttribute('aria-expanded','false');try{await navigator.clipboard.writeText(location.href);notice('会话链接已复制。私人群聊仍需口令。')}catch{notice('复制失败，请复制地址栏中的链接')}};
$('retryHistory').onclick=()=>{if(!syncRequest)resync()};
$('older').onclick=()=>history();
$('messages').onscroll=()=>{
  const list=$('messages');
  // A queued scroll can see the new layout before ResizeObserver does.
  // Keep the prior bottom anchor until the new dimensions have settled.
  if(shouldFollow(list)&&
     (list.clientWidth!==pinnedWidth||list.clientHeight!==pinnedHeight||list.scrollHeight!==pinnedContent)){
    bottom();return
  }
  followLatest=list.scrollHeight-list.scrollTop-list.clientHeight<=2;
  if(followLatest)rememberLayout(list);
  refreshJumpButton(nearBottom());
  if(list.scrollTop<30&&next&&$('older').dataset.phase!=='error')history()
};
// Keyboard, viewport, composer and late media layout changes all affect the
// bottom edge. Preserve an explicit scroll away from the newest message.
if('ResizeObserver' in window){
  const observer=new ResizeObserver(()=>{
    if(shouldFollow($('messages')))bottom()
  });
  for(const id of ['messages','messageList','pending'])observer.observe($(id))
}
$('unread').onclick=()=>{
  const list=$('messages');
  list.focus({preventScroll:true});
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){bottom();return}
  list.scrollTo({top:list.scrollHeight,behavior:'smooth'})
};
$('composer').onsubmit=ev=>{ev.preventDefault();const typed=$('messageText').value.trim();if(!typed)return;if(restoringReply){notice('引用正在同步，可取消引用后直接发送');return}const value=replying?quoteOf(replying)+typed:typed;if(value.length>4000){notice('引用和消息合计不能超过 4000 字，请缩短后发送');return}clearReply();
  outbox.enqueue(room,value);
  $('messageText').value='';$('messageText').oninput();bottom()
};
$('messageText').onkeydown=ev=>{if(ev.key==='Enter'&&!ev.shiftKey&&!ev.isComposing){ev.preventDefault();$('composer').requestSubmit()}};$('messageText').oninput=()=>{$('messageText').style.height='auto';$('messageText').style.height=Math.min(156,$('messageText').scrollHeight)+'px';const hasText=!!$('messageText').value.trim();$('send').disabled=!hasText;$('send').hidden=!hasText;$('record').hidden=hasText;if(hasText)sendTyping()};
function updateVoiceSend(){
  if(!recordBlob)return;
  $('sendRecord').disabled=!!uploadTask;
  $('recordLabel').textContent=uploadTask?'请先处理附件':'试听语音'
}
function hideUpload(){
  updateVoiceSend();
  $('uploadStatus').hidden=true;
  $('uploadName').textContent=$('uploadName').title='';
  $('uploadSize').textContent=$('uploadLabel').textContent=$('uploadPercent').textContent='';
  $('uploadProgress').removeAttribute('value');
  $('retryUpload').onclick=null
}
function cancelUpload(){
  if(uploadTask){
    uploadTask.cancelled=true;
    uploadTask.xhr?.abort();
    if(uploadTask.id)api(`/api/r/${uploadTask.room}/cancel-upload/${uploadTask.id}`,{method:'POST',body:'{}'}).catch(()=>{});
    uploadTask=null
  }
  hideUpload()
}
$('cancelUpload').onclick=cancelUpload;
function paintUpload(task,phase,message,percent){
  if(task!==uploadTask||task.cancelled)return;
  const failed=phase==='error',bar=$('uploadProgress');
  $('uploadStatus').dataset.phase=phase;
  $('uploadStatus').hidden=false;
  $('retryUpload').hidden=!failed||task.expired===true;
  $('retryUpload').textContent=task.uploaded?'重新确认':'重试';
  $('cancelUpload').hidden=phase==='confirm';
  $('cancelUpload').textContent=failed?'移除':'取消';
  if($('uploadLabel').textContent!==message)$('uploadLabel').textContent=message;
  bar.hidden=failed;
  if(Number.isFinite(percent)){
    bar.value=percent;
    $('uploadPercent').textContent=percent+'%'
  }else{
    bar.removeAttribute('value');
    $('uploadPercent').textContent=''
  }
}
async function upload(file,kind='file',duration=null){
  const mime=file.type.split(';')[0];
  const category=kind==='audio'?'audio':['image/png','image/jpeg','image/gif','image/webp'].includes(mime)?'image':
    ['video/mp4','video/webm','video/ogg','video/quicktime'].includes(mime)?'video':'file';
  const limits=self?.limits||{image:10485760,audio:10485760,video:104857600,file:52428800};
  if(file.size<=0||file.size>limits[category]){notice('文件为空或超过 '+size(limits[category])+' 的限制');return}
  if(uploadTask){notice('请先完成或取消当前上传');return}
  const task={room,file,kind,duration,clientId:crypto.randomUUID(),cancelled:false,id:null,xhr:null,uploaded:false};
  uploadTask=task;
  // Keep the recording until the upload owns the bytes and can retry them.
  if(kind==='audio')cancelRecording();
  else updateVoiceSend();
  $('uploadName').textContent=$('uploadName').title=file.name;
  $('uploadSize').textContent=size(file.size);
  async function run(){
    if(task!==uploadTask)return;
    try{
      if(!task.url){
        paintUpload(task,'prepare','准备上传');
        const controller=new AbortController();
        const timeout=setTimeout(()=>controller.abort(),30000);
        try{
          const b=await api(`/api/r/${task.room}/upload`,{method:'POST',signal:controller.signal,body:JSON.stringify({
            clientId:task.clientId,filename:file.name,size:file.size,mime:file.type||'application/octet-stream',kind,duration
          })});
          task.id=b.id;task.url=b.url;task.mime=b.mime
        }catch(e){
          if(controller.signal.aborted)throw new Error('准备上传超时，请重试');
          throw e
        }finally{clearTimeout(timeout)}
      }
      if(task.cancelled){
        await api(`/api/r/${task.room}/cancel-upload/${task.id}`,{method:'POST',body:'{}'});
        return
      }
      if(!task.uploaded){
        paintUpload(task,'sending','正在上传',0);
        let stallTimer;
        await new Promise((resolve,reject)=>{
          const xhr=task.xhr=new XMLHttpRequest();
          // A large file may take minutes. Limit idle time, not total duration.
          function progress(){
            clearTimeout(stallTimer);
            stallTimer=setTimeout(()=>{
              reject(new Error('上传长时间没有进展，请重试'));
              xhr.abort()
            },45000)
          }
          xhr.open('PUT',task.url);xhr.setRequestHeader('Content-Type',task.mime);
          let previous=0,bytes=0;
          xhr.upload.onprogress=e=>{
            if(e.loaded>bytes){bytes=e.loaded;progress()}
            const percent=e.lengthComputable&&e.total?Math.floor(e.loaded/e.total*100):null;
            if(percent===previous)return;
            previous=percent;paintUpload(task,'sending','正在上传',percent)
          };
          xhr.onload=()=>{
            if(xhr.status>=200&&xhr.status<300){resolve();return}
            // Request a fresh URL on manual retry, keeping the original client ID.
            if([401,403,410].includes(xhr.status))task.url=null;
            reject(new Error('上传失败（'+xhr.status+'）'))
          };
          xhr.onerror=()=>reject(new Error('上传网络失败'));
          xhr.onabort=()=>reject(new Error('上传已取消'));
          progress();xhr.send(file)
        }).finally(()=>{clearTimeout(stallTimer);task.xhr=null});
        task.uploaded=true
      }
      if(task.cancelled)return;
      paintUpload(task,'confirm','正在确认并保存文件…');
      const b=await api(`/api/r/${task.room}/confirm-upload/${task.id}`,{method:'POST',body:'{}',signal:AbortSignal.timeout(30000)});
      if(task!==uploadTask)return;
      uploadTask=null;hideUpload();
      if(room===task.room)putMessage(b.message,{announce:true})
    }catch(e){
      if(task!==uploadTask)return;
      // Only send bytes again if the server reports them missing or discarded.
      if(task.uploaded&&[409,413].includes(e.status))task.uploaded=false;
      task.expired=e.status===410;
      const uncertain=task.uploaded&&(!e.status||e.status>=500);
      paintUpload(task,'error',task.expired?'上传已过期，请重新选择文件':uncertain?'文件已上传，发送结果待确认':e.message||'上传失败')
    }
  }
  $('retryUpload').onclick=run;
  await run()
}
$('file').onchange=()=>{const f=$('file').files[0];if(f)upload(f);$('file').value=''};
function showRecorder(phase,seconds=0){
  const preview=phase==='preview',waiting=phase==='permission';
  const total=Math.max(0,Math.floor(seconds));
  $('recordTime').textContent=String(Math.floor(total/60)).padStart(2,'0')+':'+String(total%60).padStart(2,'0');
  $('recorder').dataset.phase=phase;
  $('recordTime').hidden=waiting;
  $('recordLabel').textContent=waiting?'等待麦克风授权':preview?'试听语音':'正在录音';
  $('recorder').hidden=false;
  $('recordPreview').hidden=$('sendRecord').hidden=!preview;
  $('stopRecord').hidden=phase!=='recording';
  if(preview)updateVoiceSend()
}
function cancelRecording(){
  microphoneRequest=null;$('record').disabled=false;
  if(rec){
    rec.onstop=rec.ondataavailable=rec.onerror=null;
    if(rec.state!=='inactive')rec.stop();
  }
  recStream?.getTracks().forEach(t=>t.stop());
  rec=null;recStream=null;chunks=[];recordBlob=null;clearInterval(recordTimer);
  const preview=$('recordPreview');
  if(preview.src){
    preview.pause();
    URL.revokeObjectURL(preview.src);
    preview.removeAttribute('src');preview.load()
  }
  $('recorder').hidden=true
}
$('record').onclick=async()=>{
  if(call.busy||call.joined){notice('通话期间无法录制语音消息');return}
  if(microphoneRequest||rec||recordBlob){notice('请先发送或取消当前录音');return}
  const request=microphoneRequest=Symbol();$('record').disabled=true;
  showRecorder('permission');
  try{
    if(!navigator.mediaDevices||!window.MediaRecorder)throw new Error('此浏览器不支持录音，请使用 HTTPS 下的现代浏览器');
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    // A permission dialog can outlive the room or page that requested it.
    if(request!==microphoneRequest){stream.getTracks().forEach(t=>t.stop());return}
    stopVoice();
    recStream=stream;
    const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(m=>MediaRecorder.isTypeSupported(m));
    rec=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);
    chunks=[];
    let total=0;
    rec.ondataavailable=e=>{
      if(!e.data.size)return;
      chunks.push(e.data);
      total+=e.data.size;
      if(total>10*1024**2){notice('录音已达到 10 MB 限制');cancelRecording()}
    };
    rec.onerror=()=>{notice('录音设备发生错误');cancelRecording()};
    rec.onstop=()=>{
      const duration=(Date.now()-recordStarted)/1000;
      recordBlob=new Blob(chunks,{type:rec.mimeType});
      recordBlob.duration=duration;
      stream.getTracks().forEach(t=>t.stop());
      recStream=null;rec=null;chunks=[];
      clearInterval(recordTimer);
      $('recordPreview').src=URL.createObjectURL(recordBlob);
      showRecorder('preview',duration)
    };
    recordStarted=Date.now();
    rec.start(500);
    showRecorder('recording');
    recordTimer=setInterval(()=>{
      const t=Math.floor((Date.now()-recordStarted)/1000);
      $('recordTime').textContent=String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');
      if(t>=7200&&rec?.state==='recording')rec.stop()
    },500)
  }catch(e){
    if(request!==microphoneRequest)return;
    notice(e.name==='NotAllowedError'?'麦克风权限被拒绝，文字聊天仍可使用':e.message);cancelRecording()
  }finally{
    if(request===microphoneRequest){microphoneRequest=null;$('record').disabled=false}
  }
};
$('stopRecord').onclick=()=>rec?.state==='recording'&&rec.stop();
$('cancelRecord').onclick=()=>{
  cancelRecording();
  $('record').focus({preventScroll:true})
};
$('recordPreview').onplay=event=>{if(!event.target.paused)stopVoice()};
$('sendRecord').onclick=()=>{
  if(!recordBlob)return;
  const extension=recordBlob.type.includes('mp4')?'m4a':recordBlob.type.includes('ogg')?'ogg':'webm';
  const file=new File([recordBlob],'语音-'+new Date().toISOString().slice(0,19).replaceAll(':','-')+'.'+extension,{type:recordBlob.type});
  upload(file,'audio',recordBlob.duration)
};
let dialKind;
function drawPeople(){
  const list=$('dialPeople');
  const active=list.contains(document.activeElement)?document.activeElement.dataset.peer:null;
  const rows=online.filter(peer=>peer.id!==self?.id).map(peer=>{
    const row=personRow(peer,'dial-person');
    row.dataset.peer=peer.id;
    row.append($(dialKind==='video'?'videoCall':'audioCall').querySelector('svg').cloneNode(true));
    row.onclick=()=>{$('dialDialog').close();call.start(dialKind,peer.id)};
    return row
  });
  $('dialCount').textContent=rows.length?'可呼叫 '+rows.length+' 人':'';
  list.replaceChildren(...rows);
  if(!rows.length)list.append(newEl('div','dial-empty','暂无其他在线成员'));
  if(active){
    const target=rows.find(row=>row.dataset.peer===active)||$('cancelDial');
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'nearest'})
  }
}
function dial(kind){
  if(call.busy||!call.canUseMic())return;
  if(call.folded){call.fold(false);return}
  if(selected||call.call){call.start(kind,selected);return}
  if(directRooms.has(room)){
    const peer=online.find(p=>p.id!==self?.id);
    if(!peer){notice('对方目前不在线');return}
    call.start(kind,peer.id);return
  }
  dialKind=kind;
  $('dialTitle').textContent=kind==='audio'?'发起语音通话':'发起视频通话';
  $('dialRoom').textContent=$('roomName').textContent;
  drawPeople();$('dialPeople').scrollTop=0;$('dialDialog').showModal()
}
$('dialDialog').addEventListener('close',()=>{
  if($('dialDialog').open)return;
  $('dialRoom').textContent=$('dialCount').textContent='';
  $('dialPeople').replaceChildren()
});
$('cancelDial').onclick=()=>$('dialDialog').close();
$('groupDial').onclick=()=>{$('dialDialog').close();call.start(dialKind,null)};
$('clearTarget').onclick=()=>{
  selected=null;renderMembers(online);$('count').focus({preventScroll:true})
};
$('audioCall').onclick=()=>dial('audio');$('videoCall').onclick=()=>dial('video');
window.addEventListener('pagehide',()=>{stopVoice();call.unload();cancelRecording();uploadTask?.xhr?.abort();disconnect()});
function resume(){if(self&&!ws&&!entryRequest&&!$('entry').open&&!$('private').open)enter()}
window.addEventListener('online',resume);
window.addEventListener('pageshow',e=>{if(e.persisted)resume()});
let menuMessage=null,menuAnchor=null,replying=null,restoringReply=null;
function clearReply(){replying=restoringReply=null;$('replyName').textContent=$('replyText').textContent='';$('replyDraft').hidden=true;$('messageText').maxLength=4000}
function closeMessageMenu(){const anchor=menuAnchor;$('messageMenu').hidden=true;menuMessage=null;menuAnchor=null;return anchor}
function openMessageMenu(m,anchor){menuMessage=m;menuAnchor=anchor;const menu=$('messageMenu');$('forwardMessage').hidden=$('copyMessage').hidden=m.kind!=='text';$('deleteMessage').hidden=!m.mine;menu.hidden=false;const r=anchor.getBoundingClientRect(),w=menu.offsetWidth,h=menu.offsetHeight;menu.style.left=Math.max(10,Math.min(innerWidth-w-10,r.left))+'px';menu.style.top=Math.max(10,Math.min(innerHeight-h-10,r.bottom+7))+'px';menu.querySelector('button:not([hidden])').focus()}
let forwarding=null;
$('forwardIcon').append($('forwardMessage').querySelector('svg').cloneNode(true));
function forwardTarget(){
  const target=$('forwardRoom'),rid=target.value;
  const hint=$('forwardHint');
  hint.dataset.public=String(rid==='lobby');
  hint.textContent=!target.length?'请先访问另一个会话，再回来转发':
    !rid?'请选择本页访问过的会话。':rid==='lobby'?'将以你的身份发送，所有访客可见。':
    directRooms.has(rid)?'将以你的身份发送到双人私聊。':'将以你的身份发送到群聊，房号 '+rid+'。';
  $('confirmForward').textContent=rid==='lobby'?'公开转发':'确认转发';
  $('confirmForward').disabled=!rid||target.disabled;
  $('forwardError').textContent=''
}
$('forwardRoom').onchange=forwardTarget;
$('forwardMessage').onclick=()=>{
  const target=$('forwardRoom');
  target.replaceChildren();
  for(const [id,name] of visited){
    if(id===room)continue;
    target.add(new Option(id==='lobby'?'公共大厅（所有人可见）':name+' · '+(directRooms.has(id)?'双人私聊':id),id));
  }
  forwarding={id:menuMessage.id,text:menuMessage.text,keys:new Map()};
  closeMessageMenu();
  $('forwardPreview').textContent=forwarding.text;
  if(target.length>1){
    const choose=new Option('选择接收会话','');
    choose.disabled=true;target.prepend(choose);target.value=''
  }
  target.disabled=!target.length;
  $('forwardForm').setAttribute('aria-busy','false');
  $('cancelForward').textContent='取消';
  forwardTarget();
  $('forwardDialog').showModal();
};
$('cancelForward').onclick=()=>$('forwardDialog').close();
$('forwardDialog').onclose=()=>{
  if($('forwardDialog').open)return;
  forwarding=null;$('forwardPreview').textContent='';
  $('forwardRoom').replaceChildren();$('forwardHint').textContent='';$('forwardError').textContent=''
};
$('forwardForm').onsubmit=async ev=>{
  ev.preventDefault();
  const task=forwarding,rid=$('forwardRoom').value;
  if(!task||!visited.has(rid)||rid===room||$('confirmForward').disabled)return;
  $('confirmForward').disabled=$('forwardRoom').disabled=true;
  $('forwardError').textContent='';
  $('forwardForm').setAttribute('aria-busy','true');
  $('confirmForward').textContent='正在转发…';
  $('cancelForward').textContent='关闭';
  if(!task.keys.has(rid))task.keys.set(rid,crypto.randomUUID());
  try{
    await postText(rid,task.text,task.keys.get(rid));
    if(task!==forwarding)return;
    $('forwardDialog').close();notice('已转发至 '+visited.get(rid))
  }catch(e){
    if(task!==forwarding)return;
    $('forwardError').textContent=e.message;
    $('confirmForward').disabled=$('forwardRoom').disabled=false;
    $('forwardForm').setAttribute('aria-busy','false');
    $('confirmForward').textContent='重试转发';
    $('cancelForward').textContent='取消'
  }
};
$('copyMessage').onclick=async()=>{const text=menuMessage?.text||'';try{await navigator.clipboard.writeText(text);notice('消息已复制')}catch{notice('复制失败，请选择消息文字后复制')}closeMessageMenu()};
function showReply(source,emoji=''){
  const input=$('messageText'),prefix=quoteOf(source);
  if(input.value.length+prefix.length+emoji.length>4000){
    closeMessageMenu();notice('引用和消息合计不能超过 4000 字，请先缩短草稿');return
  }
  restoringReply=null;replying=source;
  $('replyName').textContent='回复 '+messageLabel(replying);
  $('replyText').textContent=prefix.slice(prefix.indexOf('：')+1).trim();
  $('replyDraft').hidden=false;
  input.maxLength=4000-prefix.length;
  if(emoji){input.value+=emoji;input.oninput()}
}
function startReply(emoji=''){
  const source=menuMessage;
  closeMessageMenu();
  showReply(source,emoji);
  $('messageText').focus()
}
$('replyMessage').onclick=()=>startReply();
for(const emoji of ['👍','❤️','😂','👏','🎉']){
  const button=newEl('button','',emoji);
  button.type='button';button.setAttribute('role','menuitem');
  button.setAttribute('aria-label','用 '+emoji+' 回复');
  button.onclick=()=>startReply(emoji);
  $('quickReplies').append(button)
}
$('cancelReply').onclick=clearReply;
let deleting=null;
const deleteRequests=new Set();
$('deleteIcon').append($('deleteMessage').querySelector('svg').cloneNode(true));
function deleteState(error=''){
  const pending=deleteRequests.has(deleting.id);
  $('confirmDelete').disabled=pending;
  $('confirmDelete').textContent=pending?'正在删除…':error?'重试删除':'删除消息';
  $('cancelDelete').textContent=pending?'关闭':'取消';
  $('deleteError').textContent=error
}
$('deleteMessage').onclick=()=>{
  const m=deleting=menuMessage;
  closeMessageMenu();
  $('deletePreview').textContent=m.kind==='text'?(splitQuote(m.text)?.body||m.text):
    [searchKind[m.kind]||'附件',m.filename].filter(Boolean).join(' · ');
  deleteState();
  $('deleteDialog').showModal()
};
$('cancelDelete').onclick=()=>$('deleteDialog').close();
$('deleteDialog').addEventListener('close',()=>{
  if($('deleteDialog').open)return;
  deleting=null;
  $('deletePreview').textContent=$('deleteError').textContent=''
});
$('confirmDelete').onclick=async()=>{
  if(!deleting||deleteRequests.has(deleting.id))return;
  const gen=roomGeneration,{id}=deleting;
  let error='';
  deleteRequests.add(id);deleteState();
  try{
    await api(endpoint('delete',id),{method:'POST',body:'{}',signal:AbortSignal.timeout(15000)});
    const target=messages.get(id);
    if(gen===roomGeneration&&target&&!target.deleted)putMessage({...target,deleted:1,text:null})
  }catch(e){
    if(gen!==roomGeneration||messages.get(id)?.deleted)return;
    error=e.name==='TimeoutError'?'未收到删除确认，请重试':e.message;
    if(!$('deleteDialog').open)notice(error);
  }finally{
    if(gen===roomGeneration){
      deleteRequests.delete(id);
      if(deleting?.id===id)deleteState(error)
    }
  }
};
$('messageMenu').onkeydown=ev=>{const buttons=[...$('messageMenu').querySelectorAll('button:not([hidden])')];if(['ArrowDown','ArrowUp'].includes(ev.key)){ev.preventDefault();const i=buttons.indexOf(document.activeElement);buttons[(i+(ev.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus()}if(ev.key==='Escape'){ev.preventDefault();closeMessageMenu()?.focus()}};
$('joinRoomMore').onclick=()=>{
  $('roomMore').hidden=true;
  $('moreToggle').setAttribute('aria-expanded','false');
  showRoomPrompt('join')
};
$('roomCode').onclick=async()=>{try{await navigator.clipboard.writeText(room);notice('房号已复制')}catch{notice('复制失败，请手动选择房号')}};
$('moreToggle').onclick=()=>{const open=$('roomMore').hidden;$('roomMore').hidden=!open;$('moreToggle').setAttribute('aria-expanded',String(open))};$('createRoomMore').onclick=()=>{$('roomMore').hidden=true;$('moreToggle').setAttribute('aria-expanded','false');$('newRoom').click()};$('renameMore').onclick=()=>{$('roomMore').hidden=true;$('moreToggle').setAttribute('aria-expanded','false');$('rename').click()};
const interactions=new Set(['🙏','🙋','💋','❤️','💔','🧍','👍','👎','🤝','✌️','🤞','🤙','✊','👌']);
const objects=new Set(['❓','🍺','☕','🎂','🌹','🥀','🔪','💣','💩','🌙','🌞','🎉','🎁','🧧','🀅','🧨','🎆','🧯','🐷','🐧']);
function chooseEmojiGroup(group){
  for(const tab of $('emojiCategories').children)tab.setAttribute('aria-pressed',String(tab.dataset.group===group));
  for(const button of $('emojiGrid').children)button.hidden=group!=='all'&&button.dataset.group!==group;
  $('emojiGrid').scrollTop=0
}
for(const [emoji,asset] of referenceEmoji){
  const button=newEl('button','emoji-option');
  button.type='button';button.setAttribute('aria-label','插入表情 '+emoji);
  button.dataset.group=interactions.has(emoji)?'hands':objects.has(emoji)?'objects':'faces';
  const img=document.createElement('img');
  img.loading='lazy';img.src='/emoji-ref/'+asset;img.alt='';img.draggable=false;
  button.append(img);
  button.onclick=()=>{
    const input=$('messageText');
    if(input.readOnly)return;
    if(input.value.length+emoji.length-input.selectionEnd+input.selectionStart>input.maxLength){
      notice('消息已达到字数上限');return
    }
    input.setRangeText(emoji,input.selectionStart,input.selectionEnd,'end');
    input.oninput();input.focus();
    $('emojiPicker').hidden=true;$('emojiToggle').setAttribute('aria-expanded','false')
  };
  $('emojiGrid').append(button)
}
for(const tab of $('emojiCategories').children)tab.onclick=()=>chooseEmojiGroup(tab.dataset.group);
$('emojiGrid').onkeydown=event=>{
  if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const grid=event.currentTarget,buttons=[...grid.children].filter(button=>!button.hidden);
  const index=buttons.indexOf(event.target);
  if(index<0)return;
  const columns=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const target={ArrowUp:index-columns,ArrowDown:index+columns,ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:buttons.length-1};
  event.preventDefault();buttons[target[event.key]]?.focus()
};
$('emojiToggle').onclick=event=>{
  const open=$('emojiPicker').hidden;
  $('emojiPicker').hidden=!open;$('emojiToggle').setAttribute('aria-expanded',String(open));
  if(open&&event.detail===0)$('emojiCategories').querySelector('[aria-pressed=true]').focus()
};
$('emojiPicker').onkeydown=event=>{
  if(event.key==='Escape')$('emojiToggle').focus()
};
document.addEventListener('pointerdown',ev=>{if(!$('messageMenu').contains(ev.target)&&!ev.target.closest('.bubble'))closeMessageMenu();if(!ev.target.closest('#roomMore,#moreToggle')){$('roomMore').hidden=true;$('moreToggle').setAttribute('aria-expanded','false')}if(!ev.target.closest('#emojiPicker,#emojiToggle')){$('emojiPicker').hidden=true;$('emojiToggle').setAttribute('aria-expanded','false')}});
document.querySelector('.fileButton').onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();$('file').click()}};
document.addEventListener('keydown',ev=>{if(ev.key==='Escape'){closeMessageMenu();$('roomMore').hidden=true;$('moreToggle').setAttribute('aria-expanded','false');$('emojiPicker').hidden=true;$('emojiToggle').setAttribute('aria-expanded','false');closeDrawer();document.querySelector('.memberbar').classList.remove('members-open');$('count').setAttribute('aria-expanded','false')}});
$('messageText').oninput();$('connection').className='connection connecting';
(async()=>{
  try{
    self=await api('/api/session',{signal:AbortSignal.timeout(15000)});
    identity();await enter()
  }catch(e){showEntry(e.status===401?'':'未能恢复会话，请检查网络后重试')}
})();
$('entry').addEventListener('cancel',event=>{if(!self||identityRequest)event.preventDefault()});
$('renameMobile').onclick=()=> $('rename').click();

function syncViewport(){const viewport=window.visualViewport;const root=document.documentElement;root.style.setProperty('--app-height',`${viewport?.height||window.innerHeight}px`);root.style.setProperty('--viewport-top',`${viewport?.offsetTop||0}px`);root.style.setProperty('--header-height',`${document.querySelector('.topbar').getBoundingClientRect().height}px`)}
syncViewport();window.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('resize',syncViewport);window.visualViewport?.addEventListener('scroll',syncViewport);
