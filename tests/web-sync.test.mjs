// Real Chromium, local static assets and controlled HTTP/WebSocket ordering.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const message=(id,text)=>({id,text,created:100,authorId:'peer',nickname:'同学',kind:'text',mine:false});
async function fixture(t,intercept=()=>false){
  const browser=await chromium.launch();t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:640},reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const sockets=[],errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.routeWebSocket('**/ws',socket=>{sockets.push(socket)});
  await page.route('https://chat.test/**',async route=>{
    const {pathname}=new URL(route.request().url());
    if(!pathname.startsWith('/api/'))return route.fulfill({path:'public'+(pathname==='/'?'/index.html':pathname)});
    requests.push(pathname);
    if(await intercept(pathname,route))return;
    const [, , ,id,op]=pathname.split('/');
    const json=pathname==='/api/session'?{id:'me',nickname:'我'}:
      op==='state'?{room:{id,name:id==='lobby'?'公共大厅':'超长房间名称'.repeat(8),kind:id==='lobby'?'public':'private'},call:null}:
      op==='history'?{messages:[message(id,`历史-${id}`)],next:null}:{};
    await route.fulfill({json});
  });
  await page.goto('https://chat.test/');
  await page.locator('.connection.connected').waitFor({state:'attached'});
  t.after(()=>assert.deepEqual(errors,[]));
  return {page,sockets,requests};
}

test('one initial history request; a late snapshot cannot restore a deleted live message',{timeout:20000},async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  const {page,sockets,requests}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/history'))return false;
    ready.resolve();await release.promise;
    await route.fulfill({json:{messages:[message('a','旧内容'),message('b','同步完成')],next:null}});return true;
  });
  await ready.promise;
  sockets[0].send(JSON.stringify({type:'message',message:message('a','旧内容')}));
  sockets[0].send(JSON.stringify({type:'deleted',id:'a'}));
  await page.getByText('消息已删除').waitFor();release.resolve();
  await page.getByText('同步完成').waitFor();
  assert.equal(await page.locator('[data-id="a"] .bubble').textContent(),'消息已删除');
  assert.equal(requests.filter(p=>p.endsWith('/history')).length,1);
  assert.equal(requests.filter(p=>p.endsWith('/call-state')).length,0);
});

test('room switches isolate drafts and narrow screens keep emoji and send controls reachable',async t=>{
  const {page}=await fixture(t);
  await page.getByText('历史-lobby').waitFor();
  const input=page.locator('#messageText');
  await input.fill('大厅草稿');
  await page.click('#moreToggle');await page.click('#joinRoomMore');
  await page.fill('#joinRoomCode','1234567890');await page.fill('#joinRoomPassword','password');
  await page.click('#joinRoomForm button[type=submit]');await page.getByText('历史-1234567890').waitFor();
  assert.equal(await input.inputValue(),'');assert.equal(await page.getByText('历史-lobby').count(),0);
  await input.fill('私人草稿\n第二行');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#send').getBoundingClientRect().right<=innerWidth));
  await page.setViewportSize({width:390,height:360});await page.click('#emojiToggle');
  assert.ok(await page.locator('#emojiPicker').evaluate(e=>{
    const r=e.getBoundingClientRect();return r.top>=document.querySelector('.topbar').getBoundingClientRect().bottom-1&&r.bottom<=innerHeight&&e.scrollHeight>e.clientHeight;
  }));
  await page.keyboard.press('Escape');await page.click('#menuToggle');await page.click('#lobby');
  await page.getByText('历史-lobby').waitFor();assert.equal(await input.inputValue(),'大厅草稿');
});

test('offscreen chat images request a fresh ticket only when approached',async t=>{
  const messages=Array.from({length:50},(_,i)=>({...message(String(i),'示例文本'.repeat(12)),created:i}));
  for(const i of [0,49])Object.assign(messages[i],{text:null,kind:'image',filename:`image-${i}.png`});
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/history'))await route.fulfill({json:{messages,next:null}});
    else if(path.includes('/download/'))await route.fulfill({json:{url:'/emoji-ref/000.png'}});
    else return false;
    return true;
  });
  const imageLoaded=i=>page.waitForFunction(i=>document.querySelector(`img[alt="image-${i}.png"]`)?.naturalWidth>0,i);
  await imageLoaded(49);
  assert.equal(requests.filter(p=>p.includes('/download/')).length,1);
  await page.locator('#messages').evaluate(el=>el.scrollTop=0);
  await imageLoaded(0);
  assert.equal(requests.filter(p=>p.includes('/download/')).length,2);
});

