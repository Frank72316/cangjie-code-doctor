// Freeze and replay document treatments and, when enabled, a blind repeat. Ranking receives only the
// versioned corpus, original source and compiler records. No model is invoked.
import assert from 'node:assert/strict';
import {createCipheriv,createHash,randomBytes} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rename,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {parseArgs} from 'node:util';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {runNative} from './native-bridge.mjs';
import {challengeQuery} from './challenge-design.mjs';
import {validatedResult} from './retrieval.mjs';
import {rankApiSignatures} from './api-signature-ranking.mjs';
import {corpusSnapshot,revision} from './type-api-corpus.mjs';
import {compileView} from '../web/report.mjs';
import {SETTINGS,SYSTEM} from './pilot-common.mjs';
import {domainBatches,groupSizes,validateLabels} from './replication-domain.mjs';
import {pairedRepairStudy,checkSignatureDesign} from './paired-repair-study.mjs';

const {values:{audit,study:name='signature-repair'}}=parseArgs({options:{audit:{type:'boolean'},study:{type:'string'}}});
assert.ok(['signature-repair','api-replication'].includes(name));
const study=pairedRepairStudy(name);
const folder=study.folder, privateDir=study.privateDir;
const previousStudy='docs/experiments/2026-12-02-api-signature-ranking';
const cutoff=600;
const fileNames=['controls.enc.json','inputs.json','materials.json.gz','freeze.json'];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=value=>JSON.stringify(value,null,2)+'\n';
const read=name=>readFile(join(folder,name));
const sourceWithMain=task=>task.source.trimEnd()+'\nmain() {}\n';

const [tasksRaw,protocol,qualification,snapshot,lastResultBytes]=await Promise.all([
  read('tasks.json'),read('protocol.md'),read('qualification.json'),corpusSnapshot(),readFile(join(previousStudy,'results.json')),
]);
const previous=JSON.parse(lastResultBytes);
assert.equal(digest(lastResultBytes),'534dcb0368f97bb02a9a761fc3182d60e8968c8e1e13e821fd867b3525bc13e4');
assert.equal(previous.corpusSha256,digest(snapshot.text));
const retrievalFiles=['scripts/api-signature-ranking.mjs','web/scope-guidance.mjs','scripts/type-api-corpus.mjs',
  'scripts/challenge-design.mjs','scripts/retrieval.mjs','src/retrieval.cj'];
const retrievalHashes={};
for (const file of retrievalFiles) {
  retrievalHashes[file]=digest(await readFile(file));
  assert.equal(retrievalHashes[file],previous.hashes[file],'Prior retrieval implementation changed: '+file);
}
const tasks=JSON.parse(tasksRaw);
assert.equal(tasks.length,study.replication?48:12);assert.equal(new Set(tasks.map(t=>t.id)).size,tasks.length);
for (const t of tasks) {
  assert.deepEqual(Object.keys(t).sort(),['id','requirement','source']);
  assert.match(t.id,/^[a-z][a-z0-9-]{0,60}$/);assert.ok(t.requirement.trim() && t.source.trim());
}
const schedule=tasks.flatMap((t,i)=>study.orderAt(i).map(arm=>({caseId:t.id,arm})));
if (!study.replication) assert.deepEqual(Array.from({length:12},(_,i)=>study.orderAt(i).join('')),
  Array(2).fill(['ABC','BCA','CAB','ACB','CBA','BAC']).flat());
