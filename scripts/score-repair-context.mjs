import {createDecipheriv,createHash,createHmac} from 'node:crypto';
import {readFile,writeFile,mkdir,mkdtemp} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {verifyPublic,validateVerification} from './sandbox-verify.mjs';
import {candidate} from './pilot-common.mjs';
import {domainBatches,domainDriver} from './replication-domain.mjs';
import {pairedRepairStudy,checkSignatureDesign,studyFile} from './paired-repair-study.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const requireThat = (ok,detail) => { if (!ok) throw new Error(detail); };
function checkedDigest(bytes,expected,label) {
  requireThat(hash(bytes) === expected,label+' digest mismatch');
}

// The wrapper has no stored cases or expected values. Each test (one pair
// or one predefined batch) is fed to a new container. Compiling a candidate or its wrapper never runs it on the host.
function pairDriver(code) {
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
function exactFields(value,names) {
  return value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).length===names.length && names.every(name=>Object.hasOwn(value,name));
}
// Only reference source is replaceable. All original hidden inputs and expected
// outputs still come from the authenticated controls bound to the candidate lock.
export function validateReferenceAmendment(manifestBytes,sealed,key,bindings,originalControls) {
  const manifest=JSON.parse(manifestBytes);
  requireThat(exactFields(manifest,['originalControlsSha256','amendmentClearSha256','amendmentEncryptedSha256',
    'candidatesSha256','lockSha256','replacedIds']),'Unexpected reference amendment manifest schema');
  for (const name of ['originalControlsSha256','candidatesSha256','lockSha256']) {
    requireThat(manifest[name]===bindings[name],'Reference amendment binding mismatch: '+name);
  }
  checkedDigest(sealed,manifest.amendmentEncryptedSha256,'Sealed reference amendment');
  const content=parsePrivate(sealed,key,manifest.amendmentClearSha256);
  requireThat(exactFields(content,['referenceReplacements']) && Array.isArray(content.referenceReplacements),
    'Private amendment may only replace reference sources');
  const ids=manifest.replacedIds, originals=new Map(originalControls.map(c=>[c.id,c.reference]));
  requireThat(Array.isArray(ids) && ids.length>0 && new Set(ids).size===ids.length &&
    ids.every(id=>originals.has(id)) && ids.length===content.referenceReplacements.length,'Invalid reference amendment IDs');
  const replacements=new Map();
  for (const row of content.referenceReplacements) {
    requireThat(exactFields(row,['id','reference']) && ids.includes(row.id) && !replacements.has(row.id) &&
      typeof row.reference==='string' && row.reference.trim() && row.reference!==originals.get(row.id),
      'Amendment entries must contain only a known ID and a changed reference');
    replacements.set(row.id,row.reference);
  }
  return {replacements,sha256:hash(manifestBytes)};
}
async function optionalFile(file,name) {
  try { return await file(name); }
  catch (error) { if (error.code==='ENOENT') return null; throw error; }
}
export function verifyReferenceFailureSet(rows,replacements) {
  const failures=rows.filter(row=>!row.reference.passed).map(row=>row.caseId);
  requireThat(failures.length===replacements.size && failures.every(id=>replacements.has(id)),
    'Original reference failures differ from amendment IDs: '+(failures.join(', ') || '(none)'));
}
function reportReferenceFailure(caseId,label,reference) {
  if (reference.passed) return;
  const testStatuses={};
  for (const test of reference.tests) testStatuses[test.status]=(testStatuses[test.status]??0)+1;
  console.log('Reference check '+JSON.stringify({caseId,label,status:reference.status,compileStatus:reference.compileStatus,testStatuses}));
}
function pairTests(control) {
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
// Sorted tuples preserve both text and duplicate errors, independent of emission
// order. All coordinates and machine-specific paths are outside the comparison.
function errorSignatures(diagnostics) {
  return diagnostics.filter(d=>d.severity==='error').map(d=>JSON.stringify([d.code,d.message])).sort();
}
export function matchesFrozenErrors(actual,expected) {
  if (!expected?.length || !actual) return false;
  const observed=errorSignatures(actual);
  return observed.length===expected.length && observed.every((signature,i)=>signature===expected[i]);
}
async function main() {
  const {values,positionals}=parseArgs({allowPositionals:true,options:{study:{type:'string'},references:{type:'boolean'}}});
  const study=pairedRepairStudy(values.study);
  const {arms,standalone}=study;
  const preparatory=values.references===true;
  requireThat(!preparatory || study.replication,'Unsupported reference-only study');
  const driver=study.replication?domainDriver:pairDriver;
  const testsFor=study.replication?control=>domainBatches(control.checks):pairTests;
  const file = name => readFile(studyFile(study,name));
  const [image,...extra] = positionals;
  requireThat(process.platform === 'linux' && /^sha256:[a-f0-9]{64}$/.test(image) && !extra.length,
    'Use the Linux scoring workflow with the fixed locally built image ID.');
  const key = Buffer.from(process.env[study.secretName] ?? '','base64');
  delete process.env[study.secretName];
  requireThat(key.length === 32,'Missing or invalid scoring key');
  const [freezeBytes,lockBytes,tasksBytes,inputsBytes,protocolBytes,packBytes,sealed] = await Promise.all(
    ['freeze.json','lock.json','tasks.json','inputs.json','protocol.md','candidates.json','controls.enc.json'].map(name=>preparatory && ['lock.json','candidates.json'].includes(name)?null:file(name)));
  const freeze = JSON.parse(freezeBytes), lock = preparatory?null:JSON.parse(lockBytes), pack = preparatory?null:JSON.parse(packBytes);
  if (!preparatory) {
    checkedDigest(freezeBytes,lock.freezeSha256,'Locked freeze');
    checkedDigest(freezeBytes,pack.freezeSha256,'Candidate freeze');
    checkedDigest(packBytes,lock.candidatesSha256,'Candidate pack');
  }
  if (study.replication) {
    checkedDigest(await file('labels.json'),freeze.labelsSha256,'Reference entries');
    checkedDigest(await file('qualification.json'),freeze.qualificationSha256,'Qualification');
  }
  checkedDigest(tasksBytes,freeze.tasksSha256,'Tasks');
  checkedDigest(inputsBytes,freeze.inputsSha256,'Model inputs');
  checkedDigest(protocolBytes,freeze.protocolSha256,'Protocol');
  checkedDigest(sealed,freeze.encryptedSha256,'Sealed controls');
  const materials=await file('materials.json.gz');
  checkedDigest(materials,freeze.materialsSha256,'Material receipts');
  const originals=new Map();
  if (standalone) {
    for (const {caseId,record} of JSON.parse(gunzipSync(materials))) {
      const errors=errorSignatures(record.normalized.diagnostics);
      requireThat(errors.length && record.normalized.status==='compile_failed' && !originals.has(caseId),'Invalid frozen diagnosis');
      originals.set(caseId,{source:record.source.text,errors});
    }
    requireThat(originals.size===freeze.cases,'Incomplete frozen diagnoses');
  }
  const controls = parsePrivate(sealed,key,freeze.controlsSha256);
  let amendment=null;
  if (study.id==='type-api-repair') {
    const [manifest,encrypted]=await Promise.all(['controls-amendment.json','controls-amendment.enc.json'].map(name=>optionalFile(file,name)));
    requireThat(Boolean(manifest)===Boolean(encrypted),'Incomplete reference amendment');
    if (manifest) amendment=validateReferenceAmendment(manifest,encrypted,key,{
      originalControlsSha256:freeze.controlsSha256,candidatesSha256:hash(packBytes),lockSha256:hash(lockBytes)},controls);
  }
  const hmacKey = createHmac('sha256',key).update(study.hmacContext).digest();
  key.fill(0);
  const tasks = JSON.parse(tasksBytes);
  requireThat(Array.isArray(tasks) && tasks.length > 0 && tasks.every(t=>/^[a-z0-9_-]{1,80}$/.test(t.id) && typeof t.source === 'string'),'Invalid tasks');
  requireThat(new Set(tasks.map(t=>t.id)).size === tasks.length,'Duplicate task');
  requireThat(Array.isArray(controls) && controls.length === tasks.length,'Unexpected control count');
  const byId = new Map(controls.map(c=>[c.id,c]));
  const inputRows=JSON.parse(inputsBytes);
  checkSignatureDesign(study,freeze,tasks,inputRows);
  if(study.compressed) {
    const {verifyLineInputs}=await import('./signature-line.mjs');
    await verifyLineInputs(study,freeze,inputRows);
  }
  const inputs = new Map(inputRows.map(input=>[input.caseId,input]));
  const candidates = new Map();
  if (!preparatory) {
    requireThat(Array.isArray(pack.results) && pack.results.length === tasks.length*arms.length,'Incomplete candidate arms');
    requireThat(freeze.cases === tasks.length && freeze.calls === pack.results.length &&
      freeze.schedule.length === freeze.calls && inputs.size === tasks.length,'Schedule or prompt coverage mismatch');
    for (const [i,row] of pack.results.entries()) {
      const id = row.caseId+'/'+row.arm;
      requireThat(arms.includes(row.arm) && !candidates.has(id),'Duplicate or unknown arm');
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
      requireThat(byId.has(task.id) && arms.every(arm=>candidates.has(task.id+'/'+arm)),'Task coverage mismatch');
    }
  }
  requireThat(controls.every((c,i)=>c.id===tasks[i].id),'Control order differs from frozen tasks');
  const runnerTemp = process.env.RUNNER_TEMP;
  requireThat(runnerTemp,'Private runner workspace missing');
  const root = await mkdtemp(join(runnerTemp,'doctor-private-repair-'));
  const core = resolve('target/debug/doctor');
  async function execute(caseId,label,program,tests) {
    const request = {source:{name:'input.cj',text:program},tests};
    try { validateVerification(request); } catch {
      requireThat(arms.includes(label),'Reference or original exceeds verifier limits');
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
      const errors = report.compile.normalized?.diagnostics.filter(d=>d.severity==='error') || [];
      const matches = standalone ? matchesFrozenErrors(errors,originals.get(caseId).errors) :
        errors.length===1 && errors[0].code==='sema_undeclared_identifier';
      requireThat(report.status === 'compile_failed' && matches,'Original diagnosis did not reproduce for '+caseId);
    }
    requireThat(report.tests.length === tests.length,'Incomplete test list');
    return {status:report.status,compileStatus:report.compile.status,passed:report.status === 'passed',
      ...(standalone && arms.includes(label) && report.compile.status==='compile_failed' && !tests.length
        ? {errors:report.compile.normalized.diagnostics.filter(d=>d.severity==='error')
          .map(({code,message,hint,line,column})=>({code,message,hint,line,column}))} : {}),
      reportId:report.id,tests:report.tests.map((t,i) => {
        requireThat(t.id === tests[i].id,'Test identity mismatch');
        const stdoutHmacSha256 = t.process ? createHmac('sha256',hmacKey)
          .update(caseId+'\n'+t.id+'\n').update(Buffer.from(t.process.stdoutBase64,'base64')).digest('hex') : null;
        return {id:t.id,status:t.status,passed:t.status === 'not_run' ? null : t.status === 'passed',stdoutHmacSha256};
      })};
  }
  async function evaluate(caseId,label,code,tests) {
    if (!standalone) return execute(caseId,label,driver(code),tests);
    // Imports added by a stdin harness can accidentally repair an import error.
    // Require the actual submission to compile in the original naming context.
    const bare=await execute(caseId,label,code.trimEnd()+'\nmain() {}\n',[]);
    if (bare.compileStatus!=='compile_passed') {
      return {...bare,tests:noRun(bare.status,tests).tests};
    }
    const tested=await execute(caseId,label,driver(code),tests);
    requireThat(tested.compileStatus==='compile_passed','Verified source conflicted with the stdin harness for '+caseId+'/'+label);
    return {...tested,standaloneReportId:bare.reportId};
  }
  const rows = [], startedAt = new Date().toISOString();
  // Finish material validation on all cases before observing candidate results.
  for (const task of tasks) {
    const control = byId.get(task.id), tests = testsFor(control);
    const originalSource = standalone ? task.source.trimEnd()+'\nmain() {}\n' : driver(task.source);
    if (standalone) requireThat(originals.get(task.id)?.source===originalSource,'Original source does not match frozen program');
    const original = await execute(task.id,'original',originalSource,[]);
    const reference = await evaluate(task.id,'reference',control.reference,tests);
    if (standalone) reportReferenceFailure(task.id,'original-reference',reference);
    if (!amendment && !preparatory) requireThat(reference.passed,'Reference failed hidden checks for '+task.id);
    rows.push({caseId:task.id,original,reference});
  }
  if (preparatory) {
    requireThat(rows.every(r=>r.reference.passed),'Reference validation failed. No candidate was inspected.');
    const receipt={schemaVersion:1,mode:'reference-only',commit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,
      attempt:process.env.GITHUB_RUN_ATTEMPT,image,sdk:'1.0.5',startedAt,finishedAt:new Date().toISOString(),
      freezeSha256:hash(freezeBytes),rows};
    await mkdir(study.scoreFolder,{recursive:true});
    await writeFile(join(study.scoreFolder,'references.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
    console.log('Original and reference checks completed for '+rows.length+' tasks.');
    return;
  }
  if (amendment) {
    verifyReferenceFailureSet(rows,amendment.replacements);
    for (const row of rows) {
      if (!amendment.replacements.has(row.caseId)) continue;
      row.originalReference=row.reference;
      const tests=testsFor(byId.get(row.caseId));
      row.reference=await evaluate(row.caseId,'amended-reference',amendment.replacements.get(row.caseId),tests);
      reportReferenceFailure(row.caseId,'amended-reference',row.reference);
      requireThat(row.reference.passed,'Amended reference failed hidden checks for '+row.caseId);
    }
  }
  // Historical aOnly/bOnly name the first two arms, E/F for signature-line. Each named arm
  // also has its own total, and all contrasts can be recomputed from the rows.
  const summary = {cases:tasks.length,...Object.fromEntries(arms.map(a=>[a,0])),bothPassed:0,aOnly:0,bOnly:0,neither:0};
  for (const r of rows) {
    const tests = testsFor(byId.get(r.caseId));
    for (const arm of arms) {
      const answer = candidates.get(r.caseId+'/'+arm);
      r[arm] = answer.status === 'generated' ? await evaluate(r.caseId,arm,answer.code,tests) : noRun(answer.status,tests);
      if (r[arm].passed) summary[arm]++;
    }
    const [x,y]=arms;
    if (r[x].passed && r[y].passed) summary.bothPassed++;
    else if (r[x].passed) summary.aOnly++;
    else if (r[y].passed) summary.bOnly++;
    else summary.neither++;
    console.log('Completed '+r.caseId);
  }
  const result = {schemaVersion:1,commit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,
    attempt:process.env.GITHUB_RUN_ATTEMPT,image,sdk:'1.0.5',startedAt,finishedAt:new Date().toISOString(),
    freezeSha256:hash(freezeBytes),lockSha256:hash(lockBytes),candidatesSha256:hash(packBytes),
    ...(amendment ? {amendmentSha256:amendment.sha256} : {}),summary,rows};
  await mkdir(study.scoreFolder,{recursive:true});
  await writeFile(join(study.scoreFolder,'score.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(summary));
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) await main();
