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

function render(panel,source,result,{adopt,select,manual,back}){
  const {state,count,steps,last,warnings}=result;
  const verified=state==='verified',clean=state==='already_passed';
  const question=result.choices?.length;
  const title=question?choiceTitle(result.choices):verified?'建议副本已编译通过':clean?'当前代码已编译通过':'修复暂停，仍有报错';
  const head=el('div','','repair-summary');
  head.append(el('h3',title));
  if(count)head.append(el('span',steps.length+' 轮 · '+count+' 处'));
  panel.dataset.state=state;
  panel.replaceChildren(head);
  const summary=el('p',question?'第 '+last.line+' 行 · '+last.reason+' 选一项只会复编临时副本。':verified?'核对下面的差异。采用后只改编辑框，原文件不变。':
    clean?'不用修改。编译通过后还需核对实际输出。':
    (stopReasons[state]||'检查没有完成。')+' 编辑框没有改动。','repair-summary-text');
  if(warnings)summary.append(' 另有 '+warnings+' 条编译警告。');
  panel.append(summary);
  if(question)showChoices(panel,result,select,manual);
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
    const other=el('button','换一种改法','repair-other');
    other.type='button';
    other.addEventListener('click',back);
    (panel.querySelector('.repair-actions')||panel).append(other);
  }
}

export function initRepairUI({editor,context,edits,onBusy,request=fetch}) {
  const strip=$('repair-strip'),panel=$('repair-panel'),start=$('repair-start'),cancel=$('repair-stop');
  const caption=$('repair-caption'),progress=$('repair-progress');
  let active=null, pending=null;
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
    for(const btn of panel.querySelectorAll('button'))btn.disabled=Boolean(pending || now.busy);
  }
  function focusPanel(){
    panel.focus({preventScroll:true});
    panel.scrollIntoView({block:'nearest'});
  }
  function show(task,result){
    if(!current(task))return;
    if(result.choices)task.menu=result;
    const ready=()=>!pending && current(task) && !context().busy && task.result===result;
    task.result=result;
    render(panel,task.text,result,{
      adopt:()=>{if(ready())edits.applyReview(task.text,result);},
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
        progress.textContent='正在复编你选的写法，编辑框还没有改动…';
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
  editor.addEventListener('input',invalidate);
  for(const id of ['local-check-run','open-source-entry','tutorial-own','import-source','restore','compile-example']){
    $(id).addEventListener('click',invalidate);
  }
  document.addEventListener('doctor-page',invalidate);
  return {refresh,openChoices,pending:()=>Boolean(pending)};
}
