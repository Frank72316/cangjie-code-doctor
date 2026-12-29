import test from 'node:test';
import assert from 'node:assert/strict';
import {editPreview} from '../web/cjdiag-edits.mjs';
import {optionsForEditor} from '../web/cjdiag-choices.mjs';
import {sourceSnapshot} from '../web/source-capture.mjs';
import {planForEditor,reviewConfirmedSource,fromConfirmedRecord} from '../web/cjdiag-review.mjs';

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

function outputReport(){
  const range=span(17,22);
  const issue={code:'sema_undeclared_identifier',severity:'error',line:1,column:18,matched:true,
    identifier:'three',range,clues:[],suggestion:null,choices:[
      {title:'输出数字 3',reason:'数字',kind:'print_number',range,before:'three',after:'3'},
      {title:'输出文字 three',reason:'原文',kind:'print_text',range,before:'three',after:'"three"'}
    ]};
  return {...analysis(issue),repairPlan:{state:'none',count:0,covered:0}};
}
const word='main() { println(three) }';
test('the meaning users see matches the exact edit, line, complete menu and compiler result',()=>{
  assert.deepEqual(optionsForEditor(word,outputReport()).map(x=>x.example),['println(3)','println("three")']);
  for(const corrupt of [
    (r,i,c)=>c.after='4',(r,i,c)=>c.title='输出文字 three',(r,i,c)=>c.reason='\u202E',
    (r,i,c)=>c.kind='print_text',(r,i,c)=>c.range=span(16,21),
    (r,i)=>i.choices.pop(),(r,i)=>i.choices.reverse(),(r,i)=>i.line=2,(r,i)=>i.identifier='other',
    (r,i)=>i.suggestion=i.choices[0],(r,i)=>i.range=span(2,3),(r,i)=>i.clues=['other'],
    r=>r.repairPlan.count=1,r=>r.repairPlan.covered=1,r=>r.parseState='partial',r=>r.exitCode=0,
    r=>r.diagnosticCount=2
  ]){
    const r=outputReport(),i=r.issues[0];
    corrupt(r,i,i.choices[0]);
    assert.deepEqual(optionsForEditor(word,r),[],String(corrupt));
  }
  for(const text of [word.replace('three','three1'),word.replace('println','mystery'),word.replace('three','other')]){
    assert.deepEqual(optionsForEditor(text,outputReport()),[]);
  }
});
test('only an explicit current choice can compile, and an interrupted response cannot be applied',async()=>{
  const local={...options,text:word};
  const source=await sourceSnapshot(local.name,word);
  const report={...outputReport(),libraryVersion:local.version,sourceSha256:source.sha256};
  const record=response(source,1,report.issues),calls=[];
  const ctrl=new AbortController();
  local.request=async (url,{body})=>{
    assert.equal(url,'/api/local-sources');
    const {source,confirmed}=JSON.parse(body);
    assert.equal(confirmed,true);
    calls.push(source.text);
    if(calls.length===2)ctrl.abort();
    return Response.json(response(source,0));
  };
  for(const changed of [{token:''},{text:word+' '},{name:'changed.cj'},{version:'old'}]){
    assert.equal(fromConfirmedRecord({...local,...changed},record,report),null);
  }
  const paused=fromConfirmedRecord(local,record,report);
  assert.equal(paused.candidate,null);
  await assert.rejects(paused.choose(word,'other'),/选择/);
  await assert.rejects(paused.choose(word+' ','print_text'),/变化/);
  assert.deepEqual(calls,[]);
  const chosen=await paused.choose(word,'print_text');
  assert.equal(chosen.state,'verified');
  assert.equal(chosen.steps[0].selected,'print_text');
  assert.equal(chosen.candidate,'main() { println("three") }');
  await assert.rejects(paused.choose(word,'print_number',ctrl.signal),{name:'AbortError'});
  assert.deepEqual(calls,[chosen.candidate,'main() { println(3) }']);
  assert.equal(record.source.text,word);
  assert.equal(paused.candidate,null);
});

