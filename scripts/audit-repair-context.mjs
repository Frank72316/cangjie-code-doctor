// Offline audit. Read only frozen files, the downloaded score, the local key
// and local Git objects. Never execute a submitted program or print a hidden test.
import {createHash,createHmac,createDecipheriv} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {domainBatches} from './replication-domain.mjs';
import {pairedRepairStudy,checkSignatureDesign,studyFile} from './paired-repair-study.mjs';

const args = process.argv.slice(2);
const study = args[0] === '--study' ? pairedRepairStudy(args.splice(0,2)[1]) : pairedRepairStudy();
const folder = study.folder;
const [scorePath = join(folder,'score.json'),expectedScoreHash,...extra] = args;
const check = (ok,msg) => { if (!ok) throw new Error(msg); };
const hash = value => createHash('sha256').update(value).digest('hex');
const hex = /^[a-f0-9]{64}$/;
const money = n => Math.round(n*1_000_000);
const read = name => readFile(studyFile(study,name));
check(!extra.length && (!expectedScoreHash || hex.test(expectedScoreHash)),'Usage: node scripts/audit-repair-context.mjs [score.json] [score SHA-256]');
const [scoreBytes,lockBytes,freezeBytes,packBytes,sealed] = await Promise.all([
  readFile(scorePath),read('lock.json'),read('freeze.json'),read('candidates.json'),read('controls.enc.json')]);
const scoreHash = hash(scoreBytes);
if (expectedScoreHash) check(scoreHash===expectedScoreHash,'Downloaded score digest mismatch');
const score = JSON.parse(scoreBytes), lock = JSON.parse(lockBytes), freeze = JSON.parse(freezeBytes), pack = JSON.parse(packBytes);
check(score.schemaVersion===1 && score.sdk===freeze.sdk && /^sha256:[a-f0-9]{64}$/.test(score.image),'Invalid score metadata');
check(/^[0-9a-f]{40}$/.test(score.commit) && /^[0-9a-f]{40}$/.test(lock.freezeCommit),'Invalid Git identity');
check(score.lockSha256===hash(lockBytes) && score.candidatesSha256===hash(packBytes) && score.freezeSha256===hash(freezeBytes),'Score bindings changed');
check(lock.freezeSha256===score.freezeSha256 && pack.freezeSha256===score.freezeSha256 && lock.candidatesSha256===score.candidatesSha256,'Freeze or candidate binding changed');
for (const [commit,name,digest] of [[score.commit,'lock.json',score.lockSha256],[lock.freezeCommit,'freeze.json',score.freezeSha256]]) {
  const bytes = execFileSync('git',['show',commit+':'+folder+'/'+name],{stdio:['ignore','pipe','pipe']});
  check(hash(bytes)===digest,'Receipt does not match its local Git object');
}
const taskBytes = await read('tasks.json'), inputBytes = await read('inputs.json');
check(hash(taskBytes)===freeze.tasksSha256 && hash(inputBytes)===freeze.inputsSha256 && hash(sealed)===freeze.encryptedSha256,'Task, prompt or envelope changed');
check(hash(await read('protocol.md'))===freeze.protocolSha256 && hash(await read('materials.json.gz'))===freeze.materialsSha256,'Protocol or compilation receipts changed');
const tasks = JSON.parse(taskBytes), inputs = JSON.parse(inputBytes);
checkSignatureDesign(study,freeze,tasks,inputs);
if(study.compressed) {
  const {verifyLineInputs}=await import('./signature-line.mjs');
  await verifyLineInputs(study,freeze,inputs);
}
const ids = tasks.map(t=>t.id);
const sameIds = (rows,field) => rows.length===ids.length && rows.every((r,i)=>r[field]===ids[i]);
check(new Set(ids).size===ids.length && ids.length===freeze.cases && sameIds(inputs,'caseId') && sameIds(score.rows,'caseId'),'Task coverage or order mismatch');
const rawKey = Buffer.from((await readFile(join(study.privateDir,'key.b64'),'utf8')).trim(),'base64');
const proofKey = createHmac('sha256',rawKey).update(study.hmacContext).digest();
let controls, replacedIds = [];
function decryptVerified(blob, digest) {
  const {iv,tag,ciphertext} = JSON.parse(blob);
  const decrypt = createDecipheriv('aes-256-gcm',rawKey,Buffer.from(iv,'base64'));
  decrypt.setAuthTag(Buffer.from(tag,'base64'));
  const clear = Buffer.concat([decrypt.update(Buffer.from(ciphertext,'base64')),decrypt.final()]);
  try {
    check(hash(clear)===digest,'Encrypted payload digest mismatch');
    return JSON.parse(clear);
  } finally {clear.fill(0);}
}
try {
  check(rawKey.length===32,'Invalid key');
  controls = decryptVerified(sealed,freeze.controlsSha256);
  if (score.amendmentSha256) {
    check(study.id==='type-api-repair','Unexpected amendment');
    const [raw, encrypted] = await Promise.all(['controls-amendment.json','controls-amendment.enc.json'].map(read));
    const committed = execFileSync('git',['show',score.commit+':'+folder+'/controls-amendment.json']);
    check(hash(raw)===score.amendmentSha256 && committed.equals(raw),'Amendment identity mismatch');
    const m=JSON.parse(raw);
    check(hash(encrypted)===m.amendmentEncryptedSha256 && m.originalControlsSha256===freeze.controlsSha256
      && m.lockSha256===score.lockSha256 && m.candidatesSha256===score.candidatesSha256,'Amendment binding mismatch');
    const payload=decryptVerified(encrypted,m.amendmentClearSha256);
    check(Object.keys(payload).join() === 'referenceReplacements','Unexpected amendment content');
    replacedIds=payload.referenceReplacements.map(r=>r.id);
    check(replacedIds.length>0 && new Set(replacedIds).size===replacedIds.length
      && JSON.stringify(replacedIds)===JSON.stringify(m.replacedIds),'Invalid replacement list');
    for (const r of payload.referenceReplacements) {
      const original=controls.find(c=>c.id===r.id);
      check(original && typeof r.reference==='string' && r.reference.trim() && r.reference!==original.reference
        && Object.keys(r).sort().join() === 'id,reference','Invalid reference replacement');
    }
  }
} catch { throw new Error('Private controls failed decryption, integrity or format check'); }
finally {rawKey.fill(0);}
check(sameIds(controls,'id'),'Private task coverage mismatch');

