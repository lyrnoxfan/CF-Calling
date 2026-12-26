// Run the Worker and Durable Object handlers against the actual migrations, without workerd.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {registerHooks} from 'node:module';
import ts from 'typescript';

const src=new URL('../src/',import.meta.url).href;
const hooks=registerHooks({
  resolve(specifier,context,next){
    if(context.parentURL?.startsWith(src)&&specifier.startsWith('./'))specifier+='.ts';
    return next(specifier,context);
  },
  load(url,context,next){
    if(!url.startsWith(src)||!url.endsWith('.ts'))return next(url,context);
    const {outputText}=ts.transpileModule(readFileSync(new URL(url),'utf8'),{
      compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}
    });
    return {format:'module',source:outputText,shortCircuit:true};
  }
});
const {default:worker,ChatRoom}=await import('../src/index.ts');
hooks.deregister();

async function fixture(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  for(const name of readdirSync('migrations').filter(n=>n.endsWith('.sql')).sort()){
    db.exec(readFileSync(`migrations/${name}`,'utf8'));
  }
  const sockets=[],origin='https://chat.test';
  const env={
    APP_SECRET:'x'.repeat(32),
    DB:{batch(stmts){
      db.exec('BEGIN');
      try{const rows=stmts.map(stmt=>stmt.run());db.exec('COMMIT');return rows}
      catch(error){db.exec('ROLLBACK');throw error}
    },prepare(sql){
      const stmt=db.prepare(sql);
      return {bind:(...args)=>({first:()=>stmt.get(...args)??null,run:()=>({meta:stmt.run(...args)}),all:()=>({results:stmt.all(...args)})})};
    }},
    GUARD:{idFromName:k=>k,get:()=>({fetch:()=>new Response()})},
    ROOMS:{idFromName:k=>k,get:()=>room}
  };
  const room=new ChatRoom({getWebSockets:()=>sockets,storage:{get:async()=>undefined}},env);
  let cookie='';
  function request(path,body,token=cookie){
    return worker.fetch(new Request(origin+path,{
      headers:{origin,cookie:token},method:body?'POST':'GET',body:JSON.stringify(body)
    }),env);
  }
  const login=await request('/api/session',{nickname:'轻聊🌙'});
  assert.equal(login.status,200);
  cookie=login.headers.get('set-cookie').split(';')[0];
  const {id}=await login.json();
  function listen(sid){
    const events=[];
    sockets.push({readyState:1,deserializeAttachment:()=>({sid,until:Date.now()+60000}),send:data=>events.push(JSON.parse(data))});
    return events;
  }
  async function visitor(nickname){
    const login=await request('/api/session',{nickname},'');
    const token=login.headers.get('set-cookie').split(';')[0];
    return (path,body)=>request(path,body,token)
  }
  return {request,db,id,listen,visitor};
}

test('concurrent send retries preserve Unicode and broadcast once per socket with the correct mine flag',async t=>{
  const {request,id,listen}=await fixture(t);
  const sender=listen(id),peer=listen('peer'),otherTab=listen(id),otherPeer=listen('other');
  const send=()=>request('/api/r/lobby/send',{text:'消息',clientId:'fixed'});
  const responses=await Promise.all([send(),send()]);
  const [x,y]=await Promise.all(responses.map(r=>r.json()));
  assert.equal(responses[0].status,200);assert.deepEqual(x,y);
  assert.equal(x.message.nickname,'轻聊🌙');assert.equal(x.message.mine,true);
  for(const events of [sender,otherTab])assert.deepEqual(events,[{type:'message',message:x.message}]);
  for(const events of [peer,otherPeer])assert.deepEqual(events,[{type:'message',message:{...x.message,mine:false}}]);
});

test('history follows the composite index across equal timestamps without gaps',async t=>{
  const {request,db}=await fixture(t);
  const insert=db.prepare("INSERT INTO messages(id,room_id,author,nickname,client_id,kind,created) VALUES(?,'lobby','abc','a',?,'text',100)");
  const ids=Array.from({length:101},(_,i)=>String(i).padStart(3,'0'));
  for(const id of ids)insert.run(id,id);
  let cursor=null,seen=[];
  do{
    const page=await (await request('/api/r/lobby/history'+(cursor?'?before='+encodeURIComponent(cursor):''))).json();
    assert.ok(page.messages.length<=50);seen.unshift(...page.messages.map(m=>m.id));cursor=page.next;
    assert.ok(seen.length<=ids.length);
  }while(cursor);
  assert.deepEqual(seen,ids);
});

test('private history requires a current grant; a missing room is still distinct',async t=>{
  const {request,db,id}=await fixture(t);
  const status=async()=>(await request('/api/r/private/history')).status;
  assert.equal(await status(),404);
  db.exec("INSERT INTO rooms(id,name,kind,created) VALUES('private','测试','private',0)");
  assert.equal(await status(),403);
  db.prepare("INSERT INTO room_sessions VALUES('private',?,?)").run(id,Date.now()+60000);
  assert.equal(await status(),200);
  db.exec('UPDATE room_sessions SET expires=0');assert.equal(await status(),403);
});

