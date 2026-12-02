import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {parseArgs} from 'node:util';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {corpusSnapshot} from './type-api-corpus.mjs';
import {nativeRanking} from './native-api-ranking.mjs';
import {challengeQuery} from './challenge-design.mjs';
import {rankWithOperation} from './rank-api-operation.mjs';
import {compileView} from '../web/report.mjs';

const dir='docs/experiments/2026-12-02-api-signature-ranking';
const previous='docs/experiments/2026-12-02-type-api-repair';
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=(dir,name)=>readFile(dir+'/'+name);
const json=async(dir,name)=>JSON.parse(await read(dir,name));
const methods=['bm25','operation','withoutOwner','localized'];
const {values}=parseArgs({options:{capture:{type:'boolean'},run:{type:'boolean'},verify:{type:'boolean'},recompile:{type:'boolean'}}});
assert.equal(['capture','run','verify'].filter(k=>values[k]).length,1,'Select --capture, --run or --verify');
assert.ok(!values.recompile || values.verify,'Use --recompile with --verify');
const snapshot=await corpusSnapshot(), corpus=snapshot.corpus;
const oldFreeze=await json(previous,'freeze.json');
assert.equal(hash(snapshot.text),oldFreeze.corpusSha256);
const documents=new Set(corpus.documents.map(r=>r.id));
const tasks=await json(dir,'cases.json');
assert.ok(Array.isArray(tasks) && new Set(tasks.map(r=>r.id)).size===tasks.length);
for (const t of tasks) {
  assert.match(t.id,/^[a-z0-9-]+$/);
  assert.ok(typeof t.source==='string' && t.source && t.requirement && t.rationale && t.stratum);
  assert.ok(Array.isArray(t.acceptableIds) && new Set(t.acceptableIds).size===t.acceptableIds.length && t.acceptableIds.every(id=>documents.has(id)),t.id);
}
assert.ok(tasks.filter(t=>t.acceptableIds.length).length>=18 && tasks.filter(t=>!t.acceptableIds.length).length>=4);

async function compileAll() {
  const {compile,root}=await retrievalStudyHarness('signature-ranking-compile');
  const records=[];
  for (const {id,source} of tasks) {
    const record=await compile(join(root,id),source,1);
    diagnostics(record,source);
    records.push({id,record});
  }
  return records;
}
function diagnostics(record,source) {
  const view=compileView(record);
  assert.equal(view.status,'compile_failed');
  assert.equal(view.parseState,'complete');
  assert.equal(record.source.text,source);
  assert.equal(record.source.sha256,hash(source));
  assert.ok(view.diagnostics.some(d=>d.severity==='error' && d.canLocate));
  return view.diagnostics.map(({severity,code,message,hint,line,column})=>({severity,code,message,hint,line,column}));
}

if (values.capture) {
  const records=await compileAll();
  const bytes=gzipSync(JSON.stringify(records),{level:9});
  await writeFile(dir+'/diagnostics.json.gz',bytes,{flag:'wx'});
  console.log(JSON.stringify({verifiedCompilerFailures:records.length,sha256:hash(bytes)}));
  process.exit(0);
}