const total = {cases:ids.length,...Object.fromEntries(study.arms.map(a=>[a,0])),bothPassed:0,aOnly:0,bOnly:0,neither:0};
const arms=['reference',...study.arms];
const metrics = Object.fromEntries((replacedIds.length?[...arms,'originalReference']:arms).map(arm=>[arm,{compiled:0,passed:0,wrongOutput:0,abnormal:0,notRun:0,matchingOutputOnAbnormal:0}]));
const tokens = Object.fromEntries(study.arms.map(arm=>[arm,{prompt:0,completion:0,costMicros:0}]));
let sameSource = 0, reservedMaximum = 0;
const pairs = new Map();
check(freeze.calls===ids.length*study.arms.length && freeze.schedule.length===freeze.calls && pack.results.length===freeze.calls && lock.attempts===freeze.calls,'Incomplete candidate pack');
for (const [i,r] of pack.results.entries()) {
  const planned = freeze.schedule[i], idx = ids.indexOf(r.caseId);
  const label = r.caseId+'/'+r.arm;
  check(idx>=0 && study.arms.includes(r.arm) && !pairs.has(label) && planned.caseId===r.caseId && planned.arm===r.arm,'Candidate identity mismatch');
  const request = JSON.stringify({...freeze.settings,messages:[{role:'system',content:freeze.systemPrompt},{role:'user',content:inputs[idx][r.arm]}]});
  check(hash(request)===r.requestSha256,'Prompt checksum mismatch: '+label);
  const reserve = (Buffer.byteLength(request)+1024)*2 + freeze.settings.max_tokens*8;
  reservedMaximum += reserve;
  check(money(r.reservationCNY)===(r.status==='budget_stopped'?0:reserve),'Reservation mismatch: '+label);
  let billed = money(r.reservationCNY);
  if (r.usage && Number.isSafeInteger(r.usage.prompt_tokens) && Number.isSafeInteger(r.usage.completion_tokens)) {
    const {prompt_tokens:p,completion_tokens:c} = r.usage;
    check(p>=0 && c>=0 && p+c===r.usage.total_tokens,'Invalid token counts: '+label);
    tokens[r.arm].prompt+=p; tokens[r.arm].completion+=c; billed=p*2+c*8;
  }
  check(r.costCNY>=0 && money(r.costCNY)===billed,'Cost mismatch: '+label);
  tokens[r.arm].costMicros+=billed;
  if (r.status==='generated') {
    check(typeof r.code==='string' && hash(r.code)===r.codeSha256 && JSON.parse(r.answer).code===r.code && r.model===freeze.settings.model && r.finishReason==='stop','Candidate changed: '+label);
  } else check(['service_failed','invalid','budget_stopped'].includes(r.status) && r.code===null,'Unexpected candidate state: '+label);
  pairs.set(label,r);
}
const billed = Object.values(tokens).reduce((sum,usage)=>sum+usage.costMicros,0);
check(money(pack.priorEstimatedCNY)===study.priorMicros && money(freeze.capCNY)===study.capMicros,'Study budget binding mismatch');
check(money(pack.maximumReservedCNY)===reservedMaximum && money(pack.capCNY)===money(freeze.capCNY) && reservedMaximum<=money(freeze.capCNY)
  && money(pack.estimatedOrReservedCNY)===billed && billed+money(pack.priorEstimatedCNY)===money(pack.cumulativeEstimatedOrReservedCNY),'Budget ledger mismatch');