test('a pending microphone permission result is released when the page is left',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{
      window.finishPermission=()=>resolve({getTracks:()=>[{stop(){window.trackStopped=true}}]});
    });
  });
  await page.click('#record');
  await page.evaluate(()=>{window.dispatchEvent(new PageTransitionEvent('pagehide'));window.finishPermission()});
  await page.waitForFunction(()=>window.trackStopped);
  assert.equal(await page.locator('#recorder').isVisible(),false);
});

test('transient state failure after disconnect retries without a manual reload',async t=>{
  let states=0;
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/state')||++states!==2)return false;
    await route.fulfill({status:503,json:{error:'暂时离线'}});return true;
  });
  await page.getByText('历史-lobby').waitFor();
  await sockets[0].close();
  await page.locator('.connection.disconnected').waitFor({state:'attached'});
  await page.locator('.connection.connected').waitFor({state:'attached',timeout:10000});
  assert.equal(states,3);assert.equal(sockets.length,2);
  sockets[1].send(JSON.stringify({type:'message',message:message('new','重连成功')}));
  await page.getByText('重连成功',{exact:true}).waitFor();
});

async function joinPrivate(page){
  await page.click('#moreToggle');await page.click('#joinRoomMore');
  await page.fill('#joinRoomCode','1234567890');await page.fill('#joinRoomPassword','password');
  await page.click('#joinRoomForm button[type=submit]');await page.getByText('历史-1234567890').waitFor();
}

test('failed sends survive room switches, retries reuse the same id, and echoes clear pending rows',async t=>{
  const sends=[];
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/send'))return false;
    sends.push([path,route.request().postDataJSON()]);
    await route.fulfill({status:400,json:{error:'重试测试'}});return true;
  });
  await page.getByText('历史-lobby').waitFor();
  await page.fill('#messageText','未送达');await page.click('#send');
  await page.getByText('重试测试',{exact:false}).waitFor();
  await joinPrivate(page);
  assert.equal(await page.locator('.pending').count(),0);
  await page.click('#menuToggle');await page.click('#lobby');
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await page.getByText('重试测试',{exact:false}).waitFor();
  assert.equal(sends.length,2);assert.deepEqual(sends[0],sends[1]);
  sockets.at(-1).send(JSON.stringify({type:'message',message:{...message('sent','未送达'),mine:true,client_id:sends[0][1].clientId}}));
  await page.locator('[data-id="sent"]').waitFor();
  assert.equal(await page.locator('.pending').count(),0);
});

test('quotes round trip as text and forwarding requires a separate target and confirmation',async t=>{
  const sends=[];
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/send'))return false;
    const data=route.request().postDataJSON();
    sends.push([path,data.text]);
    await route.fulfill({json:{message:{...message('answer',data.text),mine:true}}});return true;
  });
  await page.getByText('历史-lobby').waitFor();
  await joinPrivate(page);
  await page.locator('.bubble').click({button:'right'});await page.click('#replyMessage');
  await page.fill('#messageText','收到');await page.click('#send');
  await page.locator('.quote-card').waitFor();
  assert.equal(sends[0][1],'> 同学：历史-1234567890\n\n收到');
  await page.locator('[data-id="1234567890"] .bubble').click({button:'right'});
  await page.click('#forwardMessage');
  assert.equal(await page.locator('#forwardRoom').inputValue(),'lobby');
  assert.equal(sends.length,1);
  await page.click('#confirmForward');await page.locator('#forwardDialog').waitFor({state:'hidden'});
  assert.deepEqual(sends[1],['/api/r/lobby/send','历史-1234567890']);
});

test('offline sends resume on recovery and transient errors retry with the original id',async t=>{
  const ids=[];
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/send'))return false;
    ids.push(route.request().postDataJSON().clientId);
    if(ids.length===1)await route.fulfill({status:503,json:{error:'稍后重试'}});
    else await route.fulfill({json:{message:{...message('recovered','离线测试'),mine:true}}});
    return true;
  });
  await page.getByText('历史-lobby').waitFor();
  await page.context().setOffline(true);
  await page.fill('#messageText','离线测试');await page.click('#send');
  await page.locator('.pending').waitFor();assert.equal(ids.length,0);
  await page.context().setOffline(false);
  await page.locator('[data-id="recovered"]').waitFor();
  assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);
});

