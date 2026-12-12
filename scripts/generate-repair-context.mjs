import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {loadAIConfig} from './ai-service.mjs';
import {SYSTEM,SETTINGS,sha,candidate} from './pilot-common.mjs';
import {pairedRepairStudy,checkSignatureDesign,studyFile} from './paired-repair-study.mjs';

const unit = 1_000_000; // micro-CNY: peak uncached input 2, output 8 per token
const developmentReserve = unit;
const now = () => new Date().toISOString();
const json = value => JSON.stringify(value,null,2)+'\n';
async function optionalFile(file) {
  try {return await readFile(file,'utf8');}
  catch(e){if(e.code!=='ENOENT') throw e; return null;}
}

export async function prepare(folder,study=pairedRepairStudy()) {
  const [rawFreeze,rawTasks,rawInputs] = await Promise.all(['freeze','tasks','inputs'].map(name=>readFile(studyFile(study,name+'.json',folder),'utf8')));
  const freeze = JSON.parse(rawFreeze), tasks = JSON.parse(rawTasks), inputs = JSON.parse(rawInputs);
  assert.equal(sha(rawTasks),freeze.tasksSha256,'Frozen tasks changed');
  assert.equal(sha(rawInputs),freeze.inputsSha256,'Frozen prompts changed');
  assert.deepEqual(freeze.settings,SETTINGS);
  assert.equal(freeze.systemPrompt,SYSTEM);
  assert.equal(tasks.length,inputs.length);
  if (study.standalone) assert.equal(tasks.length,study.replication?48:12);
  else assert.ok(tasks.length>=8 && tasks.length<=12);
  if (study.replication) {
    for(const name of ['protocol.md','labels.json','materials.json.gz','controls.enc.json','qualification.json']){
      const field={'protocol.md':'protocol','labels.json':'labels','materials.json.gz':'materials','controls.enc.json':'encrypted','qualification.json':'qualification'}[name];
      const data=await readFile(studyFile(study,name,folder));
      assert.equal(createHash('sha256').update(data).digest('hex'),freeze[field+'Sha256'],name);
    }
  }
  checkSignatureDesign(study,freeze,tasks,inputs);
  if (study.compressed) {
    const {verifyLineInputs}=await import('./signature-line.mjs');
    await verifyLineInputs(study,freeze,inputs);
  }
  assert.equal(new Set(tasks.map(t=>t.id)).size,tasks.length);
  const jobs = [];
  for (const [i,task] of tasks.entries()) {
    assert.match(task.id,/^[a-z][a-z0-9_-]{0,63}$/);
    const input = inputs.find(r=>r.caseId===task.id);
    assert.ok(input,'Missing prompt pair: '+task.id);
    for (const arm of study.orderAt(i)) {
      assert.ok(typeof input[arm]==='string' && input[arm].trim().length);
      const body = {...SETTINGS,messages:[{role:'system',content:SYSTEM},{role:'user',content:input[arm]}]};
      const reserve = (Buffer.byteLength(JSON.stringify(body))+1024)*2 + SETTINGS.max_tokens*8;
      jobs.push({caseId:task.id,arm,body,requestSha256:sha(body),reserve});
    }
  }
  const maximum = jobs.reduce((sum,j)=>sum+j.reserve,0);
  const cap=study.capMicros;
  assert.equal(freeze.capCNY,cap/unit);
  assert.deepEqual(jobs.map(({caseId,arm})=>({caseId,arm})),freeze.schedule);
  assert.ok(maximum<=cap && study.priorMicros+developmentReserve+maximum<=20*unit,'Full run exceeds budget');
  return {jobs,maximum,cap,prior:study.priorMicros,freezeSha256:sha(rawFreeze)};
}

async function request(job,key,fetcher) {
  const row = {caseId:job.caseId,arm:job.arm,requestSha256:job.requestSha256,startedAt:now(),
    reservationCNY:job.reserve/unit,costCNY:job.reserve/unit,status:'service_failed',code:null};
  try {
    const response = await fetcher('https://api.deepseek.com/chat/completions',{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify(job.body),signal:AbortSignal.timeout(90000)});
    row.httpStatus = response.status;
    if (!response.ok) {
      row.failure = 'HTTP '+response.status+'; reservation retained';
      row.stopBatch = true;
      return row;
    }
    const answer = await response.json();
    if (JSON.stringify(answer).includes(key)) throw Error('UNSAFE_RESPONSE');
    Object.assign(row,{model:answer.model,responseId:answer.id,usage:answer.usage,
      answer:answer.choices?.[0]?.message?.content,finishReason:answer.choices?.[0]?.finish_reason});
    const p=answer.usage?.prompt_tokens, c=answer.usage?.completion_tokens;
    if (!Number.isSafeInteger(p)||!Number.isSafeInteger(c)||p<0||c<0) {
      row.failure='Missing valid usage; reservation retained';row.stopBatch=true;return row;
    }
    const cost = p*2+c*8;
    row.costCNY = cost/unit;
    if (cost>job.reserve || answer.model!==SETTINGS.model) {
      row.failure='Model identity or usage differs from preflight bounds';row.stopBatch=true;return row;
    }
    row.status='invalid';
    if (row.finishReason==='stop' && typeof row.answer==='string') {
      try {row.code=candidate(row.answer);row.codeSha256=sha(row.code);row.status='generated';}
      catch {row.failure='Malformed single-code JSON or invalid source bounds';}
    } else row.failure='Incomplete or missing answer';
  } catch {
    // Log only our own text: arbitrary exceptions and server messages may contain secrets.
    row.failure='Transport, response parsing or secret-echo check failed; reservation retained';
    row.stopBatch=true;
  } finally {row.finishedAt=now();}
  return row;
}

