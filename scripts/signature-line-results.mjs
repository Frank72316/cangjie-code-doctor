// The compressed prompts reuse the 48 original cases. Never pool the two runs.
// Public reanalysis only, without a model, compiler, network, or local secrets.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pairedRepairStudy} from './paired-repair-study.mjs';
import {verifyLineInputs} from './signature-line.mjs';
import {armSummary,checkScore,loadResults,projectRows} from './replication-results.mjs';
import {byBlock,paired,rounded} from './replication-statistics.mjs';
import {transferView} from './class-transfer-results.mjs';
import {strengthView} from './analyze-test-strength.mjs';

const self=fileURLToPath(new URL('../',import.meta.url));
const line=pairedRepairStudy('signature-line');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const pinned={
  freeze:'1a39fbfe1c845d954f00ba9712cc8c7b2b3379c8a387a82baeeee39e99457017',
  lock:'4dfb996cf3b0c1557563ad182f411af96a9f8a7c73f73b46fba62abada039d02',
  candidates:'91688ed4564dd680ebc9991aaf62190d7462eb401e4403e013985364bbd7ea95',
  score:'9ea01042f3ce204fb1ec57a5e055a961a4076821c1c7ca32f65ba73d3310a8fe'
};

export function summarizeLine(rows) {
  const e=r=>r.arms.E.passed,f=r=>r.arms.F.passed;
  const sub=same=>rows.filter(r=>r.identical===same);
  const conditions=Object.fromEntries(line.arms.map(k=>[k,armSummary(rows,k)]));
  const split=same=>{
    const rs=sub(same);
    return {...paired(rs,f,e),sameCode:rs.filter(r=>r.arms.E.codeSha256===r.arms.F.codeSha256).length};
  };
  return {conditions,contrast:paired(rows,f,e),family:byBlock(rows,f,e),
    identical:split(true),different:split(false),
    fOnly:rows.filter(r=>f(r)&&!e(r)).map(r=>r.id),eOnly:rows.filter(r=>e(r)&&!f(r)).map(r=>r.id)};
}

async function loadSupplement(base,main) {
  const study={...line,folder:join(base,line.folder),sharedFolder:join(base,line.sharedFolder)};
  const read=async name=>{
    const buf=await readFile(join(study.folder,name+'.json'));
    if(pinned[name])assert.equal(hash(buf),pinned[name],'Supplemental receipt mismatch: '+name);
    return buf;
  };
  const [freeze,inputs,pack,lock,score,ref]=await Promise.all([
    ...['freeze','inputs','candidates','lock','score'].map(read),
    readFile(join(study.sharedFolder,'references.json'))]);
  const f=JSON.parse(freeze),ps=JSON.parse(inputs),p=JSON.parse(pack),l=JSON.parse(lock),s=JSON.parse(score);
  assert.equal(hash(inputs),f.inputsSha256);
  await verifyLineInputs(study,f,ps);
  assert.equal(hash(ref),l.referencesSha256);
  assert.equal(l.qualificationRun,main.summary.receipts.referenceRun);
  assert.equal(l.freezeCommit,'f74ac459e62d5c52217017af9b1d49969d486b43');
  assert.equal(l.candidatesSha256,hash(pack));
  assert.equal(l.freezeSha256,hash(freeze));
  assert.equal(p.freezeSha256,hash(freeze));
  assert.equal(p.model,f.settings.model);
  assert.equal(p.results.length,f.calls);
  assert.equal(l.attempts,f.calls);
  assert.equal(p.priorEstimatedCNY,main.summary.receipts.cumulativeEstimateCNY);
  assert.equal(s.runId,'48996504373');
  assert.ok(Date.parse(main.summary.receipts.scoredAt)<Date.parse(f.createdAt));
  assert.ok(Date.parse(f.createdAt)<Date.parse(p.results[0].startedAt));
  assert.ok(Date.parse(p.finishedAt)<Date.parse(l.lockedAt));
  const ids=new Set(),candidates=new Map();
  for(const [i,r] of p.results.entries()) {
    assert.deepEqual(f.schedule[i],{caseId:r.caseId,arm:r.arm});
    const prompt=ps[Math.floor(i/2)][r.arm];
    const req={...f.settings,messages:[{role:'system',content:f.systemPrompt},{role:'user',content:prompt}]};
    assert.equal(hash(JSON.stringify(req)),r.requestSha256);
    assert.ok(r.status==='generated' && r.model===p.model && r.finishReason==='stop' && r.httpStatus===200);
    assert.ok(r.responseId && !ids.has(r.responseId));
    ids.add(r.responseId);
    assert.equal(hash(r.code),r.codeSha256);
    assert.equal(JSON.parse(r.answer).code,r.code);
    candidates.set(r.caseId+'/'+r.arm,r);
  }
  const items=ps.map((row,i)=>{
    const t=main.rows[i];
    assert.equal(row.caseId,t.id);
    const E=JSON.parse(row.E).documents[0],F=JSON.parse(row.F).documents[0];
    assert.deepEqual(E,{title:t.documents.B[0].title,text:t.documents.B[0].declaration});
    assert.deepEqual(F,{title:t.documents.C[0].title,text:t.documents.C[0].declaration});
    return {id:t.id,family:t.family,identical:row.E===row.F,declarations:{E,F}};
  });
  checkScore(s,{items,f,l,ref:JSON.parse(ref),lockHash:hash(lock)},line.arms,'29c066fc1f71fcd4983ba22e2a967573c4e44554');
  const rows=projectRows(items,candidates,s,line.arms);
  const stats=summarizeLine(rows);
  const {E,F}=stats.conditions;
  assert.equal(rounded(E.billedUpperCNY+F.billedUpperCNY),p.estimatedOrReservedCNY);
  assert.equal(rounded(p.priorEstimatedCNY+p.estimatedOrReservedCNY),p.cumulativeEstimatedOrReservedCNY);
  const receipts={model:p.model,sdk:f.sdk,attempts:f.calls,freezeCommit:l.freezeCommit,freezeSha256:hash(freeze),
    firstCall:p.results[0].startedAt,lastCall:p.finishedAt,lockedAt:l.lockedAt,candidatesSha256:hash(pack),
    scoreCommit:s.commit,scoreRun:s.runId,scoreSha256:hash(score),scoredAt:s.finishedAt,
    estimateCNY:p.estimatedOrReservedCNY,cumulativeEstimateCNY:p.cumulativeEstimatedOrReservedCNY};
  return {summary:{schemaVersion:1,...stats,receipts},rows};
}

export async function loadResearch(base=self) {
  const main=await loadResults(base);
  const [supplement,strength,transfer]=await Promise.all([loadSupplement(base,main),strengthView(base),transferView(base)]);
  return {summary:main.summary,supplement:supplement.summary,strength,transfer,
    rows:main.rows.map((row,i)=>({...row,line:supplement.rows[i]}))};
}
