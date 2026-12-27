const el=(tag,value='',className='')=>{
  const node=document.createElement(tag);
  node.textContent=value;
  if(className)node.className=className;
  return node;
};
export function initSignatureHints({context,locate}) {
  const spot=document.getElementById('signature-spot');
  const panel=document.getElementById('signature-panel');
  let currentRecord=null, token, controller;
  function render(record,matches) {
    if(!matches.length)return;
    const lead=matches[0], first=lead.candidates[0];
    const label=lead.owner+'.'+lead.member;
    const headline=el('strong','第 '+lead.line+' 行 · 核对 '+label);
    const link=el('a','查看参数说明 →','context-link');
    link.href='/documents';link.dataset.route='';
    link.addEventListener('click',e=>{
      if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
      requestAnimationFrame(()=>panel.scrollIntoView({block:'center'}));
    });
    spot.replaceChildren(headline);
    if(lead.cue){
      const count=lead.cue.match(/^(编译器需要 \d+ 个参数，当前给了 \d+ 个。)(.+)$/);
      const cue=el('span','','signature-cue');
      if(count)cue.append(el('span',count[1],'signature-count'),count[2]);
      else cue.textContent=lead.cue;
      spot.append(cue);
    }
    spot.append(el('code',first.declaration),link);
    spot.hidden=false;
    document.getElementById('general-next-action').hidden=true;
    panel.replaceChildren(el('span','本地规则匹配  /  仓颉 1.0.5','small-label'),
      el('h2','先看报错这一行需要什么'));
    for(const match of matches){
      const article=el('article');
      const location=el('button','第 '+match.line+' 行 · 返回源码','signature-locate');
      location.type='button';
      location.addEventListener('click',()=>{ if (context().record===record && context().current) locate(match.line); });
      const line=el('div','','signature-line');
      line.append(location,el('code',record.source.text.split('\n')[match.line-1].trim()));
      article.append(line);
      if(match.cue)article.append(el('p',match.cue,'signature-cue'));
      for(const [i,d] of match.candidates.entries()) {
        const card=el(i?'details':'div','','signature-entry');
        if(i)card.append(el('summary','其他重载 · '+d.section));
        card.append(el('h3',d.title+' · '+d.description),el('code',d.declaration,'signature-code'));
        if(d.parameters.length) {
          const definition=el('dl');
          for(const param of d.parameters){
            definition.append(el('dt',param.name),el('dd',param.meaning));
          }
          card.append(definition);
        }
        if(d.note)card.append(el('p',d.note,'signature-note'));
        if(d.url.startsWith('https://github.com/cangjielanguage/cangjie_runtime/blob/')) {
          const original=el('a','查看官方原文 ↗','context-link');
          original.href=d.url;original.target='_blank';original.rel='noopener noreferrer';
          card.append(original);
        }
        article.append(card);
      }
      panel.append(article);
    }
    panel.append(el('p','按报错位置、类型和参数推断，可能有其他重载。下方关键词检索独立保存。导出修复过程时会重新匹配原报错的声明。','signature-disclosure'));
    panel.hidden=false;
  }
  return {refresh(){
    const s=context();
    const active=s.current && s.enabled && s.token ? s.record:null;
    if(currentRecord===active && token===s.token)return;
    controller?.abort();
    controller=null;token=s.token;currentRecord=active;
    for(const host of [spot,panel]){host.hidden=true;host.replaceChildren();}
    document.getElementById('general-next-action').hidden=false;
    if(!active)return;
    const request=new AbortController();controller=request;
    fetch('/api/signatures',{method:'POST',signal:request.signal,
      headers:{'Content-Type':'application/json','X-Doctor-Token':token},body:JSON.stringify({record:active})})
      .then(async response=>{
        if(!response.ok)return;
        const data=await response.json(), now=context();
        if(request!==controller || now.record!==active || !now.current || data.sourceSha256!==active.source.sha256)return;
        render(active,data.matches);
      })
      .catch(()=>{}); // Optional hints must never block the original diagnostic or retrieval.
  }};
}
