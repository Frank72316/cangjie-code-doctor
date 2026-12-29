// Replay checked SDK captures in Doctor. The only local process here is the
// pinned read-only cjdiag bridge. No model, submission or program execution.
import assert from 'node:assert/strict';
import {stat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {openCjdiag} from './cjdiag-service.mjs';
import {release} from './cjdiag-release.mjs';
import {sourceSnapshot,readSourceResult} from '../web/source-capture.mjs';
import {fromConfirmedRecord} from '../web/cjdiag-review.mjs';
import {argumentPrompt} from '../web/cjdiag-argument.mjs';

assert.equal(process.argv.length,3,'Pass the --interop file from cjdiag/scripts/check-arguments.py');
const path=process.argv[2];
assert.ok((await stat(path)).size<5*1024*1024);
const inputs=JSON.parse(await readFile(path,'utf8'));
assert.equal(inputs.version,release.version);
const {rows,blocked}=inputs;
const reviewed=[rows.map(r=>[r.case,r.source,r.answer,r.expected]),blocked.map(r=>[r.case,r.source])];
assert.equal(createHash('sha256').update(JSON.stringify(reviewed)).digest('hex'),
  'c3eff958a5d9c669e1dbe223f1274e29cd7e7c7802354939e7ab96dc452b156e');
const version=inputs.compiler[0].trim();
assert.match(version,/^Cangjie Compiler: 1\.0\.5 \(/);
const service=await openCjdiag(fileURLToPath(new URL('../',import.meta.url)));
assert.ok(service,'First build the pinned bridge');
const name='input.cj',normalize=text=>text.replace(/\r\n?/g,'\n');
function capture(snapshot,source){
  return {schemaVersion:1,kind:'trusted-development-capture',producer:'trusted-local-source',
    capturedAt:new Date(0).toISOString(),source,
    compiler:{inputName:name,version,exitCode:snapshot.exitCode,timedOut:false,artifactCreated:snapshot.exitCode===0,
      stdout:'',stderr:snapshot.stderr},execution:{attempted:false,testStatus:'not_run'}};
}
let checked=0;
for(const {case:id,snapshot,after,answer,expected,paused} of rows){
  const source=await sourceSnapshot(name,snapshot.source);
  const record=await readSourceResult(capture(snapshot,source),source);
  const report=await service.explain({record});
  const text=normalize(source.text);
  assert.equal(after.exitCode,0,id);
  assert.equal(after.source,expected,id);
  const requests=[];
  const options={name,text,version:release.version,token:'fixture',async request(url,opts){
    assert.equal(url,'/api/local-sources');
    const input=JSON.parse(opts.body);
    assert.equal(input.confirmed,true);
    assert.deepEqual(input.source,await sourceSnapshot(name,normalize(expected)),id);
    requests.push(url);
    return {ok:true,json:async()=>capture(after,input.source)};
  }};
  const review=fromConfirmedRecord(options,record,report);
  assert.ok(review?.argument,id);
  const previous=paused.rounds.at(-1)?.verification??paused.original;
  assert.deepEqual(report.issues[0].argument,previous.issues[0].argument,id);
  assert.equal(review.candidate,null);
  assert.equal(review.choices,undefined);
  assert.equal(review.snippet('').valid,false);
  assert.equal(review.snippet(answer).valid,true,id);
  assert.equal(fromConfirmedRecord({...options,text:text+' '},record,report),null);
  assert.equal(fromConfirmedRecord(options,record,{...report,sourceSha256:'bad'}),null);
  const wrong=structuredClone(report);
  wrong.issues[0].argument.declaration.character++;
  assert.equal(fromConfirmedRecord(options,record,wrong),null,id);
  const key={kind:'supply_argument',value:answer};
  await assert.rejects(review.choose(text,'supply_argument'),/填写/);
  await assert.rejects(review.choose(text,{...key,value:''}),/填写/);
  await assert.rejects(review.choose(text+' ',key),/变化/);
  await assert.rejects(review.choose(text,key,AbortSignal.abort()),{name:'AbortError'});
  assert.equal(requests.length,0);
  const result=await review.choose(text,key);
  assert.equal(result.state,'verified',id);
  assert.equal(result.candidate,normalize(expected),id);
  assert.equal(result.steps[0].changes[0].line,review.argument.callLine);
  assert.equal(result.selected,'supply_argument');
  assert.equal(requests.length,1);
  checked++;
}
for(const {case:id,source,paused} of blocked){
  const report=paused.rounds.at(-1)?.verification??paused.original;
  assert.equal(argumentPrompt(source,source,report),null,id);
}
assert.deepEqual([checked,blocked.length],[16,26]);
console.log('PASS 16 exact edits from real bridge reports and recompiled snapshots. 26 controls withheld. No run or save.');
