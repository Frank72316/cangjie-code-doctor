// This accepts only the fixed developer fixtures. It calls the real bridge
// for explanations, never runs code and never sends compile or save requests.
import assert from 'node:assert/strict';
import {stat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {openCjdiag} from './cjdiag-service.mjs';
import {release} from './cjdiag-release.mjs';
import {sourceSnapshot,readSourceResult} from '../web/source-capture.mjs';
import {fromConfirmedRecord} from '../web/cjdiag-review.mjs';
import {optionsForEditor} from '../web/cjdiag-choices.mjs';

assert.equal(process.argv.length,3,'Pass the --interop file from scripts/check-choices.py');
const path=process.argv[2];
assert.ok((await stat(path)).size<5*1024*1024);
const inputs=JSON.parse(await readFile(path,'utf8'));
assert.equal(inputs.kind,'cjdiag-choice-v1');
const specs=inputs.cases.map(r=>[r.case,r.snapshot.source,r.expected]);
assert.equal(createHash('sha256').update(JSON.stringify(specs)).digest('hex'),
  '250eb5cb7687fe0929df82b3c6d59c315920bd3e4a6504db8c44a6bc614cf99f');
const version=inputs.compiler[0].trim();
assert.match(version,/^Cangjie Compiler: 1\.0\.5 \(/);
const service=await openCjdiag(fileURLToPath(new URL('../',import.meta.url)));
assert.ok(service,'First build the pinned bridge');
let count=0,withheld=0;
for(const {case:id,snapshot,expected} of inputs.cases){
  const name='input.cj',source=await sourceSnapshot(name,snapshot.source);
  const record=await readSourceResult({schemaVersion:1,kind:'trusted-development-capture',producer:'trusted-local-source',
    capturedAt:new Date(0).toISOString(),source,
    compiler:{inputName:name,version,exitCode:snapshot.exitCode,timedOut:false,artifactCreated:false,
      stdout:'',stderr:snapshot.stderr},execution:{attempted:false,testStatus:'not_run'}},source);
  const report=await service.explain({record});
  const text=source.text.replace(/\r\n?/g,'\n');
  const options={name,text,version:release.version,token:'fixture',request:()=>assert.fail('unexpected network request')};
  const review=fromConfirmedRecord(options,record,report);
  const choices=optionsForEditor(text,report);
  assert.deepEqual(choices.map(c=>c.kind),Object.keys(expected),id);
  assert.equal(fromConfirmedRecord({...options,text:text+' '},record,report),null,id);
  assert.equal(fromConfirmedRecord(options,record,{...report,sourceSha256:'bad'}),null,id);
  if(!choices.length){assert.equal(review,null);withheld++;continue;}
  assert.deepEqual(review.choices,choices,id);
  assert.equal(review.candidate,null,id);
  await assert.rejects(review.choose(text,'wrong'),/选择/);
  for(const edit of choices){
    const {start,end,before,after,kind}=edit;
    assert.equal(text.slice(start,end),before,id);
    assert.equal(text.slice(0,start)+after+text.slice(end),expected[kind].replace(/\r\n?/g,'\n'),id);
    await assert.rejects(review.choose(text+' ',kind),/变化/);
    count++;
  }
}
assert.deepEqual([inputs.cases.length,count,withheld],[37,44,19]);
console.log('PASS: 18 explicit menus, 44 exact edits, 19 controls. Stale text and wrong keys stopped before compile.');
