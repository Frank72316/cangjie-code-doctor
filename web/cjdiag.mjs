import {argumentPrompt} from './cjdiag-argument.mjs';
import {optionsForEditor} from './cjdiag-choices.mjs';
import {compileView} from './report.mjs';
import {sourceSpan,renderEdit,renderClues,editPreview} from './cjdiag-edits.mjs';

const el=(tag,text,cls='')=>{
  const n=document.createElement(tag);
  n.textContent=text;
  if(cls)n.className=cls;
  return n;
};

// CJC columns count UTF-8 bytes. Only the checked 0-based UTF-16 span may
// narrow a whole-line selection. A compiler underline may cover just the
// first character of a name, so expand only an exact, source-confirmed name.
export function editorSelection(text,issue) {
  const span=sourceSpan(text,issue?.range,issue?.line);
  if(!span)return null;
  const from=span.start;
  let to=span.end;
  const id=issue.identifier;
  if(id && text.startsWith(id,from) && from+id.length<=span.last) to=from+id.length;
  return to>from ? {start:from,end:to} : null;
}

const key=d=>[d.line,d.column,d.code,d.severity].join('|');
export function matchesRecord(data,record,version) {
  if(!record || !data || data.schemaVersion!==1 || data.libraryVersion!==version ||
      data.sourceSha256!==record?.source?.sha256 || data.checkId!==record.checkId ||
      !Array.isArray(data.issues))return false;
  const view=compileView(record);
  return data.status===view.status && data.issues.length===view.diagnostics.length &&
    data.issues.every((item,i)=>item && key(item)===key(view.diagnostics[i]));
}

// One string typed with an IME can produce a diagnostic for each symbol,
// including the punctuation inside the intended text. Keep every original
// card and every location button available behind the grouped view.
function groupMarks(hosts,items,data,text){
  if(items.length<2 || items.length!==hosts.length || data.repairPlan?.state!=='ready' ||
      !items.every(i=>i.matched && i.severity==='error' && i.code?.startsWith('lex_')))return;
  const plans=items.map(i=>editPreview(text,i));
  const quotes=plans.filter((p,i)=>p && items[i].suggestion.kind==='string_quotes');
  for(const [i,item] of items.entries()){
    if(plans[i] && ['input_symbol','string_quotes'].includes(item.suggestion.kind))continue;
    const at=sourceSpan(text,item.range,item.line);
    if(item.suggestion || !at || !quotes.some(q=>q.start<at.start && q.end>=at.end))return;
  }
  const parent=hosts[0].parentNode;
  if(!parent || !hosts.every(h=>h.parentNode===parent))return;
  const intro=el('div','','cjdiag-mark-group');
  intro.append(el('h3','代码里混入了全角标点'));
  intro.append(el('p',items.length+' 条提示，合并为 '+data.repairPlan.count+' 处修改。'+
    (quotes.length?'只换字符串两端的引号，保留里面的中文标点。':'检查代码中的全角符号。')));
  const seen=new Set();
  for(const [i,plan] of plans.entries()){
    if(!plan || seen.has(plan.start))continue;
    seen.add(plan.start);
    const row=el('div','','cjdiag-mark-row');
    const btn=el('button','第 '+plan.line+' 行');
    btn.type='button';
    btn.addEventListener('click',()=>hosts[i].querySelector('[data-location]')?.click());
    const label={':':'冒号',',':'逗号',';':'分号','(':'左圆括号',')':'右圆括号',
      '[':'左方括号',']':'右方括号','{':'左花括号','}':'右花括号','=':'等号','.':'点号'};
    const hint=items[i].suggestion.kind==='string_quotes'?'引号 → 英文双引号 " "':
      plan.after===' '?'全角空格 → 普通空格':label[plan.after]+' → 英文 '+plan.after;
    row.append(btn,el('code',hint));
    intro.append(row);
  }
  if(!document.getElementById('repair-strip').hidden){
    intro.append(el('p','点代码下的「预览修复」，继续检查改完标点后的报错。','cjdiag-mark-tip'));
  }
  const list=el('details','','cjdiag-mark-details');
  list.append(el('summary','逐条查看建议与编译器原文（'+items.length+'）'));
  parent.insertBefore(intro,hosts[0]);
  parent.insertBefore(list,hosts[0]);
  list.append(...hosts);
  return ()=>{
    if(list.parentNode===parent)list.replaceWith(...hosts);
    intro.remove();
  };
}