test('quick reply preserves the current draft, sends nothing automatically and drops a deleted quote',async t=>{
  const {page,sockets,requests}=await fixture(t);
  await page.getByText('历史-lobby').waitFor();
  await page.fill('#messageText','已有草稿');
  await page.locator('.bubble').click({button:'right'});
  await page.getByRole('menuitem',{name:'用 👍 回复'}).click();
  assert.equal(await page.inputValue('#messageText'),'已有草稿👍');
  assert.equal(await page.isVisible('#replyDraft'),true);
  sockets[0].send(JSON.stringify({type:'deleted',id:'lobby'}));
  await page.getByText('消息已删除').waitFor();
  assert.equal(await page.isVisible('#replyDraft'),false);
  assert.equal(await page.inputValue('#messageText'),'已有草稿👍');
  assert.ok(!requests.some(p=>p.endsWith('/send')));
});

test('background alerts are opt-in, private and only shown once for new incoming messages',async t=>{
  const {page,sockets}=await fixture(t);
  await page.getByText('历史-lobby').waitFor();
  await page.evaluate(()=>{
    window.alerts=[];
    window.Notification=class{
      static permission='granted';
      static async requestPermission(){return this.permission}
      constructor(title,options){window.alerts.push({title,...options})}
      close(){}
    };
    Object.defineProperty(document,'hidden',{configurable:true,value:true});
  });
  const send=(id,mine=false)=>sockets[0].send(JSON.stringify({type:'message',message:{...message(id,'不能预览'),mine}}));
  send('disabled');
  await page.locator('[data-id="disabled"]').waitFor();
  await page.click('#moreToggle');await page.click('#backgroundAlerts');
  await page.getByText('关闭后台提醒').waitFor({state:'attached'});
  send('outgoing',true);send('peer');send('peer');send('end',true);
  await page.locator('[data-id="end"]').waitFor({state:'attached'});
  assert.deepEqual(await page.evaluate(()=>window.alerts),[{title:'轻聊',body:'收到新消息',tag:'qingliao-chat'}]);
});

async function returnFromLobby(page){
  await page.click('#menuToggle');await page.click('#lobby');
  await page.getByText('历史-lobby').waitFor();
  assert.equal(await page.inputValue('#messageText'),'');
  await page.click('#menuToggle');
  const recent=page.locator('#recentList button');
  assert.equal(await recent.count(),1);
  assert.equal(await recent.locator('.room-badge').textContent(),'草稿');
  assert.equal(await recent.evaluate(e=>e.scrollWidth<=e.clientWidth),true);
  await recent.click();
}

test('recent navigation restores a quote only after checking the room history',async t=>{
  const {page}=await fixture(t);
  await joinPrivate(page);
  await page.locator('.bubble').click({button:'right'});await page.click('#replyMessage');
  await page.fill('#messageText','继续编辑');
  await returnFromLobby(page);
  await page.locator('#replyText').filter({hasText:'历史-1234567890'}).waitFor();
  assert.equal(await page.inputValue('#messageText'),'继续编辑');
  await page.click('#cancelReply');
  assert.equal(await page.inputValue('#messageText'),'继续编辑');
});

test('returning to a room keeps the body but drops a quote deleted while away',async t=>{
  let visits=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path!=='/api/r/1234567890/history'||++visits===1)return false;
    await route.fulfill({json:{messages:[{...message('1234567890',null),deleted:1}],next:null}});
    return true;
  });
  await joinPrivate(page);
  await page.locator('.bubble').click({button:'right'});await page.click('#replyMessage');
  await page.fill('#messageText','保留正文');
  await returnFromLobby(page);
  await page.getByText('消息已删除',{exact:true}).waitFor();
  assert.equal(await page.inputValue('#messageText'),'保留正文');
  assert.equal(await page.isVisible('#replyDraft'),false);
  assert.equal(await page.textContent('#replyText'),'');
});

test('recovery drains pending messages one request at a time and allows cancellation',async t=>{
  const sent=[],release=Promise.withResolvers(),started=Promise.withResolvers();
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/send'))return false;
    const data=route.request().postDataJSON();
    sent.push(data.text);
    if(sent.length===1){started.resolve();await release.promise}
    await route.fulfill({json:{message:{...message(data.clientId,data.text),mine:true}}});
    return true;
  });
  await page.getByText('历史-lobby').waitFor();
  await page.context().setOffline(true);
  for(const text of ['第一条','撤销这条','第三条']){
    await page.fill('#messageText',text);await page.click('#send');
  }
  await page.context().setOffline(false);
  await started.promise;
  try{
    await page.locator('.pending').filter({hasText:'撤销这条'}).getByText('移除').click();
    assert.deepEqual(sent,['第一条']);
  }finally{release.resolve()}
  await page.locator('.pending').first().waitFor({state:'detached'});
  assert.deepEqual(sent,['第一条','第三条']);
});
