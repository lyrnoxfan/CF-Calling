import {Env,Session,body,id,json,need,now,rate,text,principal} from './shared';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const lifetime=7*86400000;
const prefix='QLD1.';
type Card={id:string};
type Link={id:string;sender:string;receiver:string;roomId:string|null};

async function myCard(env:Env,s:Session){
  const owner=principal(s);
  let card=await env.DB.prepare('SELECT id FROM contact_cards WHERE owner=?').bind(owner).first<Card>();
  if(!card){
    await env.DB.prepare('INSERT INTO contact_cards(id,owner,nickname) VALUES(?,?,?) ON CONFLICT(owner) DO NOTHING')
      .bind(id(),owner,s.nickname).run();
    card=await env.DB.prepare('SELECT id FROM contact_cards WHERE owner=?').bind(owner).first<Card>()
  }
  need(card,503,'暂时无法读取私聊码');
  return card.id
}

async function requestContact(env:Env,mine:string,code:string,at:number){
  need(code.startsWith(prefix)&&uuid.test(code.slice(prefix.length)),400,'请输入 QLD1. 开头的私聊码');
  const other=code.slice(prefix.length);
  need(mine!==other,400,'不能添加自己');
  const peer=await env.DB.prepare(`SELECT id FROM contact_cards c WHERE id=? AND
    (c.owner LIKE 'u:%' OR EXISTS(SELECT 1 FROM anonymous_sessions s
      WHERE s.id=substr(c.owner,3) AND s.expires>? AND s.user_id IS NULL))`).bind(other,at).first();
  need(peer,404,'私聊码无效或已过期');
  // A reverse request must never implicitly accept an invitation.
  const pair='min(sender,receiver)=min(?,?) AND max(sender,receiver)=max(?,?)';
  const args=[mine,other,mine,other];
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM direct_links WHERE ${pair} AND room_id IS NULL AND created<=?`).bind(...args,at-lifetime),
    env.DB.prepare(`INSERT OR IGNORE INTO direct_links(id,sender,receiver,created)
      SELECT ?,?,?,? WHERE (SELECT count(*) FROM direct_links WHERE receiver=? AND room_id IS NULL AND created>?)<50`)
      .bind(id(),mine,other,at,other,at-lifetime)
  ]);
  const result=await env.DB.prepare(`SELECT sender,room_id AS roomId FROM direct_links WHERE ${pair}`)
    .bind(...args).first<Link>();
  need(result,429,'对方待处理的申请过多，请稍后再试');
  need(!result.roomId,409,'已经是好友，请直接打开私聊');
  need(result.sender===mine,409,'对方已发送申请，请在收到的申请中确认')
}

async function accept(env:Env,mine:string,link:string,at:number){
  const room='dm-'+id();
  const args=[link,mine,at-lifetime];
  const condition='id=? AND receiver=? AND created>? AND room_id IS NULL';
  // D1 batches are atomic. Competing accepts select no rows after the first commit.
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO rooms(id,name,kind,created,is_direct)
      SELECT ?,'双人私聊','private',?,1 FROM direct_links WHERE ${condition}`).bind(room,at,...args),
    env.DB.prepare(`UPDATE direct_links SET room_id=? WHERE ${condition}`).bind(room,...args)
  ]);
  const result=await env.DB.prepare('SELECT room_id AS roomId FROM direct_links WHERE id=? AND receiver=?')
    .bind(link,mine).first<Link>();
  need(result?.roomId,404,'申请已失效，请刷新列表');
  return result.roomId
}

export async function contacts(req:Request,env:Env,s:Session,op:string,ip:string){
  need(req.method==='POST'&&['open','request','accept','decline','cancel'].includes(op),404,'接口不存在');
  await rate(env,'contacts:'+s.id,40);
  const at=now(),mine=await myCard(env,s);
  let opened:string|undefined;
  if(op==='request'){
    await rate(env,'contacts:request:'+s.id,15,3600000);
    await rate(env,'contacts:ip:'+ip,60,3600000);
    await requestContact(env,mine,text((await body(req)).code,80),at)
  }else if(op!=='open'){
    const link=text((await body(req)).id,36);
    need(uuid.test(link),400,'申请编号无效');
    if(op==='accept')opened=await accept(env,mine,link,at);
    else{
      const side=op==='decline'?'receiver':'sender';
      const result=await env.DB.prepare(`DELETE FROM direct_links WHERE id=? AND ${side}=? AND room_id IS NULL`)
        .bind(link,mine).run();
      need(result.meta.changes,404,'申请已失效，请刷新列表')
    }
  }
  const links=await env.DB.prepare(`SELECT d.id, c.nickname, substr(c.id,1,8) AS tag,
      CASE WHEN d.room_id IS NOT NULL THEN 'friend' WHEN d.sender=? THEN 'sent' ELSE 'received' END AS status,
      d.room_id AS roomId, d.created
    FROM direct_links d JOIN contact_cards c ON c.id=CASE WHEN d.sender=? THEN d.receiver ELSE d.sender END
    WHERE (d.sender=? OR d.receiver=?) AND (d.room_id IS NOT NULL OR d.created>?)
    ORDER BY d.created DESC,d.id`).bind(mine,mine,mine,mine,at-lifetime).all();
  return json({code:prefix+mine,links:links.results,opened})
}
