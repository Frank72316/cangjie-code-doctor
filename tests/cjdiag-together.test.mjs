import test from 'node:test';
import assert from 'node:assert/strict';
import {lstat,writeFile,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {makeServer} from '../scripts/preview.mjs';
import {captureTogether,captureLimit} from '../scripts/local-source.mjs';
import {openCjdiag} from '../scripts/cjdiag-service.mjs';
import {release} from '../scripts/cjdiag-release.mjs';
import {runLocalProcess} from '../scripts/local-process.mjs';
import {compileTogether,pointOffset,readTogether,togetherSources,togetherDemo} from '../web/together.mjs';
import {programArchive} from '../web/batch-copies.mjs';

const version=release.version,compilerVersion='Cangjie Compiler: 1.0.5 (cjnative)';
const [entry,math]=togetherDemo.map(([,text])=>text);
const fixed=entry.replace('add(2)','add(2, 3)');
const sources=await togetherSources([entry,math]);
const input={sources,confirmed:true};
const service=runner=>({runner,health:{available:true},bridge:{token:'local-test',busy:false,
  health:{available:true,compilerVersion},compiler:'fixed-cjc'}});
const fakeCompiler=async(_,args,{cwd})=>{
  await writeFile(join(cwd,'program.exe'),'placeholder',{flag:'wx'});
  return {exitCode:0,stdout:'',stderr:''};
};
const passed={schemaVersion:1,libraryVersion:version,mode:'together',parts:2,status:'compile_passed',
  exitCode:0,parseState:'empty',truncated:false,issues:[]};
const reader={health:{available:true,version},explainTogether:async()=>passed};
const bound={...passed,executed:false,hashes:sources.map(s=>s.sha256)};
const primary={role:'primary',part:1,line:2,column:16,utf16Column:15};
const link={role:'candidate',part:2,line:1,column:6,utf16Column:5};
const error={severity:'error',location:primary,references:[link],code:'sema_wrong_number_of_arguments',
  title:'参数数量不一致',reason:'少一个参数',action:'核对声明',message:'missing',hint:''};
const failed={...bound,status:'compile_failed',parseState:'complete',exitCode:1,issues:[error]};

test('one local cjc process receives only fixed filenames, cleans its workspace and does not run output',async()=>{
  let work,calls=0;
  const local=service(async(exe,args,options)=>{
    ++calls;work=options.cwd;
    assert.equal(exe,'fixed-cjc');
    assert.deepEqual(args,['--diagnostic-format=json','--error-count-limit','16','part1.cj','part2.cj','-o','program.exe']);
    assert.deepEqual((await readdir(work)).sort(),['part1.cj','part2.cj']);
    assert.equal(await readFile(join(work,'part1.cj'),'utf8'),entry);
    assert.equal(await readFile(join(work,'part2.cj'),'utf8'),math);
    return fakeCompiler(exe,args,options);
  });
  const result=await captureTogether(local,reader,input);
  assert.deepEqual(result,bound);
  assert.equal(calls,1);
  assert.equal(local.bridge.busy,false);
  await assert.rejects(lstat(work),{code:'ENOENT'});
});

test('refuse extra keys, malformed sources, missing confirmation, stale snapshots, cancellation and busy state',async()=>{
  let calls=0;
  const local=service(()=>calls++);
  for(const request of [null,{}, {...input,confirmed:false},{...input,command:'unused'},
      {...input,sources:[]},{...input,sources:[sources[0]]},{...input,sources:Array(9).fill(sources[0])},
      ...[{name:'other.cj'},{path:'no'},{text:'  '},{text:'a\0b'},{text:'\ud800'},{text:'中文'.repeat(65536)},
        {text:'x\n'.repeat(201)},{text:'x\ry'},{text:'\uFEFFx'},{text:''}].map(change=>({
          ...input,sources:[{...sources[0],...change},sources[1]]}))]){
    await assert.rejects(captureTogether(local,reader,request),{status:400});
  }
  await assert.rejects(captureTogether(local,reader,{...input,sources:[{...sources[0],text:fixed},sources[1]]}),{status:422});
  await assert.rejects(captureTogether(local,null,input),{status:503});
  await assert.rejects(captureTogether(local,reader,input,AbortSignal.abort()),{status:409});
  local.bridge.busy=true;
  await assert.rejects(captureTogether(local,reader,input),{status:409});
  assert.equal(calls,0);
});

test('a missing or empty artifact, changed snapshot, inconsistent streams or compiler failure cannot pass',async()=>{
  for(const kind of ['missing','empty','mutated','streams','wrong-exit','timeout','cancelled','abort']){
    let work;
    const local=service(async(exe,args,opts)=>{
      work=opts.cwd;
      if(kind==='missing')return {exitCode:0,stdout:'',stderr:''};
      const result=await fakeCompiler(exe,args,opts);
      if(kind==='empty')await writeFile(join(work,'program.exe'),'');
      if(kind==='mutated')await writeFile(join(work,'part2.cj'),'different');
      if(kind==='streams')return {...result,stdout:'eA==',stderr:'eA=='};
      if(kind==='wrong-exit')return {...result,exitCode:1};
      if(kind==='timeout'||kind==='cancelled')return {...result,reason:kind};
      if(kind==='abort')throw Error('private path');
      return result;
    });
    await assert.rejects(captureTogether(local,reader,input),e=>[409,422,500,503,504].includes(e.status)&&
      !e.message.includes('private path'));
    assert.equal(local.bridge.busy,false);
    await assert.rejects(lstat(work),{code:'ENOENT'});
  }
});

test('a cross-file link requires matching UTF-8 and UTF-16 coordinates in a different source',async()=>{
  assert.deepEqual(readTogether(failed,sources,version),failed);
  assert.equal(pointOffset(sources,primary,['primary']).cursor,entry.indexOf('(2)'));
  const wide=await togetherSources(['茶🪁 ' + entry,math]);
  const p={...primary,line:1,column:9,utf16Column:4};
  assert.equal(pointOffset(wide,p,['primary']).cursor,4);
  assert.throws(()=>pointOffset(wide,{...p,column:7,utf16Column:2},['primary']));
  for(const change of [{part:1},{line:0},{line:33},{column:9},{utf16Column:7},{role:'primary'},{path:'bad'}]){
    assert.throws(()=>readTogether({...failed,issues:[{...error,references:[{...link,...change}]}]},sources,version));
  }
  for(const change of [{mode:'batch'},{hashes:bound.hashes.toReversed()},{hashes:[]},{executed:true},{parts:1},
      {exitCode:0},{issues:[]},{truncated:true},{parseState:'partial'},{parseState:'empty'},
      {issues:[{...error,location:null}]},{issues:[{...error,severity:'note'}]}]){
    assert.throws(()=>readTogether({...failed,...change},sources,version));
  }
  assert.throws(()=>readTogether(failed,sources,'older'));
  await assert.rejects(programArchive([entry,math],failed,version));
  await assert.rejects(programArchive([fixed,math],bound,version));
  const zip=Buffer.from(await (await programArchive([entry,math],bound,version)).arrayBuffer());
  for(const text of ['part1.cj','part2.cj',entry,math])assert.ok(zip.includes(Buffer.from(text)));
});

test('a delayed or cancelled reply cannot publish a stale group',async()=>{
  const a=new AbortController();
  await assert.rejects(compileTogether([entry,math],{version,token:'unit',signal:a.signal,request:async(path,opts)=>{
    assert.equal(path,'/api/local-program');
    assert.deepEqual(JSON.parse(opts.body),input);
    a.abort();return Response.json(failed);
  }}),{name:'AbortError'});
  await assert.rejects(compileTogether([entry,math],{version,token:'unit',signal:new AbortController().signal,
    request:async()=>Response.json({...bound,hashes:bound.hashes.toReversed()})}),/无法核对/);
});

test('only the local, token-protected, explicit program endpoint can start a shared compile',async t=>{
  for(const [studentTrial,offlineDemo] of [[false,false],[true,false],[true,true]]){
    let count=0;
    const local=service((...argv)=>{count++;return fakeCompiler(...argv);});
    const server=makeServer({bridge:local.bridge,localCheckService:local,cjdiagService:reader,studentTrial,offlineDemo});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const url='http://127.0.0.1:'+server.address().port;
    const submit=(body=JSON.stringify(input),headers={})=>fetch(url+'/api/local-program',{method:'POST',body,
      headers:{'X-Doctor-Token':local.bridge.token,'Content-Type':'application/json',...headers}});
    const enabled=!studentTrial || offlineDemo;
    assert.equal((await (await fetch(url+'/api/health')).json()).together,enabled);
    assert.equal((await submit(undefined,{'X-Doctor-Token':'other'})).status,403);
    assert.equal((await submit(undefined,{Origin:'https://example.invalid'})).status,403);
    if(enabled){
      assert.equal((await submit('{}',{'Content-Type':'text/plain'})).status,415);
      assert.equal((await submit('!')).status,400);
      assert.equal((await submit('x'.repeat(8*captureLimit+1))).status,413);
      assert.equal((await submit(JSON.stringify({...input,confirmed:false}))).status,400);
    }
    const response=await submit();
    assert.equal(response.status,enabled?200:404);
    if(enabled)assert.deepEqual(await response.json(),bound);
    assert.equal(count,enabled?1:0);
  }
});

test('real SDK and published bridge agree on the same combined cjc capture',
  {skip:process.env.DOCTOR_TEST_CJDIAG!=='1'},async()=>{
    const cjdiag=await openCjdiag(process.cwd());
    assert.equal(cjdiag.health.version,version);
    const local=service((file,args,opts)=>runLocalProcess(file,args,{...opts,sdkLibraries:true}));
    local.bridge.compiler=join(process.env.CANGJIE_HOME,'bin',process.platform==='win32'?'cjc.exe':'cjc');
    const compile=async(...texts)=>captureTogether(local,cjdiag,{confirmed:true,sources:await togetherSources(texts)});
    const a=await compile(entry,math);
    const [one]=a.issues;
    assert.equal(a.status,'compile_failed');
    assert.deepEqual(one.location,primary);
    assert.deepEqual(one.references,[link]);
    assert.match(one.reason,/需要 2 个参数，实际传入了 1 个/);
    const b=await compile(math,'// 中文\n'+entry);
    assert.equal(b.issues[0].location.part,2);
    assert.equal(b.issues[0].location.line,3);
    assert.equal(b.issues[0].references[0].part,1);
    const c=await compile(fixed,math);
    assert.equal(c.status,'compile_passed');
    assert.equal(c.executed,false);
    assert.deepEqual(c.issues,[]);
    const warning=await compile(fixed.replace('println','let unused = 1; println'),math);
    assert.equal(warning.status,'compile_passed');
    assert.equal(warning.issues[0].severity,'warning');
    const conflict=await compile('main() { println(0) }','main() { println(1) }');
    assert.ok(conflict.issues.some(i=>i.title.includes('多个 main')));
    assert.ok(conflict.issues.some(i=>i.references.some(r=>r.role==='conflict')));
    const separate=await compile(fixed,'package other\n'+math);
    assert.ok(separate.issues.some(i=>i.references.some(r=>r.role==='package')));
    const eight=await compile(fixed,math,...Array.from({length:6},(_,i)=>'func helper'+i+'(): Int64 { '+i+' }'));
    assert.equal(eight.status,'compile_passed');
    assert.equal(eight.parts,8);
  });
