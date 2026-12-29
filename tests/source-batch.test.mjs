import test from 'node:test';
import assert from 'node:assert/strict';
import {crc32} from 'node:zlib';
import {batchStart,forgetResult,readBatch,readOwnInput,compileInput,checkItem,countRows,readyToCheck,batchSummary,revisedText,examples} from '../web/source-batch.mjs';
import {sourceSnapshot} from '../web/source-capture.mjs';
import {sourceArchive,eligibleCopies} from '../web/batch-copies.mjs';
import {batchReport} from '../web/batch-report.mjs';
import {groupSteps,explainFirst} from '../web/batch-guidance.mjs';
import {release} from '../scripts/cjdiag-release.mjs';

const health={token:'test-local',cjdiag:{available:true,version:release.version}};
const ctrl=()=>new AbortController();
const file=(name,text)=>new File([text],name);
const src='main() {\n    println(three)\n}';
const corrected='main() {\n    println(3)\n}';
const diagnostic={DiagKind:'sema_undeclared_identifier',Severity:'error',Message:'raw compiler error',
  Location:{File:'input.cj',Line:2,Column:13}};

function capture(source,failure=false,diag=diagnostic){
  return {schemaVersion:1,kind:'trusted-development-capture',producer:'trusted-local-source',source,
    compiler:{version:'Cangjie Compiler: 1.0.5 (fixture)',inputName:'input.cj',
      exitCode:failure?1:0,artifactCreated:!failure,stdout:'',timedOut:false,
      stderr:failure?JSON.stringify({Num:{Errors:1},Diags:[diag]}):''},
    execution:{attempted:false,testStatus:'not_run'}};
}
function explanation(source){
  return {schemaVersion:1,libraryVersion:release.version,status:'compile_failed',sourceSha256:source.sha256,
    issues:[{code:diagnostic.DiagKind,severity:'error',line:2,column:13,matched:true,title:'名称错误'}]};
}
test('batch reader preserves order and equal filenames, normalizes CRLF and checks independent content',async()=>{
  const rows=await readBatch([file('同名.cj','\ufeff'+src.replaceAll('\n','\r\n')),file('同名.cj',corrected),
    file('大.cj','x'.repeat(65537)),file('坏.cj',new Uint8Array([0xff,0xfe])),
    file('长.cj','line\n'.repeat(200)),file('缺.txt',src),file('空.cj','\t '),file('nul.cj','x\0y')]);
  assert.equal(rows.length,8);
  assert.deepEqual(rows.slice(0,2).map(r=>[r.index,r.name,r.status,r.text]),[[1,'同名.cj','pending',src],[2,'同名.cj','pending',corrected]]);
  for(const row of rows.slice(2)){
    assert.equal(row.status,'input_error');
    assert.equal(row.text,undefined);
    assert.equal(readyToCheck(row),false);
  }
  assert.equal(readyToCheck({status:'tool_error'}),true);
  assert.equal(readyToCheck({status:'compile_failed'}),false);
  assert.match(rows[3].detail,/UTF-8/);
  assert.deepEqual(countRows(rows),{total:8,passed:0,failed:0,unchecked:8});
  assert.throws(()=>batchSummary(rows,release.version),/完成/);
});
test('out of range selections read nothing and unsafe names stay hidden',async()=>{
  const spy={name:'spy.cj',size:12,arrayBuffer(){assert.fail('should not read');}};
  await assert.rejects(readBatch([]),/最多/);
  await assert.rejects(readBatch(Array(9).fill(spy)),/最多/);
  await assert.rejects(readOwnInput({...spy,size:65537}),/64/);
  const rows=await readBatch([file('x/secret.cj',src),file('a\u202E.cj',src),file('..\\t.cj',src)]);
  assert.ok(rows.every(r=>r.status==='input_error' && r.name==='文件 '+r.index));
  const examplesRead=await readBatch(examples.map(([name,text])=>file(name,text)));
  assert.deepEqual(examplesRead.map(r=>[r.name,r.text]),examples);
});
test('only confirmed compilation and optional local explanation, both bound to this input',async()=>{
  const calls=[];
  const request=async(url,options)=>{
    calls.push(url);
    assert.equal(options.headers['X-Doctor-Token'],health.token);
    const data=JSON.parse(options.body);
    if(url==='/api/local-sources'){
      assert.deepEqual(data,{confirmed:true,source:await sourceSnapshot('one.cj',src)});
      return Response.json(capture(data.source,true));
    }
    assert.equal(url,'/api/cjdiag');
    return Response.json(explanation(data.record.source));
  };
  const item=await checkItem('one.cj',src,health,ctrl().signal,request);
  assert.deepEqual(calls,['/api/local-sources','/api/cjdiag']);
  assert.equal(item.status,'compile_failed');
  assert.equal(item.firstErrorLine,2);
  assert.equal(item.detail,'名称错误');
  const ok=await checkItem('ok.cj',corrected,health,ctrl().signal,async(url,opts)=>{
    assert.equal(url,'/api/local-sources');
    return Response.json(capture(JSON.parse(opts.body).source));
  });
  assert.equal(ok.status,'compile_passed');
  assert.equal(ok.firstErrorLine,0);
});
test('without the library or with wrong metadata, retain the compiler status and real raw message',async()=>{
  for(const mode of ['no-library','wrong-source','wrong-position','wrong-version','failed-fetch','other-file']){
    const calls=[];
    const result=await checkItem('main.cj',src,mode==='no-library'?{...health,cjdiag:null}:health,ctrl().signal,async(url,opts)=>{
      calls.push(url);
      const data=JSON.parse(opts.body);
      if(url==='/api/local-sources'){
        const diag=structuredClone(diagnostic);
        if(mode==='other-file')diag.Location.File='other.cj';
        return Response.json(capture(data.source,true,diag));
      }
      const r=explanation(data.record.source);
      if(mode==='failed-fetch')throw Error('not running');
      if(mode==='wrong-source' || mode==='other-file')r.sourceSha256='wrong';
      if(mode==='wrong-position')r.issues[0].line++;
      if(mode==='wrong-version')r.libraryVersion='0.0.1';
      return Response.json(r);
    });
    assert.equal(result.status,'compile_failed');
    assert.equal(result.firstErrorLine,mode==='other-file'?0:2);
    assert.equal(result.detail,diagnostic.Message);
    if(mode==='no-library')assert.equal(calls.length,1);
  }
});
test('cancel before the request, during compile or explanation and reject wrong or executed responses',async()=>{
  for(const mode of ['early','compile','explain']){
    const signal=ctrl(),calls=[];
    if(mode==='early')signal.abort();
    const request=async(url,opts)=>{
      calls.push(url);
      const body=JSON.parse(opts.body);
      if(mode==='compile' || url==='/api/cjdiag')signal.abort();
      return Response.json(body.source?capture(body.source,true):explanation(body.record.source));
    };
    await assert.rejects(checkItem('a.cj',src,health,signal.signal,request),{name:'AbortError'});
    assert.equal(calls.length,{early:0,compile:1,explain:2}[mode]);
  }
  const input=await sourceSnapshot('safe.cj',src);
  for(const mutate of [r=>r.source.name='x.cj',r=>r.execution.attempted=true,
    r=>r.source.sha256='x',r=>r.compiler.exitCode=3,r=>r.producer='other']){
    const r=capture(structuredClone(input));
    mutate(r);
    await assert.rejects(compileInput(input.name,input.text,health.token,ctrl().signal,async()=>Response.json(r)));
  }
});
test('reports contain only allowlisted statuses and numeric positions, including first vs current',()=>{
  const privateData={name:'secret.cj',text:'myPrivateSource',detail:'hidden-message',record:{source:{text:'sensitive'}}};
  const rows=[{...privateData,status:'compile_passed',first:{status:'compile_failed',firstErrorLine:2},rechecked:true},
    {...privateData,status:'input_error'},{status:'compile_failed',firstErrorLine:3},
    {...privateData,status:'tool_error',firstErrorLine:'<script>bad()</script>'}];
  const brief=batchSummary(rows,release.version);
  assert.deepEqual(brief,{schemaVersion:1,libraryVersion:release.version,executed:false,total:4,passed:1,failed:1,unchecked:2,
    items:[{index:1,status:'compile_passed',firstErrorLine:0},{index:2,status:'input_error',firstErrorLine:0},
      {index:3,status:'compile_failed',firstErrorLine:3},{index:4,status:'tool_error',firstErrorLine:0}]});
  const html=batchReport(rows,'<script>malformed</script>');
  assert.match(html,/首次检查　通过 0 份　报错 2 份/);
  assert.match(html,/当前结果　通过 1 份　报错 1 份/);
  assert.match(html,/不运行程序/);
  for(const item of [html,JSON.stringify(brief)])assert.doesNotMatch(item,/secret|myPrivate|script>|malformed|hidden-message|sensitive|\.cj|https?:/);
  assert.throws(()=>batchReport([{status:'pending'}],release.version));
  assert.throws(()=>batchSummary([{status:'fake'}],release.version));
});
test('recheck requires the exact opened source and keeps duplicate names separate',async()=>{
  const a=capture(await sourceSnapshot('same.cj',src),true),other=structuredClone(a);
  const row={index:1,record:a,opened:a,name:'same.cj',text:src};
  const state={record:a,editor:corrected,name:'same.cj'};
  assert.equal(revisedText(row,state),corrected);
  for(const diff of [{name:'other.cj'},{record:other},{editor:src}])
    assert.equal(revisedText(row,{...state,...diff}),null);
  assert.equal(revisedText({...row,opened:null},state),null);
});
test('only rechecked passing copies with consistent source bindings enter the offline ZIP',async()=>{
  const name='带空格的 练习.cj',text='main() { println("仓颉🌾") }';
  const record=capture(await sourceSnapshot(name,text));
  const row={index:1,name,text,record,opened:record,status:'compile_passed',rechecked:true};
  const state={record,editor:text,name};
  const rows=[{...row,rechecked:false},{...row,index:2},{...row,index:3,status:'compile_failed'},
    {...row,index:4,status:'input_error'},{...row,index:5,status:'tool_error'},{...row,index:6,name:'mismatch.cj'}];
  assert.deepEqual(eligibleCopies(rows,state),[rows[1]]);
  assert.equal(eligibleCopies(rows,{...state,editor:src}).length,0);
  const zip=Buffer.from(await (await sourceArchive(rows,state)).arrayBuffer());
  assert.equal(zip.readUInt32LE(0),0x04034b50);
  assert.equal(zip.readUInt16LE(zip.length-12),1);
  assert.equal(zip.readUInt32LE(14),crc32(Buffer.from(text)));
  const n=zip.readUInt16LE(26);
  assert.equal(zip.subarray(30,30+n).toString(),'exercise_02.cj');
  assert.equal(zip.subarray(30+n,30+n+zip.readUInt32LE(18)).toString(),text);
  assert.equal(zip.includes(Buffer.from(name)),false);
  const stale=structuredClone(row);
  stale.record.source.sha256='f'.repeat(64);
  await assert.rejects(sourceArchive([stale],{}),/SHA-256/);
  await assert.rejects(sourceArchive([{...row,rechecked:false}],state),/没有/);
});