const {rankApiSignatures}=await import('./api-signature-ranking.mjs');
const frozenPaths=[
  ...['protocol.md','cases.json','diagnostics.json.gz','qualification.json'].map(name=>dir+'/'+name),
  ...['evaluate-api-signatures','api-signature-ranking','type-api-corpus','rank-api-operation','rank-api-receiver',
    'rank-api-sections','native-api-ranking','challenge-design','retrieval','retrieval-study-harness'].map(name=>'scripts/'+name+'.mjs'),
  'web/scope-guidance.mjs','web/report.mjs','src/retrieval.cj',
];
const hashes=Object.fromEntries(await Promise.all(frozenPaths.map(async path=>[path,hash(await readFile(path))])));
const saved=values.verify?await json(dir,'results.json'):null;
const freezeCommit=saved?.freezeCommit ?? execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
assert.match(freezeCommit,/^[a-f0-9]{40}$/);
if (values.run) {
  for (const path of frozenPaths) assert.equal(hash(execFileSync('git',['show',freezeCommit+':'+path])),hashes[path],'Commit before scoring: '+path);
} else assert.deepEqual(hashes,saved.hashes,'Frozen input or scoring code changed');
const records=JSON.parse(gunzipSync(await read(dir,'diagnostics.json.gz')));
assert.deepEqual(records.map(r=>r.id),tasks.map(t=>t.id));
const qualification=await json(dir,'qualification.json');
assert.equal(qualification.casesSha256,hashes[dir+'/cases.json']);
assert.deepEqual(qualification.cases.map(r=>r.id),tasks.map(t=>t.id));
for (const [i,entry] of qualification.cases.entries()) {
  assert.equal(entry.original.sourceSha256,hash(tasks[i].source));
  assert.equal(entry.original.exitCode,1);
  assert.equal(entry.correction.exitCode,0);
  assert.equal(entry.correction.artifactCreated,true);
}
if (values.recompile) {
  const fresh=await compileAll();
  for (const [i,t] of tasks.entries()) {
    assert.deepEqual(diagnostics(fresh[i].record,t.source),diagnostics(records[i].record,t.source),'Compiler evidence mismatch: '+t.id);
  }
}
await mkdir('tmp',{recursive:true});
const work=await mkdtemp('tmp/api-signature-queries-'), apiFile=work+'/corpus.json';
await writeFile(apiFile,snapshot.text,{flag:'wx'});
async function rank(id,source,requirement,errors) {
  const query=challengeQuery({source:{text:source},task:requirement},{diagnostics:errors});
  const baseline=await nativeRanking(work,{id},query,apiFile,corpus);
  const bm25=baseline.map(d=>d.id);
  const options={corpus,source,diagnostics:errors,baseline};
  const off=rankApiSignatures({...options,useOwner:false});
  const on=rankApiSignatures(options);
  const operation=rankWithOperation(corpus,requirement,source).ranks.slice(0,3).map(d=>d.id);
  const ranks={bm25,operation,withoutOwner:off.ids,localized:on.ids};
  for (const ids of Object.values(ranks)) {
    assert.ok(ids.length<=3 && new Set(ids).size===ids.length && ids.every(id=>documents.has(id)));
  }
  for (const r of [off,on]) {
    assert.ok(['signature','baseline'].includes(r.mode));
    if (r.mode==='baseline') assert.deepEqual(r.ids,bm25);
  }
  return {query,ranks,localized:{mode:on.mode,evidence:on.evidence},withoutOwner:{mode:off.mode,evidence:off.evidence}};
}
function rankOf(ids,accepted) {
  const i=ids.findIndex(id=>accepted.includes(id));
  return i<0?null:i+1;
}
function paired(rows,a,b) {
  let both=0,gained=0,lost=0,neither=0;
  for (const r of rows) {
    if (r.positions[a]) { if (r.positions[b]) both++; else lost++; }
    else if (r.positions[b]) gained++;
    else neither++;
  }
  const discordant=gained+lost;
  let term=1, sum=1;
  for (let i=1;i<=Math.min(gained,lost);i++) {term*= (discordant-i+1)/i; sum+=term;}
  return {both,gained,lost,neither,exactTwoSidedP:Math.min(1,2*sum/2**discordant)};
}
function summarize(rows) {
  const labeled=rows.filter(r=>r.acceptableIds.length),controls=rows.filter(r=>!r.acceptableIds.length);
  const counts=group=>Object.fromEntries(methods.map(m=>[m,{
    top1:group.filter(r=>r.positions[m]===1).length,
    top3:group.filter(r=>r.positions[m]!==null).length,
    mrrAt3:group.reduce((s,r)=>s+(r.positions[m]?1/r.positions[m]:0),0)/group.length,
  }]));
  return {labeled:labeled.length,methods:counts(labeled),comparison:paired(labeled,'bm25','localized'),
    versusWithoutOwner:paired(labeled,'withoutOwner','localized'),
    strata:Object.fromEntries([...new Set(labeled.map(r=>r.stratum))].map(s=>{
      const g=labeled.filter(r=>r.stratum===s);return [s,{cases:g.length,methods:counts(g)}];
    })),controls:{cases:controls.length,activated:controls.filter(r=>r.localized.mode==='signature').length,
      changed:controls.filter(r=>r.ranks.bm25.join()!==r.ranks.localized.join()).length}};
}
const rows=[];
for (const [i,t] of tasks.entries()) {
  const errors=diagnostics(records[i].record,t.source);
  const ranked=await rank(t.id,t.source,t.requirement,errors);
  const positions=Object.fromEntries(methods.map(m=>[m,rankOf(ranked.ranks[m],t.acceptableIds)]));
  rows.push({id:t.id,stratum:t.stratum,acceptableIds:t.acceptableIds,positions,...ranked});
}

// Revisit the two published misses separately; they were available to the ranker author.
const priorTasks=await json(previous,'tasks.json');
const priorRecords=JSON.parse(gunzipSync(await read(previous,'materials.json.gz')));
const priorTargets={'shared-codes':['collections-2097'],'alternating-bin':['collections-138','collections-150']};
const development=[];
for (const [id,targets] of Object.entries(priorTargets)) {
  const t=priorTasks.find(t=>t.id===id), receipt=priorRecords.find(r=>r.caseId===id);
  const errors=diagnostics(receipt.record,t.source.trimEnd()+'\nmain() {}\n');
  const r=await rank(id,t.source,t.requirement,errors);
  assert.deepEqual(r.ranks.bm25,receipt.retrieval.results.map(d=>d.id),'Published ranking changed: '+id);
  development.push({id,targets,...r});
}
const result={schemaVersion:1,freezeCommit,corpusSha256:hash(snapshot.text),hashes,summary:summarize(rows),development,rows};
if (values.verify) assert.deepEqual(result,saved,'Ranking replay disagrees with the archived result');
else await writeFile(dir+'/results.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result.summary,null,2));