const {corpus}=snapshot, byId=new Map(corpus.documents.map(d=>[d.id,d]));
const extra={};
if (study.replication) {
  const labels=await read('labels.json');
  validateLabels(JSON.parse(labels),tasks,corpus);
  const q=JSON.parse(qualification);
  assert.equal(q.labelsSha256,digest(labels));
  assert.equal(q.tasksSha256,digest(tasksRaw));
  assert.deepEqual(q.cases.map(c=>c.id),tasks.map(t=>t.id));
  assert.ok(q.cases.every((c,i)=>c.original.exitCode===1 && c.original.sha256===digest(sourceWithMain(tasks[i])) &&
    c.original.errors.length===1 && c.reference.exitCode===0 && c.reference.artifactCreated && !c.reference.errors.length));
  Object.assign(extra,{labelsSha256:digest(labels),batchSizes:groupSizes});
}
function documents(ids) {
  assert.equal(ids.length,3);assert.equal(new Set(ids).size,3);
  return ids.map(id=>{
    const d=byId.get(id);assert.ok(d,'Invalid retrieval ID: '+id);
    return {id,title:d.title,section:d.section,url:d.url,text:[...d.text].slice(0,cutoff).join('')};
  });
}
async function material(task,record,root) {
  assert.equal(record.source.text,sourceWithMain(task));assert.equal(record.source.sha256,digest(record.source.text));
  const view=compileView(record);
  assert.equal(view.status,'compile_failed',task.id);assert.equal(view.parseState,'complete',task.id);
  assert.ok(view.diagnostics.some(d=>d.severity==='error' && d.canLocate),task.id);
  const diagnostics=view.diagnostics.map(({severity,code,message,hint,line,column})=>({severity,code,message,hint,line,column}));
  const query=challengeQuery({task:task.requirement,source:{text:task.source}},{diagnostics});
  const requestFile='query-'+task.id+'.json';
  await writeFile(join(root,requestFile),JSON.stringify({sdkVersion:'1.0.5',query,topK:3}),{flag:'wx'});
  const executable=resolve('target/debug/doctor'+(process.platform==='win32'?'.exe':''));
  const p=await runNative(executable,['retrieve','corpus.json',requestFile],{cwd:root,timeout:20000});
  assert.ok(p.code===0 && !p.reason && !p.signal && !p.stderr.trim(),'Native retrieval failed: '+task.id);
  const retrieval=validatedResult(JSON.parse(p.stdout),corpus,query);
  const bm25=retrieval.results.map(r=>r.id);
  const localized=rankApiSignatures({corpus,source:task.source,diagnostics,baseline:retrieval.results});
  assert.ok(['baseline','signature'].includes(localized.mode));
  if (localized.mode==='baseline') assert.deepEqual(localized.ids,bm25);
  const data={sdk:'仓颉 1.0.5',requirement:task.requirement,source:task.source,diagnostics,
    output:'返回修复后的完整源码，保留 solve 签名和必要的辅助定义。测试驱动将提供 main。'};
  const prompt=docs=>JSON.stringify({...data,documents:docs});
  return {input:{caseId:task.id,A:prompt([]),B:prompt(documents(bm25)),C:prompt(documents(localized.ids)),
    ...(study.replication?{D:prompt(documents(localized.ids))}:{})},
    receipt:{caseId:task.id,record,retrieval,localized}};
}
async function optional(path) {
  try{return await readFile(path);} catch(e){if(e.code!=='ENOENT') throw e;return null;}
}
async function publish(path,bytes,mode) {
  try{await writeFile(path,bytes,{flag:'wx',mode});}
  catch(e){if(e.code!=='EEXIST') throw e;assert.deepEqual(await readFile(path),bytes,'Existing material differs: '+path);}
}
const common={kind:study.replication?'api-replication-domain':'signature-repair-three-arm',sdk:'1.0.5',cases:tasks.length,calls:schedule.length,arms:study.arms,...extra,
  settings:SETTINGS,systemPrompt:SYSTEM,capCNY:study.capMicros/1e6,schedule,tasksSha256:digest(tasksRaw),protocolSha256:digest(protocol),
  qualificationSha256:digest(qualification),corpusSha256:digest(snapshot.text),sourceManifests:snapshot.manifests,
  corpusEntries:corpus.documents.length,sourceRevision:revision,maxExcerptCodePoints:cutoff,retrievalHashes};

