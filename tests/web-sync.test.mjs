// Real Chromium, local static assets and controlled HTTP/WebSocket ordering.
import {after,test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const message=(id,text)=>({id,text,created:100,authorId:'peer',nickname:'同学',kind:'text',mine:false});
// Share only the browser process. Each test owns a separate storage and network context.
let browser;
after(()=>browser?.close());
async function fixture(t,intercept=()=>false){
  if(!browser?.isConnected())browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:320,height:640},reducedMotion:'reduce'});
  t.after(()=>context.close());
  const page=await context.newPage();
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

async function resizeViewport(page,viewport){
  await page.setViewportSize(viewport);
  // Chromium can report the new dimensions before the app's resize handler runs.
  await page.waitForFunction(height=>
    document.documentElement.style.getPropertyValue('--app-height')===height+'px',viewport.height)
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
    const r=e.getBoundingClientRect(),grid=document.querySelector('#emojiGrid');return r.top>=document.querySelector('.topbar').getBoundingClientRect().bottom-1&&r.bottom<=innerHeight&&grid.scrollHeight>grid.clientHeight;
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
  // Make the preview resize and scroll race deterministic even on a fast CI runner.
  await page.locator('#messages').evaluate(el=>{
    el.querySelector('img[alt="image-49.png"]').style.minHeight='185px';
    el.scrollTop=0;
    el.dispatchEvent(new Event('scroll'));
  });
  assert.equal(await page.locator('#messages').evaluate(el=>el.scrollTop),0);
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

test('desktop workspace filters conversations, persists appearance, and rechecks access from history',async t=>{
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(path==='/api/calls')await route.fulfill({json:{calls:[
      {roomId:'123456',name:null,kind:'video',outgoing:1,joined:90000,leftAt:215000}
    ]}});
    else if(path==='/api/r/123456/state')await route.fulfill({status:403,json:{error:'请先加入'}});
    else return false;
    return true;
  });
  await page.setViewportSize({width:1220,height:760});
  await page.fill('#roomFilter','摄影');
  assert.equal(await page.isVisible('#emptyFilter'),true);
  await page.fill('#roomFilter','大厅');
  assert.equal(await page.isVisible('#lobby'),true);
  await page.click('#theme');
  const theme=()=>page.locator('html').getAttribute('data-theme');
  assert.equal(await theme(),'dark');
  await page.reload();await page.locator('.connection.connected').waitFor({state:'attached'});
  assert.equal(await theme(),'dark');
  await page.click('#theme');assert.equal(await theme(),'light');
  await page.click('#theme');assert.equal(await theme(),'dark');
  await page.click('#callsTab');
  await page.getByText('私人会话 · 123456').waitFor();
  assert.match(await page.textContent('#callRows'),/2分5秒/);
  await page.click('.call-filters [data-kind=audio]');
  assert.equal(await page.textContent('#callRows'),'没有匹配的通话');
  await page.click('.call-filters [data-kind=video]');
  assert.equal(requests.filter(p=>p==='/api/calls').length,1);
  await page.click('#callRows button');
  await page.locator('#private[open]').waitFor();
  assert.ok(requests.includes('/api/r/123456/state'));
  assert.ok(!requests.includes('/api/r/123456/history'));
  assert.equal(await page.textContent('#callRows'),'');
});

test('leaving the call log aborts pending loads and a refresh cannot restore old rows',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  let n=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path!=='/api/calls')return false;
    const i=++n;
    if(i===1){ready.resolve();await release.promise}
    await route.fulfill({json:{calls:[{roomId:'lobby',name:'记录'+i,kind:'audio',joined:100,leftAt:200}]}});
    return true;
  });
  await page.click('#menuToggle');await page.click('#callsTab');await ready.promise;
  await page.click('#inboxTab');await page.click('#callsTab');
  await page.getByText('记录2').waitFor();release.resolve();
  await page.click('#refreshCalls');await page.getByText('记录3').waitFor();
  assert.deepEqual(await page.locator('#callRows strong').allTextContents(),['记录3']);
});

test('dialing distinguishes namesakes, excludes self and requires an explicit group choice',async t=>{
  const started=[];
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/call-start'))return false;
    started.push(route.request().postDataJSON());
    await route.fulfill({status:503,json:{error:'通话不可用'+started.length}});return true;
  });
  sockets[0].send(JSON.stringify({type:'presence',count:3,livePeers:[],
    members:['me','abcd1234','dcba4321'].map(id=>({id,nickname:'同学'}))}));
  await page.click('#videoCall');
  await page.locator('#dialPeople button').nth(1).waitFor();
  assert.equal(await page.locator('#dialPeople button').count(),2);
  assert.deepEqual(started,[]);
  await page.locator('#dialPeople button').filter({hasText:'dcba4321'}).click();
  await page.getByText('通话不可用1').waitFor();
  await page.click('#audioCall');await page.click('#groupDial');
  await page.getByText('通话不可用2').waitFor();
  assert.deepEqual(started,[{kind:'video',target:'dcba4321'},{kind:'audio',target:null}]);
});

async function screenShareFixture(t){
  const {page,sockets}=await fixture(t);
  await page.setViewportSize({width:1100,height:760});
  const ws=sockets[0],peer={peer:'peer-device',id:'other',nickname:'同事'};
  const signals=[];
  ws.onMessage(raw=>{
    const signal=JSON.parse(raw);
    if(signal.type!=='live')return;
    signals.push(signal);
    const respond=data=>ws.send(JSON.stringify({type:'live',key:signal.key,from:peer.peer,...data}));
    if(signal.op==='invite')respond({op:'accept'});
    if(signal.op==='offer')respond({op:'answer',sdp:'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n'});
  });
  ws.send(JSON.stringify({type:'ready',livePeer:'mine',liveLease:60000,liveRelay:false}));
  ws.send(JSON.stringify({type:'presence',members:[peer],count:2,livePeers:[peer]}));
  await page.evaluate(()=>{
    navigator.mediaDevices.getDisplayMedia=options=>new Promise(resolve=>{
      window.captureOptions=options;
      window.grantCapture=()=>{
        const canvas=document.createElement('canvas');
        const stream=canvas.captureStream(5);
        window.sharedTrack=stream.getVideoTracks()[0];
        resolve(stream)
      }
    })
  });
  await page.click('#shareScreen');await page.click('#liveStart');
  await page.locator('#liveCapture').waitFor();
  assert.equal(await page.evaluate(()=>window.captureOptions),undefined);
  await page.click('#liveCapture');
  assert.deepEqual(await page.evaluate(()=>window.captureOptions),{video:true,audio:false});
  return {page,signals}
}

test('cancelling before the screen picker returns releases the late track and sends no offer',async t=>{
  const {page,signals}=await screenShareFixture(t);
  await page.click('#liveCancel');await page.evaluate(()=>window.grantCapture());
  await page.waitForFunction(()=>window.sharedTrack.readyState==='ended');
  assert.deepEqual(signals.map(s=>s.op),['invite','end']);
  assert.equal(await page.isVisible('#liveDialog'),false);
});

test('zero ICE candidates on both sides explains the failure and releases the screen',async t=>{
  const {page}=await screenShareFixture(t);
  await page.evaluate(()=>{
    window.RTCPeerConnection=class {
      iceGatheringState='complete';
      addTransceiver(){}
      async createOffer(){return {type:'offer',sdp:'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n'}}
      async setLocalDescription(d){this.localDescription=d}
      async setRemoteDescription(d){this.remoteDescription=d}
      close(){window.closedPeer=true}
    };
    window.grantCapture()
  });
  await page.getByText(/没有可用的直连地址/).waitFor();
  assert.ok(await page.evaluate(()=>window.closedPeer&&window.sharedTrack.readyState==='ended'));
  assert.equal(await page.isVisible('#liveStart'),true);
});

test('viewport and composer changes follow the newest message only at the bottom',async t=>{
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/history'))return false;
    const messages=Array.from({length:18},(_,i)=>({...message(String(i),'周末集合时间和目的地安排'.repeat(4)),created:100+i}));
    await route.fulfill({json:{messages,next:null}});return true;
  });
  const list=page.locator('#messages');
  const pinned=()=>page.waitForFunction(()=>{
    const el=document.querySelector('#messages');
    return el.scrollHeight>el.clientHeight&&el.scrollHeight-el.scrollTop-el.clientHeight<=2;
  });
  await pinned();
  await page.setViewportSize({width:1240,height:800});await pinned();
  // A queued scroll from the previous layout may run before ResizeObserver.
  await list.evaluate(el=>{
    el.style.maxHeight=(el.clientHeight-120)+'px';
    el.dispatchEvent(new Event('scroll'));
  });
  await pinned();
  await list.evaluate(el=>el.style.removeProperty('max-height'));
  await page.setViewportSize({width:390,height:510});await pinned();
  await page.fill('#messageText','一\n二\n三\n四');await pinned();
  await list.evaluate(el=>{el.scrollTop=150});
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  await page.setViewportSize({width:390,height:680});
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  assert.ok(await list.evaluate(el=>el.scrollTop<300&&el.scrollHeight-el.clientHeight-el.scrollTop>600));
});

test('expired contact access removes messages, pending input and personal codes before reauthentication',async t=>{
  let loads=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path!=='/api/contacts/open')return false;
    if(++loads===1)await route.fulfill({json:{code:'QLD1.test',links:[{nickname:'联系人一',status:'sent',tag:'private',id:'123'}]}});
    else await route.fulfill({status:401,json:{error:'会话已过期'}});
    return true;
  });
  await page.setViewportSize({width:1100,height:760});
  await page.getByText('历史-lobby').waitFor();
  await page.fill('#messageText','不能泄漏的草稿');
  await page.click('#contactsTab');await page.getByText('联系人一').waitFor();
  await page.click('#refreshContacts');await page.locator('#entry[open]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#entry'),true);
  for(const id of ['#myDirectCode','#messageText'])assert.equal(await page.inputValue(id),'');
  for(const id of ['#contactsList','#messageList','#recentList'])assert.equal(await page.textContent(id),'');
});

test('direct calls target the online peer and never fall back to group dialing',async t=>{
  const started=[];
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/state'))await route.fulfill({json:{room:{name:'好友',kind:'private',direct:true},call:null}});
    else if(path.endsWith('/call-start')){
      started.push(route.request().postDataJSON());
      await route.fulfill({status:503,json:{error:'暂不可用'}})
    }else return false;
    return true;
  });
  await page.click('#audioCall');await page.getByText('对方目前不在线').waitFor();
  assert.equal(await page.isVisible('#dialDialog'),false);assert.deepEqual(started,[]);
  sockets[0].send(JSON.stringify({type:'presence',members:[{id:'peer1',nickname:'好友'}],count:2,livePeers:[]}));
  await page.getByText('2 人在线').waitFor();
  await page.click('#videoCall');await page.getByText('暂不可用',{exact:true}).waitFor();
  assert.deepEqual(started,[{kind:'video',target:'peer1'}])
});

function mediaCall(kind){
  return {id:'call-1',kind,owner:'me',created:Date.now(),members:[],target:null}
}
async function startPendingVideoCall(page){
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{
      window.grant=()=>{
        const stream=document.createElement('canvas').captureStream(1);
        window.track=stream.getVideoTracks()[0];
        resolve(stream)
      }
    })
  });
  await page.click('#videoCall');await page.click('#groupDial');
  await page.waitForFunction(()=>!!window.grant);
}
test('hangup during camera permission releases late tracks and never joins',async t=>{
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/call-start'))return false;
    await route.fulfill({json:{call:mediaCall('video')}});return true
  });
  await startPendingVideoCall(page);
  await page.click('#hangup');
  await page.evaluate(()=>window.grant());
  await page.waitForFunction(()=>window.track.readyState==='ended');
  assert.equal(await page.isVisible('#callPanel'),false);
  assert.equal(requests.filter(p=>p.endsWith('/call-cancel')).length,1);
  assert.equal(requests.some(p=>p.endsWith('/call-join')),false)
});

