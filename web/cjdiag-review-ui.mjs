import {choiceTitle} from './cjdiag-choices.mjs';
import {reviewConfirmedSource,fromConfirmedRecord,MAX_ROUNDS} from './cjdiag-review.mjs';
import {compileView,lineRange} from './report.mjs';

const $=id=>document.getElementById(id);
const el=(tag,text='',cls='')=>{
  const n=document.createElement(tag);
  if(text)n.textContent=text;
  if(cls)n.className=cls;
  return n;
};
const stopReasons={
  needs_input:'剩下的报错需要你确认原意。',
  overlap:'有两种建议会改到同一处，请先选一种改法。',
  limit_exceeded:'改动会超过 8 处，请分步检查。',
  round_limit:'已复编 3 轮，仍有报错。请先核对已列出的变化。',
  cycle:'再次出现相同的代码，已停止重复尝试。',
  unsupported:'编辑器无法确认所有改法的位置，请逐条核对报错。',
  incomplete:'编译器没有给出完整的诊断，请先处理最前面的报错。',
  stale:'编译记录与当前代码不一致，请重新检查。',
  too_large:'修改后会超过 200 行或 64 KiB，请分段检查。'
};

// Group adjacent fixes by input line, keeping each round's own line numbers.
// Never insert source code as HTML. Preserve surrounding text, including comments.
function roundAction(changes){
  const kinds=new Set(changes.map(x=>x.kind));
  if(changes.every(c=>['input_symbol','string_quotes'].includes(c.kind)))return '把代码标点换成英文符号';
  if(kinds.size===2 && kinds.has('mutable_binding') && (kinds.has('number_word') || kinds.has('integer_text')))
    return '改正整数初值，允许变量重新赋值';
  if(kinds.size===1)return changes[0].title;
  return '核对本轮编译发现的问题';
}

function showRound(panel,text,step,index) {
  const part=el('section','','repair-step');
  const groups=new Map();
  for(const c of step.changes){
    if(!groups.has(c.line))groups.set(c.line,[]);
    groups.get(c.line).push(c);
  }
  part.append(el('h4','第 '+(index+1)+' 轮 · '+(step.selected?'你的选择 · ':'')+roundAction(step.changes)));
  for(const [line,items] of groups){
    const bounds=lineRange(text,line);
    const group=el('div','','repair-lines');
    group.append(el('span','第 '+line+' 行','repair-line-no'));
    for(const side of ['before','after']){
      const code=el('code','','repair-'+side);
      code.append(el('span',side==='before'?'原':'改','repair-side'));
      let cursor=bounds.start;
      for(const c of items){
        code.append(text.slice(cursor,c.start));
        const space=c.kind==='input_symbol' && c.after===' ';
        if(c.kind==='string_quotes'){
          const value=c[side];
          code.append(el('mark',value[0]),value.slice(1,-1),el('mark',value.at(-1)));
          cursor=c.end;
          continue;
        }
        const mark=el('mark',space?(side==='before'?'全角空格':'普通空格'):c[side]||'▏');
        if(!c[side])mark.setAttribute('aria-label','插入位置');
        code.append(mark);
        cursor=c.end;
      }
      code.append(text.slice(cursor,bounds.end));
      group.append(code);
    }
    part.append(group);
  }
  const reasons=el('details');
  reasons.append(el('summary','为什么这样改？'));
  const seen=new Set();
  for(const c of step.changes){
    if(seen.has(c.reason))continue;
    seen.add(c.reason);
    reasons.append(el('p','第 '+c.line+' 行 · '+c.reason));
  }
  part.append(reasons);
  panel.append(part);
  for(const c of [...step.changes].reverse())text=text.slice(0,c.start)+c.after+text.slice(c.end);
  return text;
}

function showChoices(panel,result,select,manual){
  const {choices,last}=result;
  const isOutput=choices[0].kind.startsWith('print_');
  const group=el('div','','repair-choices');
  group.dataset.layout=choices[0].kind.startsWith('index_')?'indices':'meanings';
  group.setAttribute('role','group');
  group.setAttribute('aria-label',choiceTitle(choices));
  for(const item of choices){
    const button=el('button','','repair-option');
    button.type='button';
    button.dataset.option=item.kind;
    button.append(el('strong',item.title),el('code',item.example));
    if(item.kind.startsWith('if_'))button.append(el('small',item.reason));
    button.addEventListener('click',()=>select(item.kind));
    group.append(button);
  }
  panel.append(group);
  const manualRow=el('div','','repair-manual');
  const keep=el('button','保留原文，自己改');
  keep.type='button';
  keep.id='repair-manual';
  keep.addEventListener('click',()=>manual(last.line));
  if(isOutput)manualRow.append(el('span','要读变量 '+choices[0].before+' 的值？先检查声明和拼写。'));
  manualRow.append(keep);
  panel.append(manualRow);
}