function enrich(host,issue,d,data,local,text,active,edits,locate,showOptions) {
  const nodes=Array.from(host.childNodes);
  const actions=host.querySelector(local?'.local-check-actions':'.diagnostic-top');
  if(!actions || !issue.matched) return;
  const body=el('div','','cjdiag-copy');
  if(d.code==='sema_wrong_number_of_arguments')body.classList.add('cjdiag-count');
  const title=el(local?'strong':'h3',issue.title,'cjdiag-title');
  body.append(title,el('p',issue.reason,'cjdiag-reason'));
  const proposed=edits && renderEdit(body,issue,text,active,edits.apply);
  const showType=issue.clues?.some(c=>['assignment_type','return_type','parameter_type','array_element_type'].includes(c.kind));
  const clues=(!proposed || showType) && renderClues(body,issue,text,active,locate);
  const evidence=data.evidence?.find(e=>e.line===d.line && e.column===d.column);
  // The original sample has its own full SDK card. For a new error after
  // editing there is no such card, so include the library's short declaration.
  if(local && evidence?.hits?.length) {
    body.append(el('code',evidence.hits[0].declaration,'cjdiag-declaration'));
  } else if(!proposed && (!clues || issue.clues?.some(c=>['previous_definition','opening_delimiter','similar_local','return_type'].includes(c.kind)))
      && !evidence && issue.action && issue.action!==issue.reason) {
    body.append(el('p',issue.action,'cjdiag-action'));
  }
  if(!proposed && showOptions){
    const options=optionsForEditor(text,data);
    const argument=argumentPrompt(text,text,data);
    if(options.length || argument){
      const name=argument?'填写参数 '+argument.parameter:options[0].kind.startsWith('print_')?'选择输出内容':options[0].kind.startsWith('if_')?'选择判断条件':'选择数组位置';
      const pick=el('button',name+' →','cjdiag-pick');
      pick.type='button';
      pick.setAttribute('aria-controls','repair-panel');
      pick.addEventListener('click',()=>{if(active())showOptions();});
      body.append(pick);
    }
  }
  const more=el('details','','cjdiag-raw');
  const toggle=el('summary','编译器原文');
  toggle.append(el('span','cjdiag '+data.libraryVersion+' · 本地规则'));
  more.append(toggle,el('p',d.message+(d.hint?'\n'+d.hint:'')),el('code',d.code));
  if (issue.range) {
    const name=issue.identifier?'，已核对完整名称 '+issue.identifier:'';
    more.append(el('p',(issue.range.fromHint?'按编译器标注选择源码':'按编译器位置定位')+name+'。'));
  }
  if(proposed && !clues && issue.clues?.length)renderClues(more,issue,text,active,locate);
  const example=host.querySelector('.type-example');
  if(example)more.append(example.cloneNode(true));
  body.append(more);
  if(local)host.replaceChildren(body,actions);
  else host.replaceChildren(actions,body);
  return ()=>{ if(body.parentNode===host)host.replaceChildren(...nodes); };
}

// One request per record, including when switching between the original
// example and a failed re-check. Never associate an old answer by line alone.
export function initCjdiag({context,request=fetch,edits=null,locate=()=>{},choices=null}) {
  let target,token,version,controller,restore=[],items=[];
  const live=()=>context().target===target && context().token===token;
  function refresh() {
    edits?.refresh();
    const state=context();
    const enabled=state.token && state.health?.available && state.target;
    const next=enabled?state.target:null;
    if(next===target && state.token===token && version===state.health?.version) return;
    controller?.abort();
    for(const undo of restore)undo();
    restore=[];items=[];controller=null;
    target=next;token=state.token;version=state.health?.version;
    if(!target)return;
    const view=compileView(target);
    if(!view.diagnostics.length || view.status==='tool_error' || view.parseState!=='complete')return;
    const pending=new AbortController();controller=pending;
    const local=target.producer==='trusted-local-check';
    request('/api/cjdiag',{method:'POST',signal:pending.signal,
      headers:{'Content-Type':'application/json','X-Doctor-Token':token},
      body:JSON.stringify(local?{checkId:target.checkId}:{record:target})})
      .then(async response=>{
        if(!response.ok)return;
        const data=await response.json();
        if(pending!==controller || !live() || !matchesRecord(data,target,version))return;
        items=data.issues;
        const hosts=local?[document.querySelector('#local-result .check-diagnosis')]:
          Array.from(document.querySelectorAll('#diagnostics .diagnostic'));
        for(const [i,host] of hosts.entries()){
          const at=local?view.diagnostics.findIndex(d=>d.severity==='error'):i;
          if(!host || at<0 || !items[at])continue;
          const active=()=>pending===controller && live();
          const source=target.source.text.replace(/\r\n?/g,'\n');
          const record=target;
          const pick=choices && context().decisions?()=>choices(record,data):null;
          const undo=enrich(host,items[at],view.diagnostics[at],data,local,source,active,edits,locate,pick);
          if(undo)restore.push(undo);
        }
        if(!local){
          const ungroup=groupMarks(hosts,items,data,target.source.text.replace(/\r\n?/g,'\n'));
          if(ungroup)restore.push(ungroup);
        }
      }).catch(()=>{}); // Independent of compilation, editing and document search.
  }
  return {refresh,selection(text,d){
    if(!target || !d || !live() || text!==target.source.text.replace(/\r\n?/g,'\n'))return null;
    return editorSelection(text,items.find(i=>key(i)===key(d)));
  }};
}
