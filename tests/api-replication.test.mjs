import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {domainBatches,domainDriver,validateLabels} from '../scripts/replication-domain.mjs';
import {pairedRepairStudy,checkSignatureDesign} from '../scripts/paired-repair-study.mjs';
import {prepare} from '../scripts/generate-repair-context.mjs';
import {corpusSnapshot} from '../scripts/type-api-corpus.mjs';
const study=pairedRepairStudy('api-replication');
const read=async name=>JSON.parse(await readFile(join(study.folder,name+'.json')));
test('every input pair occurs once across four reproducible batches, no oracle values in driver',()=>{
  const fixtures=Array.from({length:100},(_,i)=>({a:Math.floor(i/10),b:i%10,expected:1234560+i}));
  const tests=domainBatches(fixtures);
  assert.deepEqual(tests.map(t=>Number(t.stdin.split('\n')[0])),[8,30,30,32]);
  assert.deepEqual(tests.flatMap(t=>t.stdin.trim().split('\n').slice(1).map(Number)),fixtures.flatMap(t=>[t.a,t.b]));
  assert.deepEqual(tests.flatMap(t=>t.expectedStdout.trim().split('\n').map(Number)),fixtures.map(t=>t.expected));
  assert.doesNotMatch(domainDriver('func solve(a:Int64,b:Int64):Int64 { a-b }'),/123456/);
  for(const replacement of [fixtures[1],{...fixtures[0],a:10},{...fixtures[0],b:-1},{...fixtures[0],expected:0.3}])
    assert.throws(()=>domainBatches([replacement,...fixtures.slice(1)]));
  assert.throws(()=>domainBatches(fixtures.slice(1)));
});
test('frozen 48-task design has balanced positions and neighbours, with an exact repeated request per task',async()=>{
  const [f,tasks,inputs,labels,snapshot]=await Promise.all([read('freeze'),read('tasks'),read('inputs'),read('labels'),corpusSnapshot()]);
  validateLabels(labels,tasks,snapshot.corpus);
  const plan=await prepare(study.folder,study);
  assert.equal(plan.jobs.length,192);
  assert.ok(plan.maximum<=plan.cap && plan.maximum+plan.prior+1e6<=20e6);
  assert.equal(study.secretName,'DOCTOR_API_REPLICATION_KEY');
  const rows=Array.from({length:4},(_,i)=>study.orderAt(i));
  for(let i=0;i<4;i++)assert.equal(new Set(rows.map(row=>row[i])).size,4);
  assert.equal(new Set(rows.flatMap(row=>row.slice(1).map((a,i)=>row[i]+a))).size,12);
  for(const t of tasks){
    const jobs=plan.jobs.filter(j=>j.caseId===t.id);
    assert.equal(jobs.length,4);
    const get=k=>jobs.find(j=>j.arm===k).requestSha256;
    assert.equal(get('C'),get('D'));assert.notEqual(get('A'),get('B'));
  }
  const mismatch=structuredClone(inputs);
  mismatch[0].D+=' ';
  assert.throws(()=>checkSignatureDesign(study,f,tasks,mismatch));
  assert.throws(()=>validateLabels(labels.toReversed(),tasks,snapshot.corpus));
  assert.throws(()=>checkSignatureDesign(study,{...f,batchSizes:[8,92]},tasks,inputs));
});

test('single-declaration extension uses only frozen prompts, not answers or new tasks',async()=>{
  const {reducePrompt,verifyLineInputs}=await import('../scripts/signature-line.mjs');
  const ext=pairedRepairStudy('signature-line');
  const plan=await prepare(ext.folder,ext);
  const f=JSON.parse(await readFile(join(ext.folder,'freeze.json'))), lights=JSON.parse(await readFile(join(ext.folder,'inputs.json')));
  const raw=await read('inputs');
  assert.equal(plan.jobs.length,96);
  assert.equal(plan.prior,8529322);
  assert.equal(plan.maximum,2111600);
  assert.equal(lights.filter(t=>t.E===t.F).length,16);
  for(const [i,t] of lights.entries()){
    for(const [k,old] of [['E','B'],['F','C']]){
      assert.equal(t[k],reducePrompt(raw[i][old]));
      assert.equal(JSON.parse(t[k]).documents.length,1);
      assert.deepEqual(Object.keys(JSON.parse(t[k]).documents[0]),['title','text']);
    }
  }
  lights[1].E+=' ';
  await assert.rejects(verifyLineInputs(ext,f,lights));
  assert.throws(()=>reducePrompt(JSON.stringify({documents:[{text:'no declaration'}]})));
});
