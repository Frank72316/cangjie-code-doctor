import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {compileView} from '../web/report.mjs';
import {scopeGuidance} from '../web/scope-guidance.mjs';
import {documentGuide} from '../web/document-guide.mjs';
import {documentEvidenceHTML,validateDocumentEvidence} from '../web/document-evidence.mjs';

const folder = new URL('../docs/experiments/2026-12-01-scope-context/',import.meta.url);
function recorded(subfolder) {
  const plan = JSON.parse(readFileSync(new URL(subfolder+'cases.json',folder)));
  const {receipts} = JSON.parse(gunzipSync(readFileSync(new URL(subfolder+'receipts.json.gz',folder))));
  return receipts.map(item => ({...item, task:plan.cases.find(t=>t.id === item.id.split('/')[0])}));
}
const main = recorded(''), transfer = recorded('transfer/');
test('source clues match all 206 archived compiler locations and template labels', () => {
  for (const {id,record,task} of [...main,...transfer]) {
    const {closed,later,name} = scopeGuidance(record.source.text,compileView(record).diagnostics);
    const kind = [closed && 'closed',later && 'later'].filter(Boolean).join('+') || 'absent';
    assert.equal(kind,task.cause,id);
    for (const line of [closed,later].filter(Boolean)) {
      assert.ok(record.source.text.split('\n')[line-1].includes(name),id);
    }
  }
});

function diagnose(source, name = 'points') {
  const lines = source.split('\n');
  const index = lines.findIndex(line=>line.includes('println('+name+')'));
  return {message:"undeclared identifier '"+name+"'",code:'sema_undeclared_identifier',severity:'error',
    canLocate:true,hint:'',line:index+1,column:Buffer.byteLength(lines[index].split('println('+name+')')[0]+'println(')+1};
}
test('a match arm ends before a sibling arm, even inside the same braces', () => {
  const s = 'main() {\n match (Some(1)) {\n case Some(points) => 1\n case None => println(points)\n }\n}';
  assert.equal(scopeGuidance(s,[diagnose(s)]).closed,3);
  const next = 'main() {\n match (Some(1)) {\n case None => println(points)\n case Some(other) =>\n let points = 1\n points\n }\n}';
  assert.equal(scopeGuidance(next,[diagnose(next)]).later,null);
});
test('comments, type names, strings and another function supply no declaration line', () => {
  const s = 'func other(): Int64 { let points = 9; points }\r\nmain() {\r\n'
    +' /* fake /* more */ let points = 1 */\r\n let sample: points = "let points"\r\n'
    +' println("学生"); println(points)\r\n}';
  const plan = scopeGuidance(s,[diagnose(s)]);
  assert.deepEqual([plan.closed,plan.later],[null,null]);
  assert.ok(!plan.query.includes('points'));
});
test('unsupported scopes, raw strings, mismatched coordinates and mixed errors keep ordinary retrieval', () => {
  for (const s of ['class A { func test() {\n println(points)\n} }',
    'main() {\n let s = #"raw"#\n println(points)\n}',
    'main() {\n func other() { let points = 3 }\n println(points)\n}']) {
    assert.equal(scopeGuidance(s,[diagnose(s)]),null);
  }
  const s = 'main() {\n println("学生"); println(points)\n}', d = diagnose(s);
  for (const ds of [[{...d,column:d.column-1}],[{...d,canLocate:false}],[d,d]]) {
    assert.equal(scopeGuidance(s,ds),null);
  }
});
test('context receipts bind the derived query to the original source; old receipts still open', async () => {
  const {record,retrievals} = main.find(item=>item.task.cause === 'closed+later');
  const diagnostics = compileView(record).diagnostics;
  const {query,closed,later} = scopeGuidance(record.source.text,diagnostics);
  await validateDocumentEvidence(retrievals.default,record);
  await validateDocumentEvidence(retrievals.context,record);
  const evidence = {...retrievals.context,queryOrigin:'source-context-v1'};
  assert.equal(evidence.query.trimEnd(),query);
  await validateDocumentEvidence(evidence,record);
  await assert.rejects(validateDocumentEvidence({...evidence,query:query+' changed'},record),/源码位置/);
  assert.match(documentEvidenceHTML(evidence),/原诊断与源码位置/);
  const [guide] = documentGuide(evidence,diagnostics,record.source.text);
  for (const line of [closed,later]) assert.ok(guide.meaning.includes('第 '+line+' 行'));
  assert.deepEqual(guide.declarations,[closed,later].map(line=>({line,code:record.source.text.split('\n')[line-1].trim()})));
  assert.deepEqual(new Set(guide.quotes.map(q=>q.id)),new Set(['lexical-scope','local-variable-scope']));
  assert.deepEqual(documentGuide({...evidence,results:[]},diagnostics,record.source.text)[0].quotes,[]);
  assert.deepEqual(documentGuide(retrievals.context,diagnostics,record.source.text),[]);
});
