// Check the downloaded reference-only artifact independently of the model run.
import assert from 'node:assert/strict';
import {createDecipheriv,createHash,createHmac} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {domainBatches} from './replication-domain.mjs';
import {pairedRepairStudy} from './paired-repair-study.mjs';
const study=pairedRepairStudy('api-replication');
const sha=b=>createHash('sha256').update(b).digest('hex');

export async function auditReferences() {
  const read=name=>readFile(join(study.folder,name));
  const [raw,artifact,encrypted,taskBytes,qualificationBytes]=await Promise.all(
    ['freeze.json','references.json','controls.enc.json','tasks.json','qualification.json'].map(read));
  const f=JSON.parse(raw), r=JSON.parse(artifact), q=JSON.parse(qualificationBytes);
  assert.equal(r.mode,'reference-only');
  assert.equal(r.sdk,'1.0.5');
  assert.match(r.commit,/^[a-f0-9]{40}$/);
  assert.match(r.image,/^sha256:[a-f0-9]{64}$/);
  assert.match(r.runId,/^[0-9]+$/);
  assert.equal(sha(raw),r.freezeSha256);
  assert.equal(sha(execFileSync('git',['show',r.commit+':'+study.folder+'/freeze.json'])),sha(raw));
  assert.equal(sha(taskBytes),f.tasksSha256);
  assert.equal(sha(qualificationBytes),f.qualificationSha256);
  assert.equal(sha(encrypted),f.encryptedSha256);
  const key=Buffer.from((await readFile(join(study.privateDir,'key.b64'),'utf8')).trim(),'base64');
  const proof=createHmac('sha256',key).update(study.hmacContext).digest();
  try {
    const {iv,tag,ciphertext}=JSON.parse(encrypted);
    const decrypt=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64'));
    decrypt.setAuthTag(Buffer.from(tag,'base64'));
    const clear=Buffer.concat([decrypt.update(Buffer.from(ciphertext,'base64')),decrypt.final()]);
    assert.equal(sha(clear),f.controlsSha256);
    const controls=JSON.parse(clear);
    clear.fill(0);
    const ids=JSON.parse(taskBytes).map(t=>t.id);
    assert.equal(ids.length,48);
    assert.deepEqual(controls.map(c=>c.id),ids);
    assert.deepEqual(r.rows.map(c=>c.caseId),ids);
    for (const [i,row] of r.rows.entries()) {
      const control=controls[i], ref=row.reference;
      assert.equal(sha(control.reference.trimEnd()+'\nmain() {}\n'),q.cases[i].reference.sha256);
      assert.ok(row.original.status==='compile_failed' && row.original.tests.length===0 && !row.original.passed);
      assert.ok(ref.passed && ref.status==='passed' && ref.compileStatus==='compile_passed' && ref.standaloneReportId);
      const tests=domainBatches(control.checks);
      assert.equal(ref.tests.length,tests.length);
      for (const [j,{id,expectedStdout}] of tests.entries()) {
        const check=ref.tests[j];
        assert.ok(check.id===id && check.passed && check.status==='passed');
        const expectedMac=createHmac('sha256',proof).update(row.caseId+'\n'+id+'\n'+expectedStdout).digest('hex');
        assert.ok(check.stdoutHmacSha256===expectedMac,'Reference output mismatch: '+row.caseId);
      }
    }
    return {runId:r.runId,commit:r.commit,freezeSha256:sha(raw),artifactSha256:sha(artifact),tasks:ids.length,pairs:ids.length*100};
  } finally {key.fill(0);proof.fill(0);}
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) console.log(JSON.stringify(await auditReferences()));
