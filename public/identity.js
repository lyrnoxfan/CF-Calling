// An anonymous session ID is not the session cookie. The short code is visual only.
export function identityLabel(nickname,id){
 const name=nickname||'匿名用户';
 return typeof id==='string'&&id ? `${name} · #${id.slice(0,8)}` : name;
}

const avatarColors=['#C66A3A','#4E8C8A','#7C6BB0','#C99A3E','#5A9E6F','#B5546A'];
export function avatarColor(name){let h=2166136261;for(const ch of name)h=Math.imul(h^ch.codePointAt(0),16777619);return avatarColors[(h>>>0)%avatarColors.length]}
export const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
export function avatarInitial(name){
  const trimmed=name?.trim()||'?';
  return (segmenter?[...segmenter.segment(trimmed)][0].segment:Array.from(trimmed)[0]).toUpperCase()
}
export function appendPerson(row,peer,me=false){
  const name=peer.nickname||'匿名用户';
  const avatar=document.createElement('span'),summary=document.createElement('span');
  avatar.className='person-avatar';
  avatar.textContent=avatarInitial(name);
  avatar.style.backgroundColor=avatarColor(peer.id||name);
  avatar.setAttribute('aria-hidden','true');
  summary.className='person-summary';
  const title=document.createElement('strong'),tag=document.createElement('small');
  title.textContent=name+(me?'（我）':'');
  title.dir='auto';
  tag.textContent='#'+peer.id.slice(0,8);
  summary.append(title,tag);
  row.append(avatar,summary)
}
