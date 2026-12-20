import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {makeServer} from '../scripts/preview.mjs';
import {LocalCheckService} from '../scripts/local-check-service.mjs';
import {RevisionStore} from '../scripts/revision-store.mjs';
import {compileView, readRecord} from '../web/report.mjs';
import {localDiagnosticRecord, compareRuns, localPassHint} from '../web/local-check.mjs';
import {localDiagnosticTips} from '../web/document-guide.mjs';

const fixture = async name => JSON.parse(await readFile(new URL('./fixtures/'+name+'.json', import.meta.url),'utf8'));
const original = await fixture('type_mismatch');
const second = await fixture('undefined_name');
const bytes = text => Buffer.from(text).toString('base64');
const failed = {exitCode:1, stdout:'', stderr:bytes(second.compiler.stderr), reason:'', signal:null};

test('lookup uses the checked revision on disk, disallows source overrides and never repeats compilation', async t => {
  const root = await mkdtemp(join(tmpdir(),'doctor-lookup-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const store = new RevisionStore(root);
  const revision = await store.save({confirmed:true,baseRecord:original,
    source:{name:original.source.name,text:second.source.text}});
  const lookups = [];
  const bridge = {health:{available:true,compilerVersion:second.compiler.version},token:'test-lookup',
    compiler:'cjc',busy:false,async retrieve(input) { lookups.push(input); return {ok:true}; }};
  let calls = 0;
  const service = new LocalCheckService({root,bridge,revisionStore:store,platform:'win32',
    runner:async (exe,args) => {
      calls++;
      assert.equal(exe,'cjc');
      assert.ok(args.includes('--diagnostic-format=json'));
      return failed;
    }});
  const report = await service.check({revisionId:revision.revisionId,confirmed:true,test:null});
  const capture = localDiagnosticRecord(report);
  assert.deepEqual(await readRecord(JSON.stringify(capture)),capture);
  assert.equal(capture.revisionId,revision.revisionId);
  assert.deepEqual(capture.source,revision.source);
  assert.notEqual(capture.source.sha256,original.source.sha256);
  assert.equal(compileView(capture).diagnostics[0].code,'sema_undeclared_identifier');
  assert.equal(compileView(original).diagnostics[0].code,'sema_mismatched_types');

  const server = makeServer({bridge,localCheckService:service,revisionStore:store});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const post = async (payload,token=bridge.token) => {
    const response = await fetch('http://127.0.0.1:'+server.address().port+'/api/retrieve',{
      method:'POST',headers:{'Content-Type':'application/json','X-Doctor-Token':token},body:JSON.stringify(payload)});
    await response.text();
    return response.status;
  };
  const data = {checkId:report.checkId,query:''};
  assert.equal(await post(data,''),403);
  assert.equal(await post({...data,record:original}),400);
  assert.equal(await post({...data,checkId:'../request.json'}),400);
  assert.equal(await post({...data,checkId:'0'.repeat(32)}),422);
  for (const query of ['', '变量']) {
    assert.equal(await post({...data,query}),200);
    assert.deepEqual(lookups.at(-1),{record:capture,query,sourceContext:true});
  }
  assert.deepEqual(await store.get(revision.revisionId),revision);
  await writeFile(join(root,'runs/local-checks',report.checkId,'request.json'),'{}');
  assert.equal(await post(data),422);
  assert.equal(lookups.length,2);
  assert.equal(calls,1);
});

test('plain text, mixed output, incomplete errors, a different SDK and unrelated outcomes cannot create a fresh diagnosis',()=>{
  const report={status:'compile_failed',revision:{source:second.source},compilerVersion:second.compiler.version,compile:failed};
  const partial=JSON.parse(second.compiler.stderr);
  partial.Num.Errors++;
  for(const compile of [{...failed,stderr:bytes('old error')},{...failed,stdout:bytes('extra')},
    {...failed,stderr:bytes(JSON.stringify(partial))},{...failed,reason:'timeout'},{...failed,exitCode:0}])
    assert.equal(localDiagnosticRecord({...report,compile}),null);
  for(const change of [{status:'passed'},{status:'runtime_failed'},{status:'tool_error'},
    {run:{}},{compilerVersion:'Cangjie Compiler: 1.0.51'}])
    assert.equal(localDiagnosticRecord({...report,...change}),null);
});

test('local tips remain separate from manual hits and distinguish a bare name from a number',()=>{
  const [originalTip] = localDiagnosticTips(compileView(original).diagnostics, original.source.text);
  assert.match(originalTip.meaning,/64 位/);
  const source = original.source.text.replace('"three"','three');
  const d = {...compileView(second).diagnostics[0],message:"undeclared identifier 'three'",column:24};
  const [tip] = localDiagnosticTips([d],source);
  assert.match(tip.check,/「three」当作名字/);
  assert.deepEqual(tip.quotes,[]);
  const [elsewhere] = localDiagnosticTips([d],source.replace('Int64','String'));
  assert.doesNotMatch(elsewhere.check,/直接写整数/);
});

test('a matching output still flags a String declaration in the integer practice without claiming a type pass',()=>{
  const hint = text => localPassHint({status:'passed',revision:{baseRecord:original,source:{text}}});
  assert.match(hint(original.source.text.replace('Int64 = "three"','String = "3"')),/当前声明写的是 String/);
  assert.doesNotMatch(hint(original.source.text.replace('"three"','3')),/当前声明写的是 String/);
  assert.doesNotMatch(hint('main() {\n // let count: String = "3"\n}'),/当前声明写的是 String/);
});

test('consecutive outputs compare Unicode, blank lines and whitespace without treating the earlier run as expected',()=>{
  const diff = (a,b) => compareRuns(bytes(a),bytes(b));
  assert.equal(diff('3\r\n','3\n').line,null);
  assert.match(diff('3','3\n').message,/从输出结束变为换行/);
  const result = diff('一\n🙂 \n','一\n🙂\t\n');
  assert.equal(result.line,2);
  assert.equal(result.before,'一↵\n🙂·↵\n');
  assert.equal(result.after,'一↵\n🙂⇥↵\n');
  assert.match(result.message,/第 2 行第 2 个字符从空格变为制表符/);
  assert.equal(diff('\n\n','\n').line,2);
  assert.equal(compareRuns(bytes([255]),bytes('')),null);
});
