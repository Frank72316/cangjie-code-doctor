// Private cross-check. No generated or mutated executable is run here.
// For swap and cap, independently infer all outputs from the secret oracle's
// 10 by 10 table. The public verifier cannot do this with the HMACs alone.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHmac,createDecipheriv} from 'node:crypto';
import {sha,folder,verifyPlan} from './test-strength.mjs';
import {pairedRepairStudy} from './paired-repair-study.mjs';
import {domainBatches} from './replication-domain.mjs';
import {computeStrength} from './analyze-test-strength.mjs';

const {planSha256,manifest:m}=await verifyPlan();
const stats=await computeStrength();
const parent=pairedRepairStudy('api-replication');
const raw=await readFile(join(parent.folder,'freeze.json'));
const encrypted=await readFile(join(parent.folder,'controls.enc.json'));
const score=JSON.parse(await readFile(join(folder,'score.json')));
assert.equal(sha(raw),m.parentFreezeSha256);
assert.equal(sha(encrypted),JSON.parse(raw).encryptedSha256);
assert.equal(score.planSha256,planSha256);
const key=Buffer.from((await readFile(join(parent.privateDir,'key.b64'),'utf8')).trim(),'base64');
const proof=createHmac('sha256',key).update(parent.hmacContext).digest();
let verified=0;
try{
  const {iv,tag,ciphertext}=JSON.parse(encrypted);
  const aes=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64'));
  aes.setAuthTag(Buffer.from(tag,'base64'));
  const clear=Buffer.concat([aes.update(Buffer.from(ciphertext,'base64')),aes.final()]);
  assert.equal(sha(clear),JSON.parse(raw).controlsSha256);
  const data=new Map(JSON.parse(clear).map(t=>[t.id,t.checks]));
  clear.fill(0);
  for(const row of score.rows){
    const tests=data.get(row.id),batches=domainBatches(tests);
    const values=new Map(tests.map(t=>[t.a*10+t.b,t.expected]));
    for(const op of ['control','swap','cap']){
      assert.equal(row[op].compiled,true);
      const outputs=tests.map(t=>{
        const coord=op==='swap'?10*t.b+t.a:op==='cap'?10*Math.min(t.a,8)+t.b:10*t.a+t.b;
        return {...t,expected:values.get(coord)};
      });
      for(const [j,b] of domainBatches(outputs).entries()){
        const truth=batches[j].expectedStdout.trim().split('\n');
        const predicted=b.expectedStdout.trim().split('\n');
        const count=predicted.filter((v,k)=>v!==truth[k]).length;
        const mac=createHmac('sha256',proof).update(row.id+'\n'+b.id+'\n'+b.expectedStdout).digest('hex');
        const receipt=row[op].tests[j];
        assert.ok(receipt.stdoutHmacSha256===mac && receipt.different===count &&
          receipt.status===(count?'failed':'passed'),'Reconstructed result differs at '+row.id+'/'+op);
        verified++;
      }
    }
  }
}finally{key.fill(0);proof.fill(0);}
console.log(JSON.stringify({cases:stats.controls,verifiedBatches:verified,verifiedPairs:stats.controls*300,
  checks:['control','swap','cap'],literal:'Public verdict/HMAC comparison only',run:stats.evidence.runId}));
