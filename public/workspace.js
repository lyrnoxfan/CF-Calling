import {contacts} from './contacts.js';

// History belongs to the active session. Navigating to a call always rechecks room access.
export function workspace({api,openRoom,closeDrawer,onExpired}){
  const $=id=>document.getElementById(id);
  const ui=document.documentElement;
  const system=matchMedia('(prefers-color-scheme: dark)');
  let preference=localStorage.getItem('qingliao-theme')||'system',request;
  function applyTheme(){
    const dark=preference==='system'?system.matches:preference==='dark';
    ui.dataset.theme=dark?'dark':'light';
    $('theme').title=dark?'切换到浅色模式':'切换到深色模式';
    $('theme').setAttribute('aria-label',$('theme').title);

    document.querySelectorAll('meta[name=theme-color]').forEach(m=>m.content=dark?'#121d20':'#f3f8f7')
  }
  system.addEventListener('change',applyTheme);
  $('theme').onclick=()=>{
    preference=ui.dataset.theme==='dark'?'light':'dark';
    localStorage.setItem('qingliao-theme',preference);
    applyTheme()
  };
  applyTheme();

  function filter(){
    const q=$('roomFilter').value.trim().toLowerCase();
    const rows=[...$('recentList').children];
    for(const row of rows)row.hidden=!row.textContent.toLowerCase().includes(q);
    $('lobby').hidden=!('公共大厅 lobby'.includes(q));
    $('recentRooms').hidden=!rows.some(row=>!row.hidden);
    $('emptyFilter').hidden=!$('lobby').hidden||!$('recentRooms').hidden;
  }
  $('roomFilter').oninput=filter;
  function rowFor(record){
    const row=document.createElement('button'),label=document.createElement('span');
    const icon=document.createElement('span'),name=document.createElement('strong'),detail=document.createElement('small');
    icon.className='tile-avatar';
    icon.setAttribute('aria-label',record.kind==='video'?'视频通话':'语音通话');
    icon.setAttribute('role','img');
    icon.append($(record.kind==='video'?'videoCall':'audioCall').querySelector('svg').cloneNode(true));
    label.className='recent-label';
    row.type='button';row.className='nav-item recent-room';
    row.dataset.kind=record.kind;
    name.textContent=record.name||'私人会话 · '+record.roomId.slice(-6);
    const joined=new Date(record.joined);
    const stamp=document.createElement('time');
    stamp.dateTime=joined.toISOString();
    stamp.title=joined.toLocaleString('zh-CN');
    stamp.textContent=joined.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
    const elapsed=Math.max(0,Math.floor((record.leftAt-record.joined)/1000));
    const duration=record.leftAt==null?'尚未结束':Math.floor(elapsed/60)+'分'+elapsed%60+'秒';
    detail.textContent=(record.outgoing?'发起':'加入')+(record.kind==='video'?'视频':'语音')+' · '+duration;
    label.append(name,detail);row.append(icon,label,stamp);
    row.onclick=()=>{closeDrawer();inbox();openRoom(record.roomId)};
    return row
  }
  const chips=[...document.querySelectorAll('.call-filters button')];
  let records,kind='all';
  function callPlaceholder(phase,title,detail){
    const panel=document.createElement('div'),caption=document.createElement('strong');
    panel.className='side-placeholder';
    panel.dataset.phase=phase;
    const source=phase==='empty'?(kind==='video'?'videoCall':'audioCall'):'refreshCalls';
    caption.textContent=title;
    panel.append($(source).querySelector('svg').cloneNode(true),caption);
    if(detail){
      const hint=document.createElement('span');
      hint.textContent=detail;panel.append(hint)
    }
    if(phase==='error'){
      const retry=document.createElement('button');
      retry.type='button';retry.textContent='重新加载';
      retry.onclick=loadCalls;
      panel.append(retry)
    }
    $('callRows').replaceChildren(panel)
  }
  function filterCalls(){
    for(const chip of chips)chip.setAttribute('aria-pressed',String(chip.dataset.kind===kind));
    if(!records)return;
    const target=$('callRows'),visible=records.filter(call=>kind==='all'||call.kind===kind);
    const days=new Map(),today=new Date(),yesterday=new Date();
    yesterday.setDate(today.getDate()-1);
    for(const item of visible){
      const date=new Date(item.joined),key=date.toDateString();
      if(!Number.isFinite(date.getTime()))continue;
      if(!days.has(key)){
        const section=document.createElement('section'),heading=document.createElement('h3');
        heading.className='side-title';
        heading.textContent=key===today.toDateString()?'今天':key===yesterday.toDateString()?'昨天':
          date.toLocaleDateString('zh-CN',{month:'long',day:'numeric'});
        section.append(heading);days.set(key,section)
      }
      days.get(key).append(rowFor(item))
    }
    target.replaceChildren(...days.values());
    if(!days.size)callPlaceholder('empty',records.length?'没有匹配的通话':'近 7 天没有通话')
  }
  for(const chip of chips)chip.onclick=()=>{kind=chip.dataset.kind;filterCalls()};
  async function loadCalls(){
    records=null;
    request?.abort();
    const task=request=new AbortController();
    const timeout=setTimeout(()=>task.abort(),15000);
    $('refreshCalls').disabled=true;
    callPlaceholder('loading','正在读取通话记录…');
    try{
      const result=await api('/api/calls',{signal:task.signal});
      if(request!==task)return;
      if(!Array.isArray(result.calls)){callPlaceholder('unavailable','服务器尚未开启通话记录');return}
      records=result.calls.filter(r=>typeof r?.roomId==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(r.roomId));
      filterCalls()
    }catch(e){
      if(request!==task)return;
      if(e.status===401){onExpired(e);return}
      if(e.status===404)callPlaceholder('unavailable','服务器尚未开启通话记录');
      else callPlaceholder('error',task.signal.aborted?'读取超时':'通话记录暂时不可用','请检查网络连接后重试');
    }finally{
      clearTimeout(timeout);
      if(request===task){request=null;$('refreshCalls').disabled=false}
    }
  }
  const addressBook=contacts({api,onExpired,openRoom:id=>{closeDrawer();inbox();openRoom(id)}});
  const tabs=['inbox','contacts','calls'];
  let selectedPane='inbox';
  function switchPane(name){
    const direction=Math.sign(tabs.indexOf(name)-tabs.indexOf(selectedPane));
    $(name+'Pane').style.setProperty('--pane-shift',direction*12+'px');
    selectedPane=name;
    for(const tab of tabs){
      $(tab+'Tab').setAttribute('aria-pressed',String(tab===name));
      $(tab+'Pane').hidden=tab!==name
    }
    if(name!=='contacts')addressBook.reset();
    if(name!=='calls'){
      request?.abort();request=null;$('refreshCalls').disabled=false;records=null;kind='all';filterCalls();
      $('callRows').replaceChildren()
    }
  }
  function inbox(){
    switchPane('inbox');$('roomFilter').value='';filter()
  }
  $('contactsTab').onclick=()=>{switchPane('contacts');addressBook.load()};
  $('callsTab').onclick=()=>{switchPane('calls');loadCalls()};
  $('inboxTab').onclick=inbox;
  $('refreshCalls').onclick=loadCalls;
  $('joinShortcut').onclick=()=>{closeDrawer();$('joinRoomMore').click()};
  $('chatSearch').onclick=()=>$('searchMenu').click();
  $('shareScreen').onclick=()=>$('liveScreenMenu').click();
  return {inbox,filter}
}
