// Synthetic read-only checks for the portable demo. No compiler or model.
import test from 'node:test';
import {demoRecords,defensePage,collectPictures} from '../scripts/defense/build.mjs';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {makeServer} from '../scripts/preview.mjs';
import {createReportSignatures} from '../scripts/signature-hints.mjs';
import {workbenchSignatures} from '../scripts/workbench-signatures.mjs';
import {signatureSnapshot} from '../scripts/signature-snapshot.mjs';
import {validateSignatureReference} from '../web/signature-reference.mjs';
import {sha256} from '../web/report.mjs';
import {validateCheckTrail,verifiedSlice} from '../web/check-trail.mjs';
import {readEvidenceReview,reviewHTML} from '../web/evidence-review.mjs';

const record=JSON.parse(await readFile(new URL('fixtures/api_slice.json',import.meta.url),'utf8'));
const version=record.compiler.version;
const seal=async payload=>({...payload,sha256:await sha256(JSON.stringify(payload))});
const output=text=>Buffer.from(text).toString('base64');
const processResult={stdout:'',stderr:'',exitCode:0,signal:null,reason:''};
const stamp='2026-01-01T00:00:00.000Z';
async function check(args,actual,status='output_mismatch',name=record.source.name){
  const baseRecord={...record,source:{...record.source,name}};
  const text=record.source.text.replace('1..3',args);
  const revision={schemaVersion:1,kind:'doctor-manual-revision',revisionId:'a'.repeat(32),
    createdAt:stamp,baseRecord,recordSha256:await sha256(JSON.stringify(baseRecord)),
    source:{name,text,sha256:await sha256(text)},
    origin:'manual',compileStatus:'not_run',testStatus:'not_run',execution:{attempted:false}};
  return seal({schemaVersion:1,kind:'doctor-local-check',checkId:'b'.repeat(32),startedAt:stamp,revision,
    test:{stdin:'',expectedStdout:'81\n94\n'},mode:'trusted-local',testMode:'default',finishedAt:stamp,
    compilerVersion:version,comparison:'text-crlf-to-lf',compile:processResult,
    run:{...processResult,stdout:output(actual)},status});
}

