// Recompile the independent line-label panel and run the shipping retrieval
// bridge. Keep the separately designed call-site controls out of its denominator.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {compileView} from '../web/report.mjs';
import {documentGuide} from '../web/document-guide.mjs';
import {validateDocumentEvidence} from '../web/document-evidence.mjs';
import {scopeGuidance,scopeRule} from '../web/scope-guidance.mjs';

const {bridge,root,compile} = await retrievalStudyHarness('scope-transfer-check');
const panel = await readFile('tests/fixtures/scope-transfer-v1.json');
const expectedHash = '9b20f14f9eaa93f2b7c674102d17019d05bebc99cf28a3171006bcca7a8a7204';
assert.equal(createHash('sha256').update(panel).digest('hex'),expectedHash);
const receipts = [], rows = [];
const summary = {panelSha256:expectedHash,baseline:'source-context-v1',current:scopeRule,rows,controls:[]};
const linePair = plan => plan ? {closed:plan.closed,later:plan.later} : null;
for (const task of JSON.parse(panel)) {
  const record = await compile(join(root,task.id),task.source,1);
  const diagnostics = compileView(record).diagnostics;
  assert.ok(diagnostics.length && diagnostics.every(d=>d.code === 'sema_undeclared_identifier'));
  const evidence = await bridge.retrieve({record,sourceContext:true});
  const guides = documentGuide(evidence,diagnostics,task.source);
  const baseline = linePair(scopeGuidance(task.source,diagnostics,'source-context-v1'));
  const current = linePair(scopeGuidance(task.source,diagnostics,scopeRule));
  const lines = guides.flatMap(g=>g.declarations.map(d=>d.line));
  const quotes = guides.flatMap(g=>g.quotes.map(q=>q.id));
  const expectedLines = task.expected ? Object.values(task.expected).filter(Boolean) : [];
  rows.push({id:task.id,expected:task.expected,baseline,current,lines,quotes});
  receipts.push({id:task.id,record,evidence});
  assert.deepEqual(current,task.expected,task.id);
  assert.deepEqual(lines,expectedLines,task.id);
  assert.equal(evidence.queryOrigin,task.expected ? scopeRule : 'diagnostics',task.id);
  if (task.expected?.closed) assert.ok(quotes.includes('lexical-scope'),task.id);
  if (task.expected?.later) assert.ok(quotes.includes('local-variable-scope'),task.id);
}

const demo = 'func subtotal(price: Int64, count: Int64): Int64 {\n    price * count\n}\nmain() {\n    println(subtotl(6, 3))\n}\n';
const cases = [
  {id:'missing-letter',source:demo,similar:'subtotal'},
  {id:'two-similar',source:'func countAll(): Int64 { 1 }\nfunc countAny(): Int64 { 2 }\nmain() { println(countAly()) }\n'},
  {id:'ordinary-number',source:'main() {\n    println(discount())\n    let discount = 4\n    println(discount)\n}\n'},
  {id:'unrelated-value',source:'main() { let card = 8; println(card); printReceipt(card) }\n'}
];
for (const task of cases) {
  const record = await compile(join(root,task.id),task.source,1);
  const ds = compileView(record).diagnostics;
  const current = scopeGuidance(task.source,ds);
  assert.equal(current?.role,'call',task.id);
  assert.equal(current.similar?.name,task.similar,task.id);
  const evidence = await bridge.retrieve({record,sourceContext:true});
  const [guide] = documentGuide(evidence,ds,task.source);
  assert.ok(guide.quotes.some(q=>q.id === 'function-call'),task.id);
  // Rebuild the old-format receipt with the genuine native ranking of the
  // legacy query; use it only as a compatibility check, not a historical run.
  const oldPlan = scopeGuidance(task.source,ds,'source-context-v1');
  const old = {...await bridge.retrieve({record,query:oldPlan.query}),queryOrigin:'source-context-v1'};
  await validateDocumentEvidence(old,record);
  await assert.rejects(validateDocumentEvidence({...old,queryOrigin:scopeRule},record));
  assert.equal(documentGuide(old,ds,task.source)[0].title.includes('要调用'),false);
  summary.controls.push({id:task.id,similar:current.similar?.name ?? null,quotes:guide.quotes.map(q=>q.id)});
  receipts.push({id:task.id,record,evidence});
  if (task.id === 'missing-letter') await writeFile(join(root,'call_example.json'),JSON.stringify(record,null,2)+'\n');
}
const repaired = await compile(join(root,'correct-spelling'),demo.replace('subtotl(','subtotal('),0);
const misplaced = await compile(join(root,'number-as-function'),'main() {\n    let discount = 4\n    println(discount())\n}\n',1);
assert.ok(compileView(misplaced).diagnostics.some(d=>/call|function/i.test(d.message) && d.code !== 'sema_undeclared_identifier'));
receipts.push({id:'correct-spelling',record:repaired},{id:'number-as-function',record:misplaced});
summary.controlVerdicts = {correctSpelling:compileView(repaired).status,numberAsFunction:compileView(misplaced).diagnostics.map(d=>d.message)};
await writeFile(join(root,'summary.json'),JSON.stringify(summary,null,2)+'\n');
await writeFile(join(root,'receipts.json.gz'),gzipSync(JSON.stringify(receipts),{level:9}));
console.log(JSON.stringify({folder:root,baseline:rows.filter(r=>JSON.stringify(r.expected)===JSON.stringify(r.baseline)).length,
  current:rows.length,callControls:summary.controls,controlVerdicts:summary.controlVerdicts}));