test('call history is limited to this session, last seven days and currently permitted names',async t=>{
  const {request,id,db}=await fixture(t);
  const at=Date.now();
  db.prepare("INSERT INTO rooms(id,name,kind,created) VALUES('team','设计组','private',?)").run(at);
  const add=(key,sid,joined,room='lobby')=>{
    db.prepare("INSERT INTO calls(id,room_id,kind,owner,started,status) VALUES(?,?,'audio',?,?,'ended')").run(key,room,id,joined);
    db.prepare("INSERT INTO call_participants VALUES(?,?,'不应返回',?,?)").run(key,sid,joined,joined+500);
  };
  add('other','other',at);add('old',id,at-8*86400000);add('a',id,at-2000);add('b',id,at-1000,'team');
  const recent=async()=> (await (await request('/api/calls?session=other')).json()).calls;
  const records=await recent();
  assert.deepEqual(records.map(r=>r.id),['b','a']);
  assert.equal(records[0].name,null);
  assert.equal(records[1].name,'公共大厅');
  assert.equal(records[1].leftAt-records[1].joined,500);
  assert.ok(!JSON.stringify(records).includes('不应返回'));
  db.prepare("INSERT INTO room_sessions VALUES('team',?,?)").run(id,at+60000);
  assert.equal((await recent())[0].name,'设计组');
  for(let i=0;i<52;i++)add('new'+i,id,at);
  assert.equal((await recent()).length,50);
});

const contacts=async(user,op='open',data={})=>{
  const res=await user('/api/contacts/'+op,data),body=await res.json();
  assert.equal(res.status,200,JSON.stringify(body));return body;
};
test('only the receiver can accept, concurrent retries create one isolated private conversation',async t=>{
  const {request:a,visitor,db}=await fixture(t),b=await visitor('林'),c=await visitor('林');
  const {code}=await contacts(b);
  const requested=await contacts(a,'request',{code});
  const {id,status,roomId}=requested.links[0];
  assert.equal(status,'sent');assert.equal(roomId,null);
  assert.equal((await contacts(a,'request',{code})).links.length,1);
  assert.equal((await b('/api/contacts/request',{code:requested.code})).status,409);
  for(const user of [a,c])assert.equal((await user('/api/contacts/accept',{id})).status,404);
  assert.equal((await contacts(c)).links.length,0);
  const [first,second]=await Promise.all([contacts(b,'accept',{id}),contacts(b,'accept',{id})]);
  const rid=first.opened;
  assert.match(rid,/^dm-/);assert.equal(rid,second.opened);
  assert.equal(db.prepare('SELECT count(*) n FROM rooms WHERE is_direct=1').get().n,1);
  const base='/api/r/'+rid+'/';
  const room=async user=>(await (await user(base+'state')).json()).room;
  assert.equal((await room(a)).name,'林');assert.equal((await room(b)).name,'轻聊🌙');
  assert.equal((await room(b)).direct,true);
  await a(base+'send',{clientId:'first',text:'只有两个人'});
  assert.equal((await (await b(base+'history')).json()).messages[0].text,'只有两个人');
  const third=(await (await c('/api/session')).json()).id;
  db.prepare('INSERT INTO room_sessions VALUES(?,?,?)').run(rid,third,Date.now()+999999);
  for(const path of ['state','history','search?q=x','ws','call-state','download/msg']){
    assert.equal((await c(base+path)).status,404);
  }
  for(const path of ['send','join','call-start','upload','live-relay']){
    assert.equal((await c(base+path,{password:code})).status,404)
  }
  assert.equal((await a('/api/contacts/cancel',{id})).status,404);
  assert.equal((await contacts(a)).links[0].roomId,rid);
});

test('pending requests can be declined, withdrawn or expire without exposing any messages',async t=>{
  const {request:a,visitor,db}=await fixture(t),b=await visitor('冬');
  const {code}=await contacts(b);
  assert.equal((await b('/api/contacts/request',{code})).status,400);
  assert.equal((await a('/api/contacts/request',{code:'QLF1.legacy'})).status,400);
  for(const op of ['decline','cancel','expire']){
    const {links:[{id}]}=await contacts(a,'request',{code});
    if(op==='expire')db.exec('UPDATE direct_links SET created=0');
    else{
      assert.equal((await (op==='decline'?a:b)('/api/contacts/'+op,{id})).status,404);
      await contacts(op==='decline'?b:a,op,{id})
    }
    assert.equal((await b('/api/contacts/accept',{id})).status,404);
    assert.deepEqual((await contacts(a)).links,[]);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM rooms WHERE is_direct=1').get().n,0)
});

test('a registered account keeps its direct contact and history after the session is replaced',async t=>{
  const {request:a,visitor,db,id:sid}=await fixture(t),b=await visitor('松');
  const {code}=await contacts(b),sender=await contacts(a,'request',{code});
  const {opened}=await contacts(b,'accept',{id:sender.links[0].id});
  const credentials={username:'tester1',nickname:'麦子',password:'test-password'};
  assert.equal((await a('/api/auth/register',credentials)).status,200);
  assert.equal((await contacts(a)).code,sender.code);
  const path='/api/r/'+opened;
  await b(path+'/send',{clientId:'hi',text:'一条私聊'});
  db.prepare('UPDATE anonymous_sessions SET expires=0 WHERE id=?').run(sid);
  const login=await a('/api/auth/login',credentials,'');
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const next=(path,body)=>a(path,body,cookie);
  assert.equal((await contacts(next)).links[0].roomId,opened);
  assert.equal((await (await next(path+'/history')).json()).messages[0].text,'一条私聊');
  assert.equal((await contacts(b)).links[0].nickname,'麦子')
});
