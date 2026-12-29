// Build a self-contained, printable walkthrough from the fixed batch acceptance.
// Only use the isolated folder produced by scripts/test-source-batch.mjs.
import {readFile,writeFile,lstat} from 'node:fs/promises';
import {join,resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {release} from './cjdiag-release.mjs';

const [dir,file,...extra]=process.argv.slice(2);
assert.ok(dir && file && !extra.length && extname(file)==='.html',
  'Usage: node scripts/export-batch-guide.mjs <verified-capture-directory> <new-file.html>');
const base=resolve(dir);
const input=async name=>{
  const full=join(base,name),meta=await lstat(full);
  assert.ok(meta.isFile() && meta.size>0 && meta.size<4*1024*1024,name);
  return readFile(full);
};
const stages=[];
for(const [id,lines] of [['original',[0,2,3]],['updated',[0,2,0]],['complete',[0,0,0]]]){
  const state=JSON.parse(await input('batch-'+id+'.json')),failed=lines.filter(Boolean).length;
  assert.deepEqual(state,{schemaVersion:1,libraryVersion:release.version,executed:false,
    total:3,passed:3-failed,failed,unchecked:0,items:lines.map((line,i)=>({
      index:i+1,status:line?'compile_failed':'compile_passed',firstErrorLine:line
    }))});
  stages.push(state.passed);
}
const steps=[
  ['71-batch-pick','选择','先核对三份练习','完整解压工作台，双击「启动工作台.cmd」。在编译诊断点「检查我的代码」，从空白输入框下方的示例里选「批量检查 · 三份独立练习」。',
    '点文件名核对内容，再点「逐份编译」。','每份独立编译。选择文件时只在本页预览。'],
  ['73-batch-add','定位','找出少传的参数','三份里只有 ok.cj 编译通过。点第 3 份 add.cj。高亮行调用了 add(2)。下方提示对照第 1 行声明，缺少的参数 b 是整数。',
    '点「打开诊断并修复」，再点「填写参数 b」。','示例目标是算出 2 + 3。输入什么值取决于题意。'],
  ['74-batch-preview','预览','填 3，核对修改','输入 3 并复编。看差异，函数调用应从 add(2) 变为 add(2, 3)。这一刻编辑框里的代码还没有变。',
    '确认后采用这一处修改，再点「返回批量检查」。','这里只复编副本，没有运行程序，也没有改写原件。'],
  ['75-batch-recheck','复查','只检查改过的那一份','已采用的修改先留在编辑框里。汇总仍是上次编译的结果。核对预览中的 add(2, 3)。',
    '点「复查并更新这一项」。','完成后通过数变为 2。第 1、2 份都没有重新编译。'],
  ['76-batch-updated','再改一份','把数量写成数字','点「查看第 2 份报错」，只切换到 count.cj 的预览。核对下方的改法，再打开诊断，点「预览修复」。本题需要数字 3，核对把未声明的 three 改为 3。',
    '采用后，返回批量检查，再复查第 2 份。','切换文件前，请确认已保留需要的副本。'],
  ['78-batch-all','下载','把改好的两份带走','现在三份都能编译。点「下载已复查副本」，打开 ZIP 后应看到 exercise_02.cj、exercise_03.cj。原来就通过的第 1 份不会混入。',
    '要展示检查过程和报错分类，另点「下载检查报告」。','副本 ZIP 含源码。结束本批前先确认文件已保存。'],
  ['79-batch-all-report','报告','逐份对照前后结果','报告列出最初的两处报错和现在的编译状态。用浏览器打开可打印。只想给其他工具读取最新结果时，可下载汇总 JSON。',
    '要判断输出是否正确，打开单份程序，设置期望输出并确认运行。','报告与汇总不含文件名和源码。此处是固定示例的编译检查，不能作为对照实验成绩。']
];
const buttons=[],entries=[];
for(const [i,[shot,name,title,body,action,tip]] of steps.entries()){
  const bytes=await input(shot+'.png');
  assert.ok(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) &&
    bytes.readUInt32BE(16)>=900 && bytes.readUInt32BE(20)>=240,'Use the high resolution screenshots from the acceptance run.');
  const id='step-'+(i+1),label=String(i+1).padStart(2,'0');
  buttons.push(`<a href="#${id}"><small>${label}</small> ${name}</a>`);
  entries.push(`<section id="${id}" aria-labelledby="title-${id}">
    <div class="guide"><span class="ordinal">步骤 ${label}　/　07</span>
      <h2 id="title-${id}">${title}</h2><p>${body}</p><p class="action">${action}</p><p class="tip">${tip}</p>
      <div class="move"><a href="#step-${Math.max(1,i)}" ${i?'':'hidden'}>← 上一步</a>
        <a class="next" href="#step-${(i+1)%steps.length+1}">${i+1===steps.length?'回到开头':'下一步 →'}</a></div>
    </div>
    <figure><button type="button" class="zoom" aria-label="放大截图　${title}"><img width="${bytes.readUInt32BE(16)}" height="${bytes.readUInt32BE(20)}" src="data:image/png;base64,${bytes.toString('base64')}" alt="工作台实测　${title}"></button>
    <figcaption>点图放大　·　<a download="${shot}.png">保存高清原图 ↓</a></figcaption></figure>
  </section>`);
}
const code=`const panels=[...document.querySelectorAll('section')], tabs=[...document.querySelectorAll('nav a')];
const modal=document.querySelector('dialog'), big=modal.querySelector('img');
let index=0;
function show(){
 index=Math.max(0,panels.findIndex(p=>'#'+p.id===location.hash));
 panels.forEach((p,i)=>{p.hidden=i!==index;tabs[i].setAttribute('aria-current',i===index?'step':'false');});
 if(modal.open)modal.close();
 document.title=panels[index].querySelector('h2').textContent+' · Doctor 批量检查';
 window.scrollTo(0,0);
}
for(const p of panels){
 const photo=p.querySelector('img');
 p.querySelector('[download]').href=photo.src;
 p.querySelector('.zoom').onclick=()=>{big.src=photo.src;big.alt=photo.alt;modal.showModal();modal.scrollTop=modal.scrollLeft=0;};
}
modal.querySelector('button').onclick=()=>modal.close();
big.onclick=()=>modal.close();
addEventListener('hashchange',show);
addEventListener('keydown',e=>{
 if(modal.open||e.ctrlKey||e.altKey||e.metaKey)return;
 const d=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0;
 if(!d||!panels[index+d])return;
 e.preventDefault();location.hash=panels[index+d].id;
});
show();`;
const digest=createHash('sha256').update(code).digest('base64');
const html=`<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${digest}'; base-uri 'none'; form-action 'none'">
<title>仓颉 Doctor · 批量检查使用指南</title>
<style>
*{box-sizing:border-box}
:root{--ink:#1c3527;--green:#34572c;--muted:#485c4c;--line:#bac6ad}
body{margin:0;background:#f1f4e9;color:var(--ink);font:16px/1.75 'Microsoft YaHei',system-ui,sans-serif}
main{max-width:1440px;margin:auto;padding:clamp(16px,3vw,48px)}
header,nav,.move,footer{display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between}
header{margin-bottom:22px}
h1,h2,p,figure{margin:0}
h1{line-height:1.3;font-size:clamp(27px,3.5vw,44px);margin-top:4px;letter-spacing:-.04em}
header span,.ordinal{color:#435f34;font-size:14px;font-weight:bold;letter-spacing:.045em}
header strong{display:block;font-size:25px;letter-spacing:.05em;line-height:1.35}
nav{gap:6px}
a{color:var(--green);text-underline-offset:4px}
nav a,.move a{text-decoration:none;font-weight:650;background:#fafcf5;border:1px solid var(--line);padding:9px 13px;line-height:1.55;text-align:center}
nav a{flex:1;white-space:nowrap}
nav a[aria-current=step],.move .next{background:var(--green);color:white;border-color:#203d1f}
section{display:grid;grid-template-columns:minmax(270px,1fr) minmax(0,2.35fr);gap:clamp(16px,2.5vw,38px);align-items:start;padding:clamp(15px,2.25vw,35px);margin-top:16px;background:white;border:1px solid var(--line);box-shadow:0 3px 0 #d5dfcb;scroll-margin:40px}
[hidden]{display:none!important}
h2{font-size:clamp(23px,2.1vw,33px);line-height:1.38;margin:7px 0 18px}
p{overflow-wrap:anywhere}
.action{margin:17px 0;padding:12px 15px;background:#eaf3dd;border-left:4px solid #588046;font-weight:bold}
.tip,footer,figcaption{font-size:14px;color:var(--muted)}
.move{margin-top:25px;justify-content:flex-start;gap:10px}
a:hover,button:hover{border-color:#4c723d}
a:focus-visible,button:focus-visible{outline:3px solid #a75f2a;outline-offset:2px}
button{cursor:pointer;font:inherit}
.zoom{width:100%;display:block;border:1px solid #cdd7bf;padding:0;background:white;cursor:zoom-in}
.zoom img{display:block;width:100%;height:auto}
figcaption{text-align:right;margin-top:6px}
footer{margin-top:22px}
dialog{max-width:96vw;max-height:94vh;padding:0;border:0;overflow:auto;background:#fafcf5}
dialog::backdrop{background:rgba(14,31,19,.82)}
dialog button{position:sticky;top:10px;left:10px;display:block;background:#233927;color:#fff;padding:6px 13px;border:0}
dialog img{display:block;max-width:none;cursor:zoom-out}
@media(max-width:920px){nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}section{grid-template-columns:1fr}nav a{padding:9px 3px;font-size:14px}.move{margin-top:16px}}
@media(max-width:520px){nav small{display:none}body{font-size:15px}h2{margin-bottom:10px}.action{margin:12px 0}header{gap:6px}header strong{font-size:19px}main{padding:13px}}
@media print{body{background:white}main{padding:0}nav,.move,figcaption,dialog,footer{display:none!important}section,section[hidden]{display:block!important;break-before:page;box-shadow:none;padding:15px;border:0}section:first-of-type{break-before:auto}figure{margin-top:15px}.zoom img{max-height:52vh;object-fit:contain}}
</style>
<body><main>
<header><div><span>仓颉 Doctor　/　离线图解</span><h1>三份练习，逐份查错</h1></div>
<div><span>每轮编译通过数　/　共 3 份</span><strong>${stages.join(' → ')}</strong></div></header>
<nav aria-label="查看七步实测">${buttons.join('')}</nav>
${entries.join('\n')}
<footer><span>真实操作截图　·　使用左右方向键翻页　·　打印显示全部步骤</span><span>仓颉 SDK 1.0.5　/　cjdiag ${release.version}</span></footer>
</main><dialog aria-label="高清截图"><button type="button">关闭大图　Esc</button><img alt=""></dialog>
<script>${code}</script>
</body></html>`;
await writeFile(resolve(file),html+'\n',{flag:'wx'});
console.log('Created offline batch guide with '+steps.length+' verified steps, no external assets.');
