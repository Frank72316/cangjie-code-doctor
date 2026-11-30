// Compile the frozen teaching fixtures, then submit actual cjc diagnostics to the workbench.
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {sha} from './pilot-common.mjs';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';

const study = 'docs/experiments/2026-12-01-name-retrieval';
const plan = JSON.parse(await readFile(join(study,'plan.json'),'utf8'));
const {bridge,root,health,snapshot,compile} = await retrievalStudyHarness('name-retrieval');

function compact(evidence) {
  return {query:evidence.query,effectiveQuery:evidence.effectiveQuery,
    hits:evidence.results.map(({id,score})=>({id,score}))};
}
const rows = [];
for (const task of plan.tasks) {
  assert.ok(snapshot.corpus.documents.some(d=>d.id===task.target));
  assert.equal(task.source.split(task.replace).length,2);
  let baselineDiagnostic;
  for (const [group,names] of Object.entries(plan.names)) for (const name of names) {
    const prefix = join(root,task.id+'-'+name);
    const broken = task.source.replaceAll('NAME',name);
    const fixed = task.source.replace(task.replace,task.with).replaceAll('NAME',name);
    const record = await compile(prefix+'-error',broken,1);
    const control = await compile(prefix+'-fixed',fixed,0);
    const diagnostic = record.normalized.diagnostics.filter(d=>d.severity==='error');
    assert.equal(diagnostic.length,1);
    const template = record.normalized.diagnostics.map(({severity,code,message,hint,file,line})=>({
      severity,code,message:message.replaceAll("'"+name+"'","'<name>'"),
      hint:hint.replaceAll("'"+name+"'","'<name>'"),file,line}));
    if (group==='baseline') baselineDiagnostic = template;
    else assert.deepEqual(template,baselineDiagnostic,task.id+'/'+name);
    const evidence = await bridge.retrieve({record});
    assert.equal(evidence.queryOrigin,'diagnostics');
    assert.equal(evidence.corpusSha256,snapshot.sha256);
    const row = {task:task.id,name,group,target:task.target,sourceSha256:record.source.sha256,
      controlSha256:control.source.sha256,errorExit:record.compiler.exitCode,
      controlExit:control.compiler.exitCode,diagnostics:record.normalized.diagnostics,original:compact(evidence)};
    if (diagnostic[0].code==='sema_undeclared_identifier') {
      const query = evidence.query.replace(/undeclared identifier '[a-zA-Z_][a-zA-Z0-9_]*'/g,'undeclared identifier');
      assert.notEqual(query,evidence.query);
      const masked = await bridge.retrieve({record,query});
      assert.equal(masked.queryOrigin,'manual');
      row.masked = compact(masked);
    }
    rows.push(row);
  }
  console.log('Checked '+task.id);
}

const totals = {};
for (const group of Object.keys(plan.names)) {
  const counts = {variants:0,firstChanged:0,targetTop1:0,targetTop3:0,gainedTop3:0,lostTop3:0};
  for (const r of rows.filter(r=>r.group===group)) {
    const base = rows.find(b=>b.task===r.task && b.group==='baseline');
    const hits = r.original.hits.map(h=>h.id), before = base.original.hits.map(h=>h.id);
    counts.variants++;
    counts.firstChanged += Number(hits[0]!==before[0]);
    counts.targetTop1 += Number(hits[0]===r.target);
    counts.targetTop3 += Number(hits.includes(r.target));
    counts.gainedTop3 += Number(hits.includes(r.target) && !before.includes(r.target));
    counts.lostTop3 += Number(!hits.includes(r.target) && before.includes(r.target));
  }
  totals[group] = counts;
}
const result = {planSha256:sha(plan),snapshotId:snapshot.corpus.snapshotId,corpusSha256:snapshot.sha256,
  sdk:plan.sdk,core:health.version,totals,rows};
const output = join(study,'observations.json');
if (process.argv.includes('--record')) {
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
} else {
  assert.deepEqual(result,JSON.parse(await readFile(output,'utf8')));
}
console.log(JSON.stringify(totals));
