import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile,stat,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeServer} from '../scripts/preview.mjs';
import {captureSource,canCapture,captureLimit} from '../scripts/local-source.mjs';
import {LocalCheckService} from '../scripts/local-check-service.mjs';
import {RevisionStore} from '../scripts/revision-store.mjs';
import {sourceSnapshot,exerciseFor,readSourceResult,validateOwnFile} from '../web/source-capture.mjs';
import {compileView} from '../web/report.mjs';
import {confirmedCountExample,countTypeConflict,localPassHint,replaySettings} from '../web/local-check.mjs';

const fixture=JSON.parse(await readFile(new URL('./fixtures/type_mismatch.json',import.meta.url),'utf8'));
const version='Cangjie Compiler: 1.0.5 (test)';
const encode=value=>Buffer.from(value).toString('base64');
const ok=(stdout='')=>({exitCode:0,signal:null,reason:'',stdout:encode(stdout),stderr:''});
const error=()=>({...ok(),exitCode:1,stderr:encode(fixture.compiler.stderr||fixture.compiler.stdout)});
const service=(runner,platform='win32',options={})=>new LocalCheckService({root:process.cwd(),
  bridge:{compiler:'fixed-cjc',token:'test-only-token',busy:false,health:{available:true,compilerVersion:version}},
  runner,platform,...options});
const source=await sourceSnapshot('我的练习 & 第 1 次.cj',fixture.source.text);
const input={source,confirmed:true};

test('a trusted single-file compiler call uses only fixed paths and removes the source and successful artifact',async()=>{
  for(const success of [true,false]){
    const calls=[];
    const d=service(async(exe,args,opts)=>{
      calls.push({exe,args,opts,text:await readFile(join(opts.cwd,'input.cj'),'utf8')});
      if(!success)return error();
      await writeFile(join(opts.cwd,'program.exe'),'dummy artifact',{flag:'wx'});
      return ok();
    });
    const given=success?{...input,source:await sourceSnapshot('空格 文件.cj','main() { println(5) }')}:input;
    const record=await captureSource(d,given);
    assert.equal(d.bridge.busy,false);
    assert.equal(calls.length,1);
    const [{exe,args,opts,text}]=calls;
    assert.equal(exe,'fixed-cjc');
    assert.deepEqual(args,['--diagnostic-format=json','--error-count-limit','8','input.cj','-o','program.exe']);
    assert.equal(opts.timeout,60000);
    assert.equal(opts.maxOutput,1048576);
    assert.equal(text,given.source.text);
    assert.deepEqual(record.source,given.source);
    assert.deepEqual(record.execution,{attempted:false,testStatus:'not_run'});
    assert.equal(record.compiler.artifactCreated,success);
    assert.equal(compileView(record).status,success?'compile_passed':'compile_failed');
    assert.equal(record.producer,'trusted-local-source');
    await assert.rejects(stat(opts.cwd),{code:'ENOENT'});
    await assert.rejects(readSourceResult(record,{...given.source,name:'changed.cj'}));
    await assert.rejects(readSourceResult({...record,producer:'trusted-local-check'},given.source));
  }
});

test('no compile without consent, a matching digest, bounded text, a supported environment and a free compiler',async()=>{
  let starts=0;
  const d=service(()=>{starts++;return error();});
  for(const name of ['','.', 'main.txt','.cj','a../b.cj','C:\\a.cj','a\n.cj','x\u202e.cj','x'.repeat(130)+'.cj'])
    assert.throws(()=>validateOwnFile(name,'main(){}'));
  for(const text of ['','  ','\0','\uD800','a'.repeat(65537),'行\n'.repeat(200)])assert.throws(()=>validateOwnFile('a.cj',text));
  for(const bad of [null,{}, {source},{...input,confirmed:'true'},{...input,confirmed:false},{...input,run:true},
    {...input,source:{...source,command:'test'}},{...input,source:{...source,name:'../x.cj'}},
    {...input,source:{...source,text:'\0'}}])
    await assert.rejects(captureSource(d,bad),{status:400});
  await assert.rejects(captureSource(d,{...input,source:{...source,text:'main(){}'}}),{status:422});
  await assert.rejects(captureSource(d,input,AbortSignal.abort()),{status:409});
  d.bridge.busy=true;
  await assert.rejects(captureSource(d,input),{status:409});
  assert.equal(d.bridge.busy,true);
  d.bridge.busy=false;
  d.bridge.health.compilerVersion='Cangjie Compiler: 1.0.50';
  assert.equal(canCapture(d),false);
  assert.equal(canCapture(service(d.runner,'linux')),false);
  assert.equal(canCapture(service(d.runner,'win32',{enabled:false})),false);
  await assert.rejects(captureSource(d,input),{status:503});
  assert.equal(starts,0);
});

