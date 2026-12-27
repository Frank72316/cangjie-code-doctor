// Replay cjc output through Doctor's installed, pinned library and the real
// browser edit validator. This script treats the entire fixture file as data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {stat,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {installedBridge,release} from './cjdiag-release.mjs';
import {runLocalProcess} from './local-process.mjs';
import {editPreview} from '../web/cjdiag-edits.mjs';

assert.equal(process.argv.length,3,'Usage: node scripts/check-cjdiag-previews.mjs interop.json');
const path=process.argv[2];
const file=await stat(path);
assert.ok(file.isFile()&&file.size<8*1024*1024);
const inputs=JSON.parse(await readFile(path,'utf8'));
const layouts=inputs.kind==='cjdiag-layout-v1';
if(layouts) {
  const specs=inputs.cases.map(r=>[r.case,r.layout,r.source,r.expected]);
  const fingerprint=createHash('sha256').update(JSON.stringify(specs)).digest('hex');
  assert.equal(fingerprint,'10e7deb5e1cd7cedc9d21420bc587f263013ec813a00152bee9f3752a9b32a15');
  assert.equal(fingerprint,inputs.fingerprint);
}else assert.equal(inputs.kind,'cjdiag-interop-v1');
assert.match(inputs.compiler[0],/^Cangjie Compiler: 1\.0\.5 \(/);
assert.equal(inputs.cases.length,layouts?128:188);
const bridge=await installedBridge(fileURLToPath(new URL('../',import.meta.url)));
const hex=s=>Buffer.from(s,'utf8').toString('hex');
const ids=new Set(),kinds=new Set(),failures=[];
const normalize=s=>s.replaceAll('\r\n','\n');
let accepted=0,declined=0;
for(const row of inputs.cases) {
  const id=layouts?row.case+'/'+row.layout:row.case;
  assert.ok(/^[a-z0-9_]+$/.test(row.case) && !ids.has(id));
  ids.add(id);
  assert.ok(typeof row.source==='string' && Buffer.byteLength(row.source)<=65536 &&
    typeof row.stderr==='string' && Buffer.byteLength(row.stderr)<=1048576);
  assert.equal(row.exitCode,1,row.case);
  const stdin=[row.exitCode,hex(row.source),hex(row.stderr),'end'].join('\n');
  const processResult=await runLocalProcess(bridge.executable,['--explain'],{
    cwd:bridge.dir,stdin,timeout:10000,maxOutput:256*1024,sdkLibraries:true
  });
  assert.equal(processResult.exitCode,0,row.case+' / library process');
  const report=JSON.parse(Buffer.from(processResult.stdout,'base64').toString('utf8'));
  assert.equal(report.libraryVersion,release.version);
  assert.equal(report.status,'compile_failed',row.case);
  const issues=report.issues.filter(item=>item.severity==='error');
  assert.ok(issues.length,row.case);
  const changes=issues.filter(item=>item.suggestion);
  // The layout file also carries the JavaScript example's inspector output.
  // Ignore it. The installed bridge must reproduce the expected copy itself.
  const wanted=layouts?row.expected!==null:!!row.proposal;
  if(!wanted) {
    if(row.expected!==null || changes.length || issues.some(i=>editPreview(row.source,i)))failures.push(id+' / unexpected edit');
    declined++;
    continue;
  }
  const kind=layouts?issues[0].suggestion?.kind:row.proposal;
  if(!issues[0].suggestion || changes.some(i=>i.suggestion.kind!==kind||!i.matched)){
    failures.push(id+' / no matched suggestion');continue;
  }
  const source=normalize(row.source);
  for(const item of changes){
    const patch=editPreview(source,item);
    if(!patch || patch.changed!==normalize(row.expected)){
      failures.push(id+' / '+kind+' / preview mismatch');break;
    }
    // Retargeting the same payload to an impossible UTF-16 line must fail.
    const shifted={...item.suggestion,range:{start:{line:90000,character:0},end:{line:90000,character:0}}};
    assert.equal(editPreview(source,{...item,suggestion:shifted}),null,row.case);
  }
  accepted++;
  kinds.add(kind);
}
assert.deepEqual(failures,[]);
assert.equal(accepted,layouts?96:92);
assert.equal(declined,layouts?32:96);
assert.equal(kinds.size,layouts?10:28);
console.log('PASS cjdiag '+release.version+': '+ids.size+' real compiler inputs, '+accepted+
  ' exact previews in '+kinds.size+' categories, '+declined+' controls without edits. No programs executed.');