test('reuse is restricted to the identical active batch record, confirmed body, session and library',async()=>{
  const request=async(url,opts)=>{
    const data=JSON.parse(opts.body);
    if(url==='/api/local-sources')return Response.json(capture(data.source,true));
    return Response.json(explanation(data.record.source));
  };
  const {record}=await checkItem('same.cj',src,health,ctrl().signal,request);
  const start={record,target:record,name:'same.cj',text:src,token:health.token,version:health.cjdiag.version};
  const known=batchStart(start);
  assert.equal(known.issues[0].title,'名称错误');
  known.issues[0].title='changed';
  assert.equal(batchStart(start).issues[0].title,'名称错误');
  const imported=structuredClone(record);
  for(const change of [{token:'other'},{token:''},{version:'older'},{name:'other.cj'},
    {text:src+' '},{target:null},{record:imported,target:imported}]){
    assert.equal(batchStart({...start,...change}),null);
  }
  record.compiler.stderr+=' ';
  assert.equal(batchStart(start),null);
  record.compiler.stderr=record.compiler.stderr.trim();
  assert.ok(batchStart(start));
  forgetResult(record);
  assert.equal(batchStart(start),null);
});

test('batch next steps require complete source-linked evidence, preserve a real clue and refuse malformed edits',()=>{
  const location=(line,start,end)=>({start:{line,character:start},end:{line,character:end}});
  const input='let limit = 9\nprintln(limt)';
  const issue={severity:'error',matched:true,line:2,code:'sema_undeclared_identifier',range:location(1,8,12),
    action:'核对拼写。',clues:[{name:'limit',line:1,range:location(0,4,9)}]};
  const report={parseState:'complete',status:'compile_failed',schemaVersion:1,issues:[issue]};
  const guide=(changes,meta={})=>explainFirst(input,{...report,...meta,issues:[{...issue,...changes}]},0);
  assert.deepEqual(guide({}),{kind:'inspect',body:'对照第 1 行。核对拼写。'});
  assert.deepEqual(guide({clues:[{...issue.clues[0],name:'notAtThatLine'}]}),{kind:'inspect',body:'核对拼写。'});
  for(const change of [{matched:false},{matched:'true'},{line:3},{range:null},{severity:'warning'},
    {action:'a\u202E.txt'},{action:'x\u0000'},{action:'x'.repeat(361)},
    {argument:{ordinal:1}},{choices:[]},{suggestion:{kind:'similar_local',before:'limt',after:'limit',range:location(1,0,4)}}]){
    assert.equal(guide(change),null);
  }
  assert.equal(guide({},{parseState:'partial'}),null);
  assert.equal(guide({},{status:'compile_passed'}),null);
});