function missing(typeName='UInt8',call='pick()'){
  const text='func pick(n: '+typeName+'): '+typeName+' { n } main(){println('+call+')}';
  const open=text.lastIndexOf('pick(')+4,close=text.lastIndexOf(')')-1;
  const issue={code:'sema_wrong_number_of_arguments',line:1,column:open+1,severity:'error',
    matched:true,suggestion:null,range:{...span(open,close+1),fromHint:true},
    clues:[{kind:'local_parameters',name:'pick',range:span(5,9)}],
    argument:{functionName:'pick',parameter:'n',typeName,ordinal:1,
      declaration:{line:0,character:10},insertion:{line:0,character:close}}};
  const report={...analysis(issue),repairPlan:{state:'none',count:0,covered:0},libraryVersion:options.version};
  return {text,report};
}

test('a valid final argument requires one current answer and one successful compile',async()=>{
  const {text,report}=missing();
  const source=await sourceSnapshot(options.name,text);
  const original=response(source,1,report.issues),calls=[];
  report.sourceSha256=source.sha256;
  const local={...options,text,request:async(url,{body})=>{
    const data=JSON.parse(body);
    assert.equal(url,'/api/local-sources');
    assert.equal(data.confirmed,true);
    calls.push(data.source.text);
    return Response.json(response(data.source,0));
  }};
  const ask=fromConfirmedRecord(local,original,report);
  assert.equal(ask.argument.typeName,'UInt8');
  assert.equal(ask.choices,undefined);
  assert.equal(ask.snippet('0').insert,'0');
  assert.equal(ask.snippet('255').valid,true);
  assert.equal(ask.candidate,null);
  assert.deepEqual(calls,[]);
  for(const value of [undefined,null,0,'','-1','+1','01',' 5','2+3','256','1\n','n','1.5','0); println(1)']){
    assert.equal(ask.snippet(value).valid,false);
    await assert.rejects(ask.choose(text,{kind:'supply_argument',value}),/填写/);
  }
  const answer={kind:'supply_argument',value:'0'};
  await assert.rejects(ask.choose(text+' ',answer),/变化/);
  await assert.rejects(ask.choose(text,answer,AbortSignal.abort()),{name:'AbortError'});
  assert.deepEqual(calls,[]);
  const result=await ask.choose(text,answer);
  assert.equal(result.state,'verified');
  assert.deepEqual(calls,[text.replace('pick()','pick(0)')]);
  assert.equal(result.candidate,calls[0]);
  assert.equal(result.steps[0].selected,'supply_argument');
  assert.equal(original.source.text,text);
  const never=fromConfirmedRecord({...local,request:async()=>Response.json(response(source,0))},original,report);
  await assert.rejects(never.choose(text,answer),/不一致/);
});

test('argument metadata must identify the actual declaration and insertion, with no alternate menu',async()=>{
  const {text,report}=missing('String');
  const source=await sourceSnapshot(options.name,text);
  const record=response(source,1,report.issues);
  report.sourceSha256=source.sha256;
  const opt={...options,text};
  const ask=fromConfirmedRecord(opt,record,report);
  assert.equal(ask.snippet('仓颉').insert,'"仓颉"');
  assert.equal(ask.snippet('🍊'.repeat(24)).valid,true);
  assert.equal(ask.snippet('🍊'.repeat(25)).valid,false);
  for(const value of ['"名字"','a\\b','$a','a\u200bb','\u202e','x\n','x '])assert.equal(ask.snippet(value).valid,false);
  for(const change of [
    i=>i.argument.declaration.character++,i=>i.argument.insertion.character--,i=>i.argument.ordinal++,
    i=>i.argument.typeName='Bool',i=>i.argument.parameter='a',i=>i.argument.functionName='another',
    i=>i.clues=[],i=>i.choices=[],i=>i.range.fromHint=false,i=>i.suggestion={}
  ]){
    const copy=structuredClone(report);
    change(copy.issues[0]);
    assert.equal(fromConfirmedRecord(opt,record,copy),null,String(change));
  }
});
