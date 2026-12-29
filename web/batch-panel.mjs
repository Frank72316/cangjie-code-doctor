import {checkItem,forgetResult,countRows,batchSummary,readyToCheck,revisedText} from './source-batch.mjs';
import {initTogetherPanel} from './together-panel.mjs';
import {batchReport} from './batch-report.mjs';
import {eligibleCopies,sourceArchive} from './batch-copies.mjs';
import {validateOwnFile} from './source-capture.mjs';

const $=id=>document.getElementById(id);
const labels={pending:'等你确认',compile_passed:'编译通过',compile_failed:'编译报错',input_error:'文件无效',tool_error:'检查未完成'};
const number=row=>String(row.index).padStart(2,'0');
const title=row=>row.firstErrorLine?'第 '+row.firstErrorLine+' 行 · '+row.detail:row.detail;
const put=(id,s)=>{if($(id).textContent!==s)$(id).textContent=s;};

function preview(text,line) {
  const area=$('batch-code');
  area.hidden=text===null;
  area.replaceChildren();
  if(text===null)return;
  const lines=text.split('\n');
  for(const [i,s] of lines.entries()){
    const el=document.createElement('span');
    el.dataset.line=String(i+1);
    if(i+1===line)el.className='batch-error-line';
    el.textContent=s+(i+1<lines.length?'\n':'');
    area.append(el);
  }
  area.scrollTop=0;
  area.scrollLeft=0;
  const mark=area.querySelector('.batch-error-line');
  if(mark)area.scrollTop=Math.max(0,mark.offsetTop-area.clientHeight/3);
}