for(const kind of ['audio','video'])test(kind+' hangup stops devices before the server responds and ignores a late publish',async t=>{
  const release=Promise.withResolvers();
  const call=mediaCall(kind);
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/call-start'))await route.fulfill({json:{call}});
    else if(path.endsWith('/call-join'))await route.fulfill({json:{call:{...call,joined:true,cap:'session'},iceServers:[]}});
    else if(path.endsWith('/call-publish')){
      await release.promise;await route.fulfill({json:{}})
    }else if(path.endsWith('/call-leave')){
      await release.promise;await route.fulfill({json:{}})
    }else return false;
    return true
  });
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=async options=>{
      window.context=new AudioContext();
      const stream=window.context.createMediaStreamDestination().stream;
      if(options.video)stream.addTrack(document.createElement('canvas').captureStream(10).getVideoTracks()[0]);
      window.tracks=stream.getTracks();return stream
    }
  });
  try{
    const pending=page.waitForRequest(r=>r.url().endsWith('/call-publish'),{timeout:14000});
    await page.click('#'+kind+'Call');await page.click('#groupDial');
    const payload=(await pending).postDataJSON();
    assert.deepEqual(payload.tracks.map(t=>t.kind).sort(),kind==='audio'?['audio']:['audio','video']);
    assert.ok(await page.evaluate(()=>window.tracks.every(track=>track.enabled)));
    assert.equal(await page.isVisible('#camera'),kind==='video');
    await page.click('#mute');
    assert.equal(await page.getAttribute('#mute','aria-pressed'),'false');
    assert.equal(await page.evaluate(()=>window.tracks.find(t=>t.kind==='audio').enabled),false);
    if(kind==='video')await page.click('#camera');
    await page.click('#hangup');
    await page.waitForFunction(()=>window.tracks.every(t=>t.readyState==='ended'));
    assert.equal(await page.isVisible('#callPanel'),false);
  }finally{release.resolve()}
  await page.waitForFunction(()=>document.querySelector('#videos').childElementCount===0);
  assert.equal(requests.filter(p=>p.endsWith('/call-leave')).length,1);
  assert.equal(requests.some(p=>p.endsWith('/call-ready')),false);
});

test('closing the file dialog clears the selection before another invitation',async t=>{
  const {page}=await fixture(t);
  await page.click('#moreToggle');await page.click('#liveFileMenu');
  await page.setInputFiles('#liveFile',{name:'private.txt',mimeType:'text/plain',buffer:Buffer.from('private')});
  await page.keyboard.press('Escape');
  await page.click('#moreToggle');await page.click('#liveFileMenu');
  assert.equal(await page.locator('#liveFile').evaluate(el=>el.files.length),0);
  assert.ok(await page.locator('#liveDialog').evaluate(el=>el.scrollWidth<=el.clientWidth))
});

test('a file cannot silently switch recipients when the selected peer disconnects',async t=>{
  const {page,sockets}=await fixture(t);
  const peers=[{id:'alice',nickname:'甲',peer:'alice-1'},{id:'bob',nickname:'乙',peer:'bob-2'}];
  const presence=members=>sockets[0].send(JSON.stringify({type:'presence',count:members.length+1,members,livePeers:members}));
  sockets[0].send(JSON.stringify({type:'ready',livePeer:'mine',liveLease:60000}));
  presence(peers);
  await page.click('#moreToggle');await page.click('#liveFileMenu');
  assert.ok(await page.isDisabled('#liveStart'));
  await page.setInputFiles('#liveFile',{name:'资料.pdf',mimeType:'application/pdf',buffer:Buffer.from('1234')});
  assert.equal(await page.textContent('#liveFileSummary'),'资料.pdf · 4 字节');
  assert.equal(await page.inputValue('#livePeer'),'alice-1');
  assert.ok(await page.isEnabled('#liveStart'));
  presence([peers[1]]);
  await page.waitForFunction(()=>document.querySelector('#liveStart').disabled);
  presence([peers[1]]);
  await page.getByText('请重新选择在线成员。').waitFor();
  assert.equal(await page.inputValue('#livePeer'),'');
  await page.selectOption('#livePeer','bob-2');
  assert.ok(await page.isEnabled('#liveStart'))
});

async function groupVideo(t){
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    const {CallUI}=await import('/call.js');
    const ui=window.groupCall=new CallUI({self:()=>({id:'me',nickname:'我'}),room:()=> 'lobby'});
    clearInterval(ui.poll);
    const video=()=>document.createElement('canvas').captureStream(1).getVideoTracks()[0];
    ui.call={id:'group',owner:'me',kind:'video',joined:true,members:[]};
    ui.joined=true;
    ui.local=new MediaStream([video()]);
    ui.localView();
    window.setPeers=async ids=>{
      const members=ids.map(id=>({id,nickname:'同学',tracks:[{kind:'video'}]}));
      await ui.refresh({call:{...ui.call,members}});
      ui.closeSubscriber();
      ui.sub={close(){}};
      for(const peer of members){
        ui.midMap.set(peer.id,peer);
        ui.receive(ui.sub,{transceiver:{mid:peer.id},track:video()});
      }
    };
    await window.setPeers(['one','two']);
  });
  return page;
}

test('video focus follows a member across subscriber rebuilds and clears on departure',async t=>{
  const page=await groupVideo(t);
  await page.click('#peer-two .focus-video');
  await page.evaluate(()=>window.setPeers(['three','two']));
  assert.deepEqual(await page.locator('#videos .focused').evaluateAll(items=>items.map(el=>el.id)),['peer-two']);
  const button=page.locator('#peer-two .focus-video');
  assert.equal(await button.getAttribute('aria-pressed'),'true');
  assert.match(await button.getAttribute('aria-label'),/^还原 .*#two/);
  await page.evaluate(()=>window.setPeers(['three']));
  await page.evaluate(()=>window.setPeers(['two','three']));
  assert.equal(await page.locator('#videos .focused').count(),0);
  await button.click();
  await page.evaluate(()=>window.groupCall.cleanup());
  assert.equal(await page.locator('#videos figure').count(),0);
});

test('group video keeps controls clear of the picture and the fallback fullscreen covers navigation',async t=>{
  const page=await groupVideo(t);
  await page.evaluate(()=>{
    const panel=document.querySelector('#callPanel');
    panel.requestFullscreen=()=>Promise.reject(new Error('unavailable'));
    window.groupCall.local.addTrack(new AudioContext().createMediaStreamDestination().stream.getAudioTracks()[0]);
    window.groupCall.pub={connectionState:'connected'};
    window.groupCall.draw();
  });
  await page.click('#camera');
  const off=page.locator('#localVideo .camera-off');
  assert.equal(await off.isVisible(),true);
  assert.match(await off.textContent(),/摄像头已关闭/);
  const hangup=await page.locator('#hangup').boundingBox();
  const mute=await page.locator('#mute').boundingBox();
  assert.ok(hangup.height>=44&&hangup.y-mute.y<=52);
  await page.click('#camera');
  assert.equal(await off.isVisible(),false);
  await page.click('#peer-two .focus-video');
  await page.click('#callFullscreen');
  for(const viewport of [{width:720,height:340},{width:390,height:844},{width:1200,height:760}]){
    await resizeViewport(page,viewport);
    assert.ok(await page.evaluate(()=>{
      const panel=document.querySelector('#callPanel'),grid=document.querySelector('#videos');
      const box=selector=>panel.querySelector(selector).getBoundingClientRect();
      return panel.contains(document.elementFromPoint(44,44))&&grid.scrollHeight<=grid.clientHeight+1&&
        box('.focused video').bottom<=box('.focused button').top&&box('#hangup').bottom<=innerHeight&&
        box('.focused video').height>innerHeight*.45;
    }),JSON.stringify(viewport));
    assert.equal(await page.locator('#videos figure:visible').count(),1);
    assert.equal(await page.locator('#videos video').count(),3);
  }
  await page.click('#peer-two .focus-video');
  assert.equal(await page.locator('#videos figure:visible').count(),3);
});

test('sharing hides the local camera tile without detaching its media',async t=>{
  const page=await groupVideo(t);
  await page.evaluate(()=>{
    const ui=window.groupCall;
    ui.display=document.createElement('canvas').captureStream().getVideoTracks()[0];
    ui.draw();
  });
  assert.equal(await page.isVisible('#localVideo'),false);
  assert.equal(await page.locator('#localVideo video').evaluate(el=>el.srcObject.active),true);
  assert.equal(await page.textContent('#callShare'),'停止共享');
});

test('eight video tiles scroll without shrinking their pictures under the controls',async t=>{
  const page=await groupVideo(t);
  await page.evaluate(()=>window.setPeers(['one','two','three','four','five','six','seven']));
  for(const viewport of [{width:320,height:640},{width:724,height:366}]){
    await resizeViewport(page,viewport);
    assert.ok(await page.evaluate(()=>{
      const grid=document.querySelector('#videos');
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      return grid.clientHeight>100&&grid.scrollHeight>grid.clientHeight&&
        rect('#peer-seven video').height>=70&&rect('#callState').bottom<=rect('#mute').top&&
        rect('#hangup').bottom<=innerHeight;
    }),JSON.stringify(viewport));
  }
});

// Eight seconds of silent PCM let Chromium drive the real media events and seek bar.
function silentVoice(){
  const data=Buffer.alloc(8000*8,128),header=Buffer.alloc(44);
  header.write('RIFF');header.writeUInt32LE(data.length+36,4);header.write('WAVEfmt ',8);
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
  header.writeUInt32LE(8000,24);header.writeUInt32LE(8000,28);header.writeUInt16LE(1,32);
  header.writeUInt16LE(8,34);header.write('data',36);header.writeUInt32LE(data.length,40);
  return Buffer.concat([header,data])
}

test('compact voice bubbles retry, seek and stop before another message or deletion',async t=>{
  let attempts=0;
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/history')){
      const voice={...message('first',null),kind:'audio',size:64044,duration:8};
      await route.fulfill({json:{messages:[message('before','这是今天的录音'),voice,
        {...voice,id:'second',mine:true,authorId:'me',nickname:'我',duration:null}],next:null}})
    }else if(path.endsWith('/download/first')&&++attempts===1){
      await route.fulfill({status:503,json:{error:'暂时不可用'}})
    }else if(path.includes('/download/'))await route.fulfill({json:{url:'/api/voice.wav'}});
    else if(path==='/api/voice.wav')await route.fulfill({status:206,headers:{'Accept-Ranges':'bytes','Content-Range':'bytes 0-64043/64044'},contentType:'audio/wav',body:silentVoice()});
    else return false;
    return true;
  });
  const first=page.locator('[data-id=first] .bubble'),second=page.locator('[data-id=second] .bubble');
  await first.getByRole('button',{name:'重试加载语音'}).click();
  await second.getByText('0:08').waitFor();
  await first.getByRole('button',{name:'播放语音'}).waitFor();
  assert.equal(attempts,2);
  for(const [width,height] of [[320,640],[1220,760]]){
    await resizeViewport(page,{width,height});
    for(const bubble of [first,second]){
      const rect=await bubble.boundingBox(),play=await bubble.locator('.voice-toggle').boundingBox();
      assert.ok(rect.width<=186&&rect.height<=52&&rect.x>=0&&rect.x+rect.width<=width);
      assert.ok(play.width>=44&&play.height>=44);
    }
  }
  await first.getByRole('button',{name:'播放语音'}).click();
  await first.getByRole('button',{name:'暂停语音'}).click();
  await first.getByRole('slider').evaluate(el=>{
    el.value='4';el.dispatchEvent(new Event('input'));
  });
  await first.getByText('0:04').waitFor();
  assert.equal(await first.locator('.played').count(),9);
  await first.getByRole('button',{name:'继续播放语音'}).click();
  await second.getByRole('button',{name:'播放语音'}).click();
  await second.getByRole('button',{name:'暂停语音'}).waitFor();
  assert.ok(await first.locator('audio').evaluate(el=>el.paused&&el.currentTime===0));
  await second.getByRole('button',{name:'停止语音'}).click();
  await second.getByText('0:08').waitFor();
  await first.getByRole('button',{name:'播放语音'}).click();
  const audio=await first.locator('audio').elementHandle();
  sockets[0].send(JSON.stringify({type:'deleted',id:'first'}));
  await page.getByText('消息已删除').waitFor();
  assert.ok(await audio.evaluate(el=>el.paused));
});

test('a failed preview stays retryable in its bubble and uses a fresh ticket',async t=>{
  let tickets=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/history')){
      const photo={...message('photo',null),kind:'image',filename:'出发.png',size:23567};
      await route.fulfill({json:{messages:[photo],next:null}});
    }else if(path.endsWith('/download/photo')){
      if(++tickets===1)await route.fulfill({status:503,json:{error:'暂时不可用'}});
      else await route.fulfill({json:{url:'/emoji-ref/000.png'}});
    }else return false;
    return true;
  });
  const bubble=page.locator('[data-id="photo"] .bubble');
  await bubble.getByRole('button',{name:/重试/}).click();
  await page.waitForFunction(()=>document.querySelector('.media-image')?.naturalWidth>0);
  assert.equal(await bubble.locator('.preview-status').isVisible(),false);
  assert.equal(tickets,2);
  assert.ok(await bubble.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
});

