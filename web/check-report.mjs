// Shared, text-only report model for the app and the standalone print view.
// All tag names, class names and structural markup originate in this module.
import {localDiagnosticTips} from './document-guide.mjs';
import {compileView} from './report.mjs';
import {officialDocumentURL} from './document-evidence.mjs';
import {describeSteps,verifiedSlice} from './check-trail.mjs';
import {outputText} from './local-check.mjs';

const part = (name,...children) => {
  const [tag,cls]=name.split('.');
  return {tag,cls,children:children.flat().filter(c=>c!==null && c!==undefined && c!==false)};
};
const details = (title,...children) => part('details',part('summary',title),...children);
const pre = text=>part('pre',text);
const p = text=>part('p',text);
const meta = text=>part('p.track-meta',text);
const time=value=>{
  const date=new Date(value);
  if(!value||!Number.isFinite(date.getTime()))return '时间未记录';
  return date.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
};
const short = id=>id.slice(0,8);
function citations(docs,label) {
  if (!docs) return null;
  return details(label+' · '+docs.results.length+' 条摘录',
    meta('SDK '+docs.sdkVersion+' · '+docs.snapshotId+' · 检索 '+docs.retrievalId),
    meta('诊断 SHA-256　'+docs.recordSha256),meta('文档快照 SHA-256　'+docs.corpusSha256),
    p('检索词'),pre(docs.query || '（空）'),
    !docs.results.length && p('这次检索没有匹配的条目。'),
    docs.results.map(hit=>part('section',part('h4',hit.title+' · '+hit.section),pre(hit.text),
      {tag:'a',href:officialDocumentURL(hit.url),children:['查看官方原文 ↗']})),
    meta('仓颉官方文档贡献者 · Copyright (c) Huawei Technologies Co., Ltd. 2025. All rights reserved.'),
    part('p.track-meta',{tag:'a',href:'https://creativecommons.org/licenses/by/4.0/',children:['CC BY 4.0']},
      '　摘录按原文展示，统一换行并裁去首尾空白。记录只能说明检索过哪些内容。'));
}
function rule(diagnostics,source) {
  const errors=diagnostics.filter(d=>d.severity==='error').slice(0,1);
  if(!errors.length)return null;
  const tip=localDiagnosticTips(errors,source)[0];
  if(!tip||!tip.check)return null;
  return part('div.track-tip',part('strong',tip.title),p(tip.check),meta('回看时由本地规则解读'));
}
function apiBlock(reference) {
  if (!reference) return null;
  return part('section.track-api',part('h4','原报错对应的 API 声明'),
    reference.matches.map(match=>part('div',meta('第 '+match.line+' 行 · 仓颉 '+reference.sdkVersion),
      match.candidates.map((doc,n)=>{
        const content=[pre(doc.declaration),p(doc.description),
          ...doc.parameters.map(param=>part('p',part('strong',param.name+'　'),param.meaning)),
          doc.note && meta(doc.note),{tag:'a',href:doc.url,children:['核对官方原文 ↗']}];
        return n ? details('其他重载 · '+doc.section,...content) : part('div',...content);
      }))),
    meta('导出时按原报错匹配。回看时核对固定版本的声明内容和报错行，匹配适用性仍需人工判断。此处没有记录当时是否查阅。'),
    details('版本与许可',meta('API 快照 SHA-256　'+reference.corpusSha256),
      meta('仓颉运行时文档贡献者 · Copyright (c) Huawei Technologies Co., Ltd. 2025. All rights reserved.'),
      part('p',{tag:'a',href:'https://creativecommons.org/licenses/by/4.0/',children:['CC BY 4.0']},
        '　从固定版本提取声明、功能、参数及注意事项，移除部分 Markdown 标记和文内链接。')));
}
function sliceBlock(r) {
  const result=verifiedSlice(r);
  if (!result)return null;
  const {start,length,boxes,summary}=result;
  return part('section.slice-figure',part('strong','从下标 '+start+' 开始，取 '+length+' 项'),
    part('div.slice-cells',boxes.map(({index,value,state,label})=>part('div.slice-'+state,
      part('small','下标 '+index),part('strong',String(value)),part('span',label)))),
    p(summary));
}
export function sliceElement(r) {
  const block=sliceBlock(r);
  return block ? dom(block) : null;
}
function consoleText(text) {
  if(text===null)return '';
  if(!text.length)return '（空输出）';
  return text.replace(/\r\n/g,'\n').replace(/ /g,'·').replace(/\t/g,'⇥').replace(/\r/g,'␍').replace(/\n/g,'↵\n');
}
function logs(r) {
  const process = (title,record) => record && [
    part('h4',title),
    p('退出码 '+String(record.exitCode)+'　终止信号 '+(record.signal||'无')+'　中止原因 '+(record.reason||'无')),
    meta('标准输出'),pre(outputText(record.stdout)||'（空）'),
    meta('标准错误'),pre(outputText(record.stderr)||'（空）')
  ];
  return details('查看本次源码、输入和原始日志',
    pre(r.revision.source.text),
    meta('运行输入（转义显示）'),pre(JSON.stringify(r.test.stdin)),
    meta('期望输出（转义显示）'),pre(r.test.expectedStdout===null?'未设置':JSON.stringify(r.test.expectedStdout)),
    process('编译',r.compile),process('运行',r.run),
    meta('编译器　'+r.compilerVersion),meta('修改编号　'+r.revision.revisionId),
    meta('验证编号　'+r.checkId),meta('源码 SHA-256　'+r.revision.source.sha256),
    meta('验证报告 SHA-256　'+r.sha256));
}
function reportTree(entry) {
  const steps=describeSteps(entry.steps);
  const final=steps.at(-1),base=steps[0].check.revision.baseRecord;
  const original=compileView(base);
  const count=steps.length;
  const sequence=entry.trail?'连续 '+count+' 次验证':'单次验证';
  const cited=new Set();
  const blocks=steps.map(({check:r,index,changes,documentEvidence,outcome,expected,output,mode})=>{
    const docs=r.revision.documentEvidence;
    const citeBase=docs && !cited.has(docs.retrievalId);
    if(docs)cited.add(docs.retrievalId);
    return part('section.track-step',
      part('div.track-heading',part('h3','第 '+(index+1)+' 次　'+outcome.label),
        meta(time(r.finishedAt)+' · '+short(r.checkId))),
      meta(outcome.compileLabel+'　/　'+outcome.testLabel+'　/　'+mode),
      changes.notes.length>0 && part('p.track-alert',changes.notes.join('。')+'。'),
      changes.lines.length>0 && part('div.track-diff',
        meta(index?'与前次验证相比':'与原始代码相比'),pre(changes.lines.join('\n'))),
      part('p.track-note',outcome.detail),
      sliceBlock(r),
      rule(outcome.errors,r.revision.source.text),
      outcome.errors.slice(1).map(d=>p('第 '+(d.line??'未知')+' 行　'+d.message)),
      r.run && part('div.track-outputs',
        part('div',meta('期望输出'),pre(expected===null?'未设置':consoleText(expected))),
        part('div',meta('实际输出'),pre(consoleText(output)))),
      citeBase && citations(docs,'保存副本时附带的原诊断依据'),
      docs && !citeBase && meta('沿用原诊断的文档检索 '+short(docs.retrievalId)),
      citations(documentEvidence,'本次编译报错后查阅的文档'),
      logs(r));
  });
  return part('article.check-track',
    part('header.track-cover',meta('仓颉 Doctor　/　本机验证　/　'+sequence),
      part('h2',final.check.revision.source.name),part('strong.'+(final.outcome.tone==='good'?'track-ok':'track-caution'),final.outcome.label),
      p('已有报告回看 · 本次没有执行程序。所有时间均为北京时间。')),
    !entry.trail && final.check.previous && part('p.track-alert','这是单次记录。前次验证 '+short(final.check.previous.checkId)+' 的内容没有包含在此文件中。'),
    part('section.track-base',part('h3','修改前的诊断'),meta(base.source.name+' · '+original.label),
      original.diagnostics.slice(0,3).map(d=>p('第 '+(d.line??'未知')+' 行　'+d.message+(d.hint?'　'+d.hint:''))),
      entry.trail?.apiReference ? apiBlock(entry.trail.apiReference) : rule(original.diagnostics,base.source.text),
      details('查看原始代码和诊断信息',pre(base.source.text),pre(base.compiler.stderr||base.compiler.stdout||'无编译器输出'),
        meta('原诊断 SHA-256　'+steps[0].check.revision.recordSha256))),
    part('p.track-key','− 删除行　+ 新增行　· 空格　⇥ 制表符　↵ 换行　␍ 独立回车'),
    blocks,
    part('footer',p('只核对所列本机输入和期望输出。文本比较将 CRLF 统一为 LF，保留空格和末尾换行。原始字节以验证 JSON 中的 Base64 为准。'),
      p('历史文档按实际关联记录展示。未附文档时，无法判断当时是否查阅过。摘要只核对内容一致性，无法证明来源真实。结果不计入正式 A/B、学生试用或容器测试。'),
      entry.trail && meta('过程导出时间　'+time(entry.trail.exportedAt)),
      entry.trail && meta('过程摘要　'+entry.trail.sha256),
      entry.fileSha256 && meta('读取的文件 SHA-256　'+entry.fileSha256)));
}
function dom(item) {
  if (typeof item==='string') return item;
  const el=document.createElement(item.tag);
  if (item.cls) el.className=item.cls;
  if(item.href){ el.href=item.href; el.target='_blank'; el.rel='noopener noreferrer'; }
  el.append(...item.children.map(dom));
  return el;
}
export function checkReportElement(entry) { return dom(reportTree(entry)); }
const escape=text=>String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function markup(item) {
  if(typeof item==='string')return escape(item);
  const attrs=(item.cls?' class="'+item.cls+'"':'') +
    (item.href?' href="'+escape(item.href)+'" target="_blank" rel="noopener noreferrer"':'');
  return '<'+item.tag+attrs+'>'+item.children.map(markup).join('')+'</'+item.tag+'>';
}
export function checkReportHTML(entry) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>仓颉 Doctor · '+escape(entry.revision.source.name)+' · 本机修复记录</title><style>'+
    'body{background:#f1f4ee;color:#22392b;font:16px/1.65 system-ui,"Microsoft YaHei",sans-serif;margin:0}article{max-width:940px;margin:24px auto;padding:12px;overflow-wrap:anywhere}'+
    'header,.track-step,.track-base{padding:22px 26px;border:1px solid #c7d4c3;margin:0 0 16px;background:white}header{background:#203b33;color:#fff;border:0}header p{color:#d5e6d6}header strong{color:#d6f0b3;font-size:20px}'+
    'h2,h3,h4,p,pre{margin:4px 0 10px}h2{font-size:26px}.track-key,footer,.track-meta{font-size:14px;color:#52615b}header .track-meta{color:#d5e6d6}'+
    'pre{font:15px/1.6 Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:#eef3ee;border-left:3px solid #8ba480;padding:12px}'+
    '.track-heading,.track-outputs{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}.track-outputs>div{min-width:0;flex:1 1 220px}.track-alert{color:#734217;background:#fff5d9;padding:8px 12px}'+
    '.track-tip{padding:10px 14px;background:#eff6e8;margin:10px 0}.track-tip p{margin:4px 0}.track-caution{color:#ffe1a3}'+
    '.track-note{font-weight:600}.track-step{border-top:3px solid #5c8156}details{margin-top:12px}a,summary{color:#355f36}summary{cursor:pointer;font-weight:600}footer{padding:10px}'+
    '.track-api,.slice-figure{padding:14px;background:#f3f7ef;margin:12px 0}.slice-cells{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:12px 0}'+
    '.slice-cells>div{display:grid;justify-items:center;background:#e8ede6;border:1px solid #bbcab8;padding:5px 0;font-size:13px}.slice-cells strong{font:700 20px Consolas,monospace}'+
    '.slice-cells .slice-right{background:#dfefd0;border-color:#70924d;color:#315b23}.slice-cells .slice-extra,.slice-cells .slice-missed{background:#ffecd4;border:2px solid #bd6729;color:#8f4212}'+
    '@media(max-width:560px){article{margin:0;padding:8px}header,.track-step,.track-base{padding:14px}}@media print{body{background:white;font-size:11pt}header{color:#203b33;padding:4px}header .track-meta,header p,header strong{color:inherit}.track-step,.track-base{break-inside:avoid}details:not([open]){display:none}}'+
    '</style></head><body>'+markup(reportTree(entry))+'</body></html>';
}
