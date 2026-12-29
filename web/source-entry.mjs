import {MAX_SOURCE_BYTES} from './report.mjs';
import {validateOwnFile,sourceSnapshot,readSourceResult,ownProgram} from './source-capture.mjs';

const $=id=>document.getElementById(id);
const bytes=text=>new TextEncoder().encode(text).length;
const defaultName='main.cj';

// Keep the previous record, tests and edits intact until we have a verified
// compiler response for exactly the displayed draft. No upload on file choice.
export function initSourceEntry({context,allowReplace,accept,refreshHealth,activate,onVisibility=()=>{}}){
  const panel=$('source-entry'),editor=$('entry-text'),status=$('entry-status'),open=$('open-source-entry');
  const submit=$('entry-compile');
  let name=defaultName,serial=0,reading=false,pending=null,notice='',error=false,invalidFile=false;
  const enabled=()=>Boolean(context().health.sourceCapture && context().health.token);
  const visible=()=>!panel.hidden;
  function message(text='',failed=false){
    notice=text;error=failed;
    refresh();
  }
  function refresh(){
    const {health,busy,record}=context();
    open.hidden=!enabled();
    open.disabled=Boolean(busy||health.busy);
    $('tutorial-own').hidden=open.hidden;
    $('tutorial-own').disabled=open.disabled;
    open.textContent=ownProgram(record)?'检查另一份代码':'检查我的代码';
    $('compile-example').hidden=ownProgram(record);
    $('sample-select').options[0].textContent=ownProgram(record)?'我的程序':'当前载入的记录';
    $('import-source-hint').textContent=enabled()?'导入后先核对内容，确认后只编译副本。':'仅导入自己信任的源码。运行前请先核对副本。';
    if(!visible())return;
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
    editor.focus({preventScroll:true});
  }
  function close(){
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
  async function loadFile(file){
    if(pending || reading)return;
    show();
    const ticket=++serial;
    reading=true;
    message();
    try{
      if(file.size>MAX_SOURCE_BYTES)throw Error('文件超过 64 KiB，请选择小一些的单文件。');
      const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      if(ticket!==serial)return;
      validateOwnFile(file.name,raw);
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
    if(submit.disabled || !visible() || !allowReplace())return;
    const ticket=++serial,controller=new AbortController();
    const original=context(),text=editor.value,file=name;
    pending=controller;
    message();
    try{
      const source=await sourceSnapshot(file,text);
      if(ticket!==serial || controller.signal.aborted)return;
      const response=await fetch('/api/local-sources',{method:'POST',
        headers:{'Content-Type':'application/json','X-Doctor-Token':original.health.token},
        body:JSON.stringify({source,confirmed:true}),signal:controller.signal});
      const data=await response.json();
      if(!response.ok)throw Error(data.error||'编译未完成，请检查本机环境。');
      const result=await readSourceResult(data,source);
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
  $('entry-demo').addEventListener('change',event=>{
    const key=event.target.value;
    event.target.value='';
    if(!Object.hasOwn(starter,key) || editor.value || reading || pending || !visible() ||
       !enabled() || $('entry-demo').hidden)return;
    [name,editor.value]=starter[key];
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    message(key==='argument'?'先点「只编译这份副本」，再点「填写参数 b」。题目要算 2 + 3，请填 3。':
      key==='counter'?'先点「只编译这份副本」，再点代码下方的「预览修复」。':
      '先点「只编译这份副本」，再到报错卡片上选择你想要的写法。');
    submit.focus({preventScroll:true});
  });
  $('entry-clear').addEventListener('click',()=>{reset();editor.focus();});
  $('entry-back').addEventListener('click',()=>{
    if(pending)return;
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
  return {refresh,loadFile,visible,enabled};
}
