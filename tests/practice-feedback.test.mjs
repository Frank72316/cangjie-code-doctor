import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {documentHeading} from '../web/document-guide.mjs';
import {localOutputDiff, localPassHint, localCheckHTML, LOCAL_LABELS, localOutcome} from '../web/local-check.mjs';

const load = async file => JSON.parse(await readFile(new URL(file,import.meta.url),'utf8'));
const fixture = await load('./fixtures/type_mismatch.json');
const success = {reason:'',signal:null,exitCode:0,stderr:'',stdout:''};
const bytes = text => Buffer.from(text).toString('base64');

test('two variable entries have distinct reading labels without changing the official hits',async () => {
  const {documents}=await load('../data/docs/cangjie-1.0.5.json');
  const hits=documents.filter(h=>['variables-initialization','immutable-variable'].includes(h.id));
  const before=structuredClone(hits);
  assert.deepEqual(hits.map(documentHeading),['变量 · 初始值的类型','变量 · 给不可变变量再次赋值']);
  assert.deepEqual(hits,before);
  assert.equal(documentHeading({id:'other',section:'A',title:'B'}),'A · B');
  assert.equal(documentHeading({id:'other',section:'A',title:'A'}),'A');
});

test('same printed text cannot certify the variable type; report and verdict must say so',()=>{
  assert.equal(LOCAL_LABELS.passed,'本次输出符合预期');
  for (const declaration of ['Int64 = 3','String = "3"']) {
    const text=fixture.source.text.replace('Int64 = "three"',declaration);
    const run={...success,stdout:bytes('3\r\n')};
    const status=localOutcome(success,run,'3\n');
    assert.equal(status,'passed');
    const r={revision:{baseRecord:fixture,source:{text}},test:{stdin:'',expectedStdout:'3\n'},compile:success,run,status};
    assert.match(localPassHint(r),/核对 count 的类型/);
    const html=localCheckHTML(r);
    assert.match(html,/本次输出符合预期/);
    assert.match(html,/整数变量/);
    assert.doesNotMatch(html,/本次检查通过/);
  }
});

test('the task reminder follows the original content, not an arbitrary file with the same name',()=>{
  const other=structuredClone(fixture);
  other.source.sha256='a'.repeat(64);
  assert.doesNotMatch(localPassHint({status:'passed',revision:{baseRecord:other}}),/count/);
  for(const status of ['ran','compile_failed','output_mismatch','tool_error'])
    assert.equal(localPassHint({status,revision:{baseRecord:fixture}}),'');
});

test('the first mismatch identifies the exact line of a missing or extra final newline',()=>{
  assert.deepEqual(localOutputDiff(bytes('3'),'3\n'),{line:1,message:'实际输出第 1 行末尾少了一个换行。'});
  assert.match(localOutputDiff(bytes('81\r\n94\n'),'81\n94').message,/第 2 行末尾多了一个换行/);
  assert.equal(localOutputDiff(bytes('3\r\n'),'3\n'),null);
});
