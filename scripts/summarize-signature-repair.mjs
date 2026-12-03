// Public question-level analysis. The private audit verifies the output HMACs.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pairedRepairStudy} from './paired-repair-study.mjs';

const {folder}=pairedRepairStudy('signature-repair');
const names=['freeze','lock','tasks','inputs','candidates','score'];
const files=Object.fromEntries(await Promise.all(names.map(async name=>[name,await readFile(join(folder,name+'.json'))])));
const digest=b=>createHash('sha256').update(b).digest('hex');
const {freeze,lock,tasks,inputs,candidates,score}=Object.fromEntries(names.map(n=>[n,JSON.parse(files[n])]));
assert.equal(score.freezeSha256,digest(files.freeze));
assert.equal(lock.freezeSha256,score.freezeSha256);
assert.equal(score.lockSha256,digest(files.lock));
assert.equal(score.candidatesSha256,digest(files.candidates));
assert.equal(lock.candidatesSha256,score.candidatesSha256);
assert.equal(freeze.tasksSha256,digest(files.tasks));
assert.equal(freeze.inputsSha256,digest(files.inputs));
const arms=['A','B','C'];
assert.deepEqual(score.rows.map(r=>r.caseId),tasks.map(t=>t.id));
assert.deepEqual(inputs.map(r=>r.caseId),tasks.map(t=>t.id));
assert.equal(new Set(candidates.results.map(r=>r.caseId+'/'+r.arm)).size,tasks.length*arms.length);
assert.equal(candidates.results.length,tasks.length*arms.length);
const rows=score.rows.map((r,i)=>{
  assert.ok(r.reference.passed);
  const p=inputs[i], result={id:r.caseId,identicalDocumentPrompt:p.B===p.C};
  for (const arm of arms) {
    const s=r[arm], a=candidates.results.find(x=>x.caseId===r.caseId && x.arm===arm);
    const request=JSON.stringify({...freeze.settings,messages:[{role:'system',content:freeze.systemPrompt},{role:'user',content:p[arm]}]});
    assert.equal(digest(request),a.requestSha256);
    const passed=s.tests.filter(t=>t.passed===true).length, notRun=s.tests.filter(t=>t.status==='not_run').length;
    assert.equal(s.tests.length,r.reference.tests.length);
    assert.equal(s.passed,s.compileStatus==='compile_passed' && passed===s.tests.length);
    result[arm]={status:s.status,generated:a.status,compiled:s.compileStatus==='compile_passed',passed:s.passed,
      matched:passed,notRun,checks:s.tests.length,sourceSha256:a.codeSha256??null};
  }
  return result;
});
function paired(data,left,right) {
  let both=0,leftOnly=0,rightOnly=0,neither=0;
  for (const r of data) {
    if (r[left].passed) {if (r[right].passed) both++; else leftOnly++;}
    else if (r[right].passed) rightOnly++;
    else neither++;
  }
  const n=leftOnly+rightOnly;
  let term=1,sum=1;
  for(let k=1;k<=Math.min(leftOnly,rightOnly);k++) {term*=(n-k+1)/k;sum+=term;}
  return {left,right,cases:data.length,both,leftOnly,rightOnly,neither,
    differencePercentagePoints:data.length?100*(leftOnly-rightOnly)/data.length:null,
    exactTwoSidedP:data.length?Math.min(1,2*sum/2**n):null};
}
const totals=Object.fromEntries(arms.map(arm=>{
  const r=rows.map(row=>row[arm]), g=candidates.results.filter(a=>a.arm===arm);
  const passed=r.filter(v=>v.passed).length;
  assert.equal(score.summary[arm],passed);
  return [arm,{generated:g.filter(a=>a.status==='generated').length,compiled:r.filter(v=>v.compiled).length,passed,
    checks:r.reduce((s,v)=>s+v.checks,0),matched:r.reduce((s,v)=>s+v.matched,0),notRun:r.reduce((s,v)=>s+v.notRun,0),
    prompt:g.reduce((s,a)=>s+(a.usage?.prompt_tokens??0),0),completion:g.reduce((s,a)=>s+(a.usage?.completion_tokens??0),0),
    estimatedOrReservedCNY:g.reduce((s,a)=>s+Math.round(a.costCNY*1e6),0)/1e6}];
}));
const summary={cases:rows.length,totals,primary:paired(rows,'C','A'),ordinaryVsNone:paired(rows,'B','A'),
  localizedVsOrdinary:paired(rows,'C','B'),byPrompt:Object.fromEntries([true,false].map(same=>[
    same?'identical':'different',paired(rows.filter(r=>r.identicalDocumentPrompt===same),'C','B')])),
  estimatedOrReservedCNY:candidates.estimatedOrReservedCNY,cumulativeEstimatedOrReservedCNY:candidates.cumulativeEstimatedOrReservedCNY};
console.log(JSON.stringify({summary,rows},null,2));
