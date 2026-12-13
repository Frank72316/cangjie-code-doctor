// Rebuild all public statistics from the cross-linked receipts. This verifier
// never reads the private key. audit-repair-context performs the separate HMAC pass.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {pairedRepairStudy,checkSignatureDesign} from './paired-repair-study.mjs';
import {rankApiSignatures} from './api-signature-ranking.mjs';
import {signatureSnapshot,signatureDigest,briefEntry} from './signature-snapshot.mjs';
import {contrasts,rounded,paired} from './replication-statistics.mjs';
import {validateLabels} from './replication-domain.mjs';
import {SETTINGS,SYSTEM} from './pilot-common.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const study=pairedRepairStudy('api-replication');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const count=(arr,criterion)=>arr.filter(criterion).length;
const sum=(arr,fn)=>arr.reduce((a,b)=>a+fn(b),0);
const ratio=(x,n)=>rounded(100*x/n);
const median=arr=>{const a=[...arr].sort((x,y)=>x-y);return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2;};
const rank=(ids,goal)=>ids.indexOf(goal)+1;

export async function readDesign(base=root) {
  const folder=join(base,study.folder);
  const read=name=>readFile(join(folder,name));
  const [freeze,pack,lock,refs,labels,inputs,tasks,material,snapshot]=await Promise.all([
    ...['freeze.json','candidates.json','lock.json','references.json','labels.json','inputs.json','tasks.json','materials.json.gz'].map(read),
    signatureSnapshot(base)]);
  const f=JSON.parse(freeze), p=JSON.parse(pack), l=JSON.parse(lock), ref=JSON.parse(refs);
  assert.equal(sha(freeze),'67859083144317bd9e26fe9dd9554209e661c5ee5c39dbfd0cdf2abeb2a38c8a');
  assert.equal(sha(pack),'1d024988c7249fb014ee1a4c500f2189e1ff47f8b8f99250d7f4772f7ece2640');
  assert.equal(sha(lock),'f058a8d5ad227ebaf7b89519d81e51acd2fa130b1c5e5f9e7fac47061841ba60');
  for(const a of [p,l,ref])assert.equal(a.freezeSha256,sha(freeze));
  assert.equal(sha(pack),l.candidatesSha256);
  assert.equal(sha(refs),l.referencesSha256);
  assert.equal(sha(inputs),f.inputsSha256);
  assert.equal(sha(tasks),f.tasksSha256);
  assert.equal(sha(labels),f.labelsSha256);
  assert.equal(sha(material),f.materialsSha256);
  assert.equal(sha(await read('protocol.md')),f.protocolSha256);
  assert.equal(sha(await read('qualification.json')),f.qualificationSha256);
  assert.equal(sha(await read('controls.enc.json')),f.encryptedSha256);
  assert.equal(f.corpusSha256,signatureDigest);
  assert.equal(f.systemPrompt,SYSTEM);assert.deepEqual(f.settings,SETTINGS);
  assert.ok(Date.parse(ref.finishedAt)<Date.parse(p.results[0].startedAt) && Date.parse(p.finishedAt)<Date.parse(l.lockedAt));
  assert.equal(ref.runId,l.qualificationRun);
  assert.equal(ref.commit,l.freezeCommit);
  const js=JSON.parse(tasks), prompts=JSON.parse(inputs), gold=JSON.parse(labels), receipts=JSON.parse(gunzipSync(material));
  validateLabels(gold,js,snapshot.corpus);
  checkSignatureDesign(study,f,js,prompts);
  assert.equal(l.attempts,p.results.length);
  assert.equal(p.results.length,f.calls);
  assert.equal(new Set(p.results.map(r=>r.responseId)).size,f.calls);
  const candidates=new Map();
  for (const [i,r] of p.results.entries()) {
    const item=f.schedule[i];assert.deepEqual(item,{arm:r.arm,caseId:r.caseId});
    const prompt=prompts[Math.floor(i/4)][r.arm];
    assert.equal(sha(JSON.stringify({...f.settings,messages:[{role:'system',content:f.systemPrompt},{role:'user',content:prompt}]})),r.requestSha256);
    assert.equal(r.status,'generated');
    assert.equal(sha(r.code),r.codeSha256);
    assert.ok(r.model===SETTINGS.model && r.finishReason==='stop' && JSON.parse(r.answer).code===r.code);
    candidates.set(r.caseId+'/'+r.arm,r);
  }
  const items=js.map((t,i)=>{
    const input=prompts[i], orig=receipts[i], label=gold[i], target=label.goldId;
    assert.equal(orig.caseId,t.id);
    assert.equal(orig.record.source.text,t.source.trimEnd()+'\nmain() {}\n');
    const diagnostics=JSON.parse(input.A).diagnostics;
    const params={corpus:snapshot.corpus,source:t.source,diagnostics,baseline:orig.retrieval.results};
    assert.deepEqual(rankApiSignatures(params),orig.localized);
    const B=params.baseline.map(d=>d.id), C=orig.localized.ids, noOwner=rankApiSignatures({...params,useOwner:false}).ids;
    for(const [arm,ids] of Object.entries({B,C})){
      const docs=JSON.parse(input[arm]).documents;
      assert.deepEqual(ids,docs.map(d=>d.id));
      for(const doc of docs)assert.equal(doc.text,[...snapshot.entries.get(doc.id).text].slice(0,600).join(''));
    }
    const change=input.B===input.C?'same':B.every(id=>C.includes(id))?'order':'set';
    return {id:t.id,source:t.source,requirement:t.requirement,diagnostics,family:label.family,owner:label.owner,
      target:briefEntry(snapshot.entries.get(target)),mode:orig.localized.mode,change,rank:{B:rank(B,target),C:rank(C,target),noOwner:rank(noOwner,target)},
      documents:{B:B.map(id=>briefEntry(snapshot.entries.get(id))),C:C.map(id=>briefEntry(snapshot.entries.get(id)))}};
  });
  const ranking={};
  for(const arm of ['B','noOwner','C'])ranking[arm]={first:count(items,r=>r.rank[arm]===1),top3:count(items,r=>r.rank[arm]>0),
    mrr3:rounded(sum(items,r=>r.rank[arm]?1/r.rank[arm]:0)/items.length)};
  return {items,candidates,ranking,f,p,l,ref,lockHash:sha(lock),read};
}