test('a portable public catalogue uses the exact pinned merged bytes or fails closed',async t=>{
  const root=await mkdtemp(join(tmpdir(),'doctor-corpus-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  const snapshot=await signatureSnapshot();
  await mkdir(join(root,'data/docs'),{recursive:true});
  const name=join(root,'data/docs/api-signatures-1.0.5.json');
  await writeFile(name,snapshot.text);
  assert.deepEqual((await workbenchSignatures(root)).entries,snapshot.entries);
  await writeFile(name,snapshot.text+' ');
  await assert.rejects(workbenchSignatures(root),/Packaged SDK/);
});

test('the offline demo enables only the local reading hint in addition to the practice workflow',async t=>{
  const bridge={token:'offline-test',health:{available:false}};
  assert.throws(()=>makeServer({bridge,offlineDemo:true}),/isolated/);
  const server=makeServer({bridge,offlineDemo:true,studentTrial:true,workbenchTheme:'voxel'});
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  t.after(()=>new Promise(ok=>server.close(ok)));
  const url='http://127.0.0.1:'+server.address().port;
  const headers={'Content-Type':'application/json','X-Doctor-Token':bridge.token};
  const get=path=>fetch(url+path,{headers});
  const html=await (await get('/diagnostics')).text();
  assert.match(html,/data-offline-demo/);
  assert.match(html,/离线演示 · 本场独立记录/);
  assert.match(html,/value="api_slice"/);
  assert.equal((await (await get('/api/health')).json()).signatureHints,true);
  assert.equal((await get('/api/research')).status,404);
  assert.equal((await get('/research')).status,404);
  assert.equal((await get('/data/docs/api-signatures-1.0.5.json')).status,404);
  assert.equal((await (await get('/api/ai/status')).json()).configured,false);
  const post=path=>fetch(url+path,{method:'POST',headers,body:JSON.stringify({record})});
  assert.equal((await post('/api/ai/explain')).status,404);
  assert.equal((await (await post('/api/signatures')).json()).matches[0].member,'slice');
});

test('rendered API declarations stay bound to the original diagnosis, location, catalogue and pinned content',async()=>{
  const r=await check('1, 3','81\r\n94\r\n66\r\n');
  const unavailable=createReportSignatures(async()=>{throw Error('missing snapshot');});
  assert.equal(await unavailable(r.revision),null);
  const reference=await createReportSignatures()(r.revision);
  assert.equal(reference.entryHashes.length,339);
  const trail=await seal({schemaVersion:2,kind:'doctor-check-trail',exportedAt:stamp,
    steps:[{check:r,documentEvidence:null}],apiReference:reference});
  assert.deepEqual(await validateCheckTrail(trail),trail);
  const html=reviewHTML((await readEvidenceReview(JSON.stringify(trail))).entries[0]);
  assert.match(html,/slice\(start: Int64, len: Int64\)/);
  assert.match(html,/切片的长度/);
  assert.match(html,/导出时按原报错匹配/);
  assert.match(html,/多取了 66/);
  assert.doesNotMatch(html,/保存副本时附带的原诊断依据/);
  for(const alter of [
    x=>x.entryHashes.pop(), x=>x.entryHashes.reverse(),x=>x.recordSha256='0'.repeat(64),
    x=>x.matches[0].line=4,x=>x.matches[0].candidates[0].url='https://example.org',
    x=>x.matches[0].candidates[0].parameters[1].meaning='末尾下标',
    x=>x.matches[0].candidates[0].declaration='fake()',
    x=>x.matches[0].candidates.push(x.matches[0].candidates[0])]){
    const changed=structuredClone(reference);alter(changed);
    await assert.rejects(validateSignatureReference(changed,r.revision));
  }
});

test('the score diagram requires the trusted task, exact program shape and matching real output bytes',async()=>{
  const a=await check('1, 3','81\r\n94\r\n66\r\n');
  const b=await check('1,2','81\n94\n','passed');
  assert.deepEqual(verifiedSlice(a).boxes.map(x=>x.label),['未取','取到','取到','多取']);
  assert.deepEqual(verifiedSlice(b).boxes.map(x=>x.label),['未取','取到','取到','未取']);
  assert.match(verifiedSlice(await check('2, 1','94\n')).summary,/漏取了 81/);
  for(const edit of [r=>r.testMode='custom',r=>r.revision.source.text+='\n',r=>r.run.stdout=output('81\n94\n'),
    r=>r.revision.source.name='other.cj',r=>r.revision.baseRecord.source.sha256='0'.repeat(64),
    r=>r.test.expectedStdout='81\n',r=>r.status='runtime_failed',r=>r.run=null]){
    const changed=structuredClone(a);edit(changed);
    assert.equal(verifiedSlice(changed),null);
  }
  for(const args of ['1..3','1, 2+1','1, 03','1, 4','-1,3'])
    assert.equal(verifiedSlice(await check(args,'81\n94\n66\n')),null);
});

async function examplePair(wrongCall='1, 3',actual='81\n94\n66\n'){
  const first=await check(wrongCall,actual,'output_mismatch','api_slice.cj');
  const {sha256:_,...second}=await check('1, 2','81\n94\n','passed','api_slice.cj');
  second.checkId='c'.repeat(32);
  second.revision.revisionId='d'.repeat(32);
  second.previous={checkId:first.checkId,sha256:first.sha256,retrievalId:null,documentSha256:null};
  const steps=[first,await seal(second)].map(check=>({check,documentEvidence:null}));
  const apiReference=await createReportSignatures()(first.revision);
  const json=JSON.stringify(await seal({schemaVersion:2,kind:'doctor-check-trail',exportedAt:stamp,steps,apiReference}));
  const report=reviewHTML((await readEvidenceReview(json)).entries[0]);
  return {json,report};
}

test('defense narration refuses swapped reports, missing retries and other valid slice results',async()=>{
  const {json,report}=await examplePair();
  const other=await examplePair('2, 1','94\n');
  const files=await demoRecords(json,report);
  assert.equal(Buffer.from(files.json,'base64').toString(),json);
  assert.equal(Buffer.from(files.report,'base64').toString(),report);
  assert.equal(files.date,'2026年1月1日');
  await assert.rejects(demoRecords(json,other.report),/does not match/);
  await assert.rejects(demoRecords(other.json,other.report),/Unexpected slice/);
  const truncated=JSON.parse(json);
  truncated.steps.shift();
  await assert.rejects(demoRecords(JSON.stringify(truncated),report),/缺少更早/);
  await assert.rejects(demoRecords(json,report+'<script>unexpected()</script>'),/does not match/);
});

test('portable handout carries only the eight fixed screenshots and two inert local views',async()=>{
  const fixture=await examplePair();
  // This synthetic test runs only in memory. The actual export uses eight current Playwright captures.
  const shots=new Map(), icon=await readFile(new URL('../docs/check-replay/03-extra.png',import.meta.url));
  for(const key of ['01-diagnostic','02-parameters','03-extra','04-correct','03-workspace',
                    '04-workspace','05-first','06-second','unrelated'])shots.set(key,icon);
  const html=await defensePage({...fixture,shots});
  const body=html.match(/<template id="assets">([^<]+)<\/template>/)[1];
  assert.doesNotMatch(body,/[<>&]/);
  const data=JSON.parse(body);
  assert.equal(Object.keys(data).filter(k=>/^\d\d-/.test(k)).length,8);
  assert.equal(data.unrelated,undefined);
  assert.deepEqual(data.canFocus,{error:false,params:false});
  assert.equal(Buffer.from(data.json,'base64').toString(),fixture.json);
  assert.equal(Buffer.from(data.report,'base64').toString(),fixture.report);
  assert.equal((html.match(/<iframe/g)||[]).length,2);
  assert.doesNotMatch(html,/allow-same-origin|<script[^>]+src=|fetch\(|XMLHttpRequest|innerHTML|@@[A-Z]+@@/);
  const child=Buffer.from(data.study,'base64').toString();
  const rows=JSON.parse(child.match(/id="records">([\s\S]*?)<\/script>/)[1]).rows;
  assert.equal(rows.length,48);
  for(const s of [html,child]){
    const js=s.match(/<script(?: type="module")?>([\s\S]*?)<\/script>/)[1];
    const sha=Buffer.from(await sha256(js),'hex').toString('base64');
    assert.ok(html.includes("'sha256-"+sha+"'"));
  }
  shots.delete('06-second');
  assert.throws(()=>collectPictures(shots),/Missing PNG 06-second/);
});