if (audit) {
  const [encrypted,inputsRaw,packed,raw]=await Promise.all(fileNames.map(read));
  const f=JSON.parse(raw),inputs=JSON.parse(inputsRaw),receipts=JSON.parse(gunzipSync(packed));
  for (const [k,v] of Object.entries(common)) assert.deepEqual(f[k],v,k);
  assert.equal(f.inputsSha256,digest(inputsRaw));assert.equal(f.materialsSha256,digest(packed));assert.equal(f.encryptedSha256,digest(encrypted));
  assert.deepEqual(inputs.map(t=>t.caseId),tasks.map(t=>t.id));assert.deepEqual(receipts.map(t=>t.caseId),tasks.map(t=>t.id));
  await mkdir('tmp',{recursive:true});
  checkSignatureDesign(study,f,tasks,inputs);
  const root=await mkdtemp(resolve('tmp/'+name+'-replay-'));
  await writeFile(join(root,'corpus.json'),snapshot.text,{flag:'wx'});
  for (const [i,t] of tasks.entries()) {
    const result=await material(t,receipts[i].record,root);
    assert.deepEqual(result.receipt,receipts[i],t.id);assert.deepEqual(result.input,inputs[i],t.id);
  }
  console.log(json({tasks:tasks.length,verifiedNativeAndLocalizedPairs:receipts.length,verifiedPrompts:schedule.length,
    identicalBandCPrompts:inputs.filter(t=>t.B===t.C).length,freezeSha256:digest(raw)}));
} else {
  for (const name of ['freeze.json','candidates.json','lock.json']) {
    assert.ok(!await optional(join(folder,name)),'Study already frozen or locked. Use --audit.');
  }
  const controlsRaw=await readFile(join(privateDir,'controls.json')), controls=JSON.parse(controlsRaw);
  assert.deepEqual(controls.map(c=>c.id),tasks.map(t=>t.id));
  for (const [i,c] of controls.entries()) {
    if (study.replication) {
      domainBatches(c.checks);
      assert.equal(JSON.parse(qualification).cases[i].reference.sha256,digest(sourceWithMain({source:c.reference})));
      continue;
    }
    assert.ok(typeof c.reference==='string' && c.reference.trim() && c.checks.length>=6 && c.checks.length<=8);
    assert.equal(new Set(c.checks.map(t=>JSON.stringify([t.a,t.b]))).size,c.checks.length);
    for (const t of c.checks) assert.ok([t.a,t.b,t.expected].every(Number.isSafeInteger));
  }
  const bundle=join(privateDir,'freeze-bundle');
  if (!await optional(join(bundle,'freeze.json'))) {
    const {root,compile}=await retrievalStudyHarness(name+'-materials');
    await writeFile(join(root,'corpus.json'),snapshot.text,{flag:'wx'});
    const receipts=[],inputs=[];
    for (const t of tasks) {
      const record=await compile(join(root,t.id),sourceWithMain(t),1);
      const m=await material(t,record,root);
      inputs.push(m.input);receipts.push(m.receipt);
    }
    checkSignatureDesign(study,common,tasks,inputs);
    const key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
    const ciphertext=Buffer.concat([cipher.update(controlsRaw),cipher.final()]);
    const envelope=json({iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')});
    const inputText=json(inputs),packed=gzipSync(JSON.stringify(receipts),{level:9});
    const f={...common,createdAt:new Date().toISOString(),inputsSha256:digest(inputText),controlsSha256:digest(controlsRaw),
      encryptedSha256:digest(envelope),materialsSha256:digest(packed)};
    const stage=await mkdtemp(join(privateDir,'freeze-part-'));
    for (const [name,bytes] of Object.entries({'key.b64':key.toString('base64'),'controls.enc.json':envelope,
      'inputs.json':inputText,'materials.json.gz':packed,'freeze.json':json(f)})) {
      await writeFile(join(stage,name),bytes,{mode:0o600,flag:'wx'});
    }
    key.fill(0);
    await rename(stage,bundle);
  }
  // Partial publication can resume only from exactly the same staged bytes.
  const f=JSON.parse(await readFile(join(bundle,'freeze.json')));
  for (const [k,v] of Object.entries(common)) assert.deepEqual(f[k],v,k);
  assert.equal(f.controlsSha256,digest(controlsRaw));
  await publish(join(privateDir,'key.b64'),await readFile(join(bundle,'key.b64')),0o600);
  for (const name of fileNames) await publish(join(folder,name),await readFile(join(bundle,name)),0o644);
  console.log(json({tasks:f.cases,calls:f.calls,freezeSha256:digest(await read('freeze.json'))}));
}