test('an undecodable attachment refreshes once before offering a manual retry',async t=>{
  let tickets=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/history')){
      const clip={...message('clip',null),kind:'video',filename:'视频.webm',size:6000};
      await route.fulfill({json:{messages:[clip],next:null}});
    }else if(path.endsWith('/download/clip')){
      await route.fulfill({json:{url:'/api/bad.webm?ticket='+(++tickets)}});
    }else if(path==='/api/bad.webm')await route.fulfill({status:403,body:''});
    else return false;
    return true;
  });
  await page.getByRole('button',{name:/重试/}).waitFor();
  assert.equal(tickets,2);
  assert.equal(await page.isVisible('.enlarge'),false);
});

test('dismissing a pending join cannot switch rooms or close a later join form',async t=>{
  const {page,requests}=await fixture(t);
  await page.evaluate(()=>{
    const original=window.fetch;
    window.fetch=(path,options)=>{
      if(!String(path).endsWith('/join'))return original(path,options);
      // Simulate a response already in flight that wins the race against abort().
      window.joinSignal=options.signal;
      return new Promise(resolve=>{window.finishJoin=()=>resolve(Response.json({}))});
    }
  });
  const open=async()=>{
    await page.click('#moreToggle');await page.click('#joinRoomMore');
  };
  await open();
  await page.fill('#joinRoomCode','1234567890');await page.fill('#joinRoomPassword','secret');
  await page.click('#joinRoomForm button[type=submit]');
  await page.waitForFunction(()=>!!window.finishJoin);
  assert.equal(await page.isDisabled('#joinRoomForm button[type=submit]'),true);
  await page.keyboard.press('Escape');
  await page.locator('#joinRoomDialog').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.joinSignal.aborted),true);
  assert.equal(await page.inputValue('#joinRoomPassword'),'');
  await open();
  await page.fill('#joinRoomCode','2222222222');
  assert.equal(await page.isEnabled('#joinRoomForm button[type=submit]'),true);
  await page.fill('#joinRoomPassword','other');
  await page.evaluate(()=>window.finishJoin());
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.ok(await page.isVisible('#joinRoomDialog'));
  assert.equal(await page.inputValue('#joinRoomCode'),'2222222222');
  assert.equal(requests.includes('/api/r/1234567890/state'),false);
});

test('Escape in the expired room prompt returns to the lobby and clears the passphrase',async t=>{
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/1234567890/state'))return false;
    await route.fulfill({status:403,json:{error:'授权已过期'}});
    return true;
  });
  await page.getByText('历史-lobby').waitFor();
  await page.click('#moreToggle');await page.click('#joinRoomMore');
  await page.fill('#joinRoomCode','1234567890');await page.fill('#joinRoomPassword','secret');
  await page.click('#joinRoomForm button[type=submit]');
  await page.fill('#password','secret');
  await page.keyboard.press('Escape');
  await page.getByText('历史-lobby').waitFor();
  assert.equal(await page.inputValue('#password'),'');
  assert.equal(await page.inputValue('#joinRoomPassword'),'');
});

for(const source of ['screen','camera'])test('hangup stops a pending '+source+' replacement before negotiation finishes',{timeout:20000},async t=>{
  const page=await groupVideo(t);
  const stopped=await page.evaluate(async source=>{
    const ui=window.groupCall;
    const local=ui.local;
    const fresh=document.createElement('canvas').captureStream(10);
    const entered=Promise.withResolvers(),finish=Promise.withResolvers();
    const sender={
      track:local.getVideoTracks()[0],
      replaceTrack(){entered.resolve();return finish.promise},
    };
    ui.pub={connectionState:'connected',getSenders:()=>[sender],close(){}};
    ui.release=()=>{};
    navigator.mediaDevices.getDisplayMedia=navigator.mediaDevices.getUserMedia=async()=>fresh;
    const swap=source==='screen'?ui.toggleDisplay():ui.flip();
    await entered.promise;
    ui.leave();
    const state=[local.active,fresh.active];
    finish.resolve();await swap;
    return [...state,fresh.active,!!ui.display,!!ui.local];
  },source);
  assert.deepEqual(stopped,[false,false,false,false,false]);
});

test('a publisher reset discards its pending screen without unlocking a newer switch',{timeout:20000},async t=>{
  const page=await groupVideo(t);
  const state=await page.evaluate(async()=>{
    const ui=window.groupCall;
    const camera=ui.local.getVideoTracks()[0];
    const makeSwap=()=>{
      const fresh=document.createElement('canvas').captureStream(10);
      const entered=Promise.withResolvers(),finish=Promise.withResolvers();
      const sender={track:camera,replaceTrack(){entered.resolve();return finish.promise}};
      ui.pub={connectionState:'connected',getSenders:()=>[sender],close(){}};
      navigator.mediaDevices.getDisplayMedia=async()=>fresh;
      return {fresh,entered,finish,swap:ui.toggleDisplay()};
    };
    const old=makeSwap();await old.entered.promise;
    ui.closePC('pub');
    const stopped=!old.fresh.active;
    if(ui.switching)throw Error('previous publisher still blocks screen sharing');
    const next=makeSwap();await next.entered.promise;
    old.finish.resolve();await old.swap;
    const busy=ui.switching;
    next.finish.resolve();await next.swap;
    const sharing=ui.display===next.fresh.getVideoTracks()[0]&&!camera.enabled;
    ui.cleanup();
    return {stopped,busy,sharing,closed:!next.fresh.active};
  });
  assert.deepEqual(state,{stopped:true,busy:true,sharing:true,closed:true});
});

test('going online resumes an overdue publisher reset even before ICE reports failure',async t=>{
  const page=await groupVideo(t);
  const result=await page.evaluate(async()=>{
    const ui=window.groupCall;
    let online=false,resets=0;
    Object.defineProperty(navigator,'onLine',{get:()=>online});
    const camera=ui.local.getVideoTracks()[0];
    camera.enabled=false;
    ui.pub={connectionState:'disconnected',close(){}};
    ui.lastBeat=Date.now();
    ui.op=async name=>{if(name==='reset-publisher')resets++};
    ui.publish=async()=>{ui.pub={connectionState:'connected',close(){}}};
    ui.refresh=async()=>{};
    // The six-second disconnect grace period elapsed while the network was down.
    await ui.recover();
    const waiting=ui.publisherIssue;
    online=true;
    window.dispatchEvent(new Event('online'));
    await new Promise(resolve=>setTimeout(resolve,0));
    const state={waiting,resets,issue:ui.publisherIssue,muted:!camera.enabled};
    ui.cleanup();
    return state;
  });
  assert.deepEqual(result,{waiting:'等待网络恢复',resets:1,issue:'',muted:true});
});

test('online resumes a failed ready request even when the old transport is connected',async t=>{
  const page=await groupVideo(t);
  const resets=await page.evaluate(async()=>{
    const ui=window.groupCall;
    let count=0;
    ui.lastBeat=Date.now();
    ui.op=async name=>{if(name==='reset-publisher')count++};
    ui.publish=async()=>{
      ui.pub={connectionState:'connected',close(){}};
      if(count===1)throw Object.assign(Error('ready'),{status:503});
    };
    ui.refresh=async()=>{};
    await ui.recover();
    window.dispatchEvent(new Event('online'));
    await new Promise(resolve=>setTimeout(resolve,0));
    ui.cleanup();
    return count;
  });
  assert.equal(resets,2);
});

test('voice calls pair native playback with stable identities and keep a scrollable list in landscape',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(async()=>{
    const {CallUI}=await import('/call.js');
    const ui=window.voice=new CallUI({self:()=>({id:'me'}),room:()=> 'lobby',notice:()=>{}});
    clearInterval(ui.poll);
    const ctx=window.voiceContext=new AudioContext();
    const stream=()=>ctx.createMediaStreamDestination().stream;
    ui.local=stream();ui.joined=true;ui.sub={close(){}};
    ui.call={kind:'audio',members:Array.from({length:8},(_,i)=>({id:'member0'+i,nickname:'同学'.repeat(16)}))};
    ui.draw();
    for(const member of ui.call.members.slice(1)){
      ui.midMap.set(member.id,member);
      ui.receive(ui.sub,{transceiver:{mid:member.id},track:stream().getAudioTracks()[0]});
    }
  });
  const player=page.locator('#peer-member01 audio');
  assert.match(await player.getAttribute('aria-label'),/#member01$/);
  assert.equal(await page.locator('#peer-member07 small').textContent(),'#member07');
  for(const [width,height] of [[320,640],[375,320],[510,320],[667,320],[1220,800]]){
    await resizeViewport(page,{width,height});
    await page.waitForFunction(()=>{
      const list=document.getElementById('videos');
      return list.clientHeight>=54&&list.scrollWidth<=list.clientWidth&&
        [...list.querySelectorAll('audio')].every(el=>el.controls&&el.clientHeight>=40)&&
        document.getElementById('hangup').getBoundingClientRect().bottom<=innerHeight;
    });
    await page.locator('#peer-member07 audio').scrollIntoViewIfNeeded();
    assert.ok(await page.locator('#peer-member07 audio').evaluate(el=>{
      const box=el.getBoundingClientRect(),list=el.closest('#videos').getBoundingClientRect();
      return box.top>=list.top-1&&box.bottom<=list.bottom+1&&
        document.elementFromPoint(box.x+15,box.y+22)===el;
    }));
  }
  await page.click('#foldCall');
  assert.ok(await player.evaluate(el=>el.srcObject.active&&el.closest('#videos').inert));
  assert.ok(await player.evaluate(el=>{
    const stream=el.srcObject;
    window.voice.cleanup();
    return !stream.active&&!el.srcObject;
  }));
});

test('a remote track ending during another subscription schedules a receiver rebuild',async t=>{
  const page=await groupVideo(t);
  const state=await page.evaluate(async()=>{
    const ui=window.groupCall;
    const original=ui.sub;
    original.connectionState='connected';
    ui.subscribed.set('one',ui.call.members[0].revision);
    const started=Promise.withResolvers(),resume=Promise.withResolvers();
    ui.subscribe=async members=>{
      started.resolve(members.map(m=>m.id));
      await resume.promise;
    };
    const adding=ui.sync();
    const added=await started.promise;
    const track=ui.streams.get('one').getVideoTracks()[0];
    track.stop();
    track.dispatchEvent(new Event('ended'));
    const negotiating=ui.syncing&&ui.sub===original;
    resume.resolve();await adding;
    const scheduled=!!ui.subRetry&&ui.resetSub&&!ui.sub;
    ui.cleanup();
    return {added,negotiating,scheduled};
  });
  assert.deepEqual(state,{added:['two'],negotiating:true,scheduled:true});
});

test('a receiver still disconnected after the grace period retries when negotiation settles',async t=>{
  const page=await groupVideo(t);
  await page.clock.install();
  await page.evaluate(async()=>{
    const ui=window.groupCall;
    ui.closeSubscriber();
    const pc=ui.sub=ui.makePC('sub');
    Object.defineProperty(pc,'connectionState',{value:'disconnected'});
    const gate=Promise.withResolvers();
    ui.subscribe=()=>gate.promise;
    window.settle=gate.resolve;
    window.adding=ui.sync();
    pc.dispatchEvent(new Event('connectionstatechange'));
  });
  await page.clock.fastForward(6100);
  assert.equal(await page.evaluate(async()=>{
    const ui=window.groupCall;
    window.settle();await window.adding;
    const scheduled=!!ui.subRetry&&ui.resetSub&&!ui.sub;
    ui.cleanup();
    return scheduled;
  }),true);
});

test('room history distinguishes pending, failed and confirmed empty snapshots',async t=>{
  let loads=0;
  const release=Promise.withResolvers();
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/history'))return false;
    if(++loads===1){
      await release.promise;
      await route.fulfill({status:503,json:{error:'同步暂时不可用'}});
    }else await route.fulfill({json:{messages:[],next:null}});
    return true;
  });
  await page.locator('#historyStatus[data-phase=loading]').waitFor();
  assert.equal(await page.isVisible('#empty'),false);
  release.resolve();
  await page.locator('#retryHistory').waitFor();
  assert.equal(await page.isVisible('#empty'),false);
  await page.click('#retryHistory');
  await page.locator('#empty').waitFor();
  assert.equal(await page.isVisible('#historyStatus'),false);
  assert.equal(loads,2);
});