test('truncated, invalid and inconsistent results never become diagnostics, and release the busy flag',async()=>{
  for(const [result,status] of [[ok(),422],[{...ok(),reason:'timeout'},504],
    [{...ok(),reason:'cancelled'},409],[{...ok(),reason:'output_limit'},422],
    [{...ok(),exitCode:3221225477},503],[{...ok(),exitCode:1,stderr:encode('broken')},422],
    [{...ok(),signal:'SIGTERM'},503],[null,500]]){
    let cwd;
    const d=service(async(_,args,opts)=>{cwd=opts.cwd;if(!result)throw Error('internal path');return result;});
    await assert.rejects(captureSource(d,input),e=>e.status===status && !e.message.includes('internal path'));
    assert.equal(d.bridge.busy,false);
    await assert.rejects(stat(cwd),{code:'ENOENT'});
  }
});

test('an exact copy of the exercise imported by the user does not inherit its expected output',async t=>{
  const root=await mkdtemp(join(tmpdir(),'doctor-source-test-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const revisionStore=new RevisionStore(root);
  const calls=[];
  const d=service(async(exe,args,opts)=>{
    calls.push(exe);
    if(calls.length===1)return error();
    if(exe==='fixed-cjc'){
      await writeFile(join(opts.cwd,'program.exe'),'test artifact');
      return ok();
    }
    return ok('3\n');
  },'win32',{root,revisionStore});
  const original=await sourceSnapshot(fixture.source.name,fixture.source.text);
  d.examples=[{sourceSha256:original.sha256,test:{stdin:'',expectedStdout:'3\n'}}];
  const baseRecord=await captureSource(d,{source:original,confirmed:true});
  assert.ok(exerciseFor(fixture,fixture.source.name,d.examples));
  assert.equal(exerciseFor(baseRecord,original.name,d.examples),undefined);
  const revision=await revisionStore.save({baseRecord,source:{name:original.name,text:original.text.replace('"three"','3').replaceAll('\r\n','\n')},confirmed:true});
  const report=await d.check({revisionId:revision.revisionId,confirmed:true,test:null});
  assert.equal(report.status,'ran');
  assert.deepEqual(report.test,{stdin:'',expectedStdout:null});
  assert.equal(replaySettings(report,d.examples).custom,false);
  assert.equal(replaySettings(report,d.examples).compare,false);
  const compared=await d.check({revisionId:revision.revisionId,confirmed:true,test:d.examples[0].test});
  assert.equal(compared.status,'passed');
  assert.equal(confirmedCountExample(compared),false);
  assert.equal(countTypeConflict(compared),false);
  assert.doesNotMatch(localPassHint(compared),/count|整数/);
});

test('a separate loopback endpoint preserves the audited example route and the old offline trial',async t=>{
  for(const [studentTrial,offlineDemo] of [[false,false],[true,false],[true,true]]){
    let calls=0;
    const d=service(async()=>{calls++;return error();});
    const server=makeServer({bridge:d.bridge,localCheckService:d,studentTrial,offlineDemo});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const url='http://127.0.0.1:'+server.address().port;
    const send=(body=JSON.stringify(input),extra={},path='/api/local-sources')=>fetch(url+path,{
      method:'POST',body,headers:{'Content-Type':'application/json','X-Doctor-Token':d.bridge.token,...extra}});
    const enabled=!studentTrial||offlineDemo;
    assert.equal((await (await fetch(url+'/api/health')).json()).sourceCapture,enabled);
    assert.equal((await send(undefined,{'X-Doctor-Token':''})).status,403);
    assert.equal((await send(undefined,{Origin:'https://example.com'})).status,403);
    assert.equal((await send(undefined,{},'/api/compile-example')).status,400);
    if(enabled){
      assert.equal((await send('{}',{'Content-Type':'text/plain'})).status,415);
      assert.equal((await send(Buffer.from([255]))).status,400);
      assert.equal((await send('x'.repeat(captureLimit+1))).status,413);
      assert.equal((await send(JSON.stringify({...input,confirmed:false}))).status,400);
    }
    const response=await send();
    assert.equal(response.status,enabled?200:404);
    if(enabled)assert.equal((await response.json()).source.text,source.text);
    assert.equal(calls,enabled?1:0);
  }
});
