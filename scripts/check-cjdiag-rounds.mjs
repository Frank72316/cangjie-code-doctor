// Replay the independently compiled snapshots, never compile or run a file
// supplied to this script. Both the Doctor bridge and UI recompute all edits.
import assert from 'node:assert/strict';
import {readFile,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {openCjdiag} from './cjdiag-service.mjs';
import {release} from './cjdiag-release.mjs';
import {reviewConfirmedSource} from '../web/cjdiag-review.mjs';
import {sourceSnapshot} from '../web/source-capture.mjs';

const path=process.argv[2], root=fileURLToPath(new URL('../',import.meta.url));
assert.equal(process.argv.length,3,'Pass the --interop file from scripts/check-review.py');
assert.ok((await stat(path)).size<12*1024*1024);
const info=JSON.parse(await readFile(path,'utf8'));
assert.equal(info.kind,'cjdiag-review-v1');
const version=info.compiler[0].trim();
assert.match(version,/^Cangjie Compiler: 1\.0\.5 \(/);
assert.equal(info.cases.length,54);
assert.equal(new Set(info.cases.map(x=>x.case)).size,info.cases.length);
const service=await openCjdiag(root);
assert.ok(service,'First build the pinned cjdiag bridge');
let accepted=0,snapshots=0;
for(const row of info.cases) {
  const name='input.cj';
  let at=0;
  assert.ok(row.snapshots.length>0 && row.snapshots.length<=4,row.case);
  const request=async(url,{method,headers,body})=>{
    assert.equal(method,'POST');
    assert.equal(headers['X-Doctor-Token'],'offline-fixture');
    const input=JSON.parse(body);
    if(url==='/api/cjdiag')return Response.json(await service.explain(input));
    assert.equal(url,'/api/local-sources','Unexpected request '+url);
    const item=row.snapshots[at++];
    assert.ok(item && [0,1].includes(item.exitCode),row.case);
    assert.deepEqual(input,{source:await sourceSnapshot(name,item.source),confirmed:true},row.case+' snapshot '+at);
    return Response.json({schemaVersion:1,kind:'trusted-development-capture',producer:'trusted-local-source',
      capturedAt:new Date(0).toISOString(),source:input.source,
      compiler:{inputName:name,version,exitCode:item.exitCode,timedOut:false,artifactCreated:item.exitCode===0,
        stdout:'',stderr:item.stderr},execution:{attempted:false,testStatus:'not_run'}});
  };
  const result=await reviewConfirmedSource({name,text:row.snapshots[0].source,token:'offline-fixture',
    version:release.version,request});
  assert.equal(result.state,row.state,row.case+' / '+result.state);
  assert.deepEqual(result.steps.map(s=>s.changes.length),row.edits,row.case);
  assert.equal(at,row.snapshots.length,row.case);
  assert.equal(result.candidate,row.state==='verified'?row.snapshots.at(-1).source:null,row.case);
  if(result.candidate!==null)accepted++;
  snapshots+=at;
}
assert.equal(accepted,26);
assert.equal(snapshots,91);
console.log('PASS: 54 reviews, 91 exact snapshots, 26 compiled copies, no program execution.');