test('earlier history keeps a failed cursor for manual retry without losing live messages',async t=>{
  let pages=0;
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/history'))return false;
    const cursor=new URL(route.request().url()).searchParams.get('before');
    if(!cursor)await route.fulfill({json:{messages:[message('latest','刚才')],next:'cursor-1'}});
    else if(++pages===1)await route.fulfill({status:503,json:{error:'暂时不可用'}});
    else await route.fulfill({json:{messages:[{...message('old','之前'),created:1}],next:null}});
    return true;
  });
  await page.click('#older');
  await page.locator('#older[data-phase=error]').waitFor();
  sockets[0].send(JSON.stringify({type:'message',message:message('now','现在')}));
  await page.getByText('现在',{exact:true}).waitFor();
  await page.click('#older');
  await page.getByText('之前').waitFor();
  assert.equal(await page.isVisible('#older'),false);
  assert.equal(await page.locator('#messageList article').count(),3);
  assert.equal(pages,2);
});

test('incoming calls identify namesakes and lock both actions until decline settles',async t=>{
  const owner='abc12345-other',release=Promise.withResolvers();
  const call={id:'incoming',kind:'video',target:'me',owner,invited:true,members:[{id:owner,nickname:'秋天的同学'.repeat(5)}]};
  let declined=false;
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/state'))await route.fulfill({json:{room:{id:'lobby',name:'公共大厅'},call}});
    else if(path.endsWith('/call-decline')){
      await release.promise;declined=true;
      await route.fulfill({json:{}});
    }else if(path.endsWith('/call-state'))await route.fulfill({json:{call:declined?null:call}});
    else return false;
    return true;
  });
  try{
    for(const [width,height] of [[320,640],[560,320],[667,320],[1220,800]]){
      await resizeViewport(page,{width,height});
      assert.ok(await page.locator('#callPanel').evaluate(panel=>{
        const buttons=[...panel.querySelectorAll('#acceptCall,#declineCall')];
        return panel.scrollWidth<=panel.clientWidth&&buttons.every(b=>{
          const r=b.getBoundingClientRect();
          return r.width>=92&&r.height>=44&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
        })
      }));
    }
    assert.match(await page.textContent('#callState'),/#abc12345.*视频/);
    assert.equal(await page.isVisible('#callTime'),false);
    await page.click('#declineCall');
    assert.ok(await page.isDisabled('#acceptCall')&&await page.isDisabled('#declineCall'));
  }finally{release.resolve()}
  await page.locator('#callPanel').waitFor({state:'hidden'});
  assert.equal(requests.filter(p=>p.endsWith('/call-decline')).length,1);
  assert.equal(requests.some(p=>p.endsWith('/call-join')),false);
});

test('a late decline cannot dismiss a replacement invitation or disable its actions',async t=>{
  const {page}=await fixture(t);
  const result=await page.evaluate(async()=>{
    const {CallUI}=await import('/call.js');
    const gate=Promise.withResolvers();
    const ui=new CallUI({self:()=>({id:'me'}),room:()=>'lobby',post:()=>gate.promise});
    clearInterval(ui.poll);
    const invite={id:'first',kind:'video',owner:'alpha',target:'me',invited:true,members:[]};
    await ui.refresh({call:invite});
    const pending=ui.decline();
    await ui.refresh({call:{...invite,id:'second',kind:'audio',owner:'bravo'}});
    gate.resolve({});await pending;
    return [ui.call?.id,document.querySelector('#callState').textContent,document.querySelector('#acceptCall').disabled];
  });
  assert.deepEqual(result,['second','#bravo · 邀请你语音通话',false]);
});

test('a deletion closes the enlarged attachment and clears its source',async t=>{
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/history'))await route.fulfill({json:{messages:[{...message('photo',null),kind:'image',filename:'朋友的照片.png'}]}});
    else if(path.includes('/download/'))await route.fulfill({json:{url:'/emoji-ref/000.png'}});
    else return false;
    return true;
  });
  await page.click('img.media-image');
  await page.waitForFunction(()=>document.querySelector('#fullImage').naturalWidth>0);
  sockets[0].send(JSON.stringify({type:'deleted',id:'photo'}));
  await page.getByText('消息已删除').waitFor();
  await page.locator('#lightbox').waitFor({state:'hidden',timeout:1500});
  await page.waitForFunction(()=>!document.querySelector('#fullImage'));
});

test('the enlarged preview can be dismissed during loading and retried with a fresh ticket',async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  let tickets=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/history'))await route.fulfill({json:{messages:[{...message('photo',null),kind:'image',filename:'旅途'.repeat(32)+'.png'}]}});
    else if(path.includes('/download/')){
      const n=++tickets;
      if(n===2){started.resolve();await gate.promise}
      await route.fulfill({json:{url:n===3?'/broken.png':'/emoji-ref/000.png'}});
    }else return false;
    return true;
  });
  await page.route('**/broken.png',route=>route.fulfill({contentType:'image/png',body:'bad image'}));
  try{
    await page.click('img.media-image');
    await page.locator('#lightbox[data-phase=loading]').waitFor();
    await started.promise;
    await page.keyboard.press('Escape');
    await page.locator('#lightbox').waitFor({state:'hidden'});
    await page.click('img.media-image');
    await page.locator('#retryMedia').waitFor();
  }finally{gate.resolve()}
  await page.click('#retryMedia');
  await page.locator('#lightbox[data-phase=ready]').waitFor();
  assert.equal(tickets,4);
  assert.ok(await page.locator('#lightbox').evaluate(dialog=>{
    const image=dialog.querySelector('img').getBoundingClientRect();
    const close=dialog.querySelector('button').getBoundingClientRect();
    return dialog.scrollWidth<=dialog.clientWidth&&image.top>=close.bottom&&image.bottom<=innerHeight
  }));
});

test('a lost upload confirmation retries only the receipt and a live echo clears the error',async t=>{
  let puts=0,confirms=0,uploadId=0,clientId;
  const saved=()=>({...message('saved-'+uploadId,null),kind:'file',mime:'text/plain',filename:'notes.txt',size:5,
    authorId:'me',mine:true,client_id:clientId});
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/upload')){
      clientId=route.request().postDataJSON().clientId;
      await route.fulfill({json:{id:String(++uploadId),url:'/api/store',mime:'text/plain'}});
    }else if(path==='/api/store'){
      puts++;
      await route.fulfill({json:{}});
    }else if(path.includes('/confirm-upload/')){
      if(++confirms===2)await route.fulfill({json:{message:saved()}});
      else await route.fulfill({status:503,json:{error:'暂时无法确认'}});
    }else return false;
    return true;
  });
  const send=()=>page.setInputFiles('#file',{name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('hello')});
  await send();
  await page.locator('#retryUpload').waitFor();
  await page.click('#retryUpload');
  await page.locator('[data-id="saved-1"]').waitFor();
  assert.deepEqual([uploadId,puts,confirms],[1,1,2]);

  await send();
  await page.locator('#retryUpload').waitFor();
  sockets[0].send(JSON.stringify({type:'message',message:saved()}));
  await page.locator('[data-id="saved-2"]').waitFor();
  assert.equal(await page.isVisible('#uploadStatus'),false);
  assert.deepEqual([uploadId,puts,confirms],[2,2,3]);
});

test('a rejected upload URL is refreshed on retry with the same message identity',async t=>{
  const ids=[],puts=[];
  const {page}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/upload')){
      ids.push(route.request().postDataJSON().clientId);
      await route.fulfill({json:{id:'file',url:'/api/put-'+ids.length,mime:'text/plain'}});
    }else if(path.startsWith('/api/put-')){
      puts.push(path);
      await route.fulfill({status:puts.length===1?403:200,json:{}});
    }else if(path.endsWith('/confirm-upload/file')){
      await route.fulfill({json:{message:message('done','文件已确认')}});
    }else return false;
    return true;
  });
  await page.setInputFiles('#file',{name:'hello.txt',mimeType:'text/plain',buffer:Buffer.from('hello')});
  await page.click('#retryUpload');
  await page.locator('[data-id=done]').waitFor();
  assert.deepEqual(puts,['/api/put-1','/api/put-2']);
  assert.equal(ids[0],ids[1]);
});

test('missing staged bytes require a second PUT and an expired upload prompts re-selection',async t=>{
  let puts=0,confirms=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/upload'))await route.fulfill({json:{id:'file',url:'/api/put',mime:'text/plain'}});
    else if(path==='/api/put'){
      puts++;
      await route.fulfill({json:{}});
    }else if(path.endsWith('/confirm-upload/file')){
      await route.fulfill({status:++confirms===1?409:410,json:{error:'上传尚未完成'}});
    }else return false;
    return true;
  });
  await page.setInputFiles('#file',{name:'hello.txt',mimeType:'text/plain',buffer:Buffer.from('hello')});
  await page.click('#retryUpload');
  await page.getByText('上传已过期，请重新选择文件').waitFor();
  assert.deepEqual([puts,confirms],[2,2]);
  assert.equal(await page.isVisible('#retryUpload'),false);
  await page.click('#cancelUpload');
  assert.equal(await page.isVisible('#uploadStatus'),false);
});

test('a timed-out call log offers inline retry and preserves the selected filter',async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  let attempts=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path!=='/api/calls')return false;
    if(++attempts===1){started.resolve();await gate.promise}
    await route.fulfill({json:{calls:['audio','video'].map(kind=>({
      roomId:'lobby',name:'通话'+kind,kind,joined:100,leftAt:3000
    }))}});
    return true;
  });
  await page.clock.install();
  try{
    await page.click('#menuToggle');await page.click('#callsTab');await started.promise;
    await page.locator('#callRows [data-phase=loading]').waitFor();
    await page.click('.call-filters [data-kind=video]');
    await page.clock.fastForward(15001);
    await page.getByText('读取超时').waitFor();
    assert.ok(await page.isEnabled('#refreshCalls'));
    await page.click('#callRows button');
    await page.getByText('通话video').waitFor();
    assert.deepEqual(await page.locator('#callRows strong').allTextContents(),['通话video']);
    assert.equal(attempts,2);
  }finally{gate.resolve()}
});

test('stopping screen share during publisher recovery retries a failed camera restore',async t=>{
  const page=await groupVideo(t);
  const result=await page.evaluate(async()=>{
    const ui=window.groupCall;
    const camera=ui.local.getVideoTracks()[0];
    const audio=new AudioContext();
    const mic=audio.createMediaStreamDestination().stream.getAudioTracks()[0];
    ui.local.addTrack(mic);
    camera.enabled=mic.enabled=false;
    ui.cameraWasOn=false;
    const display=ui.display=document.createElement('canvas').captureStream().getVideoTracks()[0];
    const started=Promise.withResolvers(),ready=Promise.withResolvers();
    ui.notice=()=>{};
    ui.op=ui.refresh=async()=>{};
    let publishes=0;
    ui.publish=async()=>{
      publishes++;
      const sender={track:ui.display||camera,replaceTrack:async()=>{throw Error('restore failed')}};
      ui.pub={connectionState:'connected',getSenders:()=>[sender],close(){}};
      started.resolve();
      await ready.promise;
    };
    ui.lastBeat=Date.now();
    const recovering=ui.recover();
    await started.promise;
    await ui.toggleDisplay();
    ready.resolve();
    await recovering;
    const retry=!!ui.pubRetry&&!ui.pub;
    window.dispatchEvent(new Event('online'));
    await new Promise(resolve=>setTimeout(resolve,0));
    const state={retry,publishes,ended:display.readyState==='ended',muted:!camera.enabled&&!mic.enabled,
      restored:ui.pub?.getSenders()[0].track===camera};
    ui.cleanup();
    await audio.close();
    return state;
  });
  assert.deepEqual(result,{retry:true,publishes:2,ended:true,muted:true,restored:true});
});

test('an overdue publisher disconnect during ready is retried without discarding the shared track',async t=>{
  const page=await groupVideo(t);
  await page.clock.install();
  await page.evaluate(async()=>{
    const ui=window.groupCall;
    ui.display=document.createElement('canvas').captureStream().getVideoTracks()[0];
    ui.local.getVideoTracks()[0].enabled=false;
    const started=Promise.withResolvers(),ready=Promise.withResolvers();
    ui.op=ui.refresh=async()=>{};
    ui.publish=async()=>{
      const pc=ui.pub=ui.makePC('pub');
      Object.defineProperty(pc,'connectionState',{value:'disconnected'});
      pc.dispatchEvent(new Event('connectionstatechange'));
      started.resolve();
      await ready.promise;
    };
    window.finishReady=ready.resolve;
    window.resetting=ui.recover();
    await started.promise;
  });
  await page.clock.fastForward(6100);
  assert.equal(await page.evaluate(async()=>{
    const ui=window.groupCall;
    window.finishReady();await window.resetting;
    const retry=!!ui.pubRetry&&!ui.pub&&ui.display.readyState==='live';
    ui.cleanup();
    return retry;
  }),true);
});

