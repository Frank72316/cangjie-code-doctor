import {createDecipheriv,createHash,createHmac} from 'node:crypto';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {verifyPublic,validateVerification} from './sandbox-verify.mjs';
import {candidate} from './pilot-common.mjs';

const folder = 'docs/experiments/2026-12-02-repair-context';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const file = name => readFile(join(folder,name));
const requireThat = (ok,detail) => { if (!ok) throw new Error(detail); };
function checkedDigest(bytes,expected,label) {
  requireThat(hash(bytes) === expected,label+' digest mismatch');
}

// The wrapper has no stored cases or expected values. Each hidden input is fed
// to a new container. Compiling a candidate or its wrapper never runs it on the host.
function driver(code) {
  return 'import std.convert.*\nimport std.env.*\n'+code+'\n\nmain() {\n'
    +'    let a: Int64 = Int64.parse(getStdIn().readln().getOrThrow())\n'
    +'    let b: Int64 = Int64.parse(getStdIn().readln().getOrThrow())\n'
    +'    let result: Int64 = solve(a,b)\n    println(result)\n}\n';
}
function parsePrivate(blob,key,expected) {
  try {
    const envelope = JSON.parse(blob);
    const iv = Buffer.from(envelope.iv,'base64'), tag = Buffer.from(envelope.tag,'base64');
    requireThat(iv.length === 12 && tag.length === 16,'Invalid envelope');
    const cipher = createDecipheriv('aes-256-gcm',key,iv);
    cipher.setAuthTag(tag);
    const clear = Buffer.concat([cipher.update(Buffer.from(envelope.ciphertext,'base64')),cipher.final()]);
    checkedDigest(clear,expected,'Hidden checks');
    return JSON.parse(clear);
  } catch {
    throw new Error('Hidden controls failed authentication, digest or JSON validation.');
  }
}
function testsFor(control) {
  const checks = control.checks;
  requireThat(Array.isArray(checks) && checks.length >= 4 && checks.length <= 8,'Hidden check count out of range');
  const inputs = new Set();
  return checks.map((c,index) => {
    requireThat([c.a,c.b,c.expected].every(Number.isSafeInteger),'Non-integer hidden material');
    const stdin = String(c.a)+'\n'+String(c.b)+'\n';
    requireThat(!inputs.has(stdin),'Duplicate hidden input');
    inputs.add(stdin);
    return {id:'check-'+(index+1),stdin,expectedStdout:String(c.expected)+'\n'};
  });
}
// Unexecuted checks have no empirical verdict. Their candidate still counts
// as unsuccessful for the end-to-end denominator.
function noRun(status,tests) {
  return {status,compileStatus:'not_run',passed:false,
    tests:tests.map(t=>({id:t.id,status:'not_run',passed:null,stdoutHmacSha256:null}))};
}
async function main() {
  const [image,...extra] = process.argv.slice(2);
  requireThat(process.platform === 'linux' && /^sha256:[a-f0-9]{64}$/.test(image) && !extra.length,
    'Use the Linux scoring workflow with the fixed locally built image ID.');
  const key = Buffer.from(process.env.DOCTOR_REPAIR_CONTEXT_KEY ?? '','base64');
  delete process.env.DOCTOR_REPAIR_CONTEXT_KEY;
  requireThat(key.length === 32,'Missing or invalid scoring key');
  const [freezeBytes,lockBytes,tasksBytes,inputsBytes,protocolBytes,packBytes,sealed] = await Promise.all(
    ['freeze.json','lock.json','tasks.json','inputs.json','protocol.md','candidates.json','controls.enc.json'].map(file));
  const freeze = JSON.parse(freezeBytes), lock = JSON.parse(lockBytes), pack = JSON.parse(packBytes);
  checkedDigest(freezeBytes,lock.freezeSha256,'Locked freeze');
  checkedDigest(freezeBytes,pack.freezeSha256,'Candidate freeze');
  checkedDigest(packBytes,lock.candidatesSha256,'Candidate pack');
  checkedDigest(tasksBytes,freeze.tasksSha256,'Tasks');
  checkedDigest(inputsBytes,freeze.inputsSha256,'Model inputs');
  checkedDigest(protocolBytes,freeze.protocolSha256,'Protocol');
  checkedDigest(sealed,freeze.encryptedSha256,'Sealed controls');
  checkedDigest(await file('materials.json.gz'),freeze.materialsSha256,'Material receipts');
  const controls = parsePrivate(sealed,key,freeze.controlsSha256);
  const hmacKey = createHmac('sha256',key).update('doctor-repair-context/output-evidence/v1').digest();
  key.fill(0);
  const tasks = JSON.parse(tasksBytes);
  requireThat(Array.isArray(tasks) && tasks.length > 0 && tasks.every(t=>/^[a-z0-9_-]{1,80}$/.test(t.id) && typeof t.source === 'string'),'Invalid tasks');
  requireThat(new Set(tasks.map(t=>t.id)).size === tasks.length,'Duplicate task');
  requireThat(Array.isArray(controls) && controls.length === tasks.length,'Unexpected control count');
  const byId = new Map(controls.map(c=>[c.id,c]));
  const inputs = new Map(JSON.parse(inputsBytes).map(input=>[input.caseId,input]));
  const candidates = new Map();
  requireThat(Array.isArray(pack.results) && pack.results.length === tasks.length*2,'Incomplete candidate pairs');
  requireThat(freeze.cases === tasks.length && freeze.calls === pack.results.length &&
    freeze.schedule.length === freeze.calls && inputs.size === tasks.length,'Schedule or prompt coverage mismatch');
  for (const [i,row] of pack.results.entries()) {
    const id = row.caseId+'/'+row.arm;
    requireThat(['A','B'].includes(row.arm) && !candidates.has(id),'Duplicate or unknown arm');
    const planned = freeze.schedule[i], prompt = inputs.get(row.caseId)?.[row.arm];
    requireThat(row.caseId === planned.caseId && row.arm === planned.arm && typeof prompt === 'string','Schedule mismatch');
    const body = {...freeze.settings,messages:[{role:'system',content:freeze.systemPrompt},{role:'user',content:prompt}]};
    checkedDigest(JSON.stringify(body),row.requestSha256,'Model request');
    if (row.status === 'generated') {
      requireThat(typeof row.code === 'string' && hash(row.code) === row.codeSha256,'Generated source digest mismatch');
      requireThat(candidate(row.answer) === row.code,'Stored candidate differs from model answer');
    } else {
      requireThat(['invalid','service_failed','budget_stopped'].includes(row.status) && row.code === null,'Invalid generation state');
    }
    candidates.set(id,row);
  }
  for (const task of tasks) {
    requireThat(byId.has(task.id) && ['A','B'].every(arm=>candidates.has(task.id+'/'+arm)),'Task coverage mismatch');
  }
  const runnerTemp = process.env.RUNNER_TEMP;
  requireThat(runnerTemp,'Private runner workspace missing');
  const root = await mkdtemp(join(runnerTemp,'doctor-private-repair-'));
  const core = resolve('target/debug/doctor');
  async function execute(caseId,label,code,tests) {
    const request = {source:{name:'input.cj',text:driver(code)},tests};
    try { validateVerification(request); } catch {
      requireThat(['A','B'].includes(label),'Reference or original exceeds verifier limits');
      return noRun('harness_limit',tests);
    }
    let report;
    try { report = await verifyPublic(request,{root,core,image}); }
    catch { throw new Error('Isolated verifier unavailable for '+caseId+'/'+label); }
    requireThat(['compile_failed','passed','test_failed','not_run'].includes(report.status)
      && report.image === image && report.sdkVersion === '1.0.5'
      && report.containers.length > 0 && report.containers.every(c=>c.cleanup?.removed)
      && report.source.sha256 === hash(request.source.text),'Incomplete sandbox evidence for '+caseId+'/'+label);
    if (label === 'original') {
      const errors = report.compile.normalized?.diagnostics.filter(d=>d.severity==='error');
      requireThat(report.status === 'compile_failed' && errors?.length === 1 && errors[0].code === 'sema_undeclared_identifier',
        'Original diagnosis did not reproduce for '+caseId);
    }
    requireThat(report.tests.length === tests.length,'Incomplete test list');
    return {status:report.status,compileStatus:report.compile.status,passed:report.status === 'passed',
      reportId:report.id,tests:report.tests.map((t,i) => {
        requireThat(t.id === tests[i].id,'Test identity mismatch');
        const stdoutHmacSha256 = t.process ? createHmac('sha256',hmacKey)
          .update(caseId+'\n'+t.id+'\n').update(Buffer.from(t.process.stdoutBase64,'base64')).digest('hex') : null;
        return {id:t.id,status:t.status,passed:t.status === 'not_run' ? null : t.status === 'passed',stdoutHmacSha256};
      })};
  }
  const rows = [], startedAt = new Date().toISOString();
  // Finish material validation on all cases before observing candidate results.
  for (const task of tasks) {
    const control = byId.get(task.id), tests = testsFor(control);
    const original = await execute(task.id,'original',task.source,[]);
    const reference = await execute(task.id,'reference',control.reference,tests);
    requireThat(reference.passed,'Reference failed hidden checks for '+task.id);
    rows.push({caseId:task.id,original,reference});
  }
  const summary = {cases:tasks.length,A:0,B:0,bothPassed:0,aOnly:0,bOnly:0,neither:0};
  for (const r of rows) {
    const tests = testsFor(byId.get(r.caseId));
    for (const arm of ['A','B']) {
      const answer = candidates.get(r.caseId+'/'+arm);
      r[arm] = answer.status === 'generated' ? await execute(r.caseId,arm,answer.code,tests) : noRun(answer.status,tests);
      if (r[arm].passed) summary[arm]++;
    }
    if (r.A.passed && r.B.passed) summary.bothPassed++;
    else if (r.A.passed) summary.aOnly++;
    else if (r.B.passed) summary.bOnly++;
    else summary.neither++;
    console.log('Completed '+r.caseId);
  }
  const result = {schemaVersion:1,commit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,
    attempt:process.env.GITHUB_RUN_ATTEMPT,image,sdk:'1.0.5',startedAt,finishedAt:new Date().toISOString(),
    freezeSha256:hash(freezeBytes),lockSha256:hash(lockBytes),candidatesSha256:hash(packBytes),summary,rows};
  await mkdir('runs/repair-context-score',{recursive:true});
  await writeFile('runs/repair-context-score/score.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(summary));
}
await main();
