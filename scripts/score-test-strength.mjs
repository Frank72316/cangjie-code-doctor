// This entry point is restricted to the same isolated Linux runner as the
// original scoring job. Never log test payloads, outputs or decrypted material.
import {createDecipheriv,createHmac} from 'node:crypto';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pairedRepairStudy} from './paired-repair-study.mjs';
import {domainBatches,domainDriver} from './replication-domain.mjs';
import {verifyPublic,validateVerification} from './sandbox-verify.mjs';
import {verifyPlan,sha,json} from './test-strength.mjs';

const mainStudy=pairedRepairStudy('api-replication');
const check=(ok,name)=>{if(!ok)throw Error('Test sensitivity audit stopped: '+name);};
const read=name=>readFile(join(mainStudy.folder,name));
const mac=(key,id,batch,bytes)=>createHmac('sha256',key).update(id+'\n'+batch+'\n').update(bytes).digest('hex');

export function differingLines(expected,actual) {
  if(!/^(?:-?\d+\n)+$/.test(actual))return null;
  const values=actual.trimEnd().split('\n'),truth=expected.trimEnd().split('\n');
  if(values.length!==truth.length)return null;
  return values.filter((v,i)=>v!==truth[i]).length;
}

async function openControls(key,manifest) {
  const [sealed,freeze,refs]=await Promise.all(['controls.enc.json','freeze.json','references.json'].map(read));
  const f=JSON.parse(freeze);
  check(sha(freeze)===manifest.parentFreezeSha256 && sha(sealed)===f.encryptedSha256,'parent digest');
  check(sha(refs)==='c5df4603c554e4c490cd86b35bf5e38bc6a8996ba74ad17d3b5d16b17690c249','reference evidence');
  const proof=createHmac('sha256',key).update(mainStudy.hmacContext).digest();
  let data;
  try {
    const {iv,tag,ciphertext}=JSON.parse(sealed);
    const aes=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64'));
    aes.setAuthTag(Buffer.from(tag,'base64'));
    const clear=Buffer.concat([aes.update(Buffer.from(ciphertext,'base64')),aes.final()]);
    try{
      check(sha(clear)===f.controlsSha256,'private digest');
      data=JSON.parse(clear);
    }finally{clear.fill(0);}
  } catch {throw Error('Sealed controls unavailable');}
  finally {key.fill(0);}
  const expected=new Map();
  const prev=JSON.parse(refs).rows;
  check(data.length===48,'reference count');
  for(const [i,t] of data.entries()){
    const batches=domainBatches(t.checks);
    check(t.id===prev[i].caseId,'case order');
    for(const [j,b] of batches.entries()){
      const old=prev[i].reference.tests[j];
      check(b.id===old.id && old.passed && mac(proof,t.id,b.id,b.expectedStdout)===old.stdoutHmacSha256,'prior reference');
    }
    expected.set(t.id,batches);
  }
  return {proof,expected};
}

async function main() {
  const start=new Date().toISOString();
  const [image,...extra]=process.argv.slice(2);
  check(process.platform==='linux' && process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_TEMP &&
    /^sha256:[a-f0-9]{64}$/.test(image) && !extra.length,'use Linux workflow with a pinned SDK image');
  const key=Buffer.from(process.env[mainStudy.secretName]??'','base64');
  delete process.env[mainStudy.secretName];
  check(key.length===32,'missing validation key');
  const {manifest,programs,planSha256}=await verifyPlan();
  const {proof,expected}=await openControls(key,manifest);
  const root=await mkdtemp(join(process.env.RUNNER_TEMP,'test-strength-'));
  const core=resolve('target/debug/doctor');
  async function execute(id,code,tests) {
    const request={source:{name:'input.cj',text:code},tests};
    let report;
    try {
      validateVerification(request);
      report=await verifyPublic(request,{root,core,image});
    } catch {throw Error('Verification unavailable at '+id);}
    check(['compile_failed','passed','test_failed','not_run'].includes(report.status) && report.image===image &&
      report.sdkVersion==='1.0.5' && report.containers.length>0 && report.containers.every(c=>c.cleanup?.removed)
      && report.source.sha256===sha(code) && report.tests.length===tests.length,'incomplete sandbox result '+id);
    return report;
  }
  async function evaluate(id,code) {
    const bare=await execute(id,code.trimEnd()+'\nmain() {}\n',[]);
    const info={codeSha256:sha(code),standaloneReportId:bare.id,compiled:bare.compile.status==='compile_passed'};
    if(!info.compiled){
      check(bare.compile.status==='compile_failed','compiler interrupted');
      return {...info,tests:[]};
    }
    const tests=expected.get(id);
    const result=await execute(id,domainDriver(code),tests);
    check(result.compile.status==='compile_passed','driver mismatch '+id);
    return {...info,reportId:result.id,tests:result.tests.map((t,i)=>{
      const test=tests[i];
      check(t.id===test.id && t.process && ['failed','passed','runtime_error','output_limit','oom','timeout'].includes(t.status),'batch '+id);
      const out=Buffer.from(t.process.stdoutBase64,'base64');
      const normal=['failed','passed'].includes(t.status);
      const different=normal?differingLines(test.expectedStdout,out.toString('utf8')):null;
      if(normal)check((t.status==='passed')===out.equals(Buffer.from(test.expectedStdout)),'verdict '+id);
      return {id:t.id,status:t.status,stdoutHmacSha256:mac(proof,id,t.id,out),different};
    })};
  }
  const rows=[];
  try {
    for(const {id,arm,codes} of programs) {
      const control=await evaluate(id,codes.control);
      check(control.compiled && control.tests.length===4 && control.tests.every(t=>t.status==='passed' && t.different===0),
        'unaltered control failed '+id);
      rows.push({id,arm,control});
    }
    console.log('All '+rows.length+' unmodified controls passed.');
    for(const [i,{id,codes}] of programs.entries()){
      for(const op of manifest.operators)if(codes[op])rows[i][op]=await evaluate(id,codes[op]);
      console.log('Verified all scheduled edits of '+id);
    }
  } finally {proof.fill(0);}
  const score={schemaVersion:1,sdk:manifest.sdk,image,startedAt:start,finishedAt:new Date().toISOString(),
    commit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,planSha256,rows};
  const path='runs/api-mutation-score';
  await mkdir(path,{recursive:true});
  await writeFile(join(path,'score.json'),json(score),{flag:'wx'});
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