test('screen sharing keeps stop, hangup and receiver retry distinct when folded or alone',async t=>{
  const page=await groupVideo(t);
  await page.evaluate(()=>{
    const ui=window.groupCall;
    ui.closeSubscriber();
    ui.display=document.createElement('canvas').captureStream().getVideoTracks()[0];
    ui.receiverIssue='暂时无法接收对方的媒体';
    ui.manualRetry=true;
    ui.draw();
  });
  assert.match(await page.textContent('#callInfo'),/正在共享屏幕/);
  assert.ok(await page.isVisible('#callShare .share-stop'));
  assert.equal(await page.isVisible('#callShare .share-start'),false);
  for(const [width,height] of [[320,640],[390,844],[568,320],[724,350],[1220,800]]){
    await resizeViewport(page,{width,height});
    for(const folded of [false,true]){
      await page.evaluate(f=>groupCall.fold(f),folded);
      if(!folded)assert.equal(await page.isVisible('#videos'),false);
      assert.ok(await page.locator('#callPanel').evaluate(panel=>{
        const buttons=['#callRetry','#foldCall','#callShare','#hangup'].map(s=>panel.querySelector(s));
        return panel.scrollWidth<=panel.clientWidth&&buttons.every(button=>{
          const r=button.getBoundingClientRect();
          return r.width>=42&&r.height>=42&&button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
        })
      }),JSON.stringify({width,folded}));
      assert.ok(await page.getByRole('button',{name:'重新接收'}).isVisible());
    }
  }
  await page.click('#callShare');
  assert.equal(await page.locator('#callShare').getAttribute('aria-pressed'),'false');
  assert.ok(await page.isVisible('#callRetry svg'));
  assert.match(await page.textContent('#callInfo'),/多人视频/);
});

test('group video waits for a picture when audio arrives first and preserves the focused player',async t=>{
  const page=await groupVideo(t);
  await page.evaluate(()=>{
    const ui=window.groupCall;
    const member={id:'late',nickname:'星河',tracks:[{kind:'audio'},{kind:'video'}]};
    ui.midMap.set('late',member);
    const audio=window.lateAudio=new AudioContext();
    ui.receive(ui.sub,{transceiver:{mid:'late'},track:audio.createMediaStreamDestination().stream.getAudioTracks()[0]});
    window.latePlayer=document.querySelector('#peer-late video');
  });
  const tile=page.locator('#peer-late');
  await tile.locator('.focus-video').click();
  await tile.getByText('等待画面').waitFor();
  assert.equal(await tile.locator('.person-avatar').textContent(),'星');
  assert.ok(await tile.evaluate(el=>{
    const waiting=el.querySelector('.video-wait').getBoundingClientRect();
    return waiting.height>70&&waiting.bottom<=el.querySelector('button').getBoundingClientRect().top;
  }));
  await page.evaluate(()=>{
    const ui=window.groupCall;
    const canvas=window.lateCanvas=document.createElement('canvas');
    const track=canvas.captureStream(10).getVideoTracks()[0];
    ui.receive(ui.sub,{transceiver:{mid:'late'},track});
    canvas.getContext('2d').fillRect(0,0,100,100);
    track.requestFrame();
  });
  await tile.locator('.video-wait').waitFor({state:'hidden'});
  assert.ok(await tile.evaluate(el=>el.classList.contains('focused')&&el.querySelector('video')===latePlayer&&
    latePlayer.videoWidth>0&&latePlayer.srcObject.getAudioTracks().length===1));
  await page.evaluate(async()=>{groupCall.cleanup();await lateAudio.close()});
});

test('blocked autoplay reveals the native controls even without a first picture',async t=>{
  const page=await groupVideo(t);
  await page.evaluate(async()=>{
    const ui=window.groupCall;
    ui.notice=text=>{window.autoplayMessage=text};
    ui.fold(true);
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=()=>Promise.reject(new DOMException('blocked','NotAllowedError'));
    try{await setPeers(['blocked'])}
    finally{HTMLMediaElement.prototype.play=play}
  });
  await page.waitForFunction(()=>window.autoplayMessage);
  assert.ok(await page.isVisible('#peer-blocked video[controls]'));
  assert.equal(await page.locator('#peer-blocked .video-wait').count(),0);
  assert.equal(await page.getAttribute('#foldCall','aria-expanded'),'true');
});

test('live deletions remove search snippets even outside loaded history or during a query',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/search'))return false;
    ready.resolve();await release.promise;
    const results=['old','lobby','older','last'].map(id=>({...message(id,null),snippet:'片段-'+id}));
    await route.fulfill({json:{results}});return true
  });
  await page.setViewportSize({width:1100,height:760});
  await page.getByText('历史-lobby').waitFor();
  await page.click('#chatSearch');await page.fill('#searchInput','片段');await page.click('#searchSubmit');
  await ready.promise;
  const remove=id=>sockets[0].send(JSON.stringify({type:'deleted',id}));
  remove('old');remove('lobby');
  await page.getByText('消息已删除').waitFor({state:'attached'});
  release.resolve();
  const rows=page.locator('.search-result');
  await rows.first().waitFor();
  assert.deepEqual(await rows.locator('bdi').allTextContents(),['片段-older','片段-last']);
  await rows.first().focus();
  remove('older');
  await page.locator('#searchSummary').getByText(/找到 1 条/).waitFor();
  assert.ok(await rows.first().evaluate(el=>el===document.activeElement));
  remove('last');
  await page.locator('#searchEmpty').waitFor();
  assert.equal(await rows.count(),0);
  assert.equal(await page.inputValue('#searchInput'),'片段');
  assert.ok(await page.locator('#searchInput').evaluate(el=>el===document.activeElement));
});

test('contact requests keep identities readable and lock conflicting actions while pending',async t=>{
  const release=Promise.withResolvers();
  const link={nickname:'👩‍💻星河边的同学'.repeat(3),status:'received',tag:'2468abcd',id:'peer'};
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(!path.startsWith('/api/contacts/'))return false;
    if(path.endsWith('/decline'))await release.promise;
    await route.fulfill({json:{code:'QLD1.test',links:path.endsWith('/open')?[link]:[]}});return true
  });
  await page.click('#menuToggle');await page.click('#contactsTab');
  const row=page.locator('.contact-row');
  await row.waitFor();
  assert.equal(await row.locator('.tile-avatar').textContent(),'👩‍💻');
  assert.equal(await row.locator('small').textContent(),'#2468abcd');
  assert.ok(await row.evaluate(el=>{
    const label=el.querySelector('.recent-label').getBoundingClientRect();
    const actions=el.querySelector('.contact-actions').getBoundingClientRect();
    return label.width>150&&actions.top>=label.bottom&&actions.height>=40&&el.scrollWidth<=el.clientWidth;
  }));
  await page.click('.decline');
  for(const selector of ['.accept','.decline','#refreshContacts','#contactForm button']){
    assert.ok(await page.isDisabled(selector));
  }
  await page.fill('#contactSearch','星河');
  assert.ok(await page.isDisabled('.accept'));
  release.resolve();
  await page.getByText('已拒绝申请').waitFor();
  assert.equal(await page.inputValue('#contactSearch'),'星河');
  assert.ok(await page.isEnabled('#refreshContacts'));
  assert.deepEqual(requests.filter(p=>p.startsWith('/api/contacts/')),['/api/contacts/open','/api/contacts/decline']);
});

test('a stalled contact action unlocks refresh without automatically submitting twice',async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  let attempts=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.startsWith('/api/contacts/'))return false;
    if(path.endsWith('/cancel')){attempts++;started.resolve();await gate.promise}
    await route.fulfill({json:{code:'QLD1.test',links:attempts?[]:[{id:'one',tag:'123',nickname:'林舟',status:'sent'}]}});
    return true
  });
  await page.clock.install();
  try{
    await page.click('#menuToggle');await page.click('#contactsTab');
    await page.click('.contact-action.cancel');await started.promise;
    await page.clock.fastForward(15001);
    await page.getByText('处理超时，请刷新确认结果').waitFor();
    await page.click('#refreshContacts');
    await page.getByText('还没有好友').waitFor();
    assert.equal(attempts,1);
  }finally{gate.resolve()}
});

test('video captions keep namesake IDs visible beside focus controls on narrow and wide tiles',async t=>{
  const page=await groupVideo(t);
  const name='望山的同学'.repeat(6);
  await page.evaluate(name=>{
    const ui=window.groupCall;
    ui.closeSubscriber();ui.sub={close(){}};
    for(const id of ['88888888-a','12345678-b']){
      ui.midMap.set(id,{id,nickname:name,tracks:[{kind:'video'}]});
      const track=document.createElement('canvas').captureStream(1).getVideoTracks()[0];
      ui.receive(ui.sub,{transceiver:{mid:id},track});
    }
  },name);
  const codes=page.locator('#videos figcaption small');
  assert.deepEqual(await codes.allTextContents(),['#88888888','#12345678']);
  for(const viewport of [{width:320,height:640},{width:724,height:350},{width:1220,height:800}]){
    await resizeViewport(page,viewport);
    assert.ok(await codes.evaluateAll(items=>items.every(el=>{
      const box=el.getBoundingClientRect(),cap=el.parentElement,figure=cap.parentElement;
      const bounds=cap.getBoundingClientRect(),button=figure.querySelector('button').getBoundingClientRect();
      return box.width>50&&box.left>=bounds.left&&box.right<=bounds.right&&box.right<=button.left&&
        box.top>=figure.querySelector('video').getBoundingClientRect().bottom&&box.bottom<=bounds.bottom;
    })),JSON.stringify(viewport));
  }
  const pin=page.locator('#peer-88888888-a .focus-video');
  await pin.click();
  assert.equal(await pin.getAttribute('aria-label'),'还原 '+name+' · #88888888');
});

async function beginRecording(page){
  await page.evaluate(()=>{
    window.MediaRecorder=class extends MediaRecorder{
      constructor(...args){
        super(...args);
        this.addEventListener('dataavailable',e=>{if(e.data.size)window.hasAudio=true})
      }
    };
    const audio=window.testAudio=new AudioContext();
    const output=audio.createMediaStreamDestination(),tone=audio.createOscillator();
    tone.connect(output);tone.start();
    navigator.mediaDevices.getUserMedia=async()=>output.stream;
  });
  await page.click('#record');
  await page.locator('#stopRecord').waitFor();
}

test('an unresolved attachment cannot discard an unsent voice preview',async t=>{
  const uploads=[];
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/upload'))return false;
    uploads.push(route.request().postDataJSON());
    await route.fulfill({status:503,json:{error:'稍后重试'}});return true
  });
  await beginRecording(page);
  await page.setInputFiles('#file',{name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('hello')});
  await page.locator('#retryUpload').waitFor();
  await page.waitForFunction(()=>window.hasAudio);
  await page.click('#stopRecord');
  const audio=page.locator('#recordPreview');
  await audio.waitFor();
  const src=await audio.getAttribute('src');
  const bytes=await audio.evaluate(async el=>(await (await fetch(el.src)).blob()).size);
  assert.ok(bytes>0);
  await page.locator('#sendRecord').evaluate(button=>button.click());
  assert.equal(await audio.getAttribute('src'),src);
  assert.ok(await page.isDisabled('#sendRecord'));
  assert.equal(await page.textContent('#recordLabel'),'请先处理附件');
  assert.equal(uploads.length,1);
  await page.click('#cancelUpload');
  assert.ok(await page.isEnabled('#sendRecord'));
  assert.equal(await audio.getAttribute('src'),src);
  assert.equal(await page.textContent('#recordLabel'),'试听语音');
  await audio.evaluate(el=>el.play());
  await page.click('#sendRecord');
  await page.locator('#retryUpload').waitFor();
  assert.equal(await page.isVisible('#recorder'),false);
  assert.ok(await audio.evaluate(el=>el.paused&&!el.src));
  assert.equal(uploads.length,2);
  assert.equal(uploads[1].kind,'audio');
  assert.equal(uploads[1].size,bytes);
  await page.evaluate(()=>testAudio.close());
});

test('room authorization loss cancels pending call permission and clears private history before re-entry',async t=>{
  let expired=false;
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/call-start'))await route.fulfill({json:{call:mediaCall('video')}});
    else if(path.endsWith('/1234567890/history')){
      if(expired)await route.fulfill({status:403,json:{error:'访问已过期'}});
      else await route.fulfill({json:{messages:[message('private','群内内容')],next:'past'}});
    }else return false;
    return true
  });
  await page.click('#moreToggle');await page.click('#joinRoomMore');
  await page.fill('#joinRoomCode','1234567890');await page.fill('#joinRoomPassword','secret');
  await page.click('#joinRoomForm button[type=submit]');
  await page.getByText('群内内容').waitFor();
  await page.fill('#messageText','保留草稿');
  await startPendingVideoCall(page);
  expired=true;
  await page.click('#older');
  await page.locator('#private[open]').waitFor();
  assert.equal(await page.isVisible('#callPanel'),false);
  assert.equal(await page.locator('#messageList').textContent(),'');
  assert.match(await page.textContent('#privateHint'),/1234567890/);
  await page.evaluate(()=>window.grant());
  await page.waitForFunction(()=>window.track.readyState==='ended');
  assert.ok(!requests.some(p=>p.endsWith('/call-join')));
  expired=false;
  await page.fill('#password','secret');await page.click('#privateForm button[type=submit]');
  await page.getByText('群内内容').waitFor();
  assert.equal(await page.inputValue('#messageText'),'保留草稿');
});

