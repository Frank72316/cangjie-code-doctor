import {programs} from './library-programs.mjs';

const $=id=>document.getElementById('lib-'+id);
const put=(tag,value)=>{$(tag).textContent=value;};
const archive='/downloads/cjdiag-starter.zip';
const modes={starter:'准备仓颉 SDK 1.0.5',project:'在自己的工程中试用',editor:'安装 cjdiag 离线扩展'};
const windows='.\\target\\release\\bin\\main.exe',linux='./target/release/bin/main';
const dependency='cjdiag = { git = "https://gitcode.com/A72316/cjdiag.git", tag = "v0.12.0" }';

export function initLibrary(){
  const page=document.getElementById('library');
  if(!page)return;
  const tabs=[...page.querySelectorAll('[data-lib-mode]')];
  let state='starter',pending=false,checked=false,revision=0,timer;
  function flash(message){
    clearTimeout(timer);
    put('message',message);
    timer=setTimeout(()=>put('message',''),3600);
  }
  async function checkDownload(){
    if(pending || checked)return;
    pending=true;
    try{
      const r=await fetch(archive,{method:'HEAD',cache:'no-store'});
      checked=r.ok && r.headers.get('content-type')==='application/zip';
    }catch{checked=false;}
    finally{pending=false;}
    $('download').hidden=!checked;
    if(checked)$('download').href=archive;
    else $('download').removeAttribute('href');
    put('available',checked?'ZIP · 约 234 KiB · 含库源码与 MIT 许可':
      '本机没有可用的示例包。可切到“接入已有工程”，使用 GitCode 依赖。');
  }
  function render(){
    revision++;
    put('message','');
    const id=$('sample').value,sample=programs[id];
    tabs.forEach(tab=>tab.setAttribute('aria-pressed',String(tab.dataset.libMode===state)));
    page.querySelectorAll('[data-lib-section]').forEach(n=>{n.hidden=n.dataset.libSection!==state;});
    const editor=state==='editor',project=state==='project';
    $('exercise').hidden=$('terminal').hidden=editor;
    put('step-title',modes[state]);
    put('context',editor?'VS CODE　/　检查当前仓颉文件':(project?'YOUR PROJECT':id.toUpperCase())+'　/　SRC　/　MAIN.CJ');
    put('preview-title',editor?'在自己的 .cj 文件里试一次':sample.name);
    put('note',editor?'把下面代码放到可信的 .cj 文件，运行命令“cjdiag: 检查当前仓颉文件”。':sample.note);
    put('language',editor?'有意保留一个错误':project?'粘贴到原工程的包名下方':'示例文件的完整内容');
    put('folder','cjdiag-starter/'+id);
    const code=editor?'main() {\n    println(three)\n}':
      project?sample.source.replace(/^package [a-z]+\n\n/,''):sample.source;
    put('code',code);
    put('result-title',editor?'两种选择会生成不同的源码':'运行检查工具，核对关键输出');
    put('results',editor?'输出数字 3      →  println(3)\n输出文字 three  →  println("three")':sample.expected);
    put('check',editor?'在左下角打开 cjdiag，选「打开修复后的新副本」。也可以打开检查说明，了解每一轮改动。如果 three 是变量，保留原文并检查声明。':sample.explain);
    const online=$('origin').value==='git';
    put('dep',online?dependency:'cjdiag = { path = "../cjdiag" }');
    put('dep-note',online?'首次获取依赖需要联网。后续可以在本地使用固定版本。':
      '先下载并解压示例包。将其中的 cjdiag 目录放到你的工程目录旁边。');
    put('commands','cjpm build --skip-script\n'+($('os').value==='win'?windows:linux));
  }
  tabs.forEach(tab=>tab.addEventListener('click',()=>{
    state=tab.dataset.libMode;
    render();
    if(state==='starter')void checkDownload();
  }));
  for(const id of ['sample','origin','os'])$(id).addEventListener('change',render);
  for(const button of page.querySelectorAll('[data-lib-copy]')){
    button.addEventListener('click',async()=>{
      const target=document.getElementById(button.dataset.libCopy);
      const ticket=++revision;
      const value=target.textContent;
      try{
        await navigator.clipboard.writeText(value);
        if(ticket===revision)flash('已复制到剪贴板。');
      }catch{
        if(ticket!==revision || document.body.dataset.page!=='library')return;
        const range=document.createRange(),selection=window.getSelection();
        range.selectNodeContents(target);
        selection.removeAllRanges();
        selection.addRange(range);
        flash('已选中文本。请按 Ctrl+C 或使用系统复制菜单。');
      }
    });
  }
  document.addEventListener('doctor-page',e=>{
    revision++;
    put('message','');
    if(e.detail==='/library')void checkDownload();
  });
  render();
  if(document.body.dataset.page==='library')void checkDownload();
}
