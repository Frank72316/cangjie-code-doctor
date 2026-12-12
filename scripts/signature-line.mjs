// Post-primary experiment. Convert ONLY the original B and C inputs, without
// consulting labels, candidate programs, response IDs, scores, or private tests.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {pairedRepairStudy,checkSignatureDesign,studyFile} from './paired-repair-study.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const json=v=>JSON.stringify(v,null,2)+'\n';
export function reducePrompt(text) {
  const {documents,...original}=JSON.parse(text);
  const [top]=documents;
  const declaration=top.text.match(/\x60\x60\x60cangjie\s*\n([^\n]+)/)?.[1]?.trim();
  assert.ok(/^public .+/.test(declaration),'No public declaration in first receipt');
  return JSON.stringify({...original,documents:[{title:top.title,text:declaration}]});
}

async function design(study) {
  const read=name=>readFile(join(study.sharedFolder,name));
  const [rawFreeze,base,protocol,tasks]=await Promise.all([read('freeze.json'),read('inputs.json'),
    readFile(studyFile(study,'protocol.md')),read('tasks.json')]);
  assert.equal(hash(rawFreeze),study.parentFreeze);
  const f=JSON.parse(rawFreeze);
  assert.equal(hash(base),f.inputsSha256);assert.equal(hash(tasks),f.tasksSha256);
  const inputs=JSON.parse(base).map(r=>({caseId:r.caseId,E:reducePrompt(r.B),F:reducePrompt(r.C)}));
  const {createdAt,kind,calls,arms,capCNY,schedule,inputsSha256,protocolSha256,maxExcerptCodePoints,...unchanged}=f;
  const freeze={...unchanged,kind:'signature-line-pair',parentFreeze:study.parentFreeze,parentInputsSha256:inputsSha256,
    arms:study.arms,calls:inputs.length*2,capCNY:study.capMicros/1e6,protocolSha256:hash(protocol),inputsSha256:hash(json(inputs)),
    schedule:inputs.flatMap((t,i)=>study.orderAt(i).map(arm=>({caseId:t.caseId,arm})))};
  checkSignatureDesign(study,freeze,JSON.parse(tasks),inputs);
  return {freeze,inputs};
}
export async function verifyLineInputs(study,{createdAt,...freeze},inputs) {
  assert.ok(study.compressed && Number.isFinite(Date.parse(createdAt)));
  const expected=await design(study);
  assert.deepEqual(freeze,expected.freeze);
  assert.deepEqual(inputs,expected.inputs);
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const study=pairedRepairStudy('signature-line');
  const file=name=>studyFile(study,name);
  const {freeze,inputs}=await design(study);
  if(process.argv.includes('--freeze')){
    await writeFile(file('inputs.json'),json(inputs),{flag:'wx'});
    await writeFile(file('freeze.json'),json({...freeze,createdAt:new Date().toISOString()}),{flag:'wx'});
  }
  const bytes=await readFile(file('freeze.json'));
  await verifyLineInputs(study,JSON.parse(bytes),JSON.parse(await readFile(file('inputs.json'))));
  console.log(JSON.stringify({tasks:inputs.length,calls:freeze.calls,identical:inputs.filter(t=>t.E===t.F).length,freezeSha256:hash(bytes)}));
}