test('a missing direct room releases a pending microphone and closes its search results',async t=>{
  let removed=false;
  const {page}=await fixture(t,async(path,route)=>{
    if(path==='/api/contacts/open'){
      const links=[{id:'peer',tag:'abcd1234',nickname:'同学',status:'friend',roomId:'dm-private'}];
      await route.fulfill({json:{code:'QLD1.test',links}});
    }else if(path==='/api/r/dm-private/state'){
      if(removed)await route.fulfill({status:404,json:{error:'私聊已失效'}});
      else await route.fulfill({json:{room:{id:'dm-private',name:'同学',kind:'private',direct:true},call:null}});
    }else if(path.endsWith('/search')){
      await route.fulfill({json:{results:[{...message('old',null),snippet:'私聊片段'}]}});
    }else return false;
    return true
  });
  await page.setViewportSize({width:1100,height:760});
  await page.click('#contactsTab');await page.click('button.contact-row');
  await page.getByText('历史-dm-private').waitFor();
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{
      window.grant=()=>resolve({getTracks:()=>[{stop(){window.stopped=true}}]})
    })
  });
  await page.click('#record');await page.click('#chatSearch');
  await page.fill('#searchInput','私聊');await page.click('#searchSubmit');
  await page.locator('.search-result').waitFor();
  removed=true;
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('online'))
  });
  await page.getByText('无法打开私聊').waitFor();
  assert.equal(await page.isVisible('#searchDialog'),false);
  assert.equal(await page.textContent('#searchResults'),'');
  await page.evaluate(()=>window.grant());
  await page.waitForFunction(()=>window.stopped);
  assert.equal(await page.isVisible('#recorder'),false);
});

test('keeping a voice draft after group access expires returns to the password prompt',async t=>{
  let expired=false;
  const {page}=await fixture(t,async(path,route)=>{
    if(path!=='/api/r/1234567890/state'||!expired)return false;
    await route.fulfill({status:403,json:{error:'访问已过期'}});return true
  });
  await joinPrivate(page);
  await beginRecording(page);
  await page.waitForFunction(()=>window.hasAudio);
  expired=true;
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('offline'));window.dispatchEvent(new Event('online'))
  });
  await page.locator('#private[open]').waitFor();
  await page.locator('#recordPreview').waitFor();
  await page.click('#privateCancel');
  await page.click('#leaveConversation [value=stay]');
  await page.locator('#private[open]').waitFor();
  assert.equal(await page.textContent('#messageList'),'');
  expired=false;
  await page.fill('#password','password');await page.click('#privateForm button[type=submit]');
  await page.getByText('历史-1234567890').waitFor();
  assert.ok(await page.isEnabled('#sendRecord'));
  await page.click('#cancelRecord');await page.evaluate(()=>testAudio.close());
});

test('forwarding among multiple conversations requires a choice and explains public visibility',async t=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers(),sends=[];
  const {page}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/2222222222/history')){
      await route.fulfill({json:{messages:[message('long','集合时间改到周六早上九点。'.repeat(50))],next:null}});
      return true
    }
    if(!path.endsWith('/send'))return false;
    sends.push(path);started.resolve();await gate.promise;
    await route.fulfill({json:{}});return true
  });
  await page.getByText('历史-lobby').waitFor();
  await joinPrivate(page);
  await page.click('#moreToggle');await page.click('#joinRoomMore');
  await page.fill('#joinRoomCode','2222222222');await page.fill('#joinRoomPassword','password');
  await page.click('#joinRoomForm button[type=submit]');
  await page.locator('[data-id="long"]').waitFor();
  await page.locator('.bubble').click({button:'right'});await page.click('#forwardMessage');
  assert.equal(await page.inputValue('#forwardRoom'),'');
  assert.ok(await page.isDisabled('#confirmForward'));
  await page.selectOption('#forwardRoom','1234567890');
  assert.match(await page.textContent('#forwardHint'),/房号 1234567890/);
  await page.selectOption('#forwardRoom','lobby');
  assert.match(await page.textContent('#forwardHint'),/所有访客可见/);
  assert.equal(await page.textContent('#confirmForward'),'公开转发');
  for(const viewport of [{width:320,height:640},{width:724,height:350},{width:1220,height:800}]){
    await resizeViewport(page,viewport);
    assert.ok(await page.locator('#forwardDialog').evaluate(dialog=>{
      const preview=dialog.querySelector('#forwardPreview');
      return preview.scrollHeight>preview.clientHeight&&dialog.scrollHeight<=dialog.clientHeight&&
        dialog.scrollWidth<=dialog.clientWidth&&dialog.querySelector('#confirmForward').getBoundingClientRect().bottom<=innerHeight
    }),JSON.stringify(viewport));
  }
  assert.deepEqual(sends,[]);
  try{
    await page.click('#confirmForward');await started.promise;
    assert.ok(await page.isDisabled('#forwardRoom'));
    assert.ok(await page.isDisabled('#confirmForward'));
    assert.equal(await page.textContent('#forwardError'),'');
    assert.deepEqual(sends,['/api/r/lobby/send']);
  }finally{gate.resolve()}
  await page.locator('#forwardDialog').waitFor({state:'hidden'});
});

test('delete confirmation locks a pending message, offers inline retry and follows a live deletion',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  let attempts=0;
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/history')){
      await route.fulfill({json:{messages:[{...message('mine','> 阿宁：旧内容\n\n要删除的回复'),mine:true}]}});
    }else if(path.endsWith('/delete/mine')){
      if(++attempts===1){
        ready.resolve();await release.promise;
        await route.fulfill({status:503,json:{error:'服务暂不可用'}});
      }else await route.fulfill({json:{}});
    }else return false;
    return true
  });
  const open=async()=>{
    await page.locator('.mine .bubble').click({button:'right'});
    await page.click('#deleteMessage');
  };
  await open();
  const confirm=page.locator('#confirmDelete');
  await confirm.click();await ready.promise;
  assert.ok(await confirm.isDisabled());
  await page.keyboard.press('Escape');await open();
  assert.ok(await confirm.isDisabled());
  assert.equal(await page.textContent('#deletePreview'),'要删除的回复');
  release.resolve();
  await page.locator('#deleteError').getByText('服务暂不可用').waitFor();
  assert.ok(await confirm.isEnabled());
  await confirm.click();
  await page.getByText('消息已删除').waitFor();
  assert.equal(attempts,2);
  sockets[0].send(JSON.stringify({type:'message',message:{...message('file',null),mine:true,kind:'file',filename:'会议记录.pdf',size:999}}));
  await page.getByText('会议记录.pdf').waitFor();
  await page.locator('[data-id=file] .bubble').click({button:'right'});
  await page.click('#deleteMessage');
  assert.match(await page.textContent('#deletePreview'),/会议记录.pdf/);
  sockets[0].send(JSON.stringify({type:'deleted',id:'file'}));
  await page.locator('#deleteDialog').waitFor({state:'hidden'});
  await page.waitForFunction(()=>!document.getElementById('deletePreview').textContent);
  assert.equal(attempts,2)
});

test('search keeps the keyword editable and namesake IDs readable beside long dates',async t=>{
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/search'))return false;
    const results=Array.from({length:9},(_,i)=>({
      ...message('r'+i,null),snippet:'确认项目资料',nickname:'重名的同事'.repeat(5),
      authorId:'1234567'+i+'abcdef',created:new Date(2020,10,28,15,38).getTime()
    }));
    await route.fulfill({json:{results}});return true
  });
  await page.click('#moreToggle');await page.click('#searchMenu');
  const input=page.locator('#searchInput');
  assert.ok((await input.boundingBox()).width>=108);
  await input.click();await page.keyboard.type('test');await page.click('#searchSubmit');
  await page.locator('.search-result').first().waitFor();
  for(const viewport of [{width:320,height:640},{width:640,height:320},{width:1280,height:800}]){
    await resizeViewport(page,viewport);
    await page.waitForFunction(()=>{
      const dialog=document.getElementById('searchDialog'),list=document.getElementById('searchResults');
      return dialog.scrollHeight<=dialog.clientHeight+1&&list.scrollHeight>list.clientHeight
    });
    assert.ok(await page.evaluate(()=>{
      const bounds=el=>el.getBoundingClientRect();
      const input=bounds(document.getElementById('searchInput')),submit=bounds(document.getElementById('searchSubmit'));
      const row=document.querySelector('.search-result'),id=row.querySelector('.search-result-id'),stamp=row.querySelector('time');
      return input.width>=108&&input.right<submit.left&&input.top>=submit.top&&input.bottom<=submit.bottom&&
        id.textContent==='#12345670'&&id.scrollWidth<=id.clientWidth&&(bounds(id).right<=bounds(stamp).left||bounds(id).bottom<=bounds(stamp).top)&&
        bounds(stamp).right<=bounds(row).right&&row.scrollWidth<=row.clientWidth
    }))
  }
});

test('landscape dialing keeps the close button in reach and follows the focused peer across presence changes',async t=>{
  const {page,sockets,requests}=await fixture(t);
  const members=Array.from({length:14},(_,i)=>({id:'1234567'+i,nickname:'同名成员'.repeat(6)}));
  const presence=members=>sockets[0].send(JSON.stringify({type:'presence',members,count:members.length,livePeers:[]}));
  await resizeViewport(page,{width:640,height:320});
  presence(members);
  await page.click('#videoCall');
  const list=page.locator('#dialPeople'),cancel=page.locator('#cancelDial');
  await list.locator('button').last().waitFor();
  assert.equal(await page.textContent('#dialCount'),'可呼叫 14 人');
  assert.equal(await page.textContent('#dialRoom'),'公共大厅');
  assert.ok(await cancel.evaluate(el=>el===document.activeElement&&el.getBoundingClientRect().bottom<=innerHeight));
  assert.ok(await list.evaluate(el=>el.clientHeight>=100&&el.scrollHeight>el.clientHeight));
  await list.locator('button').nth(7).focus();
  presence(members.slice(2));
  await page.waitForFunction(()=>document.querySelectorAll('#dialPeople button').length===12);
  assert.equal(await page.locator(':focus small').textContent(),'#12345677');
  presence(members.slice(8));
  await page.waitForFunction(()=>document.querySelectorAll('#dialPeople button').length===6);
  assert.ok(await cancel.evaluate(el=>el===document.activeElement));
  presence([]);
  await list.getByText('暂无其他在线成员').waitFor();
  assert.ok(await cancel.evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Enter');
  assert.equal(await page.isVisible('#dialDialog'),false);
  assert.ok(!requests.some(p=>p.endsWith('/call-start')))
});

test('a stalled call join releases the camera and uses a late capability to leave without publishing',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  const call=mediaCall('video');
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/call-start')||path.endsWith('/call-state'))await route.fulfill({json:{call}});
    else if(path.endsWith('/call-join')){
      ready.resolve();await release.promise;
      await route.fulfill({json:{call:{...call,joined:true,cap:'late-cap'},iceServers:[]}})
    }else return false;
    return true
  });
  await page.clock.install();
  await startPendingVideoCall(page);
  // The permission prompt itself is controlled by the user.
  await page.clock.fastForward(20001);
  assert.ok(await page.isVisible('#hangup'));
  await page.evaluate(()=>window.grant());
  await ready.promise;
  try{
    await page.clock.fastForward(20001);
    assert.equal(await page.evaluate(()=>window.track.readyState),'ended');
    await page.getByText(/加入通话超时/).waitFor();
    const leaving=page.waitForRequest(r=>r.url().endsWith('/call-leave'));
    release.resolve();
    assert.equal((await leaving).headers()['x-call-cap'],'late-cap');
    assert.ok(!requests.some(path=>path.endsWith('/call-publish')))
  }finally{release.resolve()}
});