// Only the active tab knows the correspondence between list positions and files.
// Previous source, tests and editor are replaced only on an explicit open action.
export function initBatchPanel({context,enabled,visible,accept,allowReplace,download,refreshHealth,refreshEntry,close}){
  let rows=[],selected=null,version=null,running=null,current=null,note='',view=null;
  const list=$('batch-list');
  const active=()=>rows.length>0;
  const exported=new WeakSet();
  const unsent=()=>rows.filter(row=>row.rechecked && row.record && !exported.has(row.record));
  const hideWarning=()=>{$('batch-exit').hidden=true;put('batch-warning','');};
  const available=()=>enabled() && !context().busy && !context().health.busy;
  const together=initTogetherPanel({context,visible,download,refreshHealth,refreshEntry,hideWarning});
  const focus=()=>together.active()?together.focus():list.children[selected?.index-1]?.focus({preventScroll:true});
  const switchable=()=>active() && context().health.together && rows.every(r=>typeof r.text==='string' &&
    !r.rechecked && revisedText(r,context())===null);
  function changeMode(shared){
    if(!visible() || !switchable() || Boolean(running) || together.pending() || together.active()===shared)return;
    if(!shared && together.changed())return;
    hideWarning();
    if(shared)together.start(rows,false);
    else together.reset();
    refreshEntry();
    focus();
  }
  $('mode-together').addEventListener('click',()=>changeMode(true));
  $('mode-separate').addEventListener('click',()=>changeMode(false));

  // A jump selects another preview only. Opening it in the editor is a
  // separate action and still checks for unsaved changes.
  function nextFailure(){
    if(!selected || selected.status!=='compile_passed' || running ||
        revisedText(selected,context())!==null)return null;
    return [...rows.slice(selected.index),...rows.slice(0,selected.index-1)]
      .find(row=>row.status==='compile_failed')??null;
  }
  function populate(){
    list.replaceChildren();
    for(const row of rows){
      const b=document.createElement('button');
      b.type='button';
      const id=document.createElement('span'),name=document.createElement('span'),status=document.createElement('span');
      id.textContent=number(row);id.className='batch-id';
      name.textContent=row.name;name.dir='auto';name.className='batch-file';
      status.className='batch-badge';
      b.append(id,name,status);
      b.addEventListener('click',()=>{hideWarning();selected=row;refresh();});
      list.append(b);
    }
  }

  function refresh(){
    const show=active();
    $('source-batch').hidden=!show;
    $('source-entry').toggleAttribute('data-batch',show);
    $('entry-back').disabled=Boolean(running)||together.pending();
    put('entry-title',show?'批量检查':'检查我的代码');
    put('entry-back',show?'返回当前代码':'返回原来的代码');
    if(!show)return;
    const state=context(),shared=together.active(),locked=Boolean(running)||together.pending();
    $('program-modes').hidden=!shared && !switchable();
    $('mode-separate').setAttribute('aria-pressed',String(!shared));
    $('mode-together').setAttribute('aria-pressed',String(shared));
    $('mode-separate').disabled=locked || (shared && together.changed());
    $('mode-together').disabled=locked || !state.health.together;
    $('program-panel').hidden=!shared;
    $('independent-panel').hidden=shared;
    $('batch-end').disabled=locked;
    if(shared){
      $('batch-status').hidden=true;
      put('entry-title','一起编译');
      put('batch-summary','同一个程序 · '+rows.length+' 个文件');
      together.refresh();
      return;
    }
    const {passed,failed,unchecked}=countRows(rows);
    const plan=rows.filter(readyToCheck);
    const pending=rows.some(row=>row.status==='pending');
    const unused=rows.filter(row=>row.status==='input_error').length;
    const completed=rows.length-unchecked;
    const suffix=unused?'，跳过 '+unused+' 份无效文件':'';
    put('batch-summary',!completed && pending && !locked?'已选 '+rows.length+' 份独立程序'+suffix:
      '通过 '+passed+' 份　报错 '+failed+' 份　未完成 '+unchecked+' 份');
    for(const row of rows){
      const b=list.children[row.index-1];
      b.dataset.state=row===current?'checking':row.status;
      b.setAttribute('aria-pressed',String(row===selected));
      const status=row===current?'编译中…':row.status==='compile_failed' && row.firstErrorLine?
        '报错 · 第 '+row.firstErrorLine+' 行':labels[row.status];
      const marker=row.rechecked?'已复查 · ':'';
      if(b.lastChild.textContent!==marker+status)b.lastChild.textContent=marker+status;
    }
    $('batch-end').disabled=locked;
    $('batch-stop').hidden=!locked;
    $('batch-check').hidden=locked || !plan.length;
    $('batch-check').disabled=!available();
    put('batch-check',(pending?(completed?'继续编译':'逐份编译'):'重试未完成的')+'（'+plan.length+' 份）');
    $('batch-report').hidden=locked || pending;
    $('batch-export').hidden=locked || pending;
    const copies=eligibleCopies(rows,state);
    $('batch-copies').hidden=locked || !copies.length;
    $('batch-copy-hint').hidden=$('batch-copies').hidden;
    put('batch-copies','下载已复查副本（'+copies.length+' 份）');
    put('batch-copy-hint',copies.length?'ZIP 含源码，仅收录复查通过的第 '+copies.map(r=>r.index).join('、')+' 份。文件按序号命名。':'');
    put('batch-caption',pending?'请先点文件名核对代码，只检查你信任的程序。逐份编译，不合并、不运行。':
      '用浏览器打开报告可打印前后对照。报告和 JSON 均不含文件名或源码。结束本批或刷新后清空列表。');

    const changed=revisedText(selected,state);
    let problem='';
    if(changed!==null){
      try{validateOwnFile(selected.name,changed);}catch(e){problem=e.message;}
    }
    const text=changed??selected.text??null;
    const line=changed===null?selected.firstErrorLine:0;
    put('batch-name',number(selected)+'  '+selected.name);
    put('batch-version',changed!==null?'编辑中 · 尚未计入':selected.rechecked?'已复查的副本':
      selected.text!==undefined?'原始副本':'未读入');
    if(!view || selected!==view.row || text!==view.text || line!==view.line){
      preview(text,line);
      view={row:selected,text,line};
    }
    const next=nextFailure();
    $('batch-next').hidden=!next;
    $('batch-open').classList.toggle('primary',!next);
    if(next)put('batch-next','查看第 '+next.index+' 份报错 →');
    const guidance=!locked && changed===null && selected.status==='compile_failed'?selected.hint?.body:'';
    $('batch-guidance').hidden=!guidance;
    put('batch-guidance',guidance||'');
    $('batch-open').hidden=locked || !selected.record || changed!==null;
    $('batch-open').disabled=Boolean(state.busy || state.health.busy);
    put('batch-open',selected.status==='compile_failed'?'打开诊断并修复 →':'打开这份程序 →');
    $('batch-recheck').hidden=locked || changed===null;
    $('batch-recheck').disabled=!available() || Boolean(problem);
    put('batch-heading',changed!==null?'当前代码有修改':title(selected) || '先核对这份代码');
    put('batch-tip',changed!==null?problem || '复查只编译上方显示的副本。拿到结果后才更新汇总，原文件保持不变。':
      selected.record?selected.status==='compile_failed'?
        (selected.demo && !selected.rechecked?(selected.index===3?'练习目标是算出 2 + 3，给参数 b 填 3。':'练习目标是输出数字 3。'):'')+
        '修改后点「返回批量检查」，只复查这一份。':
        '编译通过只说明编译器接受了这份代码。请在单份页面核对输出。':
      selected.status==='input_error'?'这份文件不会提交编译。请核对格式后重新选择。':
      selected.status==='tool_error'?'其余文件的结果已保留，检查环境后可单独重试。':
        switchable()?'每份都要有独立的 main。若共用一个 main，点上方「同一个程序」。':'每份都要有独立的 main。');
    put('batch-status',note || (pending?'仅在本页预览，点击编译后才会把代码发给本机编译器。':''));
    $('batch-status').hidden=!$('batch-status').textContent;
  }

  function set(items,demo){
    for(const row of items)row.demo=demo===true;
    if(demo==='together' && context().health.together)together.start(items,true);
    rows=items;version=context().health.cjdiag?.available?context().health.cjdiag.version:null;
    selected=rows[0];note='';view=null;
    populate();
    refreshEntry();
    focus();
  }
  function stop(){
    together.stop();
    if(!running)return;
    running.abort();running=null;current=null;
    note='已停止。已完成的结果仍在列表中，其余文件没有计入通过或报错。';
    refreshEntry();
  }

  async function run(update=false){
    if(!active() || !visible() || running || together.active() || !available())return;
    const start=context(),revision=update?revisedText(selected,start):null;
    if(update && revision===null)return;
    const queue=update?[selected]:rows.filter(readyToCheck);
    if(!queue.length)return;
    if(update){
      try{validateOwnFile(selected.name,revision);}catch(e){note=e.message;refresh();return;}
    }
    hideWarning();
    const controller=new AbortController();
    running=controller;
    const ok=()=>{
      const now=context();
      return running===controller && !controller.signal.aborted && visible() && enabled() &&
        !$('workspace').hidden && now.ticket===start.ticket && now.record===start.record &&
        now.editor===start.editor && now.name===start.name && now.health.token===start.health.token;
    };
    try{
      for(const [i,row] of queue.entries()){
        if(!ok()){note='页面或内容已切换，本次未完成的结果已放弃。';return;}
        current=row;
        note=update?'正在复查第 '+row.index+' 份副本…':'正在编译第 '+(i+1)+' / '+queue.length+' 份。随时可以停止。';
        refresh();
        let result;
        try{
          result=await checkItem(row.name,revision??row.text,start.health,controller.signal);
        }catch(e){
          if(controller.signal.aborted)return;
          const detail=e instanceof TypeError?'无法连接本机编译服务。':e.message;
          if(update){note=detail+' 暂时保留上一次的汇总。';return;}
          result={status:'tool_error',detail};
        }
        if(!ok()){note='内容已切换，未采用延迟返回的结果。';return;}
        if(!row.first)row.first={status:result.status,firstErrorLine:result.firstErrorLine,hint:{kind:result.hint?.kind}};
        forgetResult(row.record);
        Object.assign(row,result);
        if(update)row.rechecked=true;
      }
      if(!update)selected=rows.find(r=>r.status==='compile_failed') || rows.find(r=>!r.record) || rows[0];
      note=update?'已更新第 '+queue[0].index+' 份的编译结果。其他文件没有重新编译。':
        countRows(rows).failed?'检查完成，原件没有改动。点文件名可以切换。':
        countRows(rows).unchecked?'检查已结束，未完成的项目不计入编译通过。':'全部编译通过。本批没有运行任何程序。';
    }finally{
      if(running===controller){
        current=null;running=null;refreshEntry();
        if(visible())focus();
      }
      await refreshHealth();
    }
  }

  function end(){
    if(!active() || running || together.pending() || !visible())return;
    together.reset();
    hideWarning();
    for(const row of rows)forgetResult(row.record);
    rows=[];selected=null;view=null;note='';version=null;
    list.replaceChildren();preview(null,0);
    for(const id of ['batch-name','batch-heading','batch-guidance','batch-tip','batch-status','batch-summary','batch-copy-hint'])put(id,'');
    refreshEntry();
    $('entry-text').focus();
  }
  $('batch-end').addEventListener('click',()=>{
    if(!active() || running || together.pending() || !visible())return;
    if(together.hasUnexported()){
      $('batch-exit').hidden=false;
      put('batch-warning','有修改还没下载。可以逐份另存草稿，或一起编译通过后下载整组副本。清空列表会丢失这些修改。');
      $('batch-keep').focus();
      return;
    }
    const pending=unsent();
    if(!pending.length){end();return;}
    $('batch-exit').hidden=false;
    put('batch-warning','第 '+pending.map(row=>row.index).join('、')+' 份改动尚未从这里导出。清空列表后无法在本批找回。'+
      '可先下载复查通过的副本，其他副本可逐份打开，在「源码操作」中另存。');
    $('batch-keep').focus();
  });
  $('batch-keep').addEventListener('click',()=>{hideWarning();focus();});
  $('batch-discard').addEventListener('click',()=>{if(!$('batch-exit').hidden)end();});
  $('batch-check').addEventListener('click',()=>run());
  $('batch-recheck').addEventListener('click',()=>run(true));
  $('batch-stop').addEventListener('click',stop);
  $('batch-next').addEventListener('click',()=>{
    const next=nextFailure();
    if(!visible() || !next)return;
    hideWarning();selected=next;refresh();focus();
  });
  $('batch-open').addEventListener('click',()=>{
    if(running || !visible() || !selected?.record || revisedText(selected,context())!==null)return;
    const state=context();
    const kept=rows.find(row=>row.rechecked && row.opened===state.record && row.name===state.name &&
      row.record?.source?.text===state.editor && row.text===state.editor);
    if(!allowReplace(kept?'第 '+kept.index+' 份的复查副本仍在本批列表中。切换会替换编辑框，结束本批前请下载要保留的副本。继续打开第 '+selected.index+' 份吗？':undefined))return;
    hideWarning();
    selected.opened=selected.record;
    close();
    accept(selected.record);
  });
  $('batch-report').addEventListener('click',()=>{
    if(!active() || !visible() || running || rows.some(row=>row.status==='pending'))return;
    download('cjdiag-report.html',batchReport(rows,version),'text/html;charset=utf-8');
    note='已导出首次与当前结果，可在浏览器里打开并打印。';
    refresh();
  });
  $('batch-copies').addEventListener('click',async()=>{
    if(!active() || !visible() || running || $('batch-copies').hidden)return;
    const saved=rows,initial=context();
    const toExport=eligibleCopies(rows,initial).map(row=>row.record);
    try{
      const archive=await sourceArchive(saved,initial);
      if(saved!==rows || !visible() || running || initial.ticket!==context().ticket ||
         initial.editor!==context().editor || initial.record!==context().record)return;
      const now=eligibleCopies(rows,context());
      if(now.length!==toExport.length || now.some((row,i)=>row.record!==toExport[i]))return;
      download('cjdiag-copies.zip',archive,'application/zip');
      for(const record of toExport)exported.add(record);
      hideWarning();
      note='已导出复查通过的副本，ZIP 含源码。原文件保持不变。';
    }catch{note='无法确认副本内容，请重新复查后下载。';}
    refresh();
  });
  $('batch-export').addEventListener('click',()=>{
    if(!active() || !visible() || running || rows.some(row=>row.status==='pending'))return;
    download('cjdiag-batch.json',JSON.stringify(batchSummary(rows,version),null,2)+'\n','application/json');
    note='已导出每一项最近一次检查的结果。尚未复查的编辑不计入汇总。';
    refresh();
  });
  function guidance(){
    const state=context();
    const row=rows.find(item=>item.opened && item.opened===state.record && item.name===state.name);
    if(!row)return null;
    const prefix='第 '+row.index+' / '+rows.length+' 份';
    if(revisedText(row,state)!==null)return [prefix+' · 副本有改动',
      '点「返回批量检查」→「复查并更新这一项」。只重新编译这份副本。'];
    if(row.rechecked && row.record!==state.record)return [prefix+' · '+labels[row.status],
      '列表已更新。当前诊断仍对应修改前的记录，从「返回批量检查」可以打开新结果或下载副本。'];
    if(row.status==='compile_passed')return [prefix+' · 编译通过',
      '仅编译，没有运行。可在下方核对实际输出，或返回批量检查继续处理其他文件。'];
    if(!row.demo || row.rechecked)return null;
    if(row.index===2)return [prefix+' · 把数量设成数字 3',
      '点「预览修复」，核对把 three 改成数字 3 后采用，再返回批量检查。'];
    if(row.index===3)return [prefix+' · 算出 2 + 3',
      '点「填写参数 b」，填 3 并复编。确认 add(2, 3) 后采用，再返回批量检查。'];
    return null;
  }
  return {active,refresh,stop,set,guidance,hideWarning,hasUnexported:()=>unsent().length>0||together.hasUnexported(),size:()=>rows.length,pending:()=>Boolean(running)||together.pending()};
}
