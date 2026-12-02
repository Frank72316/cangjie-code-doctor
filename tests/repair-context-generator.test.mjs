import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,writeFile,readFile,unlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepare,generate} from '../scripts/generate-repair-context.mjs';
import {SYSTEM,SETTINGS,sha} from '../scripts/pilot-common.mjs';
import {pairedRepairStudy} from '../scripts/paired-repair-study.mjs';
import {matchesFrozenErrors} from '../scripts/score-repair-context.mjs';

async function setup(t,count=8,study=pairedRepairStudy()) {
  const folder=await mkdtemp(join(tmpdir(),'doctor-generator-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const ledger=join(folder,'ledger');await mkdir(ledger);
  const tasks=Array.from({length:count},(_,i)=>({id:'task-'+i}));
  const inputs=tasks.map(t=>({caseId:t.id,A:'baseline '+t.id,B:'treatment '+t.id}));
  const taskText=JSON.stringify(tasks)+'\n', inputText=JSON.stringify(inputs)+'\n';
  const freeze={tasksSha256:sha(taskText),inputsSha256:sha(inputText),settings:SETTINGS,systemPrompt:SYSTEM,capCNY:1,
    schedule:tasks.flatMap((t,i)=>(i%2?['B','A']:['A','B']).map(arm=>({caseId:t.id,arm})))};
  for (const [file,text] of [['freeze',JSON.stringify(freeze)],['tasks',taskText],['inputs',inputText]]) {
    await writeFile(join(folder,file+'.json'),text);
  }
  const plan=await prepare(folder,study);
  return {folder,ledger,plan,key:'synthetic-key-never-contact-provider'};
}
const reply={model:'deepseek-flash',id:'fixture',usage:{prompt_tokens:120,completion_tokens:45},
  choices:[{finish_reason:'stop',message:{content:JSON.stringify({code:'func solve(a: Int64,b: Int64): Int64 { a+b }'})}}]};
test('type/API study uses a separate key, ledger and cumulative budget',async t=>{
  const previous=pairedRepairStudy(), study=pairedRepairStudy('type-api-repair');
  assert.throws(()=>pairedRepairStudy('other'));
  for (const field of ['folder','scoreFolder','privateDir','ledger','secretName','hmacContext']) {
    assert.notEqual(study[field],previous[field],field);
  }
  assert.equal(study.secretName,'DOCTOR_TYPE_API_REPAIR_KEY');
  assert.equal(study.ledger,'runs/2026-12-02-type-api-repair-generation');
  const config=await setup(t,12,study);
  const result=await generate(config.plan,{...config,fetcher:async()=>({ok:true,status:200,json:async()=>reply})});
  assert.equal(result.results.length,24);
  assert.equal(result.priorEstimatedCNY,7.750908);
  assert.equal(result.cumulativeEstimatedOrReservedCNY,(7_750_908+24*600)/1e6);
});
test('type/API originals must reproduce every frozen error message and its multiplicity',()=>{
  const a={severity:'error',code:'A',message:'invalid call'}, b={severity:'error',code:'B',message:'type mismatch'};
  const expected=[a,b,b].map(d=>JSON.stringify([d.code,d.message])).sort();
  assert.ok(matchesFrozenErrors([{...b,line:8},{...a,line:4},b,{...b,severity:'warning'}],expected));
  assert.equal(matchesFrozenErrors([a,b],expected),false);
  assert.equal(matchesFrozenErrors([a,b,{...b,message:'a different mismatch'}],expected),false);
  assert.equal(matchesFrozenErrors([],[]),false);
});
test('frozen inputs and budget bound are checked before billing; completed rows do not repeat on recovery',async t=>{
  const config=await setup(t);
  assert.deepEqual(config.plan.jobs.slice(0,4).map(i=>i.arm),['A','B','B','A']);
  const reserved=config.plan.maximum;
  assert.ok(reserved<1e6 && reserved>0);
  let calls=0;
  const fetcher=async (url,options)=>{
    assert.equal(url,'https://api.deepseek.com/chat/completions');
    const body=JSON.parse(options.body);
    assert.deepEqual(body,config.plan.jobs[calls++].body);
    return {ok:true,status:200,json:async()=>reply};
  };
  const first=await generate(config.plan,{...config,fetcher});
  assert.equal(calls,16);assert.equal(first.results.filter(r=>r.status==='generated').length,16);
  assert.equal(first.estimatedOrReservedCNY,16*600/1e6);
  await unlink(join(config.folder,'candidates.json'));
  const restored=await generate(config.plan,{...config,fetcher});
  assert.deepEqual(restored.results,first.results);assert.equal(calls,16);
  await writeFile(join(config.folder,'inputs.json'),'[]');
  await assert.rejects(prepare(config.folder),/Frozen prompts changed/);
});
test('a live reservation blocks another process; missing usage stops the batch before more charges',async t=>{
  const config=await setup(t),job=config.plan.jobs[0];
  const marker=join(config.ledger,job.caseId+'-'+job.arm+'.reserved.json');
  await writeFile(marker,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString(),
    freezeSha256:config.plan.freezeSha256,requestSha256:job.requestSha256}));
  let calls=0;
  const fetcher=async()=>{calls++;return {ok:true,status:200,json:async()=>({...reply,usage:undefined})};};
  await assert.rejects(generate(config.plan,{...config,fetcher}),/Another generator/);
  assert.equal(calls,0);
  await unlink(marker);
  const result=await generate(config.plan,{...config,fetcher});
  assert.equal(calls,1);assert.equal(result.results[0].status,'service_failed');
  assert.ok(result.results.slice(1).every(r=>r.status==='budget_stopped'));
  assert.equal(result.estimatedOrReservedCNY,job.reserve/1e6);
  assert.equal((await readFile(join(config.folder,'candidates.json'),'utf8')).includes(config.key),false);
});