function ownerIsAlive(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid>0);
  try {process.kill(pid,0);return true;}
  catch(e){if(e.code==='ESRCH')return false;throw e;}
}

export async function generate(plan,{folder,ledger,key,fetcher=fetch}) {
  const {cap}=plan;
  await mkdir(ledger,{recursive:true});
  const final = join(folder,'candidates.json');
  const existing = await optionalFile(final);
  if (existing!==null) {
    const pack = JSON.parse(existing);
    assert.equal(pack.freezeSha256,plan.freezeSha256);
    assert.equal(pack.results.length,plan.jobs.length);
    pack.results.forEach((r,i)=>{
      const job=plan.jobs[i];
      assert.equal(r.caseId,job.caseId);assert.equal(r.arm,job.arm);
      assert.equal(r.requestSha256,job.requestSha256);
    });
    return pack;
  }
  let charged = 0, halted = false;
  const results=[];
  for (const job of plan.jobs) {
    const base = join(ledger,job.caseId+'-'+job.arm);
    const completed = await optionalFile(base+'.json');
    let row;
    if (completed!==null) {
      const stored=JSON.parse(completed);
      assert.equal(stored.freezeSha256,plan.freezeSha256,'Ledger belongs to another freeze');
      row=stored.row;
    } else {
      const marker = await optionalFile(base+'.reserved.json');
      const identity = {freezeSha256:plan.freezeSha256,requestSha256:job.requestSha256};
      if (marker!==null) {
        const priorCall=JSON.parse(marker);
        assert.equal(priorCall.freezeSha256,plan.freezeSha256);assert.equal(priorCall.requestSha256,job.requestSha256);
        if (ownerIsAlive(priorCall.pid)) throw Error('Another generator owns this request');
        row={caseId:job.caseId,arm:job.arm,requestSha256:job.requestSha256,startedAt:priorCall.startedAt,finishedAt:now(),
          status:'service_failed',code:null,reservationCNY:job.reserve/unit,costCNY:job.reserve/unit,
          failure:'Interrupted request; response unknown and original reservation retained'};
      } else if (halted || charged+job.reserve>cap) {
        row={caseId:job.caseId,arm:job.arm,requestSha256:job.requestSha256,status:'budget_stopped',code:null,
          costCNY:0,reservationCNY:0,failure:halted?'Not requested after service or metering failure':'Not requested: budget cap'};
      } else {
        // The exclusive marker is flushed before a call, never removed or reused.
        await writeFile(base+'.reserved.json',json({...identity,pid:process.pid,startedAt:now(),reservationCNY:job.reserve/unit}),{flag:'wx',flush:true});
        row=await request(job,key,fetcher);
      }
      const temp=base+'.'+process.pid+'.pending';
      await writeFile(temp,json({freezeSha256:plan.freezeSha256,row}),{flush:true});
      await rename(temp,base+'.json');
    }
    assert.equal(row.caseId,job.caseId);assert.equal(row.arm,job.arm);
    assert.equal(row.requestSha256,job.requestSha256);
    charged+=Math.round(row.costCNY*unit);
    results.push(row);
    halted ||= Boolean(row.stopBatch);
    console.log(job.caseId,job.arm,row.status,charged/unit);
  }
  // Derive the finish time from the last attempted call so recovering a lost
  // publication from the same ledger reproduces its exact candidate lock.
  const finishedAt=results.findLast(r=>r.finishedAt)?.finishedAt;
  assert.ok(finishedAt,'Missing timestamp on all model receipts');
  const pack={freezeSha256:plan.freezeSha256,model:SETTINGS.model,maximumReservedCNY:plan.maximum/unit,
    priorEstimatedCNY:plan.prior/unit,capCNY:cap/unit,estimatedOrReservedCNY:charged/unit,
    cumulativeEstimatedOrReservedCNY:(plan.prior+charged)/unit,finishedAt,results};
  // If publication was interrupted, reconstruct from per-request receipts.
  const pending=join(folder,'.candidates-'+process.pid+'.pending');
  await writeFile(pending,json(pack),{flush:true});await rename(pending,final);
  return pack;
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const {values} = parseArgs({options:{live:{type:'boolean'},study:{type:'string'}}});
  const study=pairedRepairStudy(values.study);
  const plan=await prepare(study.folder,study);
  console.log(JSON.stringify({jobs:plan.jobs.length,freezeSha256:plan.freezeSha256,maxReservationCNY:plan.maximum/unit}));
  if (values.live) {
    if (study.replication) {
      const {auditReferences}=await import('./audit-replication-references.mjs');
      assert.equal((await auditReferences()).freezeSha256,study.parentFreeze??plan.freezeSha256,'Complete reference audit before generation');
    }
    const {key,ready}=await loadAIConfig(process.cwd());
    assert.ok(ready,'Local DeepSeek configuration unavailable');
    const result=await generate(plan,{folder:study.folder,ledger:study.ledger,key});
    console.log(JSON.stringify({valid:result.results.filter(r=>r.status==='generated').length,estimatedOrReservedCNY:result.estimatedOrReservedCNY}));
  }
}
