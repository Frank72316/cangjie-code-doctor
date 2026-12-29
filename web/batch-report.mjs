// Offline report for humans. No source, filenames, compiler messages, raw
// user values, external resources or active content. Show only checked facts.
import {batchSummary} from './source-batch.mjs';
import {groupSteps} from './batch-guidance.mjs';

const outcome=item=>{
  if(item.status==='compile_passed')return '<span class="pass">编译通过</span>';
  if(item.status==='compile_failed')return '<span class="fail">编译报错'+
    (item.firstErrorLine?' · 第 '+item.firstErrorLine+' 行':'')+'</span>';
  if(item.status==='input_error')return '文件无效';
  return '检查未完成';
};
function itemBefore(row){
  if(!row.first)return row;
  return {status:row.first.status,firstErrorLine:row.first.firstErrorLine};
}
export function batchReport(rows,version){
  const before=batchSummary(rows.map(itemBefore),version);
  const after=batchSummary(rows,version);
  const changed=rows.filter(row=>row.rechecked===true).length;
  const stats=r=>'通过 '+r.passed+' 份　报错 '+r.failed+' 份　未完成 '+r.unchecked+' 份';
  const groups=groupSteps(rows);
  const where=items=>items.length?'第 '+items.join('、')+' 份':'无';
  const tips=groups.length?'<aside><h2>报错后，先查哪里</h2>'+
    groups.map(g=>'<div><b>'+g.title+'</b>　首次 '+where(g.first)+'　当前 '+where(g.current)+
      '<br>'+g.action+'</div>').join('')+
    '<p>每份只按首条报错归类。当前为“无”表示这组已没有对应的首条报错，完整状态见上表。</p></aside>':'';
  const lines=after.items.map((item,i)=>'<tr><th scope="row">'+String(i+1).padStart(2,'0')+
    '</th><td>'+outcome(before.items[i])+'</td><td>'+outcome(item)+'</td><td>'+
    (rows[i].rechecked===true?'已复查':'未复查')+'</td></tr>').join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>仓颉 Doctor · 批量编译检查</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#20342c;background:#f1f4ec;font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif}
main{max-width:880px;margin:4vh auto;padding:clamp(16px,4.5vw,44px);background:#fff;border-top:6px solid #44733e}
header{font-size:14px;color:#45623f;font-weight:bold;letter-spacing:.04em}
h1{font-size:clamp(23px,4vw,32px);line-height:1.35;margin:.5em 0 .3em}
p{margin:.45em 0 1em}strong,.pass{color:#255823}.fail{color:#984217}strong{display:block;font-size:1.1em}
section{margin:1em 0;padding:1em;background:#edf4e6;border-left:4px solid #49743e}
table{width:100%;border-collapse:collapse;margin:1.4em 0;text-align:left}
th,td{padding:.65em .55em;border-bottom:1px solid #c5cfc0}
thead{background:#edf1e9;color:#3a5035}
aside{margin:1em 0;font-size:15px}aside h2{font-size:1.15em;margin:.5em 0}
aside div{border-left:3px solid #789863;padding:.35em .7em;margin:.55em 0;break-inside:avoid}
aside p,footer{color:#45564c;font-size:14px}tr{break-inside:avoid}
@media(max-width:540px){body{font-size:14px}main{margin:0 auto}th,td{padding:.55em .3em}th:first-child{width:3em}td:last-child{width:4em}}
@media print{body{background:white}main{margin:0;padding:0;max-width:none}footer,section{break-inside:avoid}}
</style>
</head>
<body><main>
<header>仓颉 Doctor　 /　 离线编译检查</header>
<h1>${after.total} 份独立程序的检查结果</h1>
<p>按选择顺序逐份编译。已复查 ${changed} 份，其余项目保留首次检查的结果。</p>
<section>首次检查　${stats(before)}<strong>当前结果　${stats(after)}</strong></section>
<table aria-label="首次与当前结果逐份对照">
<thead><tr><th scope="col">序号</th><th scope="col">首次检查</th><th scope="col">当前结果</th><th scope="col">副本</th></tr></thead>
<tbody>${lines}</tbody></table>
${tips}
<footer>
<p>本报告只记录已经完成的编译检查。报错行取第一条可定位的错误。文件无效或检查未完成时，不计入编译通过或编译报错。未提交复查的编辑不会改变结果。</p>
<p>批量检查不运行程序，无法判断输出是否正确。提示只使用固定分类，报告不含文件名、路径或源码。<br>仓颉编译器 1.0.5${after.libraryVersion?'　·　cjdiag '+after.libraryVersion:''}</p>
</footer></main></body></html>`;
}