export function checkScore(score,data,armKeys=study.arms,commit='60d6db1f8e464bbc2f3101d0188652e1abe8ccb0') {
  const {items,f,l,ref,lockHash}=data;
  assert.equal(score.commit,commit);
  assert.deepEqual(f.arms,armKeys);
  assert.equal(score.freezeSha256,l.freezeSha256);
  assert.equal(score.lockSha256,lockHash);
  assert.equal(score.candidatesSha256,l.candidatesSha256);
  assert.equal(score.sdk,f.sdk);
  assert.ok(Date.parse(l.lockedAt)<Date.parse(score.startedAt));
  assert.deepEqual(score.rows.map(r=>r.caseId),items.map(t=>t.id));
  assert.deepEqual(ref.rows.map(r=>r.caseId),items.map(t=>t.id));
  for(const [i,row] of score.rows.entries()) {
    assert.equal(row.original.status,'compile_failed');
    assert.equal(ref.rows[i].original.status,'compile_failed');
    assert.ok(ref.rows[i].reference.passed && row.reference.passed);
    for(const a of ['reference',...armKeys]){
      const r=row[a];
      assert.equal(r.tests.length,4);
      assert.ok(['compile_passed','compile_failed'].includes(r.compileStatus));
      for(const [j,check] of r.tests.entries()){
        assert.equal(check.id,'check-'+(j+1));
        if(r.compileStatus==='compile_passed'){
          const base=ref.rows[i].reference.tests[j];
          assert.ok(base.passed && /^[a-f0-9]{64}$/.test(base.stdoutHmacSha256));
          assert.ok(/^[a-f0-9]{64}$/.test(check.stdoutHmacSha256));
          const abnormal=['runtime_error','oom','output_limit','timeout'].includes(check.status);
          assert.equal(check.passed,!abnormal && base.stdoutHmacSha256===check.stdoutHmacSha256);
          if (!abnormal)assert.equal(check.status,check.passed?'passed':'failed');
        }else {
          assert.equal(check.passed,null);assert.equal(check.status,'not_run');assert.equal(check.stdoutHmacSha256,null);
        }
      }
      assert.equal(r.passed,r.tests.every(t=>t.passed===true));
      assert.equal(r.status,r.passed?'passed':r.compileStatus==='compile_passed'?'test_failed':'compile_failed');
    }
  }
  for (const a of armKeys) assert.equal(count(score.rows,r=>r[a].passed),score.summary[a]);
  const [first,second]=armKeys;
  const ab=paired(score.rows,r=>r[first].passed,r=>r[second].passed);
  assert.deepEqual([score.summary.bothPassed,score.summary.aOnly,score.summary.bOnly,score.summary.neither],[ab.both,ab.wins,ab.losses,ab.neither]);
}

