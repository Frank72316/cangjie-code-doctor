// Post-hoc test sensitivity study. All edits are fixed by the public parent
// program. No hidden example or expected result is consulted to pick an edit.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {pairedRepairStudy} from './paired-repair-study.mjs';

export const root=fileURLToPath(new URL('../',import.meta.url));
export const folder='docs/experiments/2026-12-13-test-strength';
export const sha=v=>createHash('sha256').update(v).digest('hex');
export const json=v=>JSON.stringify(v,null,2)+'\n';
export const operators=['swap','cap','literal'];
const parent=pairedRepairStudy('api-replication');
const header='func solve(a: Int64, b: Int64): Int64 {';

// Narrow recognizer for these exact locked programs only, never arbitrary input.
export function edits(code) {
  assert.ok(code.split(header).length===2 && !/\/[*/]|\x27|\x24\{|doctorEdgeInput/.test(code));
  const at=code.indexOf(header)+header.length;
  const body=code.slice(at);
  const masked=body.replace(/"(?:[^"\\]|\\.)*"/g,s=>' '.repeat(s.length));
  assert.ok(!masked.includes('"'));
  const match=/\b\d+\b/.exec(masked);
  const swap=code.replace(header,'func solve(b: Int64, a: Int64): Int64 {');
  const cap=code.replace(header,header.replace('(a:', '(doctorEdgeInput:')+
    '\n    let a: Int64 = if (doctorEdgeInput > 8) { 8 } else { doctorEdgeInput }');
  const out={swap,cap};
  if(match) {
    const before=match[0],after=String(Number(before)+1),pos=at+match.index;
    assert.ok(Number.isSafeInteger(Number(after)));
    out.literal=code.slice(0,pos)+after+code.slice(pos+before.length);
  }
  return out;
}

export async function buildPlan(base=root) {
  const get=(where,file)=>readFile(join(base,where,file));
  const [pack,score,frozen,protocol]=await Promise.all([get(parent.folder,'candidates.json'),
    get(parent.folder,'score.json'),get(parent.folder,'freeze.json'),get(folder,'protocol.md')]);
  assert.equal(sha(pack),'1d024988c7249fb014ee1a4c500f2189e1ff47f8b8f99250d7f4772f7ece2640');
  assert.equal(sha(score),'688bfdaf6ca5e82d7ac228bce080ed3c992717b8f8b9dddda05f0561895ed6b3');
  assert.equal(sha(frozen),'67859083144317bd9e26fe9dd9554209e661c5ee5c39dbfd0cdf2abeb2a38c8a');
  const results=JSON.parse(pack).results;
  const included=[],excluded=[],programs=[];
  for(const t of JSON.parse(score).rows) {
    const arm=parent.arms.find(a=>t[a].passed),id=t.caseId;
    if(!arm){excluded.push(id);continue;}
    const r=results.find(c=>c.caseId===id && c.arm===arm);
    assert.ok(r && sha(r.code)===r.codeSha256);
    const codes={control:r.code,...edits(r.code)};
    const hashes=Object.fromEntries(Object.entries(codes).map(([k,v])=>[k,sha(v)]));
    assert.equal(new Set(Object.values(hashes)).size,Object.keys(hashes).length);
    included.push({id,arm,hashes});
    programs.push({id,arm,codes});
  }
  assert.equal(included.length,46);
  assert.deepEqual(excluded.slice().sort(),['clock-queue','feed-cutout']);
  const manifest={schemaVersion:1,kind:'bounded-domain-mutation',sdk:'1.0.5',parentFreezeSha256:sha(frozen),
    parentScoreSha256:sha(score),parentPackSha256:sha(pack),protocolSha256:sha(protocol),
    priority:parent.arms,batchSizes:[8,30,30,32],operators,included,excluded};
  return {manifest,programs};
}

export async function verifyPlan(base=root) {
  const plan=await buildPlan(base),buf=await readFile(join(base,folder,'plan.json'));
  assert.equal(sha(buf),sha(json(plan.manifest)),'Plan or code changed after lock');
  return {...plan,planSha256:sha(buf)};
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  if(process.argv.includes('--freeze')){
    const {manifest}=await buildPlan();
    await writeFile(join(root,folder,'plan.json'),json(manifest),{flag:'wx'});
  }
  const {manifest:m,planSha256}=await verifyPlan();
  console.log(JSON.stringify({bases:m.included.length,excluded:m.excluded,
    operators:Object.fromEntries(operators.map(k=>[k,m.included.filter(t=>t.hashes[k]).length])),
    planSha256}));
}