test('anonymous categories follow physical positions and the first and latest results independently',()=>{
  const error=kind=>({status:'compile_failed',hint:{kind,body:'PRIVATE_LABEL'},index:93,detail:'PRIVATE_NAME'});
  const rows=[
    {...error('output'),first:error('argument')},
    {status:'compile_passed',first:error('output'),rechecked:true},
    {...error('<script>evil</script>'),first:{status:'input_error'}},
    {...error('output'),first:error('constructor')},
    {status:'tool_error',hint:{kind:'edit',body:'PRIVATE_NAME'}},
    {status:'input_error'}
  ];
  const groups=groupSteps(rows);
  assert.deepEqual(groups.map(g=>[g.title,g.first,g.current]),[
    ['核对参数',['01'],[]],['确认输出',['02'],['01','04']],['对照诊断',['04'],['03']]]);
  assert.doesNotMatch(batchReport(rows,release.version),/PRIVATE|script>|constructor|evil|第 93/);
  assert.doesNotMatch(JSON.stringify(batchSummary(rows,release.version)),/hint|output|argument|PRIVATE|evil/);
  assert.equal(groupSteps([{status:'compile_passed'}]).length,0);
  assert.doesNotMatch(batchReport([{status:'compile_passed'}],release.version),/报错后，先查哪里/);
});
