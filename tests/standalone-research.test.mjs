import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {loadResearch} from '../scripts/signature-line-results.mjs';
import {followupFigure, practiceFigure, resultFigures} from '../scripts/export-research-figures.mjs';
import {standaloneResearch} from '../scripts/export-research-view.mjs';

test('portable viewer binds inert records to exact, offline-only style and module',async()=>{
  const html=await standaloneResearch();
  assert.match(html,/default-src 'none'/);
  assert.doesNotMatch(html,/fetch\(|XMLHttpRequest|innerHTML|<iframe|<script[^>]+src=|\/api\/health|authToken|DEEPSEEK_API_KEY|stdoutHmacSha256|responseId/i);
  const script=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const css=html.match(/<style>([\s\S]*?)<\/style>/)[1];
  for (const [kind,text] of [['script',script],['style',css]]){
    const h=createHash('sha256').update(text.replaceAll('\r\n','\n')).digest('base64');
    assert.ok(html.includes(kind+"-src 'sha256-"+h+"'"));
  }
  const text=html.match(/id="records">([\s\S]*?)<\/script>/)[1];
  assert.doesNotMatch(text,/[<>&]/);
  const {rows,summary,supplement,strength,transfer}=JSON.parse(text);
  assert.equal(rows.length,48);
  assert.ok(rows.every(t=>t.line));
  assert.equal(summary.primary.wins,11);
  assert.equal(supplement.contrast.wins,7);
  assert.equal(strength.stages.at(-1).total,130);
  assert.equal(strength.total.compiled.n,138);
  assert.equal(strength.rows,undefined);
  assert.equal(transfer.stats.primary.n,51);
  assert.equal(transfer.stats.familySignFlipP,0.125);
  assert.match(script,/study-pair/);
  assert.match(script,/markedSource/);
  assert.match(script,/transfer-case/);
  assert.match(script,/strength-stage/);
});

test('seven figures and paper chart agree with the reviewed public experiments',async()=>{
  const data=await loadResearch();
  const charts=resultFigures(data);
  assert.equal(Object.keys(charts).length,7);
  for(const svg of Object.values(charts)){
    assert.match(svg,/viewBox="0 0 1600 900"/);
    assert.doesNotMatch(svg,/NaN|undefined|<script|href=|Infinity/);
  }
  const main=charts['02_修复结果'];
  for(const cond of Object.values(data.summary.conditions)){
    assert.ok(main.includes('>'+cond.passed+' / '+data.summary.primary.n+'<'));
  }
  assert.ok(main.includes(data.summary.primary.exactP.toFixed(5)));
  assert.ok(charts['05_单行声明'].includes(data.supplement.contrast.exactP.toFixed(5)));
  assert.ok(charts['06_检错能力'].includes('多查出 '+data.strength.total.compiled.additional+' 个'));
  assert.ok(charts['07_外部程序'].includes('p = '+data.transfer.stats.familySignFlipP));
  const paper=await readFile(new URL('../docs/research-figures/类型分块.svg',import.meta.url),'utf8');
  assert.equal(paper.trim(),Object.values(resultFigures(data,true))[0].trim());
  const report=await readFile(new URL('../docs/final-research.md',import.meta.url),'utf8');
  const {summary, supplement, transfer} = data;
  const compiled = Object.values(summary.conditions).reduce((total,v) => total+v.compiled,0);
  const inputs = summary.receipts.batchSizes.reduce((s,v) => s+v,0);
  for(const fragment of [
    summary.primary.deltaPP.toFixed(2)+' 个百分点',summary.primary.exactP.toFixed(5),
    supplement.contrast.exactP.toFixed(5),String(transfer.stats.familySignFlipP),
    (compiled*inputs).toLocaleString('en-US')+' 对输入',
    (summary.receipts.estimateCNY+supplement.receipts.estimateCNY).toFixed(6),
  ]){
    assert.ok(report.includes(fragment),fragment);
  }
});

test('survey figure excludes unexperienced answers and keeps the frozen experiment separate',async()=>{
  const summary=JSON.parse(await readFile(new URL('../docs/student-trial/summary.json', import.meta.url),'utf8'));
  const svg=practiceFigure(summary);
  const stored=await readFile(new URL('../docs/research-figures/试用反馈.svg',import.meta.url),'utf8');
  assert.equal(svg.trim(), stored.replaceAll('\r\n','\n').trim());
  assert.equal(svg.match(/6 \/ 8/g)?.length,2);
  assert.match(svg,/5 \/ 7/);
  assert.match(svg,/未体验/);
  summary.items.output.notExperienced=0;
  assert.throws(()=>practiceFigure(summary),/Invalid frequencies for output/);
  summary.items.output.notExperienced=8;
  summary.items.output.scores1To5=[0,0,0,0,0];
  assert.throws(()=>practiceFigure(summary),/Invalid frequencies for output/);
});

test('two-round chart separates help non-use, perceived change and self-reported runs',async()=>{
  const load=async path=>JSON.parse(await readFile(new URL('../docs/student-trial/'+path,import.meta.url),'utf8'));
  const first=await load('summary.json'),second=await load('round2/summary.json');
  const svg=followupFigure(first,second);
  const saved=await readFile(new URL('../docs/research-figures/两轮试用对照.svg',import.meta.url),'utf8');
  assert.equal(svg.trim(),saved.trim());
  assert.equal(svg.match(/6 \/ 8/g)?.length,3);
  for(const value of ['3 / 6','5 / 7','6 / 7','记不清 1 份','成功 7 份，失败 1 份','无法逐人配对']) assert.ok(svg.includes(value),value);
  second.experienceChange.记不清=0;
  assert.throws(()=>followupFigure(first,second),/Invalid distribution/);
  second.experienceChange.记不清=1;
  second.items.documentation.notExperienced=1;
  assert.throws(()=>followupFigure(first,second),/Invalid frequencies for documentation/);
});
