// Synthetic persistence/format checks. Never execute the mock source.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeServer} from '../scripts/preview.mjs';
import {RevisionStore} from '../scripts/revision-store.mjs';
import {LocalCheckService} from '../scripts/local-check-service.mjs';
import {readEvidenceReview,reviewOutcome,reviewHTML} from '../web/evidence-review.mjs';
import {sha256} from '../web/report.mjs';
import {validateCheckTrail,describeSteps} from '../web/check-trail.mjs';
import {validateLocalCheck,outputText} from '../web/local-check.mjs';
const base=JSON.parse(await readFile(new URL('fixtures/type_mismatch.json',import.meta.url),'utf8'));
const asBytes=text=>Buffer.from(text).toString('base64');
const ok={exitCode:0,reason:'',signal:null,stdout:'',stderr:''};
const ref=r=>({checkId:r.checkId,sha256:r.sha256,retrievalId:null});
const seal=async data=>{
  const {sha256:old,...payload}=data;
  return {...payload,sha256:await sha256(JSON.stringify(payload))};
};
async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'doctor-check-trail-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new RevisionStore(root);
  const bridge={token:'test-only',compiler:'cjc-test',busy:false,health:{available:true,compilerVersion:base.compiler.version}};
  const save=async(text,record=base)=>store.save({confirmed:true,baseRecord:record,source:{name:base.source.name,text}});
  const comment='// </pre><script>bad()</script>\n';
  const r1=await save(base.source.text.replace('"three"','4')+comment);
  const r2=await save(base.source.text.replace('"three"','3'));
  const counters={runs:0};
  const service=new LocalCheckService({root,bridge,revisionStore:store,platform:'win32',runner:async(exe,args,opt)=>{
    counters.runs++;
    if(exe==='cjc-test'){
      await writeFile(join(opt.cwd,'program.exe'),'mock only');
      return ok;
    }
    const source=await readFile(join(opt.cwd,'input.cj'),'utf8');
    return {...ok,stdout:asBytes(source===r1.source.text?'4\r\n':'3\r\n'),stderr:asBytes('</pre><img src="bad">')};
  }});
  service.examples=[{sourceSha256:base.source.sha256,test:{stdin:'',expectedStdout:'3\n'}}];
  const run=(r,previous,test=null)=>service.check({revisionId:r.revisionId,confirmed:true,test,...(previous?{previous}:{})});
  const a=await run(r1), b=await run(r2,ref(a));
  const c=await run(r2,ref(b),{stdin:'a\tb',expectedStdout:'3\n\n'});
  return {root,store,bridge,service,save,run,r1,r2,counters,a,b,c};
}
test('linked replay includes only the selected branch, highlights test edits and escapes code in static HTML',async t=>{
  const {service,run,r2,counters,a,b,c}=await fixture(t);
  const fork=await run(r2,ref(a));
  const before=counters.runs;
  assert.deepEqual((await service.trail(fork.checkId)).steps.map(s=>s.check.checkId),[a.checkId,fork.checkId]);
  const trail=await service.trail(c.checkId);
  const steps=describeSteps(trail.steps);
  assert.deepEqual(steps.map(x=>x.check.checkId),[a.checkId,b.checkId,c.checkId]);
  assert.deepEqual(steps.map(x=>x.check.status),['output_mismatch','passed','output_mismatch']);
  assert.deepEqual(steps[2].changes.notes,['源码未改动','输入已改变','期望输出已改变']);
  assert.match(steps[1].changes.lines.join('\n'),/− +2 .* = 4\n\+ +2 .* = 3/);
  assert.equal(steps[1].output,'3\r\n');
  const entry=(await readEvidenceReview(JSON.stringify(trail))).entries[0];
  const html=reviewHTML(entry);
  assert.match(reviewOutcome(entry).label,/自定义期望/);
  assert.match(html,/Content-Security-Policy/);
  assert.match(html,/&lt;script&gt;bad/);
  assert.doesNotMatch(html,/<script|<img|<iframe|<form/i);
  assert.match(html,/连续 3 次验证/);
  assert.match(html,/期望输出已改变/);
  assert.match(html,/本次没有执行程序/);
  const single=(await readEvidenceReview(JSON.stringify(c))).entries[0];
  assert.equal(single.steps.length,1);
  assert.equal(outputText(single.check.run.stdout),'3\r\n');
  assert.match(reviewHTML(single),/这是单次记录/);
  assert.equal(counters.runs,before);
});
test('a wrong root, changed prior check and malformed or mismatched citation cannot start a new run',async t=>{
  const {service,run,save,r2,counters,a}=await fixture(t);
  const other=await save(r2.source.text,{...base,capturedAt:'2026-01-01T00:00:00.000Z'});
  const before=counters.runs;
  await assert.rejects(run(other,ref(a)),/不一致/);
  for (const change of [{checkId:'../x'},{sha256:'f'.repeat(64)},{retrievalId:'a'.repeat(32)},
    {checkId:'f'.repeat(32)},{retrievalId:12},{extra:'x'}])
    await assert.rejects(run(r2,{...ref(a),...change}));
  assert.equal(service.bridge.busy,false);
  assert.equal(counters.runs,before);
});
test('skipped, reordered, duplicate, contradictory and modified steps never pass as an intact process',async t=>{
  const {service,c,root,a}=await fixture(t);
  const original=await service.trail(c.checkId);
  for(const edit of [xs=>xs.shift(),xs=>xs.splice(1,1),xs=>xs.reverse(),
    xs=>xs.push(xs[1]),xs=>xs[0].check.status='passed',
    xs=>xs[0].documentEvidence={},xs=>xs[1].check.previous.sha256='f'.repeat(64)]){
    const data=structuredClone(original);edit(data.steps);
    await assert.rejects(validateCheckTrail(await seal(data)));
  }
  await assert.rejects(validateCheckTrail({...original,sha256:'f'.repeat(64)}),/摘要/);
  const data=structuredClone(original);
  data.steps[1].check.previous.sha256='f'.repeat(64);
  data.steps[1].check=await seal(data.steps[1].check);
  await assert.rejects(validateCheckTrail(await seal(data)),/不连续/);
  await writeFile(join(root,'runs','local-checks',a.checkId,'request.json'),'{}');
  await assert.rejects(service.trail(c.checkId),/损坏/);
  assert.deepEqual(await service.get(c.checkId),c);
});
test('HTTP export requires the local token and serves only an exact stored chain without a compiler',async t=>{
  const {service,store,bridge,c,counters}=await fixture(t);
  bridge.health.available=false;
  const before=counters.runs;
  const server=makeServer({bridge,localCheckService:service,revisionStore:store});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(()=>new Promise(done=>server.close(done)));
  const url='http://127.0.0.1:'+server.address().port+'/api/local-checks/'+c.checkId+'/trail';
  const headers={'X-Doctor-Token':bridge.token};
  assert.equal((await fetch(url)).status,403);
  assert.equal((await fetch(url+'?file=x',{headers})).status,404);
  const response=await fetch(url,{headers});
  assert.equal(response.status,200);
  const data=await validateCheckTrail(await response.json());
  assert.equal(data.steps.at(-1).check.checkId,c.checkId);
  assert.equal(counters.runs,before);
});
test('import recomputes text comparisons and validates original bytes and process limits even after resealing',async t=>{
  const {b}=await fixture(t);
  for(const edit of [r=>r.run.stdout=asBytes('4'),r=>r.run.stdout='AA/=',
    r=>r.run.stderr=asBytes('x'.repeat(65537)), r=>r.run.extra=true, r=>r.run=false,
    r=>r.extra='note', r=>r.previous.checkId=r.checkId,r=>r.test.expectedStdout='3',
    r=>r.previous.documentSha256='0'.repeat(64),r=>delete r.compile.stdout]){
    const data=structuredClone(b);edit(data);
    await assert.rejects(validateLocalCheck(await seal(data)));
  }
});
