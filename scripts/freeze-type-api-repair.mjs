// Freeze the public task, compiler evidence and real BM25 results before any
// model call. The query and prompt builders have no access to hidden controls.
import assert from 'node:assert/strict';
import {createCipheriv,createHash,randomBytes} from 'node:crypto';
import {readFile,writeFile,mkdtemp,mkdir,rename} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {challengeQuery} from './challenge-design.mjs';
import {runNative} from './native-bridge.mjs';
import {validatedResult} from './retrieval.mjs';
import {compileView} from '../web/report.mjs';
import {SETTINGS,SYSTEM} from './pilot-common.mjs';

const dir = 'docs/experiments/2026-12-02-type-api-repair';
const privateDir = 'tmp/type-api-repair-private';
const staged = join(privateDir,'freeze-bundle');
const revision = 'c6aa169ce8c6aaeb65cb1262bddb3700aebe8cb9';
const sourceDirs = ['2026-11-26-api-evidence','2026-11-27-api-families'];
const files = ['controls.enc.json','inputs.json','materials.json.gz','freeze.json'];
const cutoff = 600;
const digest = bytes=>createHash('sha256').update(bytes).digest('hex');
const json = value=>JSON.stringify(value,null,2)+'\n';
const publicFile = name=>join(dir,name);

async function corpusSnapshot() {
  const entries = new Map(), manifests = [];
  for (const name of sourceDirs) {
    const folder=join('docs/experiments',name);
    const [source,raw]=await Promise.all(['sources.json','corpus.json'].map(f=>readFile(join(folder,f))));
    const manifest=JSON.parse(source), index=JSON.parse(raw);
    assert.equal(manifest.corpusSha256,digest(raw));
    assert.equal(manifest.repository,'https://github.com/cangjielanguage/cangjie_runtime');
    assert.equal(manifest.revision,revision);
    assert.equal(index.sourceRevision,revision);
    assert.equal(index.sdkVersion,'1.0.5');
    assert.equal(index.documents.length,manifest.entries);
    manifests.push({folder:name,corpusSha256:digest(raw),manifestSha256:digest(source),entries:manifest.entries});
    for (const d of index.documents) {
      const prefix=manifest.repository+'/blob/'+revision+'/';
      assert.ok(d.url.startsWith(prefix));
      const [path,lines]=d.url.slice(prefix.length).split('#');
      assert.match(lines,/^L[0-9]+-L[0-9]+$/);
      assert.ok(Object.hasOwn(manifest.sourceSha256,path));
      if (entries.has(d.id)) assert.deepEqual(d,entries.get(d.id),'Conflicting API entries: '+d.id);
      else entries.set(d.id,d);
    }
  }
  assert.equal(entries.size,339);
  const corpus={schemaVersion:1,sdkVersion:'1.0.5',snapshotId:'type-api-merged-1',
    sourceRevision:revision,documents:[...entries.values()]};
  const text=JSON.stringify(corpus)+'\n';
  assert.ok(Buffer.byteLength(text)<=262144);
  return {corpus,text,manifests};
}

async function makePair(task,record,root,corpus) {
  const view=compileView(record);
  assert.equal(view.status,'compile_failed',task.id);
  assert.equal(view.parseState,'complete',task.id);
  assert.ok(view.diagnostics.some(d=>d.severity==='error'),task.id);
  const diagnostics=view.diagnostics.map(({severity,code,message,hint,line,column})=>({severity,code,message,hint,line,column}));
  const query=challengeQuery({task:task.requirement,source:{text:task.source}},{diagnostics});
  const file='query-'+task.id+'.json';
  await writeFile(join(root,file),JSON.stringify({sdkVersion:'1.0.5',query,topK:3}),{flag:'wx'});
  const executable=resolve('target/debug/doctor'+(process.platform==='win32'?'.exe':''));
  const processResult=await runNative(executable,['retrieve','type-api-corpus.json',file],{cwd:root,timeout:20000});
  assert.ok(processResult.code===0 && !processResult.reason && !processResult.signal && !processResult.stderr.trim(),'Native retrieval failed: '+task.id);
  const retrieval=validatedResult(JSON.parse(processResult.stdout),corpus,query);
  assert.equal(retrieval.results.length,3,task.id);
  const documents=retrieval.results.map(({id,title,section,url,text})=>({id,title,section,url,text:[...text].slice(0,cutoff).join('')}));
  const shared={sdk:'仓颉 1.0.5',requirement:task.requirement,source:task.source,diagnostics,
    output:'返回修复后的完整源码，保留 solve 签名和必要的辅助定义。测试驱动将提供 main。'};
  const input={caseId:task.id,A:JSON.stringify({...shared,documents:[]}),B:JSON.stringify({...shared,documents})};
  return {input,receipt:{caseId:task.id,record,retrieval}};
}

async function maybeRead(path) {
  try {return await readFile(path);}
  catch (e) {if(e.code!=='ENOENT') throw e;return null;}
}

async function writeOnce(path,bytes,mode=0o644) {
  try {await writeFile(path,bytes,{flag:'wx',mode});}
  catch (e) {if(e.code!=='EEXIST') throw e;assert.deepEqual(await readFile(path),bytes,'Existing file differs: '+path);}
}

const [args,tasksRaw,protocol,snapshot]=await Promise.all([process.argv.slice(2),readFile(publicFile('tasks.json')),
  readFile(publicFile('protocol.md')),corpusSnapshot()]);
const tasks=JSON.parse(tasksRaw);
assert.equal(tasks.length,12);
assert.equal(new Set(tasks.map(t=>t.id)).size,12);
for (const t of tasks) {
  assert.deepEqual(Object.keys(t).sort(),['id','requirement','source']);
  assert.match(t.id,/^[a-z][a-z0-9-]{0,60}$/);
}

