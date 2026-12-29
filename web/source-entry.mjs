import {validateOwnFile,ownProgram} from './source-capture.mjs';
import {readBatch,readOwnInput,compileInput,examples} from './source-batch.mjs';
import {togetherDemo} from './together.mjs';
import {initBatchPanel} from './batch-panel.mjs';

const $=id=>document.getElementById(id);
const bytes=text=>new TextEncoder().encode(text).length;
const defaultName='main.cj';

// Keep the previous record, tests and edits intact until we have a verified
// compiler response for exactly the displayed draft. No upload on file choice.
export function initSourceEntry({context,allowReplace,accept,refreshHealth,activate,download,onVisibility=()=>{}}){
  const panel=$('source-entry'),editor=$('entry-text'),status=$('entry-status'),open=$('open-source-entry');
  const submit=$('entry-compile'),demoActions=document.querySelectorAll('[data-batch-demo]');
  const programActions=document.querySelectorAll('[data-together-demo]');
  let name=defaultName,serial=0,reading=false,pending=null,notice='',error=false,invalidFile=false;
  const enabled=()=>Boolean(context().health.sourceCapture && context().health.token);
  const visible=()=>!panel.hidden;
  const batch=initBatchPanel({context,enabled,visible,accept,allowReplace,download,refreshHealth,refreshEntry:refresh,close});
  function message(text='',failed=false){
    notice=text;error=failed;
    refresh();
  }
  function refresh(){
    const {health,busy,record}=context();
    $('source-file').multiple=enabled();
    open.hidden=!enabled() && !batch.active();
    open.disabled=Boolean(busy||health.busy);
    $('tutorial-own').hidden=open.hidden;
    $('tutorial-own').disabled=open.disabled;
    $('tutorial-multiple').hidden=open.hidden;
    for(const action of demoActions){
      action.hidden=open.hidden;
      action.disabled=open.disabled || reading || Boolean(pending);
      action.textContent=batch.active()?'返回本批文件 →':'先试三份练习 →';
    }
    for(const action of programActions){
      action.hidden=!health.together || open.hidden || batch.active();
      action.disabled=open.disabled || reading || Boolean(pending);
    }
    $('entry-together').hidden=!health.together;
    open.textContent=batch.active()?'返回批量检查（'+batch.size()+'）':ownProgram(record)?'检查另一份代码':'检查我的代码';
    $('compile-example').hidden=ownProgram(record);
    $('sample-select').options[0].textContent=ownProgram(record)?'我的程序':'当前载入的记录';
    $('import-source').textContent=batch.active()?'返回本批文件':enabled()?'导入 .cj 文件（可多选）':'导入 .cj 文件';
    $('import-source-hint').textContent=batch.active()?'请先结束本批，再选择其他文件。':enabled()?'导入后先核对内容，确认后只编译副本。':'仅导入自己信任的源码。运行前请先核对副本。';
    if(!visible())return;
    batch.refresh();
    if(batch.active())return;
    const locked=reading || Boolean(pending);
    const text=editor.value;
    const count=text?text.split('\n').length:0;
    let problem='';
    try{if(text)validateOwnFile(name,text);}catch(e){problem=e.message;}
    $('entry-name').textContent=name;
    $('entry-size').textContent=count+' / 200 行 · '+(bytes(text)/1024).toFixed(1)+' / 64 KiB';
    const demo=$('entry-demo');
    demo.hidden=!health.cjdiag?.available || !enabled() || Boolean(text) || invalidFile;
    demo.disabled=locked;
    $('entry-review-hint').hidden=!health.cjdiag?.available || !enabled();
    $('entry-clear').disabled=locked || !text;
    $('entry-pick').disabled=locked;
    $('entry-back').disabled=Boolean(pending);
    $('entry-cancel').hidden=!pending;
    editor.readOnly=locked;
    submit.disabled=locked || invalidFile || !enabled() || busy || health.busy || !text.trim() || Boolean(problem);
    submit.textContent=pending?'正在编译…':'只编译这份副本';
    status.textContent=reading?'正在读取文件…':pending?'在临时目录编译，完成后删除副本。':
      problem || notice || (!enabled()?'本机编译未就绪。请展开下方环境详情。':
        busy || health.busy?'请等待上一项任务结束。':'请只检查自己信任的代码。');
    status.toggleAttribute('data-error',Boolean(problem||error));
  }
  function show(){
    panel.hidden=false;
    $('workspace').setAttribute('data-entering-source','');
    refresh();
    panel.scrollIntoView({block:'start'});
    if(!batch.active())editor.focus({preventScroll:true});
  }
  function close(){
    batch.hideWarning();
    ++serial;
    panel.hidden=true;
    reading=false;
    $('workspace').removeAttribute('data-entering-source');
    onVisibility();
    refresh();
  }
  function reset(){
    ++serial;
    name=defaultName;
    invalidFile=false;
    editor.value='';
    message();
  }
  async function loadFiles(files,demo=false){
    if(pending || reading || !enabled() || batch.active())return;
    show();
    const ticket=++serial;
    reading=true;
    message();
    try{
      const rows=await readBatch(files);
      if(ticket!==serial || !visible())return;
      if(!enabled())throw Error('编译环境已变化。请检查后重新选择文件。');
      batch.set(rows,demo);
    }catch(e){
      if(ticket===serial){notice=e.message;error=true;}
    }finally{
      if(ticket===serial){reading=false;refresh();}
    }
  }
  async function loadFile(file){
    if(pending || reading || batch.active())return;
    show();
    const ticket=++serial;
    reading=true;
    message();
    try{
      const raw=await readOwnInput(file);
      if(ticket!==serial)return;
      editor.value=raw;
      invalidFile=false;
      name=file.name;
      notice='已读取到页面。请先核对内容，再点击编译。';
    }catch(e){
      if(ticket!==serial)return;
      invalidFile=true;
      notice=e instanceof TypeError?'请将文件另存为 UTF-8 后再选择。':e.message;
      error=true;
    }finally{
      if(ticket===serial){reading=false;refresh();}
    }
  }
  async function check(){
    refresh();
    if(submit.disabled || !visible() || batch.active() || !allowReplace())return;
    const ticket=++serial,controller=new AbortController();
    const original=context(),text=editor.value,file=name;
    pending=controller;
    message();
    try{
      const result=await compileInput(file,text,original.health.token,controller.signal);
      const now=context();
      if(ticket!==serial || controller.signal.aborted)return;
      if(editor.value!==text || name!==file || now.record!==original.record || now.editor!==original.editor ||
          now.ticket!==original.ticket || now.health.token!==original.health.token || $('workspace').hidden)
        throw Error('页面或编辑内容已切换，已放弃旧结果。请重新确认。');
      pending=null;
      close();
      reset();
      accept(result);
    }catch(e){
      if(ticket===serial && !controller.signal.aborted){
        notice=e instanceof TypeError?'无法连接本机编译服务，请检查环境。':e.message;
        error=true;
      }
    }finally{
      if(pending===controller){
        pending=null;
        refresh();
        await refreshHealth();
      }
    }
  }
  $('tutorial-own').addEventListener('click',()=>{activate();show();});
  document.addEventListener('doctor-page',event=>{
    if(visible() && event.detail!=='/diagnostics'){
      pending?.abort();
      batch.stop();
      close();
    }
  });
  open.addEventListener('click',show);
  $('entry-pick').addEventListener('click',()=>$('source-file').click());
  const starter={
    counter:['counter.cj','main() {\n    let count： Int64 = three\n    count += 1\n    println（“你好，仓颉！”）\n    println(count)\n}'],
    output:['word.cj','main() {\n    println(three)\n}'],
    argument:['add.cj','func add(a: Int64, b: Int64): Int64 { a + b }\nmain() {\n    // 目标是算出 2 + 3\n    println(add(2))\n}'],
    condition:['condition.cj','main() {\n    let n = -2\n    if (n) {\n        println("进入分支")\n    } else {\n        println("跳过分支")\n    }\n}'],
    index:['scores.cj','main() {\n    let scores = [52, 81, 94, 66]\n    println(scores[4])\n}']
  };
  function tryBatch(shared=false){
    if(batch.active()){show();return;}
    const inputs=shared?togetherDemo:examples;
    return loadFiles(inputs.map(([file,text])=>new File([text],file,{type:'text/plain'})),shared?'together':true);
  }
  for(const action of [...demoActions,...programActions])action.addEventListener('click',async()=>{
    const shared=action.hasAttribute('data-together-demo');
    const before=serial;
    await activate();
    if(before!==serial || $('workspace').hidden || visible())return;
    if(shared && !context().health.together){
      $('feedback').textContent='一起编译需要仓颉 SDK 1.0.5 和 cjdiag 0.14.0。可使用新版 Windows 离线工作台。';
      $('feedback').hidden=false;
      return;
    }
    if(!enabled() && !batch.active()){
      $('feedback').textContent='批量检查需要本机仓颉编译器。请打开环境详情，或使用附带编译器的 Windows 离线包。';
      $('feedback').hidden=false;
      return;
    }
    tryBatch(shared);
  });
  $('entry-demo').addEventListener('change',event=>{
    const key=event.target.value;
    event.target.value='';
    if(editor.value || reading || pending || !visible() || batch.active() ||
       !enabled() || $('entry-demo').hidden)return;
    if(key==='batch')return tryBatch();
    if(key==='together' && context().health.together)return tryBatch(true);
    if(!Object.hasOwn(starter,key))return;
    [name,editor.value]=starter[key];
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    message(key==='argument'?'先点「只编译这份副本」，再点「填写参数 b」。题目要算 2 + 3，请填 3。':
      key==='counter'?'先点「只编译这份副本」，再点代码下方的「预览修复」。':
      '先点「只编译这份副本」，再到报错卡片上选择你想要的写法。');
    submit.focus({preventScroll:true});
  });
  $('entry-clear').addEventListener('click',()=>{reset();editor.focus();});
  $('entry-back').addEventListener('click',()=>{
    if(pending || batch.pending())return;
    close();
    open.focus();
  });
  $('entry-cancel').addEventListener('click',()=>{
    if(!pending)return;
    ++serial;
    pending.abort();
    message('已取消编译，草稿保留在本页。');
  });
  editor.addEventListener('input',()=>{
    if(pending || reading)return;
    invalidFile=false;
    if(!editor.value)name=defaultName;
    message();
  });
  submit.addEventListener('click',check);
  return {refresh,loadFile,loadFiles,visible,enabled,guidance:batch.guidance,hasUnexported:batch.hasUnexported,choose:()=>batch.active()?show():$('source-file').click()};
}
