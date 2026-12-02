import assert from 'node:assert/strict';
import {access,mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash,createCipheriv,randomBytes} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {compileView} from '../web/report.mjs';
import {documentGuide} from '../web/document-guide.mjs';
import {SETTINGS,SYSTEM} from './pilot-common.mjs';

const directory = 'docs/experiments/2026-12-02-repair-context';
const privateDir = 'tmp/repair-context-private';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value,null,2)+'\n';
const save = (name,value) => writeFile(join(directory,name),value,{flag:'wx'});
const read = name => readFile(join(directory,name));
const taskBytes = await read('tasks.json'), tasks = JSON.parse(taskBytes);
const controlsBytes = await readFile(join(privateDir,'controls.json')), controls = JSON.parse(controlsBytes);
assert.equal(tasks.length,12);
assert.equal(new Set(tasks.map(t=>t.id)).size,12);
assert.deepEqual(controls.map(c=>c.id),tasks.map(t=>t.id));
for (const [i,c] of controls.entries()) {
  assert.deepEqual(Object.keys(tasks[i]).sort(),['id','requirement','source']);
  assert.match(c.id,/^[a-z][a-z0-9-]{0,60}$/);
  assert.ok(c.checks.length>=4 && c.checks.length<=8);
  assert.equal(new Set(c.checks.map(t=>JSON.stringify([t.a,t.b]))).size,c.checks.length);
  for (const t of c.checks) assert.ok([t.a,t.b,t.expected].every(Number.isSafeInteger));
}
for (const name of ['freeze.json','candidates.json','lock.json']) {
  await assert.rejects(access(join(directory,name)),{code:'ENOENT'});
}
const {root,compile,bridge,snapshot} = await retrievalStudyHarness('repair-context-materials');
const receipts = [], inputs = [];
for (const task of tasks) {
  const source = task.source.trimEnd()+'\nmain() {}\n';
  const record = await compile(join(root,task.id),source,1);
  const ds = compileView(record).diagnostics;
  assert.equal(ds.length,1,task.id);
  assert.equal(ds[0].code,'sema_undeclared_identifier',task.id);
  const {code,message,hint,line,column} = ds[0];
  const shared = {sdk:'仓颉 1.0.5',requirement:task.requirement,source:task.source,
    diagnostic:{code,message,hint,line,column},output:'返回修复后的完整源码，保留 solve 签名和必要的辅助定义。测试驱动将提供 main。'};
  const pair = {caseId:task.id}, receipt = {caseId:task.id,record};
  for (const arm of ['A','B']) {
    const evidence = await bridge.retrieve({record,sourceContext:arm==='B'});
    receipt[arm] = evidence;
    const [guide] = documentGuide(evidence,ds,source);
    const workbench = {title:guide.title,meaning:guide.meaning,check:guide.check,declarations:guide.declarations,
      citations:guide.quotes.map(({id,quote,label})=>({id,quote,label}))};
    pair[arm] = JSON.stringify({...shared,workbench});
  }
  inputs.push(pair);
  receipts.push(receipt);
}
const inputsText = json(inputs), packed = gzipSync(JSON.stringify(receipts),{level:9});
const key = randomBytes(32), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm',key,iv);
const sealed = Buffer.concat([cipher.update(controlsBytes),cipher.final()]);
const envelope = json({iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:sealed.toString('base64')});
await mkdir(privateDir,{recursive:true});
await writeFile(join(privateDir,'key.b64'),key.toString('base64'),{flag:'wx',mode:0o600});
await save('controls.enc.json',envelope);
await save('inputs.json',inputsText);
await save('materials.json.gz',packed);
const freeze = {createdAt:new Date().toISOString(),kind:'repair-context-paired',sdk:'1.0.5',
  cases:tasks.length,calls:tasks.length*2,settings:SETTINGS,systemPrompt:SYSTEM,capCNY:1,
  schedule:tasks.flatMap((t,i)=>(i%2?['B','A']:['A','B']).map(arm=>({caseId:t.id,arm}))),
  tasksSha256:digest(taskBytes),inputsSha256:digest(inputsText),controlsSha256:digest(controlsBytes),
  encryptedSha256:digest(envelope),materialsSha256:digest(packed),corpusSha256:snapshot.sha256,
  protocolSha256:digest(await read('protocol.md'))};
await save('freeze.json',json(freeze));
console.log(JSON.stringify({folder:root,cases:tasks.length,calls:freeze.calls,freezeSha256:digest(json(freeze))}));
