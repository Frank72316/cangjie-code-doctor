// Publish a self-contained, read-only copy of the evidence viewer. The page
// never contacts the local API and treats every candidate as inert text.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname,join,resolve} from 'node:path';
import {loadResearch} from './signature-line-results.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
const digest=text=>createHash('sha256').update(text).digest('base64');
const read=name=>readFile(join(root,'web',name),'utf8');

export async function standaloneResearch() {
  const [data,shell,style,logic]=await Promise.all([loadResearch(root),read('index.html'),read('research.css'),read('research.mjs')]);
  const body=shell.match(/<!-- research-page -->([\s\S]+?)<!-- end-research-page -->/)?.[1];
  assert.ok(body && !/<(?:script|iframe|object|embed|form|img)\b/i.test(body));
  const cut=logic.indexOf('export function initResearch(');
  assert.ok(cut>0);
  const code=logic.slice(0,cut);
  const payload=JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
  const script=(code+'\n'+[
    'const records=JSON.parse(document.getElementById("records").textContent);',
    'bind(records,(name,data,mime)=>{',
    'const a=document.createElement("a"),url=URL.createObjectURL(new Blob([data],{type:mime}));',
    'a.href=url;a.download=name;document.body.append(a);a.click();a.remove();',
    'setTimeout(()=>URL.revokeObjectURL(url),3000);',
    '});'
  ].join('\n')).replaceAll('\r\n','\n');
  assert.ok(!/<\/script|fetch\(|XMLHttpRequest|new Function|innerHTML|eval\(/i.test(script));
  const css=(style+'\n'+[
    '*{box-sizing:border-box}body{margin:0;color:#223428;background-color:#eef1e9;font:16px/1.55 "Microsoft YaHei","PingFang SC",system-ui,sans-serif}',
    'header{background:#223b2e;color:#eaf3df;font-size:14px;padding:16px max(5vw,calc((100vw - 1160px)/2));letter-spacing:.02em}',
    'header strong{font-size:19px;color:#cef1a3;margin-right:22px}main{width:90%;max-width:1160px;margin:34px auto 60px}',
    'p{margin:8px 0}button,select{font:inherit;color:#304431;border:1px solid #718969;background:#fafcf6;cursor:pointer;padding:10px 15px}',
    'button:disabled{cursor:default;opacity:.6}button:focus-visible,select:focus-visible{outline:3px solid #2a7896;outline-offset:2px}',
    'button:hover:enabled{background:#e9f4d9}a{color:#325e35}.eyebrow{font-size:13px;color:#52724d;letter-spacing:.13em}',
    'footer{font-size:13px;margin-top:24px;color:#435344}#study-export{box-shadow:3px 3px #ccd5c5}',
    '@media(max-width:580px){body{font-size:14px}header strong{display:block}main{margin-top:18px}}'
  ].join('\n')).replaceAll('\r\n','\n');
  assert.ok(!/<\/style|@import|url\s*\(/i.test(css));
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'; '+
    'script-src \'sha256-'+digest(script)+'\'; style-src \'sha256-'+digest(css)+'\'">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>仓颉 Doctor · 48 题实验复核</title>'+
    '<style>'+css+'</style></head><body data-page="research"><header><strong>仓颉 Doctor</strong>第 14 组 · 离线实验复核</header>'+
    '<main>'+body+'<footer>适用范围为本批自建题、仓颉 1.0.5 和本轮模型配置。页面可离线浏览，标有 ↗ 的链接需联网。代码只读。</footer></main>'+
    '<script type="application/json" id="records">'+payload+'</script><script type="module">'+script+'</script></body></html>\n';
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const file=resolve(process.argv[2]??'output/research/Doctor-48.html');
  assert.equal(file.slice(-5),'.html');
  const document=await standaloneResearch();
  await mkdir(dirname(file),{recursive:true});
  await writeFile(file,document,{flag:'wx'});
  console.log('Exported '+file);
}
