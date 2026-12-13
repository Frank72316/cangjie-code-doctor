// Rebuild test-sensitivity counts from public sandbox receipts. This module
// never executes the programs and never receives the encrypted controls.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pairedRepairStudy} from './paired-repair-study.mjs';
import {sha,folder,root,verifyPlan,operators,json} from './test-strength.mjs';
import {rounded} from './replication-statistics.mjs';

export function missEight(m) {
  assert.ok(Number.isInteger(m)&&m>=0&&m<=100);
  let p=1;
  for(let k=0;k<8;k++)p*=Math.max(0,100-m-k)/(100-k);
  return p;
}

const abnormal=new Set(['runtime_error','oom','timeout','output_limit']);
export function outcome(variant,ref,sizes) {
  assert.equal(typeof variant.compiled,'boolean');
  assert.match(variant.standaloneReportId,/^[a-f0-9]{32}$/);
  if(!variant.compiled){
    assert.equal(variant.tests.length,0);
    assert.ok(!variant.reportId);
    return {compiled:false,abnormal:false,missedByFirst:null,failedFirst:null,failedAny:null,different:null};
  }
  assert.match(variant.reportId,/^[a-f0-9]{32}$/);
  assert.equal(variant.tests.length,sizes.length);
  for(const [j,t] of variant.tests.entries()){
    const before=ref.tests[j];
    assert.equal(t.id,'check-'+(j+1));
    assert.ok(before.passed && t.id===before.id);
    assert.match(t.stdoutHmacSha256,/^[a-f0-9]{64}$/);
    if(abnormal.has(t.status)){assert.equal(t.different,null);continue;}
    assert.ok(t.status==='passed'||t.status==='failed');
    assert.equal(t.status==='passed',t.stdoutHmacSha256===before.stdoutHmacSha256);
    assert.equal(t.status==='passed',t.different===0);
    if(t.different!==null)assert.ok(Number.isInteger(t.different)&&t.different>=0&&t.different<=sizes[j]);
  }
  const tests=variant.tests;
  const failedFirst=tests[0].status!=='passed',failedAny=tests.some(t=>t.status!=='passed');
  return {compiled:true,abnormal:tests.some(t=>abnormal.has(t.status)),
    missedByFirst:!failedFirst&&failedAny,failedFirst,failedAny,
    different:tests.every(t=>t.different!==null)?tests.reduce((s,t)=>s+t.different,0):null};
}

export function summarizeVariants(items) {
  const all=items.filter(t=>t.compiled),normal=all.filter(t=>!t.abnormal);
  const mismatches=all.filter(t=>t.different>0);
  const count=(group,key)=>group.filter(t=>t[key]).length;
  const total=group=>({n:group.length,first:count(group,'failedFirst'),additional:count(group,'missedByFirst'),
    full:count(group,'failedAny'),survived:group.filter(t=>!t.failedAny).length});
  return {planned:items.length,compileFailed:items.length-all.length,runtimeAbnormal:all.length-normal.length,
    compiled:total(all),normalOnly:total(normal),
    additionalTasks:new Set(all.filter(t=>t.missedByFirst).map(t=>t.id)).size,
    differingVariants:mismatches.length,missEightMean:mismatches.length?
      rounded(mismatches.reduce((s,r)=>s+missEight(r.different),0)/mismatches.length):null};
}

export async function computeStrength(base=root) {
  const {planSha256,manifest:m}=await verifyPlan(base);
  const refs=await readFile(join(base,pairedRepairStudy('api-replication').folder,'references.json'));
  assert.equal(sha(refs),'c5df4603c554e4c490cd86b35bf5e38bc6a8996ba74ad17d3b5d16b17690c249');
  const byId=new Map(JSON.parse(refs).rows.map(t=>[t.caseId,t.reference]));
  const scoreBytes=await readFile(join(base,folder,'score.json'));
  assert.equal(planSha256,'ba9f5867316dfa72c1584112398cc1ba7a925557cac7c3d5578225b5feb6d501');
  assert.equal(sha(scoreBytes),'20f05d254bfb2fb957d8a078dc5a27c43b7d1b064c2d923ddaa8eb442b0db73d');
  const s=JSON.parse(scoreBytes);
  assert.equal(s.planSha256,planSha256);
  assert.equal(s.sdk,'1.0.5');
  assert.match(s.image,/^sha256:[a-f0-9]{64}$/);assert.match(s.runId,/^\d+$/);
  assert.match(s.commit,/^[a-f0-9]{40}$/);
  assert.ok(Date.parse(s.startedAt)<Date.parse(s.finishedAt));
  assert.deepEqual(s.rows.map(t=>t.id),m.included.map(t=>t.id));
  const rows=[],reports=new Set();
  for(const [i,row] of s.rows.entries()){
    const p=m.included[i],ref=byId.get(p.id);
    assert.equal(row.arm,p.arm);
    assert.deepEqual(Object.keys(row),['id','arm',...Object.keys(p.hashes)]);
    for(const [k,h] of Object.entries(p.hashes)){
      const program=row[k];
      assert.equal(program.codeSha256,h);
      const status=outcome(program,ref,m.batchSizes);
      for(const rid of [program.standaloneReportId,program.reportId].filter(Boolean)){
        assert.ok(!reports.has(rid),'duplicate report');reports.add(rid);
      }
      if(k==='control'){
        assert.ok(status.compiled&&!status.failedAny&&status.different===0);
      } else rows.push({id:p.id,arm:p.arm,operator:k,...status});
    }
  }
  const metrics=Object.fromEntries(operators.map(op=>[op,summarizeVariants(rows.filter(r=>r.operator===op))]));
  return {controls:m.included.length,excluded:m.excluded,metrics,total:summarizeVariants(rows),rows,
    evidence:{planSha256,commit:s.commit,scoreSha256:sha(scoreBytes),runId:s.runId,finishedAt:s.finishedAt}};
}

// Intentionally expose only counts and provenance to the web viewer.
export async function strengthView(base=root){
  const {controls,metrics,total,evidence}=await computeStrength(base);
  const bytes=await readFile(join(base,folder,'score.json'));
  assert.equal(sha(bytes),evidence.scoreSha256);
  const {rows}=JSON.parse(bytes);
  const stages=[8,38,68,100].map((pairs,i)=>{
    const counts=Object.fromEntries(operators.map(op=>[op,rows.filter(row=>
      row[op].compiled && row[op].tests.slice(0,i+1).some(t=>t.status!=='passed')).length]));
    return {pairs,counts,total:Object.values(counts).reduce((a,b)=>a+b,0)};
  });
  assert.equal(stages[0].total,total.compiled.first);
  assert.equal(stages.at(-1).total,total.compiled.full);
  return {controls,metrics,total,evidence,stages};
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const {rows,...stats}=await computeStrength();
  const dest=join(root,folder,'analysis.json');
  const report=json({...stats,rows});
  if(process.argv.includes('--write'))await writeFile(dest,report,{flag:'wx'});
  else assert.equal(await readFile(dest,'utf8'),report,'Sensitivity reanalysis mismatch');
  console.log(json(stats));
}
