import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {compileView} from '../web/report.mjs';
import {scopeGuidance} from '../web/scope-guidance.mjs';
import {documentGuide} from '../web/document-guide.mjs';
import {validateDocumentEvidence} from '../web/document-evidence.mjs';

const dir = new URL('../docs/experiments/2026-12-02-scope-transfer/',import.meta.url);
const archive = JSON.parse(gunzipSync(readFileSync(new URL('receipts.json.gz',dir))));
const panel = JSON.parse(readFileSync(new URL('fixtures/scope-transfer-v1.json',import.meta.url)));
test('native transfer receipts reproduce their diagnoses, source lines and scope fallback',async () => {
  for (const task of panel) {
    const {record,evidence} = archive.find(r=>r.id===task.id);
    assert.equal(record.source.text,task.source);
    await validateDocumentEvidence(evidence,record);
    const diagnostics = compileView(record).diagnostics;
    const context = scopeGuidance(task.source,diagnostics);
    assert.deepEqual(context && {closed:context.closed,later:context.later},task.expected,task.id);
    const guides = documentGuide(evidence,diagnostics,task.source);
    assert.deepEqual(guides.flatMap(g=>g.declarations.map(d=>d.line)),Object.values(task.expected||{}).filter(Boolean));
  }
});
test('call advice uses retrieved function rules and suggests only a unique nearby spelling',async () => {
  for (const id of ['missing-letter','two-similar','ordinary-number','unrelated-value']) {
    const {record,evidence} = archive.find(r=>r.id===id);
    await validateDocumentEvidence(evidence,record);
    const ds = compileView(record).diagnostics, source = record.source.text;
    const plan = scopeGuidance(source,ds);
    assert.equal(plan.role,'call');
    assert.equal(plan.similar?.name,id==='missing-letter'?'subtotal':undefined);
    const [g] = documentGuide(evidence,ds,source);
    assert.ok(g.quotes.some(q=>q.id==='function-call'));
    assert.ok(!g.check.includes('新建变量'));
    if (id==='ordinary-number') assert.match(g.meaning,/函数还是普通值/);
    await assert.rejects(validateDocumentEvidence({...evidence,queryOrigin:'source-context-v1'},record));
  }
  const demo = JSON.parse(readFileSync(new URL('fixtures/call_example.json',import.meta.url)));
  assert.deepEqual(demo,archive.find(r=>r.id==='missing-letter').record);
});
