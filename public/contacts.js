import {avatarInitial} from './identity.js';

// A contact code authorizes a request only. Never cache it or the list in web storage.
export function contacts({api,openRoom,onExpired}){
  const $=id=>document.getElementById(id);
  let task,book;
  const rows=$('contactsList'),status=$('contactsStatus');
  function busy(active){
    if(active)$('contactsPane').setAttribute('aria-busy','true');
    else $('contactsPane').removeAttribute('aria-busy');
    $('refreshContacts').disabled=active;
    $('contactCode').disabled=active;
    $('contactForm').querySelector('button').disabled=active;
    $('copyDirectCode').disabled=active||!book;
    for(const button of rows.querySelectorAll('.contact-action'))button.disabled=active
  }
  function node(tag,className,label){
    const item=document.createElement(tag);
    item.className=className;
    if(label)item.textContent=label;
    return item
  }
  function action(label,op,link){
    const button=node('button','contact-action '+op,label);
    button.disabled=!!task;
    button.type='button';
    button.setAttribute('aria-label',label+' '+link.nickname+' #'+link.tag);
    button.onclick=()=>load(op,{id:link.id});
    return button
  }
  function render(){
    rows.replaceChildren();
    if(!book)return;
    const query=$('contactSearch').value.trim().toLowerCase();
    for(const [type,title] of [['received','收到的申请'],['friend','我的好友'],['sent','已发送']]){
      const links=book.links.filter(r=>r.status===type&&(r.nickname+' #'+r.tag).toLowerCase().includes(query));
      if(!links.length)continue;
      rows.append(node('h3','side-title',title+' · '+links.length));
      for(const link of links){
        const friend=type==='friend';
        const row=node(friend?'button':'div','contact-row'+(friend?' nav-item':''));
        row.dataset.status=type;
        const label=node('span','recent-label');
        const name=node('strong','',link.nickname);
        name.dir='auto';
        label.append(name,node('small','','#'+link.tag));
        const avatar=node('span','tile-avatar',avatarInitial(link.nickname||'友'));
        avatar.dataset.tone='direct';
        avatar.setAttribute('aria-hidden','true');
        row.append(avatar,label);
        if(friend){
          row.type='button';
          const arrow=node('span','contact-arrow');
          arrow.setAttribute('aria-hidden','true');
          row.append(arrow);
          row.onclick=()=>openRoom(link.roomId)
        }else{
          const actions=node('span','contact-actions');
          if(type==='received')actions.append(action('拒绝','decline',link),action('同意','accept',link));
          else actions.append(action('撤回','cancel',link));
          row.append(actions)
        }
        rows.append(row)
      }
    }
    if(!rows.childElementCount){
      const empty=node('div','contacts-empty side-placeholder');
      empty.append($(query?'chatSearch':'contactsTab').querySelector('svg').cloneNode(true));
      empty.append(node('strong','',query?'没有找到联系人':'还没有好友'),
        node('p','',query?'试试昵称或编号':'交换私聊码，对方同意后即可开始聊天。'));
      rows.append(empty)
    }
  }
  function reset(){
    task?.abort();task=null;book=null;busy(false);
    rows.replaceChildren();status.textContent='';
    $('myDirectCode').value='';$('myDirectCode').disabled=true;
    $('contactSearch').value='';$('contactCode').value='';
    $('contactForm').hidden=true;
    $('showAddContact').setAttribute('aria-expanded','false')
  }
  async function load(op='open',data={}){
    if(task)return;
    const request=task=new AbortController();
    status.textContent=op==='open'?'正在同步…':'正在处理…';
    busy(true);
    const timeout=setTimeout(()=>request.abort(),15000);
    try{
      const result=await api('/api/contacts/'+op,{method:'POST',body:JSON.stringify(data),signal:request.signal});
      if(task!==request)return;
      if(!Array.isArray(result.links)||!result.code)throw Error('服务器尚未开启双人私聊');
      book=result;
      $('myDirectCode').value=book.code;$('myDirectCode').disabled=false;
      if(op==='request'){
        $('contactCode').value='';$('contactForm').hidden=true;
        $('showAddContact').setAttribute('aria-expanded','false')
      }
      if(op==='request')$('contactSearch').value='';
      status.textContent={request:'申请已发送',cancel:'已撤回申请',decline:'已拒绝申请'}[op]||'';
      render();
      if(result.opened)openRoom(result.opened)
    }catch(e){
      if(task!==request)return;
      if(request.signal.aborted){
        status.textContent=op==='open'?'同步超时，请刷新重试':'处理超时，请刷新确认结果';
        return
      }
      if(e.status===401){onExpired(e);return}
      status.textContent=e.status===404&&op==='open'?'服务器尚未开启双人私聊':e.message||'暂时无法同步，请刷新重试'
    }finally{
      clearTimeout(timeout);
      if(task===request){task=null;busy(false)}
    }
  }
  $('showAddContact').onclick=()=>{
    const form=$('contactForm');
    form.hidden=!form.hidden;$('showAddContact').setAttribute('aria-expanded',String(!form.hidden));
    if(!form.hidden)$('contactCode').focus()
  };
  $('contactForm').onsubmit=e=>{
    e.preventDefault();
    const code=$('contactCode').value.trim();
    if(!/^QLD1\.[a-f0-9-]{36}$/.test(code)){
      status.textContent=code.startsWith('QLF1.')?'这是旧版共享码，请向对方索取 QLD1 私聊码':'请输入完整的 QLD1 私聊码';return
    }
    load('request',{code})
  };
  $('copyDirectCode').onclick=async()=>{
    if(!book)return;
    const current=book;
    try{await navigator.clipboard.writeText(book.code);if(current===book)status.textContent='已复制私聊码'}
    catch{if(current===book){$('myDirectCode').select();status.textContent='请手动复制选中的私聊码'}}
  };
  $('contactSearch').oninput=render;
  $('refreshContacts').onclick=()=>load();
  return {load,reset}
}