// Explain the same bounds as the checked literal adapter without narrowing
// 64-bit values to JavaScript Number. Only the adapter can approve a draft.
function argumentError(type,value){
  if(type==='String'){
    const size=new TextEncoder().encode(value).length;
    if(size>96)return '已输入 '+size+' 个 UTF-8 字节，最多 96 个。请缩短文字。';
    if(value.includes('"'))return '直接填文字即可，预览会自动加双引号。';
    return '请去掉前后空格、转义符和特殊字符，或回到源码手动填写。';
  }
  if(type==='Bool')return '请选择 true 或 false。';
  const [,u,width]=type.match(/^(U?)Int(8|16|32|64)$/);
  const limit=1n<<BigInt(Number(width)-(u?0:1));
  if(!/^-?(0|[1-9][0-9]*)$/.test(value) || value==='-0')
    return '请只填一个十进制整数。去掉算式和多余的前导零。';
  return type+' 可填 '+(u?0n:-limit)+' 到 '+(limit-1n)+'。若值在范围内，请检查源码是否超过 64 KiB。';
}

function showArgument(panel,result,select,manual){
  const {argument:q}=result;
  const group=el('div','','repair-argument');
  const boolean=q.typeName==='Bool';
  const field=el(boolean?'select':'input');
  if(boolean){
    for(const [value,title] of [['','请选择…'],['true','true · 真'],['false','false · 假']]){
      const option=el('option',title);
      option.value=value;field.append(option);
    }
  }else field.type='text';
  field.id='repair-value';field.autocomplete='off';field.spellcheck=false;
  field.setAttribute('autocapitalize','off');
  field.setAttribute('aria-describedby','repair-value-hint repair-value-error');
  const label=el('label','第 '+q.ordinal+' 个参数 · '+q.parameter+'（'+q.typeName+'）');
  label.htmlFor=field.id;
  const hint=el('small',q.hint+' 只复编临时副本。');
  hint.id='repair-value-hint';
  const problem=el('small','','repair-value-error');
  problem.id='repair-value-error';problem.setAttribute('role','status');
  const send=el('button','填好并复编','primary');
  send.id='repair-supply';send.type='button';
  const row=el('div','','repair-fill');
  row.append(field,send);
  const preview=el('code','','repair-sample');
  const renderValue=()=>{
    const draft=result.snippet(field.value);
    const invalid=Boolean(field.value) && !draft.valid;
    field.setAttribute('aria-invalid',String(invalid));
    send.dataset.ready=String(draft.valid);
    send.disabled=!draft.valid || field.disabled;
    problem.hidden=!invalid;
    problem.textContent=invalid?argumentError(q.typeName,field.value):'';
    preview.replaceChildren(draft.before,el('mark',draft.insert),draft.after);
  };
  const submit=()=>{if(!send.disabled)select({kind:'supply_argument',value:field.value});};
  const keep=el('button','保留原文，自己改');
  keep.type='button';keep.id='repair-manual';
  keep.addEventListener('click',()=>manual(q.callLine));
  field.addEventListener('input',renderValue);
  field.addEventListener('keydown',event=>{
    if(event.isComposing || event.keyCode===229)return;
    if(!boolean && event.key==='Enter'){event.preventDefault();submit();}
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();keep.click();}
  });
  send.addEventListener('click',submit);
  const extra=el('div','','repair-manual');
  if(q.ordinal>1)extra.append(el('span','如果缺的是前面的值，请自己调整顺序。'));
  extra.append(keep);
  group.append(preview,label,row,hint,problem,extra);
  panel.append(group);
  renderValue();
}

