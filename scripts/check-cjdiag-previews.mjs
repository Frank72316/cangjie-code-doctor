// Replay cjc output through Doctor's installed, pinned library and the real
// browser edit validator. This script treats the entire fixture file as data.
import assert from 'node:assert/strict';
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
assert.equal(inputs.kind,'cjdiag-interop-v1');
assert.match(inputs.compiler[0],/^Cangjie Compiler: 1\.0\.5 \(/);
assert.equal(inputs.cases.length,188);
const bridge=await installedBridge(fileURLToPath(new URL('../',import.meta.url)));
const hex=s=>Buffer.from(s,'utf8').toString('hex');
const ids=new Set(),kinds=new Set(),failures=[];
const normalize=s=>s.replaceAll('\r\n','\n');
let accepted=0,declined=0;
for(const row of inputs.cases) {
  assert.ok(/^[a-z0-9_]+$/.test(row.case) && !ids.has(row.case));
  ids.add(row.case);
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
  if(!row.proposal) {
    if(row.expected!==null || changes.length || issues.some(i=>editPreview(row.source,i)))failures.push(row.case+' / unexpected edit');
    declined++;
    continue;
  }
  if(!issues[0].suggestion || changes.some(i=>i.suggestion.kind!==row.proposal||!i.matched)){
    failures.push(row.case+' / no matched suggestion');continue;
  }
  const source=normalize(row.source);
  for(const item of changes){
    const patch=editPreview(source,item);
    if(!patch || patch.changed!==normalize(row.expected)){
      failures.push(row.case+' / '+row.proposal+' / preview mismatch');break;
    }
    // Retargeting the same payload to an impossible UTF-16 line must fail.
    const shifted={...item.suggestion,range:{start:{line:90000,character:0},end:{line:90000,character:0}}};
    assert.equal(editPreview(source,{...item,suggestion:shifted}),null,row.case);
  }
  accepted++;
  kinds.add(row.proposal);
}
assert.deepEqual(failures,[]);
assert.equal(accepted,92);
assert.equal(declined,96);
assert.equal(kinds.size,28);
console.log('PASS cjdiag '+release.version+': '+ids.size+' real compiler inputs, '+accepted+
  ' exact previews in '+kinds.size+' categories, '+declined+' controls without edits. No programs executed.');
