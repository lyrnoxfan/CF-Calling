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
    if(!days.size){
      const empty=document.createElement('div'),caption=document.createElement('strong');
      empty.className='side-placeholder';
      const icon=$(kind==='video'?'videoCall':'audioCall').querySelector('svg').cloneNode(true);
      caption.textContent=records.length?'没有匹配的通话':'近 7 天没有通话';
      empty.append(icon,caption);
      target.append(empty)
    }
  }
  for(const chip of chips)chip.onclick=()=>{kind=chip.dataset.kind;filterCalls()};
  async function loadCalls(){
    records=null;
    request?.abort();
    const task=request=new AbortController();
    const target=$('callRows');
    target.textContent='正在读取…';
    try{
      const result=await api('/api/calls',{signal:task.signal});
      if(request!==task)return;
      if(!Array.isArray(result.calls)){target.textContent='服务器尚未开启通话记录';return}
      records=result.calls.filter(r=>typeof r?.roomId==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(r.roomId));
      filterCalls()
    }catch(e){
      if(request===task&&e.status===401){onExpired(e);return}
      if(request===task)target.textContent=e.status===404?'服务器尚未开启通话记录':'通话记录暂时不可用，点击刷新重试'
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
      request?.abort();request=null;records=null;kind='all';filterCalls();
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