function render(panel,source,result,{adopt,select,manual,back}){
  const {state,count,steps,last,warnings}=result;
  const verified=state==='verified',clean=state==='already_passed';
  const q=result.argument;
  const question=q || result.choices?.length;
  const title=q?'给 '+q.functionName+' 补一个参数':question?choiceTitle(result.choices):verified?'建议副本已编译通过':clean?'当前代码已编译通过':'修复暂停，仍有报错';
  const head=el('div','','repair-summary');
  head.append(el('h3',title));
  if(count)head.append(el('span',steps.length+' 轮 · '+count+' 处'));
  panel.dataset.state=state;
  panel.replaceChildren(head);
  const summary=el('p',q?'第 '+q.declarationLine+' 行声明，第 '+q.callLine+' 行调用。'+(q.ordinal>1?'先确认已填参数的顺序。':'请按题目要求填值。'):question?'第 '+last.line+' 行 · '+last.reason+' 选一项只会复编临时副本。':verified?'核对下面的差异。采用后只改编辑框，原文件不变。':
    clean?'不用修改。编译通过后还需核对实际输出。':
    (stopReasons[state]||'检查没有完成。')+' 编辑框没有改动。','repair-summary-text');
  if(warnings)summary.append(' 另有 '+warnings+' 条编译警告。');
  panel.append(summary);
  if(q)showArgument(panel,result,select,manual);
  else if(question)showChoices(panel,result,select,manual);
  if(!question && last && !verified && !clean){
    const next=el('div','','repair-next');
    next.append(el('strong',(steps.length?'最后一轮副本':'当前代码')+' · 第 '+last.line+' 行 · '+last.title),
      el('p',last.reason));
    if(last.action && last.reason!==last.action)next.append(el('p',last.action));
    panel.append(next);
  }
  let copy=source;
  steps.forEach((step,i)=>{copy=showRound(panel,copy,step,i);});
  if(verified && result.candidate===copy){
    const actions=el('div','','repair-actions');
    const use=el('button','采用这 '+count+' 处修改','primary');
    use.type='button';
    use.id='repair-apply';
    use.addEventListener('click',adopt);
    actions.append(use,el('span','尚未运行，可整次撤销'));
    panel.append(actions);
  }else if(count && !question){
    panel.append(el('p','以上仅是临时尝试。请对照原代码逐项处理，未完成的改动不会整批应用。','repair-foot'));
  }
  if(result.selected){
    const other=el('button',result.selected==='supply_argument'?'重新填写参数':'换一种改法','repair-other');
    other.type='button';
    other.addEventListener('click',back);
    (panel.querySelector('.repair-actions')||panel).append(other);
  }
}

