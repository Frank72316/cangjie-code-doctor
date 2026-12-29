import {validateOwnFile} from './source-capture.mjs';
import {compileTogether,partName,pointOffset} from './together.mjs';
import {programArchive} from './batch-copies.mjs';

const $=id=>document.getElementById(id);
const put=(id,text)=>{if($(id).textContent!==text)$(id).textContent=text;};
const levels={error:'错误',warning:'警告',note:'提示'};
const roles={primary:'报错位置',candidate:'候选声明',conflict:'冲突声明',package:'另一份包声明',related:'相关位置'};
const number=i=>String(i+1).padStart(2,'0');
function element(tag,text){
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}

// Program drafts are separate from independent exercises and the single-file editor.
// No cached result survives a change to ANY source in this group.
export function initTogetherPanel({context,visible,download,refreshHealth,refreshEntry,hideWarning}){
  const editor=$('program-text'),tabs=$('program-files'),side=$('program-issues'),gutter=$('program-numbers');
  let parts=[],selected=0,report=null,pending=null,note='',demo=false,point=null,issueIndex=0;
  const active=()=>parts.length>0;
  const changed=()=>parts.some(p=>p.text!==p.original);
  const hasUnexported=()=>parts.some(p=>p.text!==p.original && p.text!==p.saved);
  const focus=()=>tabs.children[selected]?.focus({preventScroll:true});
  const texts=()=>parts.map(p=>p.text);
  function invalid(){
    for(const [i,part] of parts.entries()){
      try{validateOwnFile(part.name,part.text);}
      catch(e){return '第 '+(i+1)+' 份文件需要修改。'+e.message;}
    }
    return '';
  }
  function drawNumbers(){
    const lines=editor.value.split('\n').length;
    gutter.textContent=Array.from({length:lines},(_,i)=>i+1).join('\n');
    gutter.scrollTop=editor.scrollTop;
    if(point){
      editor.style.setProperty('--program-line',String(point.line-1));
      editor.dataset.mark=point.role==='primary'?'issue':'link';
    }else delete editor.dataset.mark;
    put('program-position',point?'第 '+point.line+' 行 · '+roles[point.role]:lines+' 行 · '+
      (parts[selected].text===parts[selected].original?'原始副本':'已修改'));
  }
  function select(i,where=null,jump=false){
    if(!parts[i])return;
    if(i!==selected || editor.value!==parts[i].text){
      editor.value=parts[i].text;
      editor.scrollTop=0;
      editor.scrollLeft=0;
    }
    selected=i;
    point=where;
    drawNumbers();
    if(where){
      const {cursor}=pointOffset(parts,where,Object.keys(roles));
      const lineHeight=parseFloat(getComputedStyle(editor).lineHeight)||24;
      if(jump)editor.focus({preventScroll:true});
      editor.setSelectionRange(cursor,cursor);
      editor.scrollTop=Math.max(0,(where.line-1)*lineHeight-editor.clientHeight/3);
      gutter.scrollTop=editor.scrollTop;
      // Allow keyboard navigation to reach a distant column on very long lines.
      if(jump)editor.scrollIntoView({block:'nearest'});
    }
    refresh();
  }
  function drawIssue(){
    side.replaceChildren();
    if(!report?.issues.length)return;
    const current=report;
    const issue=current.issues[issueIndex];
    if(current.issues.length>1){
      const picker=document.createElement('select');
      picker.setAttribute('aria-label','选择一条诊断');
      for(const [i,d] of current.issues.entries()){
        const place=d.location?'文件 '+d.location.part+' 第 '+d.location.line+' 行':'位置待核对';
        picker.append(new Option((i+1)+' · '+place+' · '+d.title,i));
      }
      picker.value=String(issueIndex);
      picker.addEventListener('change',()=>{
        if(current!==report)return;
        issueIndex=picker.selectedIndex;
        const at=current.issues[issueIndex].location;
        select(at?at.part-1:selected,at);
        drawIssue();
        side.querySelector('select')?.focus({preventScroll:true});
      });
      side.append(picker);
    }
    const title=element('h3',levels[issue.severity]+' · '+issue.title);
    title.dataset.level=issue.severity;
    side.append(title,element('p',issue.reason));
    for(const where of [issue.location,...issue.references]){
      if(!where)continue;
      const name=parts[where.part-1].name;
      const label=where.role==='primary' && issue.severity!=='error'?'提示位置':roles[where.role];
      const btn=element('button',label+' → '+number(where.part-1)+' '+name+' · 第 '+where.line+' 行');
      btn.type='button';
      btn.dir='auto';
      btn.className='program-link';
      btn.addEventListener('click',()=>{
        if(current!==report || !visible())return;
        hideWarning();
        select(where.part-1,where,true);
      });
      side.append(btn);
    }
    if(issue.location===null)side.append(element('p','无法核对位置，请看编译器原文。'));
    const tip=demo && !changed() && issue.code==='sema_wrong_number_of_arguments'?
      '先看候选声明，再点报错位置回到入口。题目要算 2 + 3，请把 add(2) 改成 add(2, 3)，再一起编译。':issue.action;
    if(tip && tip!==issue.reason)side.append(element('p',tip));
    const details=document.createElement('details');
    details.append(element('summary','编译器原文'),element('pre',[issue.code,issue.message,issue.hint].filter(Boolean).join('\n')));
    side.append(details);
  }
  function refresh(){
    if(!active())return;
    const busy=!!pending, state=context(),problem=invalid(),success=report?.status==='compile_passed';
    const ready=state.health.together && state.health.token && !state.health.busy && !state.busy;
    const item=parts[selected];
    for(const [i,part] of parts.entries()){
      const b=tabs.children[i];
      b.setAttribute('aria-pressed',String(i===selected));
      b.textContent=number(i)+' '+part.name+(part.text!==part.original?' · 已改':'');
    }
    editor.readOnly=busy;
    $('program-save').hidden=busy || success || item.text===item.original || !item.text.trim();
    $('program-undo').hidden=busy || (item.text===item.original && item.redo===null);
    put('program-undo',item.text===item.original?'找回刚才的修改':'恢复这份原文');
    $('program-check').hidden=busy;
    $('program-check').disabled=!ready || !!problem;
    put('program-check',changed()||report?'重新编译整组':'一起编译');
    $('program-stop').hidden=!busy;
    $('program-zip').hidden=busy || !success;
    $('program-check').classList.toggle('primary',!success);
    $('program-zip').classList.toggle('primary',success);
    const task=demo?'任务是计算 2 + 3。entry.cj 调用函数，math.cj 定义函数。':
      '只选同一包里共用一个 main 的可信文件。依赖其他包或构建配置时，请回原工程构建。';
    put('program-task',task+(changed()?' 有改动时先下载副本。要切回独立练习，请先恢复原文。':' 核对副本后一起编译，不运行、不改原件。'));
    const status=$('program-status');
    status.dataset.state=problem?'error':busy?'busy':success?'pass':report?'error':'idle';
    const extra=report?.truncated?' 仅显示前 64 条。':report?.parseState==='partial'?' 编译器只返回部分诊断。':'';
    const result=success?'整组编译通过，尚未运行。'+(report.issues.length?'另有 '+report.issues.length+' 条提示。':'')+
      '下载的 ZIP 会包含全部源码，按序号命名。':report?'整组编译未通过。点击下方位置可跳到对应代码。':'';
    put('program-status',busy?'正在本机一起编译 '+parts.length+' 份副本…':problem || note ||
      result+extra || (!state.health.together?'本机一起编译暂不可用，副本仍在。':
        '核对每个文件，再点「一起编译」。文件名留在当前页面。'));
  }
  function reset(){
    pending?.abort();pending=null;
    parts=[];selected=0;point=null;report=null;note='';demo=false;
    editor.value='';delete editor.dataset.mark;
    tabs.replaceChildren();side.replaceChildren();gutter.replaceChildren();
    for(const name of ['program-status','program-position','program-task'])put(name,'');
  }
  function start(rows,example){
    reset();
    demo=example;
    parts=rows.map(r=>({name:r.name,original:r.text,text:r.text,redo:null,saved:null}));
    for(const i of parts.keys()){
      const b=document.createElement('button');
      b.type='button';b.dir='auto';
      b.addEventListener('click',()=>{hideWarning();select(i);});
      tabs.append(b);
    }
    select(0);
  }
  function invalidate(){
    report=null;point=null;note='内容已改动，请重新编译整组。';
    hideWarning();
    side.replaceChildren();
    drawNumbers();
    refreshEntry();
  }
  function stop(){
    if(!pending)return;
    pending.abort();pending=null;note='已经停止。本批草稿仍在，尚未确认编译结果。';
    refreshEntry();
  }
  async function run(){
    if(!visible() || !active() || pending || invalid() || $('program-check').disabled)return;
    const state=context(),token=state.health.token,version=state.health.cjdiag?.version,inputs=texts();
    const controller=new AbortController();
    pending=controller;note='';point=null;report=null;side.replaceChildren();hideWarning();
    drawNumbers();refreshEntry();
    try{
      const data=await compileTogether(inputs,{token,version,signal:controller.signal});
      if(pending!==controller)return;
      const now=context();
      if(!visible() || now.health.token!==token || now.health.cjdiag?.version!==version || !now.health.together ||
          now.ticket!==state.ticket || now.record!==state.record || now.editor!==state.editor ||
          inputs.some((text,i)=>text!==parts[i]?.text) || editor.value!==parts[selected].text)
        throw Error('页面或代码已发生变化，请重新编译。');
      report=data;
      issueIndex=Math.max(0,report.issues.findIndex(d=>d.severity==='error'));
      const at=report.issues[issueIndex]?.location;
      if(at)select(at.part-1,at);
      drawIssue();
    }catch(e){
      if(controller===pending)note=e instanceof TypeError?'没有连接到本机服务，草稿已保留。':e.message;
    }finally{
      if(controller===pending){
        pending=null;
        refreshEntry();
        await refreshHealth();
      }
    }
  }
  editor.addEventListener('scroll',()=>{gutter.scrollTop=editor.scrollTop;});
  editor.addEventListener('input',()=>{
    if(!active() || pending)return;
    const part=parts[selected];
    part.text=editor.value;part.redo=null;
    invalidate();
  });
  $('program-undo').addEventListener('click',()=>{
    if(pending || !active() || !visible())return;
    const p=parts[selected];
    if(p.text!==p.original){p.redo=p.text;p.text=p.original;}
    else if(p.redo!==null){p.text=p.redo;p.redo=null;}
    editor.value=p.text;
    invalidate();
  });
  $('program-save').addEventListener('click',()=>{
    if(!active() || pending || !visible() || $('program-save').hidden)return;
    const p=parts[selected];
    download(partName(selected),p.text,'text/plain;charset=utf-8');
    p.saved=p.text;
    hideWarning();note='已请求下载当前草稿。它可能仍有错误，修改后请重新编译。';
    refresh();
  });
  $('program-zip').addEventListener('click',async()=>{
    if(!report || pending || !visible() || $('program-zip').hidden)return;
    const current=report;
    try{
      const archive=await programArchive(texts(),current,context().health.cjdiag.version);
      if(current!==report || pending || !visible())return;
      download('cjdiag-program.zip',archive,'application/zip');
      for(const part of parts)part.saved=part.text;
      hideWarning();note='已请求下载整组源码。解压后请保留全部文件，一起编译。程序尚未运行。';
    }catch{if(report===current)note='无法核对源码，请重新编译整组。';}
    refresh();
  });
  $('program-check').addEventListener('click',run);
  $('program-stop').addEventListener('click',stop);
  return {active,focus,refresh,reset,start,stop,changed,hasUnexported,pending:()=>!!pending};
}
