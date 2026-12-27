// Retrospective engineering check. Only the already-public 30 starting programs.
// No user code, candidate answers, execution, key, network, or model request.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {release} from './cjdiag-release.mjs';
import {openCjdiag} from './cjdiag-service.mjs';
import {runLocalProcess} from './local-process.mjs';
import {captureSource} from './local-source.mjs';
import {sourceSnapshot} from '../web/source-capture.mjs';
import {editPreview} from '../web/cjdiag-edits.mjs';
import {compileView} from '../web/report.mjs';

assert.ok(process.argv.length===2 || (process.argv.length===3 && ['--check','--details'].includes(process.argv[2])),
  'Expected no arguments, --check or --details');
const details=process.argv[2]==='--details'?[]:null;
const root=fileURLToPath(new URL('../',import.meta.url));
const digest=text=>createHash('sha256').update(text).digest('hex');
const catalog=await readFile(join(root,'data/cases/catalog.json'));
assert.equal(digest(catalog),'c9acfc9a7db092687ddc730f9df19b4fb258fd5037b6ca6abc6753d207c00c75',
  'The reviewed course catalog changed. Stop before opening any case files.');
const cases=JSON.parse(catalog).cases;
assert.equal(cases.length,30);
assert.equal(new Set(cases.map(row=>row.id)).size,30);
assert.ok(process.env.CANGJIE_HOME,'Set up a trusted Cangjie 1.0.5 SDK');
const compiler=join(process.env.CANGJIE_HOME,'bin',process.platform==='win32'?'cjc.exe':'cjc');
const version=await runLocalProcess(compiler,['--version'],{cwd:root,sdkLibraries:true});
assert.equal(version.exitCode,0);
const compilerVersion=Buffer.from(version.stdout,'base64').toString('utf8').split(/\r?\n/)[0];
assert.match(compilerVersion,/^Cangjie Compiler: 1\.0\.5 \(/);
const service=await openCjdiag(root);
assert.ok(service,'First run node scripts/build-cjdiag.mjs');
const build={
  health:{available:true},bridge:{compiler,health:{compilerVersion}},
  runner(file,args,opts){
    assert.equal(file,compiler);
    assert.deepEqual(args,['--diagnostic-format=json','--error-count-limit','8','input.cj','-o','program.exe']);
    return runLocalProcess(file,args,{...opts,sdkLibraries:true});
  }
};
const capture=async text=>{
  const source=await sourceSnapshot('input.cj',text);
  const record=await captureSource(build,{source,confirmed:true});
  assert.equal(record.execution.attempted,false);
  return record;
};
const rows=[];
for(const c of cases) {
  assert.match(c.sourcePath,/^(?:examples|data\/cases\/sources)\/[a-z0-9_]+\.cj$/);
  const text=await readFile(join(root,c.sourcePath),'utf8');
  assert.equal(digest(text),c.sourceSha256,c.id);
  const original=await capture(text);
  const view=compileView(original);
  const failure=c.initialExpectation==='compile-error';
  assert.equal(view.status,failure?'compile_failed':'compile_passed',c.id);
  const row={id:c.id,split:c.split,category:c.category,sourceSha256:c.sourceSha256,
    initial:c.initialExpectation,diagnostics:[],matched:false,clues:[],edit:null,recompiled:null};
  rows.push(row);
  const sample={id:c.id,title:c.title,source:text,error:null,changed:null};
  if(details) details.push(sample);
  // A successful input may be logically wrong. Don't try to infer intent from tests.
  if(!failure)continue;
  const report=await service.explain({record:original});
  const errors=report.issues.filter(i=>i.severity==='error');
  assert.ok(errors.length,c.id);
  const first=errors[0];
  if(details){
    const {title,line,column,code,reason,action,clues}=first;
    const raw=view.diagnostics.filter(d=>d.severity==='error').map(({message,code,line,column,hint})=>
      ({code,line,column,message,hint:hint||''}));
    assert.deepEqual(raw.map(d=>d.code),errors.map(e=>e.code));
    assert.equal(raw[0].line,line);
    assert.equal(typeof title,'string');
    sample.error={title,line,column,code,raw,reason,action,clues:clues.map(c=>({line:c.line,detail:c.detail}))};
  }
  row.diagnostics=errors.map(e=>e.code);
  row.matched=first.matched;
  row.clues=first.clues.map(c=>c.kind);
  // One predeclared rule: try the first error only, with the same editor checks
  // used in Doctor. Never select between guesses using test outputs.
  if(!first.suggestion)continue;
  const patch=editPreview(text,first);
  assert.ok(patch,'Editor rejected '+c.id+' / '+first.suggestion.kind);
  if(details)sample.changed=patch.changed;
  const check=await capture(patch.changed);
  row.edit={kind:first.suggestion.kind,line:patch.line,before:patch.before,after:patch.after,
    changedSha256:digest(patch.changed)};
  row.recompiled=compileView(check).status;
}
const summary={
  total:rows.length, compileErrors:rows.filter(r=>r.initial==='compile-error').length,
  firstRuleMatched:rows.filter(r=>r.matched).length,
  previews:rows.filter(r=>r.edit).length,
  recompiled:rows.filter(r=>r.recompiled==='compile_passed').length,
  alreadyCompiled:rows.filter(r=>r.initial!=='compile-error').length,
  knownWrongOutputs:rows.filter(r=>r.initial==='fails-public-tests').length
};
const result={kind:'cjdiag-course-compile-only',catalogSha256:digest(catalog),
  library:release.version,commit:release.commit,sdk:'1.0.5',executed:false,
  scope:'retrospective on known programs, first error only, no output or learning inference',
  summary,rows};
if(process.argv[2]==='--check' || details){
  const saved=JSON.parse(await readFile(join(root,'docs','cjdiag','course-'+release.version+'.json')));
  assert.deepEqual(result,saved);
  if(details)console.log(JSON.stringify({result,details}));
  else console.log('PASS: reproduced all rows, no programs executed.',summary);
}else{
  console.log(JSON.stringify(result,null,2));
}
