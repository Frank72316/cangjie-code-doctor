import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {
  countTypeConflict, localPassHint, localResultTitle, localCheckHTML,
  compareRuns, comparisonSummary, runIndicator, presetSummary, canCompareRun
} from '../web/local-check.mjs';
import {localDiagnosticTips} from '../web/document-guide.mjs';
import {compileView} from '../web/report.mjs';
import {RevisionStore} from '../scripts/revision-store.mjs';
import {LocalCheckService} from '../scripts/local-check-service.mjs';

const baseRecord=JSON.parse(await readFile(new URL('./fixtures/type_mismatch.json',import.meta.url),'utf8'));
const bytes = text => Buffer.from(text).toString('base64');
const result = (exitCode=0,stdout='') => ({exitCode,stdout:bytes(stdout),stderr:'',reason:'',signal:null});
const makeReport = declaration => ({
  revision:{baseRecord,source:{text:baseRecord.source.text.replace('let count: Int64 = "three"',declaration)}},
  status:'passed',compile:result(),run:result(0,'3\n'),test:{stdin:'',expectedStdout:'3\n'}
});

test('count exercise distinguishes output matches from simple string declarations and keeps the verified status',()=>{
  for (const declaration of ['let count: String = "3"', '/*note*/ var count : String = "3"', 'let count = "3"']) {
    const report=makeReport(declaration);
    assert.equal(countTypeConflict(report),true);
    assert.match(localResultTitle(report),/输出匹配，但变量类型不符/);
    assert.match(localCheckHTML(report),/<h1>输出匹配，但变量类型不符<\/h1>/);
    assert.match(localPassHint(report),/整数变量/);
    assert.equal(report.status,'passed');
  }
  assert.match(localPassHint(makeReport('let count = "3"')),/初始值是字符串/);
  for (const declaration of ['let count: Int64 = 3','let count = 3',
    '// let count: String = "3"\n let count = 3','let count = "3".size','let count = "3" + other']) {
    assert.equal(countTypeConflict(makeReport(declaration)),false);
  }
  const other=makeReport('let count: String = "3"');
  other.revision.baseRecord={source:{sha256:'a'.repeat(64)}};
  assert.equal(countTypeConflict(other),false);
  assert.equal(countTypeConflict({...makeReport('let count: String = "3"'),status:'ran'}),false);
});

test('on-screen status never presents saving, compilation failures or outdated evidence as a completed run',()=>{
  const label = info=>runIndicator({changed:true,...info})[1];
  assert.match(label({saved:true}),/尚未运行/);
  assert.match(label({pending:true}),/正在验证/);
  assert.match(label({status:'passed'}),/已运行.*输出匹配/);
  assert.match(label({status:'passed',conflict:true}),/类型不符/);
  assert.match(label({status:'passed',stale:true}),/待重新运行/);
  assert.match(label({status:'ran'}),/未比较/);
  assert.match(label({status:'compile_failed'}),/未运行/);
  assert.match(label({status:'runtime_failed'}),/异常退出/);
  assert.match(label({status:'incomplete'}),/未完成/);
  assert.match(label({status:'output_mismatch'}),/输出不符/);
  assert.doesNotMatch(label({status:'passed',changed:false}),/输出匹配/);
});

test('document tips explain signed integers and distinguish an example number from the assigned value',()=>{
  const [tip]=localDiagnosticTips(compileView(baseRecord).diagnostics,baseRecord.source.text);
  assert.match(tip.meaning,/负数.*-3/);
  const [name]=localDiagnosticTips([{
    code:'sema_undeclared_identifier',message:"undeclared identifier 'three'",hint:'',
    severity:'error',line:2,column:24,canLocate:true
  }],baseRecord.source.text.replace('"three"','three'));
  assert.match(name.check,/8 只是示例值/);
  assert.match(presetSummary('3\n'),/无需另填.*输出 3（末尾换行）/);
  assert.match(presetSummary('81\r\n94\r\n'),/81、94/);
  assert.match(presetSummary(''),/空输出/);
  assert.equal(presetSummary(null),'');
});

test('history compares raw text before marking whitespace, including literal dot characters',()=>{
  const summary=(a,b)=>comparisonSummary(compareRuns(bytes(a),bytes(b)));
  assert.equal(summary('3\r\n','3'),'右侧少一个末尾换行');
  assert.equal(summary('3','3\n'),'右侧多一个末尾换行');
  assert.match(summary('·\n',' '),/空格/);
  assert.equal(summary('3\r\n','3\n'),'两次输出相同');
  for (const status of ['runtime_failed','compile_failed','tool_error','incomplete']) assert.equal(canCompareRun(status),false);
});

test('historical selection reaches beyond the 20 recent downloads, omits failed and corrupt records and reads metadata only',async t=>{
  const root=await mkdtemp(join(tmpdir(),'doctor-run-history-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const revisionStore=new RevisionStore(root);
  const revision=await revisionStore.save({confirmed:true,baseRecord,
    source:{name:baseRecord.source.name,text:baseRecord.source.text.replace('Int64 = "three"','String = "3"')}});
  let mode='success', calls=0;
  const service=new LocalCheckService({root,revisionStore,platform:'win32',
    bridge:{health:{available:true},compiler:'mock-cjc',busy:false},
    runner:async (exe,args,options)=>{
      calls++;
      if (exe==='mock-cjc') {
        if (mode==='compile') return result(1);
        await writeFile(join(options.cwd,'program.exe'),'fixture');
        return result();
      }
      return result(mode==='runtime'?2:0,'3\n');
    }});
  const run=()=>service.check({confirmed:true,revisionId:revision.revisionId,test:{stdin:'private-input',expectedStdout:'3\n'}});
  const first=await run();
  for(let i=0;i<20;i++) await run();
  const invalid=await run();
  await writeFile(join(root,'runs/local-checks',invalid.checkId,'request.json'),'{}');
  mode='compile';await run();
  mode='runtime';await run();
  const before=calls, list=await service.list();
  assert.equal(calls,before);
  assert.equal(list.checks.length,20);
  assert.equal(list.comparable.length,21);
  assert.ok(list.comparable.some(r=>r.checkId===first.checkId));
  assert.ok(list.comparable.every(r=>r.typeConflict && r.status==='passed'));
  assert.equal(list.unreadable,1);
  assert.doesNotMatch(JSON.stringify(list),/private-input|println|expectedStdout|stderr/);
});