export function armSummary(rows,key) {
  const arms=rows.map(r=>r.arms[key]), n=arms.length;
  const good=count(arms,a=>a.passed), small=count(arms,a=>a.firstBatch), compiled=count(arms,a=>a.compiled);
  const promptTokens=sum(arms,a=>a.promptTokens), completionTokens=sum(arms,a=>a.completionTokens);
  const micros=sum(arms,a=>a.costMicros);
  assert.equal(promptTokens*2+completionTokens*8,micros);
  return {n,compiled,small,passed:good,rate:ratio(good,n),compileFailures:n-compiled,behaviorFailures:compiled-good,
    missedBySmall:small-good,abnormal:count(arms,a=>a.abnormal),promptTokens,completionTokens,
    billedUpperCNY:micros/1e6,medianMs:median(arms.map(a=>a.durationMs))};
}

export function projectRows(items,candidates,score,armKeys) {
  return items.map((t,i)=>{
    const arms={};
    for(const arm of armKeys){
      const r=score.rows[i][arm], c=candidates.get(t.id+'/'+arm);
      const abnormal=r.tests.some(x=>['runtime_error','oom','output_limit','timeout'].includes(x.status));
      arms[arm]={code:c.code,codeSha256:c.codeSha256,compiled:r.compileStatus==='compile_passed',passed:r.passed,
        firstBatch:r.tests[0].passed===true,abnormal,status:r.status,
        errors:(r.errors??[]).map(e=>({line:e.line,code:e.code,message:e.message,hint:e.hint})),
        batches:r.tests.map(e=>e.status),promptTokens:c.usage.prompt_tokens,completionTokens:c.usage.completion_tokens,
        costMicros:Math.round(c.costCNY*1e6),durationMs:Date.parse(c.finishedAt)-Date.parse(c.startedAt)};
    }
    return {...t,arms};
  });
}

export function assembleResults(data,score,robustness,scoreSha256) {
  checkScore(score,data);
  const {items,candidates,ranking,f,p,l,ref}=data;
  assert.equal(robustness.freezeSha256,l.freezeSha256);
  assert.deepEqual(robustness.rows.map(r=>r.id),items.map(t=>t.id));
  const rows=projectRows(items,candidates,score,study.arms);
  const conditions=Object.fromEntries(study.arms.map(a=>[a,armSummary(rows,a)]));
  const cost=rounded(sum(Object.values(conditions),a=>a.billedUpperCNY));
  assert.equal(cost,p.estimatedOrReservedCNY);
  const groups=contrasts(rows);
  const mechanism={
    hitsGained:rows.filter(r=>!r.rank.B && r.rank.C).map(r=>r.id),
    hitLost:rows.filter(r=>r.rank.B && !r.rank.C).map(r=>r.id),
    top3GainedAndOnlyC:rows.filter(r=>!r.rank.B && r.rank.C && r.arms.C.passed && !r.arms.B.passed).map(r=>r.id),
    top3GainedAndOnlyB:rows.filter(r=>!r.rank.B && r.rank.C && !r.arms.C.passed && r.arms.B.passed).map(r=>r.id),
    samePromptDisagreements:rows.filter(r=>r.change==='same' && r.arms.C.passed!==r.arms.B.passed).map(r=>r.id),
    repeatsDisagree:rows.filter(r=>r.arms.C.passed!==r.arms.D.passed).map(r=>r.id),
    fallback:rows.filter(r=>r.mode==='baseline').map(r=>r.id),
    signatureMissed:rows.filter(r=>r.rank.C===0).map(r=>r.id)
  };
  const receipts={model:p.model,sdk:f.sdk,corpusEntries:f.corpusEntries,attempts:p.results.length,
    firstCall:p.results[0].startedAt,lastCall:p.finishedAt,freezeSha256:l.freezeSha256,freezeCommit:l.freezeCommit,
    lockedAt:l.lockedAt,candidatesSha256:l.candidatesSha256,referenceRun:ref.runId,scoreCommit:score.commit,scoreRun:score.runId,
    scoreSha256,scoredAt:score.finishedAt,priorCNY:p.priorEstimatedCNY,estimateCNY:cost,cumulativeEstimateCNY:p.cumulativeEstimatedOrReservedCNY,
    batchSizes:f.batchSizes};
  const summary={schemaVersion:1,conditions,ranking,...groups,mechanism,receipts,robustness:robustness.stats};
  return {summary,rows};
}

export async function loadResults(base=root) {
  const data=await readDesign(base);
  const [bytes,extra]=await Promise.all([data.read('score.json'),data.read('robustness.json')]);
  assert.equal(sha(extra),'c8d9554a5505a7f89aa546f8361c8c78bd06d8673cdcb94161760accb33b8f5f');
  const scoreSha256=sha(bytes);
  assert.equal(scoreSha256,'688bfdaf6ca5e82d7ac228bce080ed3c992717b8f8b9dddda05f0561895ed6b3');
  return assembleResults(data,JSON.parse(bytes),JSON.parse(extra),scoreSha256);
}