export function initRepairUI({editor,context,edits,onBusy,request=fetch}) {
  const strip=$('repair-strip'),panel=$('repair-panel'),start=$('repair-start'),cancel=$('repair-stop');
  const caption=$('repair-caption'),progress=$('repair-progress');
  let active=null, pending=null, retry=null;
  function available(now){
    return Boolean(now.eligible && now.record && now.token && now.version && now.capture &&
      !editor.disabled && !editor.readOnly && !now.loading && !$('workspace').hidden && $('source-entry').hidden);
  }
  function current(task){
    const now=context();
    return task===active && available(now) && now.record===task.record && now.target===task.target && now.ticket===task.ticket &&
      now.token===task.token && now.version===task.version && task.text===editor.value && task.name===now.name;
  }
  function clear(){
    const doing=Boolean(pending);
    const controller=pending;
    pending=null;active=null;
    controller?.abort();
    panel.hidden=true;
    panel.replaceChildren();
    panel.removeAttribute('data-state');
    progress.textContent='';progress.hidden=true;
    if(doing)onBusy();
  }
  function refresh(){
    if(active && !current(active))clear();
    const now=context();
    const clean=now.original && now.record && compileView(now.record).status==='compile_passed';
    strip.hidden=!available(now) || Boolean(clean && !active);
    strip.setAttribute('aria-busy',String(Boolean(pending)));
    start.setAttribute('aria-expanded',String(!panel.hidden));
    start.textContent=pending?'正在复查…':active?'关闭预览':'预览修复';
    start.disabled=Boolean(pending || (!active && (now.busy || !editor.value.trim())));
    caption.textContent=pending?'正在本机编译，不运行程序':active?'仅供核对 · 原文件不变':'只编译可信代码的临时副本，不运行';
    cancel.hidden=!pending;
    for(const ctrl of panel.querySelectorAll('button,input,select'))ctrl.disabled=Boolean(pending || now.busy || ctrl.dataset.ready==='false');
  }
  function focusPanel(){
    const field=panel.querySelector('#repair-value');
    (field||panel).focus({preventScroll:true});
    (field?.closest('.repair-argument')||panel).scrollIntoView({block:field?'center':'nearest'});
  }
  // One in-memory transaction only. A previous result may offer to go
  // back, never apply a new value or change a saved revision on its own.
  function retryOption(source){
    const entry=retry;
    const same=()=>{
      const now=context();
      return entry && entry===retry && source===entry.candidate && editor.value===source &&
        entry.record===now.record && entry.ticket===now.ticket && entry.name===now.name &&
        entry.version===now.version && entry.token===now.token && now.eligible && now.capture;
    };
    if(!same())return null;
    const label=entry.menu.argument?'撤回这次修改，重新填写参数':'撤回这次修改，重新选择';
    return {label,back(){
      const now=context();
      if(!same() || now.busy || !available(now) || pending)return;
      // This exact source was in the editor before adoption. Revert the
      // whole preview, including earlier rounds, and leave history intact.
      editor.setRangeText(entry.text,0,source.length,'preserve');
      editor.dispatchEvent(new Event('input',{bubbles:true}));
      const restored=context();
      // The input handler advances the document ticket on every edit, including this undo.
      if(restored.record!==entry.record || restored.token!==entry.token || restored.version!==entry.version ||
         restored.name!==entry.name || editor.value!==entry.text || !available(restored))return;
      const task={...restored,text:entry.text};
      active=task;
      show(task,entry.menu);
      refresh();focusPanel();
    }};
  }
  function show(task,result){
    if(!current(task))return;
    if(result.choices || result.argument)task.menu=result;
    const ready=()=>!pending && current(task) && !context().busy && task.result===result;
    task.result=result;
    render(panel,task.text,result,{
      adopt:()=>{
        if(!ready())return;
        const saved=result.selected && task.menu && {text:task.text,record:task.record,ticket:task.ticket,
          candidate:result.candidate,name:task.name,token:task.token,version:task.version,menu:task.menu};
        if(edits.applyReview(task.text,result)){
          const now=context();
          retry=saved && saved.record===now.record && saved.name===now.name && saved.candidate===editor.value
            ? {...saved,ticket:now.ticket}:null;
        }
      },
      select:key=>{if(ready())execute(task,key);},
      back:()=>{
        if(!ready() || !task.menu)return;
        show(task,task.menu);
        refresh();focusPanel();
      },
      manual:line=>{
        if(!ready())return;
        clear();refresh();
        editor.focus({preventScroll:true});
        // A line can move after a temporary edit. Only select an original
        // line when there was no preceding round.
        if(!result.steps.length){
          const where=lineRange(editor.value,line);
          if(where)editor.setSelectionRange(where.start,where.end);
        }
        editor.scrollIntoView({block:'center'});
      }
    });
    panel.hidden=false;
    progress.textContent='';progress.hidden=true;
  }
  async function execute(task,key=null){
    if(pending || !current(task))return;
    const controller=new AbortController();
    pending=controller;
    onBusy();refresh();
    try{
      let result;
      if(key!==null){
        progress.textContent=task.menu.argument?'正在复编填好参数的副本…':'正在复编你选的写法，编辑框还没有改动…';
        progress.hidden=false;
        result=await task.menu.choose(editor.value,key,controller.signal);
      }else{
        result=await reviewConfirmedSource({...task,request,signal:controller.signal,
          progress:(i,n)=>{
            if(active!==task){controller.abort();return;}
            if(!current(task)){clear();return;}
            progress.textContent=i?'第 '+i+' / '+MAX_ROUNDS+' 轮复编 · 已在副本试改 '+n+' 处':'正在检查当前代码…';
            progress.hidden=false;
          }});
      }
      if(!current(task) || controller.signal.aborted)return;
      show(task,result);
    }catch(error){
      if(controller.signal.aborted || !current(task))return;
      if(panel.hidden)active=null;
      progress.hidden=false;
      progress.textContent=(error instanceof TypeError?'无法连接本机编译服务，请检查环境。':error.message)+' 编辑框没有改动。';
    }finally{
      if(pending===controller){
        pending=null;
        if(active && !current(task))clear();
        onBusy();refresh();
        if(current(task) && !panel.hidden)focusPanel();
      }
    }
  }
  function run(){
    if(active){if(!pending){clear();refresh();}return;}
    refresh();
    if(strip.hidden || start.disabled)return;
    active={...context(),text:editor.value};
    execute(active);
  }
  function openChoices(record,report){
    refresh();
    const now=context();
    if(!available(now) || now.busy || pending || now.target!==record)return;
    const task={...now,text:editor.value};
    const paused=fromConfirmedRecord({...task,request},record,report);
    if(!paused)return;
    clear();
    active=task;
    show(task,paused);
    refresh();focusPanel();
  }
  cancel.addEventListener('click',()=>{
    clear();refresh();
    progress.textContent='已取消本次预览，保留原代码。';
    progress.hidden=false;
    start.focus({preventScroll:true});
  });
  start.addEventListener('click',run);
  const invalidate=()=>{clear();refresh();};
  const discard=()=>{retry=null;invalidate();};
  editor.addEventListener('input',discard);
  for(const id of ['local-check-run','open-source-entry','tutorial-own','import-source','restore','compile-example']){
    $(id).addEventListener('click',id==='local-check-run'?invalidate:discard);
  }
  document.addEventListener('doctor-page',discard);
  return {refresh,openChoices,retryOption,pending:()=>Boolean(pending)};
}
