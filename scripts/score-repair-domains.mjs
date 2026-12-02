// Supplemental, after candidate lock. Every Cangjie function (including the
// reference) is compiled and executed only by the existing Linux sandbox.
import {createDecipheriv,createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {verifyPublic,validateVerification} from './sandbox-verify.mjs';
import {domains} from './repair-context-domains.mjs';

const directory = 'docs/experiments/2026-12-02-repair-context';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (condition,message) => { if (!condition) throw Error(message); };
const coordinates = (domain,index) => {
  const width = domain.b[1]-domain.b[0]+1;
  return [domain.a[0]+Math.floor(index/width),domain.b[0]+index%width];
};
const size = d => (d.a[1]-d.a[0]+1)*(d.b[1]-d.b[0]+1);
const chunkSize = 1024;
function driver(code,domain) {
  const width = domain.b[1]-domain.b[0]+1;
  return 'import std.convert.*\nimport std.env.*\n'+code+'\n\nmain() {\n'
    +'    let first = Int64.parse(getStdIn().readln().getOrThrow())\n'
    +'    let count = Int64.parse(getStdIn().readln().getOrThrow())\n'
    +'    for (index in first..(first + count)) {\n'
    +'        let a: Int64 = '+domain.a[0]+' + index / '+width+'\n'
    +'        let b: Int64 = '+domain.b[0]+' + index % '+width+'\n'
    +'        let value: Int64 = solve(a,b)\n'
    +'        println("\x24{index}:\x24{value}")\n    }\n}\n';
}
function chunks(domain) {
  const result = [], total = size(domain);
  for (let start=0; start<total; start+=chunkSize) {
    const count = Math.min(chunkSize,total-start), lines = [];
    for (let i=start; i<start+count; i++) {
      const expected = domain.expected(...coordinates(domain,i));
      check(Number.isSafeInteger(expected),'Oracle must return exact integers');
      lines.push(i+':'+expected);
    }
    const expectedStdout = lines.join('\n')+'\n';
    check(Buffer.byteLength(expectedStdout)<=16384,'Domain block exceeds verifier bounds');
    result.push({id:'from-'+start,start,count,stdin:start+'\n'+count+'\n',expectedStdout});
  }
  return result;
}
function noRun(status,total) {
  return {status,total,compileStatus:'not_run',covered:0,matched:0,firstMismatch:null,blocks:[]};
}
function recordOutput(result,domain,block,test) {
  const receipt = {start:block.start,count:block.count,status:test.status,covered:0,matched:0,
    expectedSha256:sha(block.expectedStdout),actualSha256:test.process?.stdoutSha256 ?? null};
  result.blocks.push(receipt);
  if (!['passed','failed'].includes(test.status)) return;
  const raw = Buffer.from(test.process.stdoutBase64,'base64');
  check(sha(raw)===receipt.actualSha256,'Output digest mismatch');
  // Extra, missing, reordered or truncated lines cannot be aligned safely to
  // individual inputs. Never convert an unobserved output into a zero.
  const lines = raw.toString('utf8').split('\n');
  if (lines.pop() !== '' || lines.length !== block.count ||
      !lines.every((line,j)=>line.startsWith((block.start+j)+':'))) {
    receipt.status='unaligned_output';
    return;
  }
  for (const [j,line] of lines.entries()) {
    const index = block.start+j, [a,b] = coordinates(domain,index), expected = domain.expected(a,b);
    if (line === index+':'+expected) receipt.matched++;
    else if (!result.firstMismatch) {
      const actual = line.slice(line.indexOf(':')+1);
      result.firstMismatch = {index,a,b,expected,actual:/^-?[0-9]{1,20}$/.test(actual)?actual:null};
    }
  }
  receipt.covered = block.count;
  check((receipt.matched === block.count) === (test.status === 'passed'),'Host and native byte checks disagree');
  result.matched += receipt.matched;
  result.covered += receipt.covered;
}

async function main() {
  const [image,...extra] = process.argv.slice(2);
  check(process.platform==='linux' && /^sha256:[0-9a-f]{64}$/.test(image) && !extra.length && process.env.RUNNER_TEMP,'Use the isolated Linux workflow');
  const key = Buffer.from(process.env.DOCTOR_REPAIR_CONTEXT_KEY ?? '','base64');
  delete process.env.DOCTOR_REPAIR_CONTEXT_KEY;
  check(key.length===32,'Missing reference key');
  const file = f => readFile(join(directory,f));
  const [freezeData,lockData,packData,taskData,envelopeData,protocol,oracle] = await Promise.all([
    file('freeze.json'),file('lock.json'),file('candidates.json'),file('tasks.json'),file('controls.enc.json'),
    file('domain-protocol.md'),readFile(new URL('./repair-context-domains.mjs',import.meta.url))]);
  const freeze=JSON.parse(freezeData), lock=JSON.parse(lockData), pack=JSON.parse(packData), tasks=JSON.parse(taskData);
  check(sha(freezeData)===lock.freezeSha256 && pack.freezeSha256===lock.freezeSha256 &&
    sha(packData)===lock.candidatesSha256 && sha(taskData)===freeze.tasksSha256 &&
    sha(envelopeData)===freeze.encryptedSha256,'Original lock does not match scoring materials');
  let controls;
  try {
    const sealed = JSON.parse(envelopeData);
    const decrypt = createDecipheriv('aes-256-gcm',key,Buffer.from(sealed.iv,'base64'));
    decrypt.setAuthTag(Buffer.from(sealed.tag,'base64'));
    const clear = Buffer.concat([decrypt.update(Buffer.from(sealed.ciphertext,'base64')),decrypt.final()]);
    check(sha(clear)===freeze.controlsSha256,'Bad controls digest');
    controls=JSON.parse(clear);
  } catch {throw Error('Frozen reference decryption or digest check failed');}
  key.fill(0);
  check(Object.keys(domains).length===tasks.length && tasks.length===freeze.cases &&
    new Set(tasks.map(t=>t.id)).size===tasks.length && controls.length===tasks.length &&
    pack.results.length===freeze.calls && pack.results.length===2*tasks.length,'Incomplete study');
  const candidates = new Map();
  for (const [i,c] of pack.results.entries()) {
    const tag=c.caseId+'/'+c.arm, job=freeze.schedule[i];
    check(job.caseId===c.caseId && job.arm===c.arm && !candidates.has(tag),'Unmatched candidate');
    if (c.status==='generated') check(sha(c.code)===c.codeSha256,'Invalid candidate source');
    candidates.set(tag,c);
  }
  const root = await mkdtemp(join(process.env.RUNNER_TEMP,'domain-verification-'));
  const core = resolve('target/debug/doctor');
  async function run(caseId,domain,code) {
    const result = noRun('pending',size(domain)), source = {name:'input.cj',text:driver(code,domain)};
    const blocks = chunks(domain);
    for (let i=0; i<blocks.length; i+=8) {
      const batch = blocks.slice(i,i+8);
      const tests = batch.map(({id,stdin,expectedStdout})=>({id,stdin,expectedStdout}));
      try {validateVerification({source,tests});} catch {return noRun('harness_limit',result.total);}
      const report = await verifyPublic({source,tests},{root,image,core});
      check(report.image===image && report.sdkVersion==='1.0.5' && report.source.sha256===sha(source.text) &&
        report.containers.length>0 && report.containers.every(c=>c.cleanup?.removed) &&
        ['compile_failed','passed','test_failed'].includes(report.status),'Infrastructure failure: '+caseId);
      result.compileStatus = report.compile.status;
      if (result.compileStatus==='compile_failed') {
        check(i===0,'Compilation changed across identical batches');
        result.status='compile_failed';return result;
      }
      check(result.compileStatus==='compile_passed' && report.tests.length===batch.length,'Incomplete sandbox verdict');
      for (const [j,test] of report.tests.entries()) {
        check(test.id===batch[j].id && ['passed','failed','runtime_error','timeout','oom','output_limit'].includes(test.status),'Incomplete sandbox test');
        recordOutput(result,domain,batch[j],test);
        result.blocks.at(-1).reportId=report.id;
      }
    }
    result.status = result.covered!==result.total ? 'incomplete' : result.matched===result.total ? 'passed' : 'failed';
    return result;
  }
  const rows = [], startedAt = new Date().toISOString();
  for (const {id} of tasks) {
    const d=domains[id], control=controls.find(c=>c.id===id);
    check(d && control && d.a.concat(d.b).every(Number.isSafeInteger) && size(d)>0,'Missing domain or reference');
    const agrees=control.checks.every(c=>c.a>=d.a[0] && c.a<=d.a[1] && c.b>=d.b[0] && c.b<=d.b[1] &&
      d.expected(c.a,c.b)===c.expected);
    rows.push({caseId:id,reference:agrees ? await run(id,d,control.reference) : noRun('oracle_disagrees_with_frozen_checks',size(d))});
  }
  for (const row of rows) {
    for (const arm of ['A','B']) {
      const candidate=candidates.get(row.caseId+'/'+arm), domain=domains[row.caseId];
      check(candidate,'Missing candidate');
      if (row.reference.status!=='passed') row[arm]=noRun('material_error',size(domain));
      else if (candidate.status!=='generated') row[arm]=noRun(candidate.status,size(domain));
      else row[arm]=await run(row.caseId,domain,candidate.code);
    }
    console.log('Finished '+row.caseId);
  }
  const result = {schemaVersion:1,commit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,
    attempt:process.env.GITHUB_RUN_ATTEMPT,startedAt,finishedAt:new Date().toISOString(),image,sdk:'1.0.5',
    lockSha256:sha(lockData),freezeSha256:sha(freezeData),candidatesSha256:sha(packData),oracleSha256:sha(oracle),
    domainProtocolSha256:sha(protocol),chunkSize,rows};
  await mkdir('runs/repair-domain-score',{recursive:true});
  await writeFile('runs/repair-domain-score/domains.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
}
await main();
