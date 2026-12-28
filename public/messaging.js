// Shared with Android's MessageQuote. This is a text excerpt, never a verified identity.
export function splitQuote(value){
  const match=/^> ([^：\r\n]{1,40})：([^\r\n]{1,100})\n\n/.exec(value);
  if(!match||!match[1].trim()||!match[2].trim()||!value.slice(match[0].length).trim())return null;
  return {author:match[1],excerpt:match[2],body:value.slice(match[0].length)};
}
function line(value,max){
  const s=value.replace(/[\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim();
  return s.length<=max?s:s.slice(0,max-1).replace(/[\ud800-\udbff]$/,'')+'…';
}
export function quoteOf(message){
  const author=line((message.nickname||'').replaceAll('：',':'),40)||'匿名';
  const media={image:'[图片]',audio:'[语音]',video:'[视频]',file:'[文件]'};
  const content=media[message.kind]||splitQuote(message.text)?.body||message.text||'消息';
  return '> '+author+'：'+(line(content,100)||'消息')+'\n\n';
}

// Keep unsent text in this tab only. Pause retries outside the active room.
// A websocket echo may acknowledge a send before its HTTP request finishes.
export function createOutbox({send,delivered,container,settled}){
  const items=new Map();
  let active=null;
  // Drain one room in insertion order. Never start a burst on reconnect.
  const sending=new Set();
  function pump(){
    if(!active||sending.has(active)||!navigator.onLine)return;
    for(const item of items.values()){
      if(item.room===active&&!item.manual&&!item.timer){submit(item);break}
    }
  }
  function remove(item){
    clearTimeout(item.timer);
    items.delete(item.id);
    item.box.remove();
    queueMicrotask(pump);
  }
  function status(item,label,waiting=true){
    item.box.className='pending'+(item.manual?' is-failed':waiting?' is-waiting':' is-sending');
    item.label.textContent=label;
    item.retry.hidden=item.discard.hidden=!waiting;
  }
  async function submit(item){
    if(active!==item.room||item.busy||!items.has(item.id))return;
    clearTimeout(item.timer);
    if(!navigator.onLine){status(item,'离线，联网后重试');return}
    item.busy=true;
    sending.add(item.room);
    status(item,'发送中',false);
    try{
      const result=await send(item.room,item.text,item.id);
      if(!items.has(item.id))return;
      remove(item);
      if(active===item.room)delivered(result.message);
    }catch(error){
      if(!items.has(item.id))return;
      const transient=!error.status||error.status>=500||error.status===429;
      item.manual=!transient||item.attempt>=3;
      if(item.manual)status(item,error.message);
      else{
        const seconds=(error.status===429?15:2)*2**item.attempt++;
        status(item,seconds+' 秒后重试');
        item.timer=setTimeout(()=>{
          item.timer=null;
          status(item,'等待发送');
          pump();
        },seconds*1000);
      }
    }finally{
      item.busy=false;sending.delete(item.room);pump();
      if(item.room!==active)settled(item.room)
    }
  }
  return {
    summary(room){
      let pending=0,failed=0;
      for(const item of items.values()){
        if(item.room!==room)continue;
        pending++;
        if(item.manual)failed++
      }
      return {pending,failed}
    },
    activate(room){
      active=room;
      container.replaceChildren();
      for(const item of items.values()){
        if(item.room!==active)continue;
        container.append(item.box);
      }
      pump();
    },
    acknowledge(message){
      const item=items.get(message.client_id);
      if(item&&item.room===active&&message.mine)remove(item);
    },
    clear(){for(const item of items.values())remove(item)},
    enqueue(room,text){
      const box=document.createElement('div'),label=document.createElement('span');
      const content=document.createElement('div'),actions=document.createElement('div');
      const retry=document.createElement('button'),discard=document.createElement('button');
      box.className='pending';
      content.className='pending-text';
      content.dir='auto';
      content.textContent=text;
      actions.className='pending-actions';
      label.className='pending-status';
      retry.type=discard.type='button';
      retry.textContent='重试';discard.textContent='移除';
      const item={room,text,id:crypto.randomUUID(),box,label,retry,discard,attempt:0};
      retry.onclick=()=>{
        clearTimeout(item.timer);item.timer=null;item.attempt=0;item.manual=false;
        status(item,navigator.onLine?'等待发送':'离线，联网后重试');
        pump();
      };
      discard.onclick=()=>remove(item);
      actions.append(label,retry,discard);
      box.append(content,actions);
      items.set(item.id,item);
      container.append(box);
      status(item,navigator.onLine?'等待发送':'离线，联网后重试');
      pump();
    }
  }
}

export function createAlerts(button,notice){
  const key='chat-background-alerts';
  let current;
  function close(){current?.close();current=null}
  function enabled(){return Notification.permission==='granted'&&localStorage.getItem(key)==='on'}
  const label=button.querySelector?.('span')||button;
  function update(){
    const on=enabled();
    label.textContent=on?'关闭后台提醒':'开启后台提醒';
    button.setAttribute?.('aria-pressed',String(on))
  }
  button.hidden=!('Notification' in window);
  if(!button.hidden){
    update();
    button.onclick=async()=>{
      try{
        if(enabled()){localStorage.removeItem(key);close()}
        else if(await Notification.requestPermission()==='granted'){
          localStorage.setItem(key,'on');
          notice('仅在此页面后台运行时提醒，不显示消息内容');
        }else notice('请在浏览器的网站权限中允许通知');
        update();
      }catch{notice('浏览器不支持桌面通知')}
    };
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)close()});
    window.addEventListener('pagehide',close);
  }
  return {close,notify(){
    if(button.hidden||!document.hidden||!enabled())return;
    try{
      close();
      current=new Notification('轻聊',{body:'收到新消息',tag:'qingliao-chat'});
      current.onclick=()=>{window.focus();close()};
    }catch{localStorage.removeItem(key);update();notice('此浏览器不支持后台提醒')}
  }};
}
