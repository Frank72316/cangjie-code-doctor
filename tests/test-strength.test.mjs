import test from 'node:test';
import assert from 'node:assert/strict';
import {edits,verifyPlan,sha} from '../scripts/test-strength.mjs';
import {differingLines} from '../scripts/score-test-strength.mjs';

const header='func solve(a: Int64, b: Int64): Int64 {';
test('each semantic edit starts from the unmodified function, ignoring quoted digits',()=>{
  const parent=header+'\n    let name = "99"\n    return a + b + 7\n}';
  const {swap,literal,cap}=edits(parent);
  assert.equal(swap,parent.replace('a: Int64, b: Int64','b: Int64, a: Int64'));
  assert.equal(literal,parent.replace('+ 7','+ 8'));
  assert.match(cap,/if \(doctorEdgeInput > 8\) \{ 8 \}/);
  assert.match(cap,/a \+ b \+ 7/);
  assert.equal(edits(header+' return a + b }').literal,undefined);
  assert.throws(()=>edits(parent+' // comment 5'));
  assert.throws(()=>edits(header+header));
});
test('the mutation plan reproduces all program digests using only public parent receipts',async()=>{
  const {manifest:m,programs,planSha256}=await verifyPlan();
  assert.equal(planSha256,'ba9f5867316dfa72c1584112398cc1ba7a925557cac7c3d5578225b5feb6d501');
  assert.deepEqual(m.excluded,['feed-cutout','clock-queue']);
  assert.equal(programs.length,46);
  for(const [i,p] of programs.entries()){
    assert.deepEqual(Object.keys(p.codes),['control','swap','cap','literal']);
    for(const [k,src] of Object.entries(p.codes))assert.equal(sha(src),m.included[i].hashes[k]);
  }
});
test('per-input counts require a complete and canonical integer batch',()=>{
  const expected='0\n-1\n32\n';
  assert.equal(differingLines(expected,expected),0);
  assert.equal(differingLines(expected,'0\n7\n32\n'),1);
  for(const bad of ['','0\n-1\n','0\n\n32\n','0\n-1\n32','0\n-1\n32\nnoise\n'])
    assert.equal(differingLines(expected,bad),null);
});

import {summarizeVariants,missEight,outcome} from '../scripts/analyze-test-strength.mjs';

test('hypergeometric misses are bounded and distinguish a single faulty pair',()=>{
  assert.ok(Math.abs(missEight(1)-0.92)<1e-12);
  assert.equal(missEight(93),0);
  assert.equal(missEight(0),1);
  assert.throws(()=>missEight(101));
});
test('an abnormal result with correct bytes still fails, and compile failures have no behavior outcome',()=>{
  const sizes=[8,30,30,32];
  const tests=sizes.map((size,i)=>({id:'check-'+(i+1),status:'passed',different:0,stdoutHmacSha256:'a'.repeat(64)}));
  const ref={tests:tests.map(x=>({...x,passed:true}))};
  const v={compiled:true,standaloneReportId:'0'.repeat(32),reportId:'1'.repeat(32),tests};
  const correct=outcome(v,ref,sizes);
  tests[1].status='runtime_error';tests[1].different=null;
  const error=outcome(v,ref,sizes);
  assert.ok(error.abnormal && error.failedAny && error.missedByFirst);
  const failed=outcome({compiled:false,standaloneReportId:'2'.repeat(32),tests:[]},ref,sizes);
  assert.equal(failed.missedByFirst,null);
  const counts=summarizeVariants([correct,error,failed]);
  assert.equal(counts.planned,3);assert.equal(counts.compiled.n,2);assert.equal(counts.normalOnly.n,1);
  assert.equal(counts.compiled.additional,1);assert.equal(counts.normalOnly.additional,0);
  tests[1].status='failed';tests[1].different=1;
  assert.throws(()=>outcome(v,ref,sizes),'matching digest cannot be labeled an output mismatch');
});

import {computeStrength,strengthView} from '../scripts/analyze-test-strength.mjs';
import {readFile} from 'node:fs/promises';
test('the signed batch verdicts reproduce all public results and nested test counts',async()=>{
  const analysis=JSON.parse(await readFile(new URL('../docs/experiments/2026-12-13-test-strength/analysis.json',import.meta.url)));
  assert.deepEqual(await computeStrength(),analysis);
  const {stages,controls,total,metrics,evidence}=await strengthView();
  assert.deepEqual(stages.map(t=>[t.pairs,t.total]),[[8,113],[38,127],[68,130],[100,130]]);
  for(const [k,start,end] of [['swap',45,45],['cap',25,40],['literal',43,45]]){
    assert.equal(stages[0].counts[k],start);
    assert.equal(stages[3].counts[k],end);
    assert.equal(metrics[k].compiled.additional,end-start);
  }
  assert.equal(total.additionalTasks,16);
  assert.equal(total.compiled.n,3*controls);
  assert.equal(total.missEightMean,0.167571);
  assert.equal(total.compileFailed+total.runtimeAbnormal,0);
  assert.equal(evidence.runId,'49077505297');
});
