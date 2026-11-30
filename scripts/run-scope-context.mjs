// Collect actual compiler and retrieval receipts. See protocol.md for labels and endpoints.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {sha} from './pilot-common.mjs';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {scopeObservation} from './scope-context-query.mjs';

const study='docs/experiments/2026-12-01-scope-context'+(process.argv.includes('--transfer')?'/transfer':'');
const plan=JSON.parse(await readFile(join(study,'cases.json'),'utf8'));
const {compile,bridge,root,snapshot,health}=await retrievalStudyHarness('scope-context');
console.log('Local evidence directory: '+root);
const startedAt=new Date().toISOString();
const jobs=plan.cases.flatMap(task=>plan.names.map(name=>({task,name})));
const materials=new Map(), failures=[];
let cursor=0;
async function prepare() {
  while (cursor<jobs.length) {
    const {task,name}=jobs[cursor++];
    const id=task.id+'/'+name, prefix=join(root,task.id+'-'+name);
    try {
      const record=await compile(prefix+'-error',task.source.replaceAll('NAME',name),1);
      const errors=record.normalized.diagnostics.filter(d=>d.severity==='error');
      assert.equal(errors.length,1);
      assert.equal(errors[0].code,'sema_undeclared_identifier');
      assert.equal(errors[0].message,"undeclared identifier '"+name+"'");
      assert.ok(errors[0].file==='input.cj' && errors[0].line>0);
      const controls=[];
      for (const [i,text] of task.controls.entries()) {
        controls.push(await compile(prefix+'-repair-'+i,text.replaceAll('NAME',name),0));
      }
      const observation=scopeObservation(record.source.text,errors[0]);
      materials.set(id,{id,record,controls,diagnostic:errors[0],observation});
    } catch (error) {
      failures.push({id,error:error.message});
      console.warn('Material did not qualify: '+id+' '+error.message.slice(0,200));
    }
    if ((materials.size+failures.length)%25===0) console.log('Materials checked: '+(materials.size+failures.length));
  }
}
await Promise.all(Array.from({length:3},prepare));
if (failures.length) await writeFile(join(root,'failures.json'),JSON.stringify(failures,null,2));
const donors=new Map();
for (const name of plan.names) for (const panel of ['main','ambiguous']) {
  const ids=plan.cases.filter(t=>t.panel===panel && materials.has(t.id+'/'+name)).map(t=>t.id);
  ids.sort((a,b)=>sha(a).localeCompare(sha(b),'en'));
  ids.forEach((id,i)=>donors.set(id+'/'+name,ids[(i+1)%ids.length]+'/'+name));
}

const methods=['default','masked','nearby','context','shuffled'];
const rows=[], receipts=[];
for (const {task,name} of jobs) {
  const id=task.id+'/'+name;
  const item=materials.get(id);
  if (!item) continue;
  const {record,diagnostic,observation}=item;
  const original=await bridge.retrieve({record});
  assert.equal(original.corpusSha256,snapshot.sha256);
  const masked=original.query.replace(/undeclared identifier '[A-Za-z_]\w*'/,'undeclared identifier');
  assert.notEqual(masked,original.query);
  const nearby=record.source.text.split('\n').slice(Math.max(0,diagnostic.line-5),diagnostic.line+4).join('\n');
  const donor=donors.get(id);
  const queries={masked,nearby:masked+'\n'+nearby,context:masked+'\n'+observation.cue,
    shuffled:masked+'\n'+materials.get(donor).observation.cue};
  const row={id,task:task.id,scenario:task.scenario,panel:task.panel,name,cause:task.cause,targets:task.targets,
    sourceSha256:record.source.sha256,controlHashes:item.controls.map(c=>c.source.sha256),
    diagnostic,observation,donor,ranks:{}};
  const runs={};
  for (const method of methods) {
    const e=method==='default' ? original : await bridge.retrieve({record,query:queries[method]});
    assert.equal(e.queryOrigin,method==='default'?'diagnostics':'manual');
    row.ranks[method]=e.results.map(hit=>hit.id);
    runs[method]=e;
  }
  rows.push(row);
  receipts.push({id,record,controls:item.controls,retrievals:runs});
  if (rows.length%40===0) console.log('Retrievals completed: '+(rows.length*methods.length));
}
const observation={sdk:plan.sdk,snapshotId:snapshot.corpus.snapshotId,corpusHash:snapshot.sha256,
  planHash:sha(plan),ruleHash:sha((await readFile('scripts/scope-context-query.mjs','utf8')).replaceAll('\r\n','\n')),
  methods,failures,rows};
const archive={startedAt,finishedAt:new Date().toISOString(),core:health.version,compiler:health.compilerVersion,
  observationHash:sha(observation),receipts};
const output=join(study,'observations.json');
if (process.argv.includes('--record')) {
  const bytes=gzipSync(JSON.stringify(archive),{level:9});
  await writeFile(join(study,'receipts.json.gz'),bytes,{flag:'wx'});
  await writeFile(output,JSON.stringify(observation,null,2)+'\n',{flag:'wx'});
} else {
  assert.deepEqual(observation,JSON.parse(await readFile(output,'utf8')));
}
console.log(JSON.stringify({materials:rows.length,failures:failures.length,searches:rows.length*methods.length,startedAt,finishedAt:archive.finishedAt}));
