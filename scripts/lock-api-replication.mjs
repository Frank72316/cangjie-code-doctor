// Publish only complete scheduled attempts. Never resample a failed request.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {pairedRepairStudy} from './paired-repair-study.mjs';
import {prepare} from './generate-repair-context.mjs';
import {candidate} from './pilot-common.mjs';
import {auditReferences} from './audit-replication-references.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const study=pairedRepairStudy(process.argv.includes('--line')?'signature-line':'api-replication');
const ref=await auditReferences(), plan=await prepare(study.folder,study);
const bytes=await readFile(join(study.folder,'candidates.json')),pack=JSON.parse(bytes);
assert.equal(pack.freezeSha256,plan.freezeSha256);
assert.equal(pack.results.length,plan.jobs.length);
const freezeCommit=study.compressed?execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim():ref.commit;
assert.equal(ref.freezeSha256,study.parentFreeze??plan.freezeSha256);
assert.equal(hash(execFileSync('git',['show',freezeCommit+':'+study.folder+'/freeze.json'])),plan.freezeSha256);
const receipts=new Set();
let cost=0;
for(const [i,row] of pack.results.entries()) {
  const job=plan.jobs[i];
  assert.equal(row.caseId,job.caseId);
  assert.equal(row.arm,job.arm);
  assert.equal(row.requestSha256,job.requestSha256);
  assert.ok(['generated','invalid','service_failed','budget_stopped'].includes(row.status));
  if(row.status==='generated') {
    assert.equal(row.codeSha256,hash(row.code));
    assert.ok(row.code===candidate(row.answer));
    assert.ok(row.responseId && !receipts.has(row.responseId));
    receipts.add(row.responseId);
  }
  assert.ok(Number.isFinite(row.costCNY) && row.costCNY>=0);
  cost+=Math.round(row.costCNY*1e6);
}
assert.equal(cost,Math.round(pack.estimatedOrReservedCNY*1e6));
assert.ok(cost<=plan.cap && plan.prior+cost<=20e6);
const lock={lockedAt:new Date().toISOString(),freezeCommit,freezeSha256:plan.freezeSha256,
  qualificationRun:ref.runId,referencesSha256:ref.artifactSha256,candidatesSha256:hash(bytes),attempts:plan.jobs.length};
await writeFile(join(study.folder,'lock.json'),JSON.stringify(lock,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({lock,uniqueValidResponses:receipts.size,peakEstimateCNY:cost/1e6,cumulativeCNY:(cost+plan.prior)/1e6}));
