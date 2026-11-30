// Compile the frozen teaching fixtures, then submit actual cjc diagnostics to the workbench.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {copyFile, mkdir, mkdtemp, readFile, stat, unlink, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {NativeBridge, runNative} from './native-bridge.mjs';
import {corpusSnapshot} from './retrieval.mjs';
import {sha} from './pilot-common.mjs';

const study = 'docs/experiments/2026-12-01-name-retrieval';
const plan = JSON.parse(await readFile(join(study,'plan.json'),'utf8'));
const windows = process.platform === 'win32';
const executable = resolve('target/debug/doctor' + (windows ? '.exe' : ''));
const compiler = process.env.CANGJIE_HOME ? join(process.env.CANGJIE_HOME,'bin',windows ? 'cjc.exe' : 'cjc') : 'cjc';
await mkdir('tmp', {recursive:true});
const root = await mkdtemp(resolve('tmp/name-retrieval-'));
const snapshot = await corpusSnapshot(process.cwd());
await mkdir(join(root,'data/docs'),{recursive:true});
for (const name of ['manifest.json','cangjie-1.0.5.json']) {
  await copyFile(join('data/docs',name),join(root,'data/docs',name));
}
const bridge = new NativeBridge({root, executable, compiler});
const health = await bridge.probe();
assert.equal(health.available,true,health.detail);
const args = ['--diagnostic-format=json','--error-count-limit','8','input.cj','-o','program.exe'];

async function compile(folder, source, expected) {
  await mkdir(folder);
  await writeFile(join(folder,'input.cj'),source);
  const p = await runNative(compiler,args,{cwd:folder,timeout:60000});
  assert.equal(p.reason,''); assert.equal(p.signal,null);
  assert.equal(p.code,expected,p.stderr + p.stdout);
  const artifact = join(folder,'program.exe');
  const created = existsSync(artifact);
  assert.equal(created,expected===0);
  if (created) {
    assert.ok((await stat(artifact)).size > 0);
    await unlink(artifact);
  }
  const raw = p.stderr + p.stdout;
  await writeFile(join(folder,'diagnostics.json'),raw);
  const parsed = await runNative(executable,['parse','diagnostics.json',String(p.code)],{cwd:folder});
  assert.equal(parsed.code,0,parsed.stdout + parsed.stderr);
  const normalized = JSON.parse(parsed.stdout);
  assert.equal(normalized.status,expected===0 ? 'compile_passed' : 'compile_failed');
  if (expected===1) assert.equal(normalized.parseState,'complete');
  return {schemaVersion:1,kind:'trusted-development-capture',producer:'cangjie-core',
    source:{name:'input.cj',text:source,sha256:sha(source)},
    compiler:{version:health.compilerVersion,inputName:'input.cj',arguments:args,
      exitCode:p.code,stdout:p.stdout,stderr:p.stderr,timedOut:false,artifactCreated:created},
    execution:{attempted:false,testStatus:'not_run'},normalized};
}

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