test('a stalled outgoing call unlocks dialing and cancels the late invitation',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  let attempts=0;
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/call-start'))return false;
    if(++attempts>1){
      await route.fulfill({status:503,json:{error:'正在重试拨号'}});return true
    }
    ready.resolve();await release.promise;
    await route.fulfill({json:{call:mediaCall('video')}});return true
  });
  await page.clock.install();
  await page.click('#videoCall');await page.click('#groupDial');
  await ready.promise;
  try{
    await page.clock.fastForward(20001);
    await page.getByText(/发起通话超时/).waitFor();
    await page.click('#audioCall');await page.click('#groupDial');
    await page.getByText('正在重试拨号').waitFor();
    const cancel=page.waitForRequest(r=>r.url().endsWith('/call-cancel'));
    release.resolve();
    assert.equal((await cancel).postDataJSON().callId,'call-1');
    assert.ok(!requests.some(path=>path.endsWith('/call-join')));
    assert.equal(await page.isVisible('#callPanel'),false);
  }finally{release.resolve()}
});

test('an outgoing dial can be cancelled before the server returns its call id',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  const {page,sockets,requests}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/call-start'))return false;
    ready.resolve();await release.promise;
    await route.fulfill({json:{call:{...mediaCall('video'),target:'12345678xyz'}}});return true
  });
  sockets[0].send(JSON.stringify({type:'presence',count:2,livePeers:[],
    members:[{id:'12345678xyz',nickname:'同学'}]}));
  await page.click('#videoCall');await page.click('#dialPeople button');
  await ready.promise;
  try{
    const cancel=page.getByRole('button',{name:'取消',exact:true});
    await page.locator('#callState').getByText('正在发起通话').waitFor();
    assert.match(await page.textContent('#callInfo'),/#12345678/);
    assert.ok(!await page.isVisible('#callTime'));
    await page.click('#videoCall');
    assert.ok(!await page.isVisible('#dialDialog'));
    for(const viewport of [{width:320,height:640},{width:640,height:320},{width:1280,height:800}]){
      await resizeViewport(page,viewport);
      const box=await cancel.boundingBox();
      assert.ok(box.height>=44&&box.x+box.width<=viewport.width&&box.y+box.height<=viewport.height)
    }
    await cancel.click();
    assert.ok(!await page.isVisible('#callPanel'));
    const cancelled=page.waitForRequest(r=>r.url().endsWith('/call-cancel'));
    release.resolve();
    assert.equal((await cancelled).postDataJSON().callId,'call-1');
    assert.ok(!requests.some(path=>path.endsWith('/call-join')))
  }finally{release.resolve()}
});

test('the selected call target keeps its ID visible and clears on departure',async t=>{
  const {page,sockets}=await fixture(t);
  const peers=['12345678abc','87654321abc'].map(id=>({id,nickname:'同名成员'.repeat(6)}));
  const presence=members=>sockets[0].send(JSON.stringify({type:'presence',count:members.length,members,livePeers:[]}));
  presence(peers);
  const select=async()=>{
    await page.click('#count');await page.locator('#members button').last().click();
    await page.locator('#callTarget').waitFor()
  };
  await select();
  assert.equal(await page.textContent('#targetCode'),'#87654321');
  for(const viewport of [{width:320,height:640},{width:640,height:320},{width:1280,height:800}]){
    await resizeViewport(page,viewport);
    assert.ok(await page.locator('#callTarget').evaluate(el=>{
      const rect=id=>el.querySelector(id).getBoundingClientRect();
      return el.scrollWidth<=el.clientWidth&&rect('#targetName').width>=50&&
        rect('#targetName').right<=rect('#targetCode').left&&rect('#targetCode').right<=rect('#clearTarget').left&&
        rect('#clearTarget').width>=44&&rect('#clearTarget').height>=44
    }))
  }
  await page.click('#clearTarget');
  assert.ok(await page.locator('#count').evaluate(el=>el===document.activeElement));
  await select();presence(peers.slice(0,1));
  await page.locator('#callTarget').waitFor({state:'hidden'});
  assert.equal(await page.textContent('#targetCode'),'');
  assert.equal(await page.textContent('#targetName'),'')
});

test('switching rooms explains each discarded activity and keeps the draft when confirmed',async t=>{
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/upload'))return false;
    await route.fulfill({status:503,json:{error:'稍后重试'}});return true
  });
  await joinPrivate(page);
  await beginRecording(page);
  await page.waitForFunction(()=>window.hasAudio);
  await page.click('#stopRecord');
  await page.locator('#recordPreview').waitFor();
  await page.setInputFiles('#file',{name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('hello')});
  await page.locator('#retryUpload').waitFor();
  await page.fill('#messageText','留下文字');
  const leave=async()=>{
    await page.click('#menuToggle');await page.click('#lobby');
    await page.locator('#leaveConversation[open]').waitFor()
  };
  await leave();
  const dialog=page.locator('#leaveConversation');
  assert.deepEqual(await dialog.locator('li span').allTextContents(),['取消附件上传','丢弃未发送的录音']);
  assert.ok(await dialog.locator('[value=stay]').evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.ok(await page.isVisible('#recordPreview'));
  assert.ok(await page.isVisible('#retryUpload'));
  await leave();
  for(const viewport of [{width:320,height:640},{width:1280,height:800},{width:640,height:320}]){
    await resizeViewport(page,viewport);
    assert.ok(await dialog.evaluate(el=>el.scrollHeight<=el.clientHeight+1&&el.scrollWidth<=el.clientWidth&&
      [...el.querySelectorAll('button')].every(b=>b.getBoundingClientRect().bottom<=innerHeight)))
  }
  await dialog.locator('[value=leave]').click();
  await page.getByText('历史-lobby').waitFor();
  assert.ok(!await page.isVisible('#uploadStatus'));
  assert.ok(!await page.locator('#recordPreview').evaluate(el=>el.src));
  await page.click('#menuToggle');await page.click('#recentList button');
  await page.getByText('历史-1234567890').waitFor();
  assert.equal(await page.inputValue('#messageText'),'留下文字');
  await page.evaluate(()=>testAudio.close())
});

test('attachment preparation and stalled PUTs time out but even small progress renews the deadline',async t=>{
  const ids=[],ready=Promise.withResolvers(),release=Promise.withResolvers();
  let puts=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path.endsWith('/upload')){
      ids.push(route.request().postDataJSON().clientId);
      if(ids.length===1){ready.resolve();await release.promise}
      await route.fulfill({json:{id:'file',url:'/api/put',mime:'text/plain'}});
    }else if(path==='/api/put'){
      puts++;await route.fulfill({json:{}})
    }else if(path.endsWith('/confirm-upload/file')){
      await route.fulfill({json:{message:message('sent','已保存附件')}})
    }else return false;
    return true
  });
  await page.clock.install();
  await page.setInputFiles('#file',{name:'notes.txt',mimeType:'text/plain',buffer:Buffer.from('hello')});
  await ready.promise;
  try{
    await page.clock.fastForward(30001);
    await page.getByText('准备上传超时，请重试').waitFor();
  }finally{release.resolve()}
  // Simulate a slow connection without actually sending any bytes.
  await page.evaluate(()=>{
    const send=XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send=function(){
      XMLHttpRequest.prototype.send=send;
      window.slowUpload=this
    }
  });
  await page.click('#retryUpload');
  await page.waitForFunction(()=>window.slowUpload);
  await page.clock.fastForward(30000);
  await page.evaluate(()=>slowUpload.upload.dispatchEvent(new ProgressEvent('progress',{lengthComputable:true,loaded:1,total:1000})));
  await page.clock.fastForward(30000);
  assert.ok(!await page.isVisible('#retryUpload'));
  await page.clock.fastForward(15001);
  await page.getByText('上传长时间没有进展，请重试').waitFor();
  await page.click('#retryUpload');
  await page.locator('[data-id=sent]').waitFor();
  assert.deepEqual(ids,[ids[0],ids[0]]);
  assert.equal(puts,1)
});

test('room badges track late sends without rebuilding the focused row or exposing draft text',async t=>{
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/send'))return false;
    if(path.includes('/lobby/')){
      await route.fulfill({status:400,json:{error:'请修改内容'}})
    }else{
      started.resolve();await release.promise;
      await route.fulfill({json:{message:{...message('ok','确认收到'),mine:true}}})
    }
    return true
  });
  await page.getByText('历史-lobby').waitFor();
  await page.fill('#messageText','待修改');await page.click('#send');
  await page.getByText('请修改内容').waitFor();
  await joinPrivate(page);
  await page.fill('#messageText','确认收到');await page.click('#send');
  await started.promise;
  const recent=page.locator('#recentList button');
  try{
    await page.fill('#messageText','私密草稿正文');
    await page.click('#menuToggle');
    assert.equal(await page.textContent('#lobby .room-badge.is-failed'),'1 条失败');
    await page.click('#lobby');await page.getByText('历史-lobby').waitFor();
    await page.click('#menuToggle');await recent.focus();
    assert.equal(await recent.locator('.room-badge').textContent(),'1 条待发')
  }finally{release.resolve()}
  await recent.getByText('草稿',{exact:true}).waitFor();
  assert.ok(await recent.evaluate(el=>el===document.activeElement&&el.scrollWidth<=el.clientWidth));
  assert.ok(!(await recent.textContent()).includes('私密草稿正文'));
  await recent.click();
  await page.getByText('历史-1234567890').waitFor();
  assert.equal(await page.inputValue('#messageText'),'私密草稿正文');
  assert.equal(await page.locator('#recentList .room-badge').count(),0)
});

test('editing a nickname can be cancelled, locks while saving and retries in place after a timeout',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  let saves=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path!=='/api/session/nickname'||route.request().method()!=='POST')return false;
    assert.equal(route.request().postDataJSON().sessionId,'me');
    const nickname=route.request().postDataJSON().nickname;
    if(++saves===1){ready.resolve();await release.promise}
    await route.fulfill({json:{id:'me',nickname}});return true
  });
  const open=async()=>{await page.click('#moreToggle');await page.click('#renameMore')};
  await open();
  await page.fill('#nickname','取消的名字');await page.click('#entryCancel');
  await open();
  assert.equal(await page.inputValue('#nickname'),'我');
  assert.equal(await page.textContent('#entryTitle'),'修改昵称');
  assert.match(await page.textContent('#editCode'),/#me/);
  await page.fill('#nickname','新的名字');
  await page.clock.install();
  await page.click('#saveIdentity');await ready.promise;
  try{
    await page.keyboard.press('Escape');
    assert.ok(await page.isVisible('#entry'));
    assert.ok(await page.isDisabled('#entryCancel'));
    assert.ok(!await page.isEditable('#nickname'));
    await page.clock.fastForward(15001);
    await page.getByText('保存超时，请重试').waitFor();
    assert.ok(await page.isEnabled('#saveIdentity'));
    assert.equal(await page.inputValue('#nickname'),'新的名字');
    await resizeViewport(page,{width:640,height:320});
    assert.ok(await page.locator('#entry').evaluate(dialog=>dialog.scrollHeight<=dialog.clientHeight+1));
    await page.fill('#nickname','最终昵称');await page.click('#saveIdentity');
    await page.locator('#entry').waitFor({state:'hidden'});
  }finally{release.resolve()}
  assert.equal(await page.textContent('#profileName'),'最终昵称');
  assert.equal(saves,2)
});

test('a stalled media subscription releases the receiver for retry without aborting the call',async t=>{
  const page=await groupVideo(t);
  await page.clock.install();
  await page.evaluate(()=>{
    const ui=window.groupCall;
    ui.session=new AbortController();
    ui.post=(op,data,headers,signal)=>{
      if(op!=='call-subscribe')throw Error(op);
      window.receiverRequest=signal;
      return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))
    };
    ui.sync()
  });
  await page.clock.fastForward(35001);
  assert.ok(await page.evaluate(()=>{
    const ui=window.groupCall;
    return receiverRequest.aborted&&!ui.session.signal.aborted&&!ui.syncing&&ui.subRetry&&
      ui.resetSub&&!ui.sub&&ui.joined&&ui.local.active
  }));
  await page.evaluate(()=>{
    const ui=window.groupCall;
    window.reset=0;
    ui.post=async op=>{if(op==='call-reset-subscriber')window.reset++};
    ui.subscribe=async()=>{ui.sub={connectionState:'connected',close(){}}}
  });
  await page.clock.fastForward(1500);
  await page.waitForFunction(()=>window.reset===1&&!groupCall.syncing);
  assert.equal(await page.evaluate(()=>{
    const ui=window.groupCall,restored=!ui.resetSub&&!ui.receiverIssue&&ui.sub?.connectionState==='connected';
    ui.cleanup();return restored
  }),true)
});

