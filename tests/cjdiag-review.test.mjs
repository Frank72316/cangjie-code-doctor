import test from 'node:test';
import assert from 'node:assert/strict';
import {editPreview} from '../web/cjdiag-edits.mjs';
import {planForEditor,reviewConfirmedSource} from '../web/cjdiag-review.mjs';

const span=(a,b)=>({start:{line:0,character:a},end:{line:0,character:b}});
function mark(a,before,after){
  const range=span(a,a+before.length);
  return {code:'lex_illegal_unicode',line:1,severity:'error',range,
    suggestion:{kind:'input_symbol',before,after,range}};
}
function analysis(...issues){
  return {schemaVersion:1,parseState:'complete',status:'compile_failed',exitCode:1,
    diagnosticCount:issues.length,issues,repairPlan:{state:'ready',count:issues.length,covered:issues.length}};
}
const left=mark(1,'（','('), right=mark(3,'）',')');
test('IME edits need the exact symbol and position, even on the same line',()=>{
  const src='a（2）';
  assert.equal(editPreview(src,left).changed,'a(2）');
  for(const bad of [mark(1,'（',')'),mark(3,'）','\n'),{...left,range:span(2,3)},
        {...left,code:null},{...left,severity:'warning'},mark(2,'2','3')])assert.equal(editPreview(src,bad),null);
  const before='“好，呀”', after='"好，呀"';
  const quotes={...mark(0,before,after),code:'lex_unknown_start_of_token',range:span(0,1),
    suggestion:{kind:'string_quotes',before,after,range:span(0,before.length)}};
  assert.equal(editPreview(before,quotes).changed,after);
  const corrupt={...quotes,suggestion:{...quotes.suggestion,after:'"好,呀"'}};
  assert.equal(editPreview(before,corrupt),null);
  for(const raw of ['“a\\n”','“a$b”','“a//b”','“a"b”']){
    const item={...quotes,suggestion:{...quotes.suggestion,before:raw,
      after:'"'+raw.slice(1,-1)+'"',range:span(0,raw.length)}};
    assert.equal(editPreview(raw,item),null);
  }
});
test('string conversion and len are restricted to the reported operation',()=>{
  const s={severity:'error',code:'sema_invalid_binary_expr',line:1,range:span(4,5),
    suggestion:{kind:'string_join',before:'a',after:'a.toString()',range:span(6,7)}};
  assert.equal(editPreview('"x" + a',s).changed,'"x" + a.toString()');
  assert.equal(editPreview('"x" - a',s),null);
  assert.equal(editPreview('"x" + a',{...s,suggestion:{...s.suggestion,after:'a.foo()'}}),null);
  const len={...s,code:'sema_undeclared_identifier',range:span(0,1),
    suggestion:{kind:'array_count',before:'len(a)',after:'a.size',range:span(0,6)}};
  assert.equal(editPreview('len(a)',len).changed,'a.size');
  assert.equal(editPreview('len(a)',{...len,suggestion:{...len.suggestion,after:'b.size'}}),null);
});
test('a complete plan agrees with native counts, including duplicate suggestions',()=>{
  const text='a（2）',r=analysis(right,left,right);
  r.repairPlan.count=2;
  const plan=planForEditor(text,r);
  assert.equal(plan.changed,'a(2)');
  assert.deepEqual(plan.changes.map(x=>x.start),[1,3]);
  for(const bad of [{...r,diagnosticCount:1},{...r,parseState:'partial'},{...r,exitCode:0},
    {...r,repairPlan:null},{...r,repairPlan:{state:'ready',count:1,covered:3}},
    analysis(left,{...right,suggestion:{...right.suggestion,kind:'future'}})]){
    assert.equal(planForEditor(text,bad).changed,undefined);
  }
  const more={...r,repairPlan:{state:'overlap',count:0,covered:0}};
  assert.equal(planForEditor(text,more).state,'overlap');
  assert.equal(planForEditor('a(2）',r).state,'unsupported');
});
function response(source,exitCode,items=[]){
  const stderr=items.length?JSON.stringify({Num:{Errors:items.length},Diags:items.map(d=>({
    DiagKind:d.code,Severity:'error',Message:'fixture',Location:{File:'input.cj',Line:1,Column:d.column}
  }))}):'';
  return {schemaVersion:1,kind:'trusted-development-capture',producer:'trusted-local-source',source,
    compiler:{inputName:'input.cj',version:'Cangjie Compiler: 1.0.5 (test)',exitCode,artifactCreated:exitCode===0,
      timedOut:false,stdin:'',stdout:'',stderr},execution:{attempted:false,testStatus:'not_run'}};
}
const options={text:'a（2）',name:'用户.cj',token:'test',version:'example'};
const marks=[{...left,column:2},{...right,column:6}];
test('review uses only confirmed compile and read-only local explanation, no execution',async()=>{
  const routes=[];
  const request=async (url,{body,headers})=>{
    routes.push(url);
    const data=JSON.parse(body);
    assert.equal(headers['X-Doctor-Token'],'test');
    if(url==='/api/cjdiag')return Response.json({...analysis(...marks),
      libraryVersion:options.version,sourceSha256:data.record.source.sha256});
    assert.equal(data.confirmed,true);
    if(routes.length===1)return Response.json(response(data.source,1,marks));
    assert.equal(data.source.text,'a(2)');
    return Response.json(response(data.source,0));
  };
  const report=await reviewConfirmedSource({...options,request});
  assert.equal(report.candidate,'a(2)');
  assert.equal(report.count,2);
  assert.deepEqual(routes,['/api/local-sources','/api/cjdiag','/api/local-sources']);
});
test('reject a different source, missing artifact, malformed or unavailable compiler, stale explanations',async()=>{
  for(const bad of [d=>d.source.name='other.cj',d=>d.source.sha256='0',d=>d.compiler.artifactCreated=false,
      d=>d.execution.attempted=true,d=>d.compiler.exitCode=2,d=>d.compiler.version='Cangjie Compiler: 1.0.50']){
    await assert.rejects(reviewConfirmedSource({...options,request:async(_,opt)=>{
      const r=response(JSON.parse(opt.body).source,0);
      bad(r);
      return Response.json(r);
    }}));
  }
  const report=await reviewConfirmedSource({...options,request:async(url,opt)=>Response.json(
    url==='/api/cjdiag'?{...analysis(...marks),libraryVersion:options.version,sourceSha256:'different'}:
      response(JSON.parse(opt.body).source,1,marks))});
  assert.equal(report.state,'stale');
  assert.equal(report.candidate,null);
});
test('aborting during a response never starts the next request',async()=>{
  const c=new AbortController();
  let called=0;
  await assert.rejects(reviewConfirmedSource({...options,signal:c.signal,request:async(_,opt)=>{
    called++;
    c.abort();
    return Response.json(response(JSON.parse(opt.body).source,1,marks));
  }}),{name:'AbortError'});
  assert.equal(called,1);
});