for (const [i,row] of score.rows.entries()) {
  const id = row.caseId, checks = study.replication?domainBatches(controls[i].checks):controls[i].checks;
  if(!study.replication) check(checks.length>=4 && checks.length<=8 && checks.every(t=>[t.a,t.b,t.expected].every(Number.isSafeInteger)) && new Set(checks.map(t=>JSON.stringify([t.a,t.b]))).size===checks.length,'Malformed hidden cases');
  check(row.original?.status==='compile_failed' && row.original.compileStatus==='compile_failed' && row.original.passed===false && row.original.tests.length===0,'Original failed to reproduce: '+id);
  const [first,second]=study.arms;
  const a = pairs.get(id+'/'+first), b = pairs.get(id+'/'+second);
  if (a.status==='generated' && b.status==='generated' && a.code===b.code) sameSource++;
  const passes = {};
  const amended=replacedIds.includes(id);
  check(Boolean(row.originalReference)===amended,'Missing or unexpected previous reference run: '+id);
  for (const arm of (amended?[...arms,'originalReference']:arms)) {
    const r = row[arm], m = metrics[arm], label = id+'/'+arm;
    const generated = study.arms.includes(arm)?pairs.get(label).status:'generated';
    const compiled = r.compileStatus==='compile_passed';
    if (compiled) m.compiled++;
    check(compiled || ['compile_failed','not_run'].includes(r.compileStatus),'Unknown compile state: '+label);
    check(r.tests.length===checks.length,'Incomplete tests: '+label);
    let passed = 0;
    for (const [j,t] of r.tests.entries()) {
      check(t.id==='check-'+(j+1),'Test order changed: '+label);
      const expectedHmac = createHmac('sha256',proofKey).update(id+'\n'+t.id+'\n'+(study.replication?checks[j].expectedStdout:String(checks[j].expected)+'\n')).digest('hex');
      if (t.status==='not_run') {
        check(!compiled && t.passed===null && t.stdoutHmacSha256===null,'Invalid unexecuted verdict: '+label);
        m.notRun++;
        continue;
      }
      check(compiled && hex.test(t.stdoutHmacSha256),'Missing execution evidence: '+label);
      const sameOutput = expectedHmac===t.stdoutHmacSha256;
      if (['runtime_error','timeout','oom','output_limit'].includes(t.status)) {
        check(t.passed===false,'Invalid abnormal exit: '+label);
        m.abnormal++;
        if (sameOutput) m.matchingOutputOnAbnormal++;
      } else {
        check(t.status===(sameOutput?'passed':'failed') && t.passed===sameOutput,'HMAC and normal-exit verdict disagree: '+label);
        if (sameOutput) { passed++; m.passed++; } else m.wrongOutput++;
      }
    }
    passes[arm] = compiled && passed===checks.length;
    const expectedStatus = generated!=='generated' ? generated : compiled ? (passes[arm]?'passed':'test_failed') :
      r.compileStatus==='compile_failed' ? 'compile_failed' : 'harness_limit';
    check((generated==='generated' || r.compileStatus==='not_run') && r.passed===passes[arm] && r.status===expectedStatus,'Candidate verdict mismatch: '+label);
  }
  check(passes.reference && (!amended || !passes.originalReference),'Reference expectation failed: '+id);
  for (const arm of study.arms) total[arm]+=Number(passes[arm]);
  total[passes[first]?(passes[second]?'bothPassed':'aOnly'):(passes[second]?'bOnly':'neither')]++;
}
proofKey.fill(0);
check(Object.keys(total).every(k=>score.summary[k]===total[k]),'Aggregate score mismatch');
console.log(JSON.stringify({runId:score.runId,commit:score.commit,scoreSha256:scoreHash,paired:total,metrics,
  ...(study.arms.length===2?{identicalCandidatePrograms:sameSource}:{identicalCandidateProgramsAB:sameSource}),
  tokens,estimatedOrReservedCNY:billed/1e6,roundCapCNY:freeze.capCNY,
  cumulativeEstimatedOrReservedCNY:pack.cumulativeEstimatedOrReservedCNY},null,2));