test('a timed-out search keeps the query for retry and clears feedback when edited',async t=>{
  const started=Promise.withResolvers(),release=Promise.withResolvers(),queries=[];
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/search'))return false;
    queries.push(new URL(route.request().url()).searchParams.get('q'));
    if(queries.length===1){started.resolve();await release.promise}
    await route.fulfill({json:{results:[]}});return true
  });
  await page.clock.install();
  await resizeViewport(page,{width:640,height:320});
  await page.click('#moreToggle');await page.click('#searchMenu');
  await page.fill('#searchInput','约定地点');await page.click('#searchSubmit');
  await started.promise;
  try{
    assert.ok(await page.isDisabled('#searchSubmit'));
    await page.clock.fastForward(15001);
    await page.getByText('搜索超时，请重试').waitFor();
    assert.equal(await page.inputValue('#searchInput'),'约定地点');
    await page.locator('#searchDialog').getByRole('button',{name:'重试'}).click();
    await page.locator('#searchEmpty').waitFor();
    assert.deepEqual(queries,['约定地点','约定地点']);
    assert.ok(await page.locator('#searchDialog').evaluate(el=>el.scrollHeight<=el.clientHeight+1));
    assert.equal(await page.textContent('#searchError'),'');
    assert.equal(await page.textContent('#searchSubmit'),'搜索');
    await page.fill('#searchInput','别的地点');
    assert.ok(!await page.isVisible('#searchEmpty'))
  }finally{release.resolve()}
});


test('an expired nickname edit clears the old identity and never submits a new login',async t=>{
  const {page,requests}=await fixture(t,async(path,route)=>{
    if(path!=='/api/session/nickname')return false;
    await route.fulfill({status:401,json:{error:'请重新登录'}});return true
  });
  await page.getByText('历史-lobby').waitFor();
  await page.fill('#messageText','上一位的草稿');
  await page.click('#renameMobile');await page.fill('#nickname','新昵称');
  await page.click('#saveIdentity');await page.getByText('请重新登录',{exact:true}).first().waitFor({state:'attached'});
  assert.equal(await page.textContent('#entryError'),'请重新登录');
  assert.equal(await page.textContent('#saveIdentity'),'进入聊天');
  assert.ok(!await page.isVisible('#editIdentity'));
  assert.equal(await page.inputValue('#messageText'),'');
  assert.equal(await page.locator('#messageList .message').count(),0);
  assert.equal(requests.filter(p=>p==='/api/session').length,1)
});

test('custom room numbers validate in place and stay visible when access expires',async t=>{
  let submissions=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(path==='/api/rooms'){
      const body=route.request().postDataJSON();
      assert.equal(body.roomId,'Study-Club');
      await route.fulfill(++submissions===1?{status:409,json:{error:'房间号已被占用，请换一个'}}:{json:{id:body.roomId}});
    }else if(path==='/api/r/Study-Club/state')await route.fulfill({status:403,json:{error:'访问已过期'}});
    else return false;
    return true
  });
  await page.click('#moreToggle');await page.click('#createRoomMore');
  await page.fill('#roomInput','周末自习');await page.fill('#password','long-password');
  const submit=page.locator('#privateForm button[type=submit]');
  for(const id of ['lo','LoBbY','a_b']){
    await page.fill('#customRoomId',id);await submit.click();
    assert.equal(await page.locator('#customRoomId').getAttribute('aria-invalid'),'true')
  }
  assert.equal(submissions,0);
  await page.fill('#customRoomId','Study-Club');await submit.click();
  await page.getByText('房间号已被占用，请换一个').waitFor();
  assert.equal(await page.inputValue('#password'),'long-password');
  await resizeViewport(page,{width:640,height:320});
  assert.ok(await page.locator('#private').evaluate(d=>d.scrollHeight<=d.clientHeight+1&&d.scrollWidth<=d.clientWidth+1));
  await submit.click();
  await page.getByText('重新进入群聊').waitFor();
  assert.match(await page.textContent('#privateHint'),/Study-Club/);
  assert.ok(!await page.isVisible('#customRoomId'));
  assert.equal(await page.inputValue('#password'),'');
  assert.equal(submissions,2)
});

test('a stalled room join unlocks the form and allows a single manual retry',async t=>{
  const first=Promise.withResolvers(),release=Promise.withResolvers();
  let attempts=0;
  const {page}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/join'))return false;
    if(++attempts===1){first.resolve();await release.promise}
    await route.fulfill({json:{}});return true
  });
  await page.click('#moreToggle');await page.click('#joinRoomMore');
  await page.fill('#joinRoomCode','study-7');await page.fill('#joinRoomPassword','x');
  await page.clock.install();
  const submit=page.locator('#joinRoomForm button[type=submit]');
  try{
    await submit.click();await first.promise;
    await page.clock.fastForward(15001);
    await page.getByText('加入超时，请重试').waitFor();
    assert.ok(await submit.isEnabled());
    assert.equal(await page.inputValue('#joinRoomPassword'),'x');
    assert.equal(attempts,1);
    await submit.click();await page.getByText('历史-study-7').waitFor();
    assert.equal(await page.inputValue('#joinRoomPassword'),'');
    assert.equal(attempts,2)
  }finally{release.resolve()}
});

test('grouped messages keep one avatar and a visible short ID even after a deletion',async t=>{
  const nickname='同名的朋友'.repeat(5);
  const peer=(id,text,authorId='12345678-A')=>({...message(id,text),nickname,authorId});
  const {page,sockets}=await fixture(t,async(path,route)=>{
    if(!path.endsWith('/history'))return false;
    await route.fulfill({json:{messages:[
      peer('a','早安'),peer('b','会议改到下午两点了'),peer('c','在老地方见'),
      peer('d','收到','abcdef01-B')
    ],next:null}});
    return true;
  });
  const first=page.locator('[data-id=a]'),last=page.locator('[data-id=c]');
  await first.locator('.nickname').getByText(nickname+' · #12345678',{exact:true}).waitFor();
  const avatars=()=>page.locator('.message-avatar:visible').evaluateAll(nodes=>nodes.map(n=>n.closest('article').dataset.id));
  for(const [width,height] of [[320,640],[1220,760]]){
    await resizeViewport(page,{width,height});
    assert.deepEqual(await avatars(),['c','d']);
    assert.ok(await first.evaluate(row=>{
      const name=row.querySelector('.sender-name'),id=row.querySelector('.sender-id');
      const parent=row.querySelector('.message-content').getBoundingClientRect();
      return (innerWidth>320||name.scrollWidth>name.clientWidth)&&id.scrollWidth<=id.clientWidth&&
        id.getBoundingClientRect().right<=parent.right&&row.querySelector('.bubble').offsetWidth<100
    }));
    assert.equal(await page.locator('[data-id=d] .sender-id').textContent(),' · #abcdef01');
  }
  sockets[0].send(JSON.stringify({type:'deleted',id:'b'}));
  await page.getByText('消息已删除').waitFor();
  await last.locator('.nickname').waitFor();
  assert.deepEqual(await avatars(),['a','c','d']);
});

test('a slow call snapshot survives the next poll while a stalled body times out and unload aborts it',async t=>{
  const {page}=await fixture(t);
  await page.clock.install();
  await page.evaluate(async()=>{
    const {CallUI}=await import('/call.js');
    const ui=window.slowCall=new CallUI({self:()=>({id:'me'}),room:()=>'slow',notice:()=>{}});
    const invite=window.slowInvite={id:'first',kind:'audio',owner:'alpha',invited:true,members:[]};
    await ui.refresh({call:invite});
    const original=window.fetch,reads=window.reads=[];
    window.fetch=async(url,options)=>{
      if(url!=='/api/r/slow/call-state')return original(url,options);
      const read=Promise.withResolvers();
      reads.push({...read,signal:options.signal});
      options.signal?.addEventListener('abort',()=>read.reject(options.signal.reason),{once:true});
      return {ok:true,json:()=>read.promise}
    };
    window.slowResult=ui.refresh();
  });
  await page.clock.fastForward(7001);
  assert.equal(await page.evaluate(()=>reads.length),1);
  assert.equal(await page.evaluate(async()=>{
    reads[0].resolve({call:{...slowInvite,id:'second'}});
    await slowResult;
    return slowCall.call.id
  }),'second');
  await page.evaluate(()=>{window.timed=slowCall.refresh().catch(error=>error.message)});
  await page.clock.fastForward(15001);
  assert.equal(await page.evaluate(()=>reads[1].signal.aborted),true);
  assert.match(await page.evaluate(()=>timed),/超时/);
  await page.clock.fastForward(7001);
  assert.equal(await page.evaluate(()=>reads.length),3);
  assert.ok(await page.evaluate(async()=>{
    await slowCall.refresh({call:{...slowInvite,id:'third'}});
    const last=slowCall.refresh();
    slowCall.unload();
    await last;
    return reads[2].signal.aborted&&reads[3].signal.aborted&&!slowCall.call
  }));
});

test('a pending mic grant can be cancelled without interrupting a newer recording',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{
      window.grantOld=()=>resolve({getTracks:()=>[{stop(){window.oldStopped=true}}]})
    });
  });
  await page.click('#record');
  await page.getByText('等待麦克风授权').waitFor();
  assert.ok(!await page.isVisible('#stopRecord')&&!await page.isVisible('#recordTime'));
  for(const [width,height] of [[320,640],[640,320],[1220,760]]){
    await resizeViewport(page,{width,height});
    assert.ok(await page.locator('#cancelRecord').evaluate(button=>{
      const rect=button.getBoundingClientRect();
      return rect.width>=44&&rect.height>=44&&rect.right<=innerWidth&&rect.bottom<=innerHeight&&
        button.contains(document.elementFromPoint(rect.x+20,rect.y+20))
    }));
  }
  await page.click('#cancelRecord');
  assert.ok(await page.isEnabled('#record')&&!await page.isVisible('#recorder'));
  await beginRecording(page);
  await page.evaluate(()=>grantOld());
  await page.waitForFunction(()=>window.oldStopped);
  assert.equal(await page.textContent('#recordLabel'),'正在录音');
  assert.ok(await page.isVisible('#recordTime')&&await page.isVisible('#stopRecord'));
  await page.click('#cancelRecord');await page.evaluate(()=>testAudio.close())
});

async function voiceNoteFixture(t){
  return fixture(t,async(path,route)=>{
    if(path.endsWith('/call-start'))await route.fulfill({json:{call:mediaCall('video')}});
    else if(path.endsWith('/history')){
      const voice={...message('note',null),kind:'audio',duration:8,size:64044};
      await route.fulfill({json:{messages:[voice],next:null}})
    }else if(path.endsWith('/download/note'))await route.fulfill({json:{url:'/api/note.wav'}});
    else if(path==='/api/note.wav')await route.fulfill({contentType:'audio/wav',body:silentVoice()});
    else return false;
    return true
  });
}

test('recording stops a playing voice note and preview playback stays exclusive',async t=>{
  const {page}=await voiceNoteFixture(t);
  const audio=page.locator('.audio-card audio'),toggle=page.locator('.voice-toggle');
  await toggle.click();
  await page.getByRole('button',{name:'暂停语音'}).waitFor();
  await beginRecording(page);
  await toggle.click();
  await page.getByText('请先结束录音，再播放语音').waitFor();
  assert.ok(await audio.evaluate(el=>el.paused));
  await page.waitForFunction(()=>window.hasAudio);
  await page.click('#stopRecord');
  const preview=page.locator('#recordPreview');
  await preview.waitFor();
  await toggle.click();
  await page.getByRole('button',{name:'暂停语音'}).waitFor();
  await preview.evaluate(el=>el.play());
  assert.ok(await audio.evaluate(el=>el.paused));
  await toggle.click();
  assert.ok(await preview.evaluate(el=>el.paused));
  await page.click('#cancelRecord');await page.evaluate(()=>testAudio.close());
});

test('opening the call microphone silences voice notes and preserves unsent audio',async t=>{
  const {page}=await voiceNoteFixture(t);
  await page.locator('.voice-toggle').click();
  await page.getByRole('button',{name:'暂停语音'}).waitFor();
  await startPendingVideoCall(page);
  assert.ok(await page.locator('.audio-card audio').evaluate(el=>el.paused));
  await page.click('#hangup');
  await page.evaluate(()=>{window.grant();delete window.grant});
  await page.waitForFunction(()=>window.track.readyState==='ended');

  await beginRecording(page);
  await page.waitForFunction(()=>window.hasAudio);
  await page.click('#stopRecord');
  const preview=page.locator('#recordPreview');
  await preview.waitFor();
  const draft=await preview.getAttribute('src');
  await preview.evaluate(el=>{el.loop=true;return el.play()});
  await startPendingVideoCall(page);
  assert.ok(await preview.evaluate(el=>el.paused));
  await page.click('#hangup');
  assert.equal(await preview.getAttribute('src'),draft);
  await page.click('#cancelRecord');
  await page.evaluate(()=>{window.grant();testAudio.close()})
});
