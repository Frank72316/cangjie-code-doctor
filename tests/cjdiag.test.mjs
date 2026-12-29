import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {execFileSync,spawnSync} from 'node:child_process';
import {readFile,mkdtemp,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {makeServer} from '../scripts/preview.mjs';
import {openCjdiag} from '../scripts/cjdiag-service.mjs';
import {release,exeName,installedBridge} from '../scripts/cjdiag-release.mjs';
import {editorSelection,matchesRecord,initCjdiag} from '../web/cjdiag.mjs';
import {sha256,compileView} from '../web/report.mjs';

function deferred(){
  let resolve;
  const promise=new Promise(ready=>{resolve=ready;});
  return {promise,resolve};
}
const root=fileURLToPath(new URL('../',import.meta.url));
const fixture=async id=>JSON.parse(await readFile(join(root,'tests/fixtures',id+'.json')));
const packet=record=>({
  schemaVersion:1,libraryVersion:release.version,status:'compile_failed',exitCode:1,parseState:'complete',
  repairPlan:{state:'none',count:0,covered:0},
  diagnosticCount:1,evidence:[],issues:compileView(record).diagnostics.map(d=>({
    code:d.code,line:d.line,column:d.column,severity:d.severity,matched:true,identifier:'',title:'title',reason:'why',action:'step',range:null
  }))
});
const locate=async()=>({executable:'cjdiag-bridge',dir:'test'});
const ok=value=>({exitCode:0,signal:null,reason:'',stdout:Buffer.from(value).toString('base64'),stderr:''});
const fake=impl=>openCjdiag(root,{locate,run:(exe,args,settings)=>{
  assert.equal(exe,'cjdiag-bridge');
  if(args[0]==='--version')return ok(release.version);
  assert.deepEqual(args,['--explain']);
  return impl(settings);
}});
async function http(t,opts={}){
  const server=makeServer({bridge:{token:'in-process',health:{available:true},probe:async()=>({available:true})},...opts});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  return (path,body,headers={})=>fetch(url+'/api/'+path,body===undefined?{}:{
    method:'POST',headers:{'x-doctor-token':'in-process','content-type':'application/json',...headers},body:JSON.stringify(body)});
}

test('receipt and startup errors make the optional integration unavailable',async t=>{
  assert.equal(await openCjdiag(root,{locate:()=>{throw Error('no install');}}),null);
  assert.equal(await openCjdiag(root,{locate,run:()=>ok('0.0.1')}),null);
  const dir=await mkdtemp(join(tmpdir(),'doctor-bridge-test-'));
  t.after(async()=>{const {rm}=await import('node:fs/promises');await rm(dir,{recursive:true,force:true});});
  const build=join(dir,'target','debug');
  await mkdir(build,{recursive:true});
  await writeFile(join(build,'cjdiag-bridge.json'),JSON.stringify({...release,executableDigest:'0'.repeat(64)}));
  await writeFile(join(build,exeName),'not an executable');
  await assert.rejects(installedBridge(dir),/校验/);
  let invoked=false;
  assert.equal(await openCjdiag(dir,{run:()=>{invoked=true;}}),null);
  assert.equal(invoked,false);
});

test('a genuine record reaches a fixed bridge over stdin. No filenames or shell arguments',async()=>{
  const record=await fixture('api_slice');
  const c=record.compiler;
  record.source.name='not-the-path.cj';
  const service=await fake(({stdin,timeout,maxOutput})=>{
    assert.ok(timeout>0 && maxOutput>0);
    const [exitCode,source,raw,end]=stdin.split('\n');
    assert.equal(exitCode,'1');
    assert.equal(end,'end');
    assert.equal(Buffer.from(source,'hex').toString(),record.source.text);
    assert.equal(Buffer.from(raw,'hex').toString(),c.stderr+c.stdout);
    return ok(JSON.stringify(packet(record)));
  });
  const data=await service.explain({record});
  assert.equal(data.sourceSha256,record.source.sha256);
  assert.ok(matchesRecord(data,record,release.version));
  assert.equal(matchesRecord({...data,sourceSha256:'different'},record,release.version),false);
  assert.equal(matchesRecord({...data,checkId:'other'},record,release.version),false);
  assert.equal(matchesRecord(data,record,'999'),false);
  assert.equal(JSON.stringify(data).includes(record.source.name),false);
});

test('stale, spoofed, incomplete or out-of-contract records never reach the process',async()=>{
  const record=await fixture('api_slice');
  let launched=0;
  const service=await fake(()=>{launched++;throw Error();});
  for (const input of [null,{},[],{checkId:'../bad'},{record,executable:'other'},
      {record:{...record,producer:'trusted-local-check'}},{record:{...record,source:{...record.source,text:'bad'}}},
      {record:{...record,compiler:{...record.compiler,version:'Cangjie Compiler: 1.0.50'}}},
      {record:{...record,normalized:{...record.normalized,diagnostics:[{...record.normalized.diagnostics[0],line:2}]}}},
      {record:await fixture('hello')}]) {
    await assert.rejects(service.explain(input),e=>[400,422].includes(e.status));
  }
  assert.equal(launched,0);
});

test('re-checks reload by ID, reject mismatched records and preserve source identity',async()=>{
  const record=await fixture('type_mismatch'), c=record.compiler;
  const checkId='e'.repeat(32);
  const stored={status:'compile_failed',checkId,compilerVersion:c.version,
    revision:{source:record.source},compile:{...c,stdout:Buffer.from(c.stdout).toString('base64'),stderr:Buffer.from(c.stderr).toString('base64')}};
  const service=await fake(()=>ok(JSON.stringify(packet(record))));
  const checks={get:async id=>{assert.equal(id,checkId);return stored;}};
  const d=await service.explain({checkId},{checks});
  assert.equal(d.checkId,checkId);
  assert.equal(d.sourceSha256,record.source.sha256);
  stored.checkId='c'.repeat(32);
  await assert.rejects(service.explain({checkId},{checks}),{status:422});
  stored.checkId=checkId;stored.run={};
  await assert.rejects(service.explain({checkId},{checks}),{status:422});
});

test('interruptions, invalid output and disagreeing evidence do not replace raw messages',async()=>{
  const record=await fixture('api_slice');
  const good=packet(record);
  for(const out of [{...ok(''),reason:'timeout'}, {...ok('{}'),exitCode:1},ok('not json'),
    ...[{repairPlan:null},{repairPlan:{state:'ready',count:1,covered:1}},{repairPlan:{state:'none',count:2,covered:0}},
      {libraryVersion:'old'},{status:'compile_passed'},{diagnosticCount:10},{issues:[{...good.issues[0],line:1}]}]
      .map(diff=>ok(JSON.stringify({...good,...diff})))]) {
    await assert.rejects((await fake(()=>out)).explain({record}),{status:503});
  }
  const {promise,resolve}=deferred();
  const {promise:started,resolve:mark}=deferred();
  let calls=0;
  const service=await fake(()=>{ if(++calls===2)mark(); return promise; });
  const two=Promise.all([service.explain({record}),service.explain({record})]);
  await started;
  await assert.rejects(service.explain({record}),{status:429});
  resolve(ok(JSON.stringify(good)));
  await two;
  await service.explain({record});
});

test('HTTP route requires the normal token, local origin and JSON. Original trial stays independent',async t=>{
  const record=await fixture('api_slice');
  const cjdiagService=await fake(()=>ok(JSON.stringify(packet(record))));
  const api=await http(t,{cjdiagService});
  assert.deepEqual((await (await api('health')).json()).cjdiag,cjdiagService.health);
  assert.deepEqual((await (await api('probe',{})).json()).cjdiag,cjdiagService.health);
  assert.equal((await api('cjdiag',{record},{'x-doctor-token':'wrong'})).status,403);
  assert.equal((await api('cjdiag',{record},{origin:'http://example.org'})).status,403);
  assert.equal((await api('cjdiag',{record},{'content-type':'text/plain'})).status,415);
  assert.equal((await api('cjdiag',{record})).status,200);
  for(const opts of [{studentTrial:true,cjdiagService},{}]){
    const other=await http(t,opts);
    assert.equal((await (await other('health')).json()).cjdiag.available,false);
    assert.equal((await other('cjdiag',{record})).status,404);
  }
  const demo=await http(t,{studentTrial:true,offlineDemo:true,cjdiagService});
  assert.equal((await demo('cjdiag',{record})).status,200);
});

test('editor selection respects UTF-16 and expands only confirmed names',()=>{
  const source='main() {\n    println("🐰"); println(total)\n}\n';
  const line=source.split('\n')[1];
  const name=line.indexOf('total');
  const issue=(a,b)=>({line:2,identifier:'total',range:{start:{line:1,character:a},end:{line:1,character:b}}});
  const {start,end}=editorSelection(source,issue(name,name+1));
  assert.equal(source.slice(start,end),'total');
  const at=line.indexOf('🐰');
  assert.equal(editorSelection(source,issue(at+1,at+2)),null);
  assert.equal(editorSelection(source,issue(at,at+1)),null);
  assert.equal(editorSelection(source,issue(-1,2)),null);
  assert.equal(editorSelection(source,issue(1,999)),null);
  assert.equal(editorSelection(source,{line:1}),null);
  const short=editorSelection(source,issue(name+1,name+2));
  assert.equal(source.slice(short.start,short.end),'o');
});

test('editing the source cancels an in-flight explanation and ignores a late result',async()=>{
  const record=await fixture('api_slice');
  let target=record,count=0,signal;
  const pending=deferred();
  const ui=initCjdiag({context:()=>({target,token:'a',health:{available:true,version:release.version}}),
    request:(path,opts)=>{signal=opts.signal;count++;return pending.promise;}});
  ui.refresh();ui.refresh();
  assert.equal(count,1);assert.equal(signal.aborted,false);
  target=null;ui.refresh();assert.equal(signal.aborted,true);
  pending.resolve({ok:true,json:async()=>({...packet(record),sourceSha256:record.source.sha256})});
  await new Promise(ok=>setImmediate(ok));
  assert.equal(ui.selection(record.source.text,compileView(record).diagnostics[0]),null);
});

test('installed Cangjie library parses all six negative records and rejects malformed stdin',
  {skip:process.env.DOCTOR_TEST_CJDIAG!=='1'},async()=>{
    const service=await openCjdiag(root);
    assert.ok(service,'Build the pinned bridge before running this test');
    const expected=['(1..3)','(2)','subtotl','tickets','"three"','total'];
    const names=['api_slice','argument_count','call_example','scope_example','type_mismatch','undefined_name'];
    for(const [i,id] of names.entries()){
      const record=await fixture(id);
      record.source.text=record.source.text.replace(/\r?\n/g,'\r\n');
      record.source.sha256=await sha256(record.source.text);
      const data=await service.explain({record});
      assert.ok(data.issues[0].matched);
      const text=record.source.text.replaceAll('\r\n','\n');
      const {start,end}=editorSelection(text,data.issues[0]);
      assert.equal(text.slice(start,end),expected[i],id);
      assert.equal(JSON.stringify(data).includes('let scores ='),false);
      if(i===0){
        assert.equal(data.evidence[0].owner,'Array');
        assert.match(data.issues[0].reason,/需要 2 个参数/);
      }
    }
    const {executable}=await installedBridge(root);
    assert.equal(execFileSync(executable,['--version'],{encoding:'utf8',windowsHide:true}).trim(),release.version);
    for(const input of ['bad','1\nzz\n7b7d\nend','1\na\n7b7d\nend','0\n01\nabcd\nother']){
      const p=spawnSync(executable,['--explain'],{input,timeout:6000,encoding:'utf8',windowsHide:true});
      assert.equal(p.status,2);assert.equal(p.stdout,'');assert.equal(p.stderr,'');
    }
  });