if (args.length) {
  assert.deepEqual(args,['--audit']);
  const [raw,inputsRaw,packed,envelope]=await Promise.all(['freeze.json','inputs.json','materials.json.gz','controls.enc.json'].map(f=>readFile(publicFile(f))));
  const f=JSON.parse(raw), inputs=JSON.parse(inputsRaw), receipts=JSON.parse(gunzipSync(packed));
  assert.equal(f.inputsSha256,digest(inputsRaw));assert.equal(f.materialsSha256,digest(packed));assert.equal(f.encryptedSha256,digest(envelope));
  assert.equal(f.tasksSha256,digest(tasksRaw));assert.equal(f.protocolSha256,digest(protocol));assert.equal(f.corpusSha256,digest(snapshot.text));
  assert.deepEqual(f.sourceManifests,snapshot.manifests);assert.equal(f.maxExcerptCodePoints,cutoff);
  assert.equal(inputs.length,tasks.length);assert.equal(receipts.length,tasks.length);
  await mkdir('tmp',{recursive:true});
  const root=await mkdtemp(resolve('tmp/type-api-replay-'));
  await writeFile(join(root,'type-api-corpus.json'),snapshot.text);
  for (const [i,t] of tasks.entries()) {
    const saved=receipts[i];
    assert.equal(saved.record.source.text,t.source.trimEnd()+'\nmain() {}\n');
    const {input,receipt}=await makePair(t,saved.record,root,snapshot.corpus);
    assert.deepEqual(receipt,saved,t.id);assert.deepEqual(input,inputs[i],t.id);
  }
  console.log(json({cases:tasks.length,verifiedRankings:receipts.length,verifiedPrompts:2*inputs.length,corpusSha256:f.corpusSha256}));
} else {
  assert.ok(!await maybeRead(publicFile('freeze.json')),'Already frozen; use --audit');
  assert.ok(!await maybeRead(publicFile('candidates.json')) && !await maybeRead(publicFile('lock.json')),'A candidate pack already exists');
  const controlsRaw=await readFile(join(privateDir,'controls.json')), controls=JSON.parse(controlsRaw);
  assert.deepEqual(controls.map(c=>c.id),tasks.map(t=>t.id));
  for (const c of controls) {
    assert.ok(typeof c.reference==='string' && c.reference.length && c.checks.length>=6 && c.checks.length<=8);
    assert.equal(new Set(c.checks.map(t=>JSON.stringify([t.a,t.b]))).size,c.checks.length);
    for (const t of c.checks) assert.ok([t.a,t.b,t.expected].every(Number.isSafeInteger));
  }
  if (!await maybeRead(join(staged,'freeze.json'))) {
    const {root,compile}=await retrievalStudyHarness('type-api-materials');
    await writeFile(join(root,'type-api-corpus.json'),snapshot.text);
    const receipts=[], inputs=[];
    for (const t of tasks) {
      const record=await compile(join(root,t.id),t.source.trimEnd()+'\nmain() {}\n',1);
      const {receipt,input}=await makePair(t,record,root,snapshot.corpus);
      receipts.push(receipt);inputs.push(input);
    }
    const key=randomBytes(32), iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv);
    const sealed=Buffer.concat([cipher.update(controlsRaw),cipher.final()]);
    const envelope=json({iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:sealed.toString('base64')});
    const inputsText=json(inputs), packed=gzipSync(JSON.stringify(receipts),{level:9});
    const freeze={kind:'type-api-repair-paired',createdAt:new Date().toISOString(),sdk:'1.0.5',
      cases:tasks.length,calls:tasks.length*2,settings:SETTINGS,systemPrompt:SYSTEM,capCNY:1,
      schedule:tasks.flatMap((t,i)=>(i%2?['B','A']:['A','B']).map(arm=>({caseId:t.id,arm}))),
      tasksSha256:digest(tasksRaw),inputsSha256:digest(inputsText),controlsSha256:digest(controlsRaw),
      encryptedSha256:digest(envelope),materialsSha256:digest(packed),protocolSha256:digest(protocol),
      corpusSha256:digest(snapshot.text),sourceManifests:snapshot.manifests,corpusEntries:snapshot.corpus.documents.length,
      sourceRevision:revision,maxExcerptCodePoints:cutoff};
    const creating=await mkdtemp(join(privateDir,'freeze-part-'));
    for (const [name,value] of Object.entries({'key.b64':key.toString('base64'),'controls.enc.json':envelope,
      'inputs.json':inputsText,'materials.json.gz':packed,'freeze.json':json(freeze)})) {
      await writeFile(join(creating,name),value,{mode:0o600,flag:'wx'});
    }
    await rename(creating,staged);
  }
  // If interrupted while copying, continue from identical staged bytes. Publish
  // the freeze last so partial materials cannot be used for model generation.
  const record=JSON.parse(await readFile(join(staged,'freeze.json')));
  assert.equal(record.controlsSha256,digest(controlsRaw));assert.equal(record.tasksSha256,digest(tasksRaw));
  assert.equal(record.protocolSha256,digest(protocol));assert.equal(record.corpusSha256,digest(snapshot.text));
  await writeOnce(join(privateDir,'key.b64'),await readFile(join(staged,'key.b64')),0o600);
  for (const f of files) await writeOnce(publicFile(f),await readFile(join(staged,f)));
  console.log(json({cases:tasks.length,calls:record.calls,entries:record.corpusEntries,freezeSha256:digest(await readFile(publicFile('freeze.json')))}));
}
