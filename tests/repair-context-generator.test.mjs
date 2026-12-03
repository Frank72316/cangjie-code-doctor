import assert from 'node:assert/strict';
import test from 'node:test';
import {createCipheriv,randomBytes} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,unlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepare,generate} from '../scripts/generate-repair-context.mjs';
import {SYSTEM,SETTINGS,sha} from '../scripts/pilot-common.mjs';
import {pairedRepairStudy,checkSignatureDesign} from '../scripts/paired-repair-study.mjs';
import {matchesFrozenErrors,validateReferenceAmendment,verifyReferenceFailureSet} from '../scripts/score-repair-context.mjs';

async function setup(t,count=8,study=pairedRepairStudy()) {
  const folder=await mkdtemp(join(tmpdir(),'doctor-generator-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const ledger=join(folder,'ledger');await mkdir(ledger);
  const tasks=Array.from({length:count},(_,i)=>({id:'task-'+i,source:'source '+i,requirement:'requirement '+i}));
  const inputs=tasks.map(t=>{
    if (study.id!=='signature-repair') return {caseId:t.id,A:'baseline '+t.id,B:'treatment '+t.id};
    const shared={sdk:'仓颉 1.0.5',requirement:t.requirement,source:t.source,diagnostics:[],output:'code'};
    const docs=['a','b','c'].map(id=>({id,text:'excerpt '+id}));
    const withDocs=JSON.stringify({...shared,documents:docs});
    return {caseId:t.id,A:JSON.stringify({...shared,documents:[]}),B:withDocs,C:withDocs};
  });
  const taskText=JSON.stringify(tasks)+'\n', inputText=JSON.stringify(inputs)+'\n';
  const freeze={tasksSha256:sha(taskText),inputsSha256:sha(inputText),settings:SETTINGS,systemPrompt:SYSTEM,
    capCNY:study.capMicros/1e6,cases:tasks.length,calls:tasks.length*study.arms.length,
    ...(study.id==='signature-repair'?{kind:'signature-repair-three-arm'}:{}),
    schedule:tasks.flatMap((t,i)=>study.orderAt(i).map(arm=>({caseId:t.id,arm})))};
  for (const [file,text] of [['freeze',JSON.stringify(freeze)],['tasks',taskText],['inputs',inputText]]) {
    await writeFile(join(folder,file+'.json'),text);
  }
  const plan=await prepare(folder,study);
  return {folder,ledger,plan,freeze,tasks,inputs,key:'synthetic-key-never-contact-provider'};
}
const reply={model:'deepseek-flash',id:'fixture',usage:{prompt_tokens:120,completion_tokens:45},
  choices:[{finish_reason:'stop',message:{content:JSON.stringify({code:'func solve(a: Int64,b: Int64): Int64 { a+b }'})}}]};
test('three conditions preserve independent reservations even when two arms have identical prompts',async t=>{
  const study=pairedRepairStudy('signature-repair'), config=await setup(t,12,study);
  const orders=Array.from({length:6},(_,i)=>config.plan.jobs.slice(i*3,i*3+3).map(r=>r.arm).join(''));
  assert.deepEqual(orders,['ABC','BCA','CAB','ACB','CBA','BAC']);
  assert.equal(study.secretName,'DOCTOR_SIGNATURE_REPAIR_KEY');
  assert.equal(study.folder,'docs/experiments/2026-12-03-signature-repair');
  const [a,b,c]=config.plan.jobs;
  assert.notEqual(a.requestSha256,b.requestSha256);
  assert.equal(b.requestSha256,c.requestSha256);
  let n=0;
  const fetcher=async()=>({ok:true,status:200,json:async()=>({...reply,id:'independent-'+(++n)})});
  const pack=await generate(config.plan,{...config,fetcher});
  assert.equal(n,36);assert.equal(new Set(pack.results.map(r=>r.responseId)).size,36);
  assert.equal(pack.capCNY,1.5);assert.equal(pack.priorEstimatedCNY,7.822024);
  assert.equal(pack.cumulativeEstimatedOrReservedCNY,(7_822_024+36*600)/1e6);
  await unlink(join(config.folder,'candidates.json'));
  assert.deepEqual(await generate(config.plan,{...config,fetcher}),pack);
  assert.equal(n,36);
});
test('signature design rejects changed feedback, missing or duplicated evidence, and a reordered condition',async t=>{
  const study=pairedRepairStudy('signature-repair'),{tasks,inputs,freeze}=await setup(t,12,study);
  for(const change of [p=>p.diagnostics.push('extra'),p=>p.documents.pop(),
    p=>p.documents[2]=p.documents[1],p=>p.requirement='different']) {
    const rows=structuredClone(inputs), prompt=JSON.parse(rows[0].C);
    change(prompt);rows[0].C=JSON.stringify(prompt);
    assert.throws(()=>checkSignatureDesign(study,freeze,tasks,rows));
  }
  assert.throws(()=>checkSignatureDesign(study,{...freeze,schedule:[...freeze.schedule].reverse()},tasks,inputs));
});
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
test('a reference amendment binds the original controls and locked candidate bytes and can only change reference source',()=>{
  const key=randomBytes(32);
  const controls=[{id:'sample',reference:'old reference',checks:[{a:4,b:2,expected:6}]}];
  const bindings={originalControlsSha256:sha(JSON.stringify(controls)),candidatesSha256:sha('candidate pack'),lockSha256:sha('lock')};
  const row={id:'sample',reference:'new reference'};
  function load(content={referenceReplacements:[row]},manifestChanges={}) {
    const clear=Buffer.from(JSON.stringify(content)), iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',key,iv);
    const encrypted=Buffer.concat([cipher.update(clear),cipher.final()]);
    const sealed=Buffer.from(JSON.stringify({iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:encrypted.toString('base64')}));
    const manifest=Buffer.from(JSON.stringify({...bindings,amendmentClearSha256:sha(clear.toString('utf8')),amendmentEncryptedSha256:sha(sealed.toString('utf8')),
      replacedIds:['sample'],...manifestChanges}));
    const amendment=validateReferenceAmendment(manifest,sealed,key,bindings,controls);
    assert.equal(amendment.sha256,sha(manifest.toString('utf8')));
    return amendment;
  }
  assert.deepEqual([...load().replacements],[['sample','new reference']]);
  for (const field of Object.keys(bindings)) assert.throws(()=>load(undefined,{[field]:sha('changed')}),/binding mismatch/);
  for (const field of ['amendmentClearSha256','amendmentEncryptedSha256']) assert.throws(()=>load(undefined,{[field]:sha('changed')}));
  for (const field of ['checks','expected','source','requirement','inputs','schedule','tasks']) {
    assert.throws(()=>load(undefined,{[field]:[]}),/manifest schema/);
    assert.throws(()=>load({referenceReplacements:[row],[field]:[]}),/only replace reference sources/);
    assert.throws(()=>load({referenceReplacements:[{...row,[field]:[]}]}),/only a known ID/);
  }
  for (const replacedIds of [[],['unknown'],['sample','sample']]) assert.throws(()=>load(undefined,{replacedIds}));
  assert.throws(()=>load({referenceReplacements:[{...row,id:'unknown'}]}));
  assert.throws(()=>load({referenceReplacements:[{...row,reference:'old reference'}]}));
  assert.deepEqual(controls[0].checks,[{a:4,b:2,expected:6}]);
});
test('only the complete set of independently failed original references can receive amendments',()=>{
  const rows=['a','b','c'].map(caseId=>({caseId,reference:{passed:caseId==='b'}}));
  const changes=ids=>new Map(ids.map(id=>[id,'replacement']));
  assert.doesNotThrow(()=>verifyReferenceFailureSet(rows,changes(['c','a'])));
  for (const ids of [[],['a'],['a','b'],['a','b','c']]) {
    assert.throws(()=>verifyReferenceFailureSet(rows,changes(ids)),/reference failures differ/);
  }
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
