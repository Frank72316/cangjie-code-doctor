// Loader for the workbench: no dependence on the launch directory and no study
// inputs, answer keys or model candidates are loaded into a live diagnosis.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const appRoot=fileURLToPath(new URL('../',import.meta.url));
const revision='c6aa169ce8c6aaeb65cb1262bddb3700aebe8cb9';
export const signatureDigest='2ccdad13f6cfb36310ad71fe96d44d06362cfc6ba9e3767f9962731470bf098f';
const sha=b=>createHash('sha256').update(b).digest('hex');
const sources=[
  ['2026-11-26-api-evidence','00b505e96dea65454eabb1473500df506c832b52977e6c227f7e8364339253d9'],
  ['2026-11-27-api-families','ff085d90d124bf905c2b96c326fc38bd82feab64a3f1f7f5ee36e2ccb2bc1b59']
];

export async function signatureSnapshot(root=appRoot) {
  const entries=new Map();
  for (const [name,expected] of sources) {
    const bytes=await readFile(join(root,'docs','experiments',name,'corpus.json'));
    assert.equal(sha(bytes),expected,'SDK source file changed');
    const index=JSON.parse(bytes);
    assert.equal(index.sourceRevision,revision);
    assert.equal(index.sdkVersion,'1.0.5');
    for (const entry of index.documents) {
      assert.ok(entry.url.startsWith('https://github.com/cangjielanguage/cangjie_runtime/blob/'+revision+'/'));
      if(entries.has(entry.id)) assert.deepEqual(entries.get(entry.id),entry);
      else entries.set(entry.id,entry);
    }
  }
  const corpus={schemaVersion:1,sdkVersion:'1.0.5',snapshotId:'type-api-merged-1',
    sourceRevision:revision,documents:[...entries.values()]};
  const text=JSON.stringify(corpus)+'\n';
  assert.equal(sha(text),signatureDigest);
  return {text,corpus,entries};
}

export function briefEntry(d) {
  const parts=d.text.split('\x60\x60\x60');
  const declaration=parts[1]?.replace(/^cangjie\s*/,'').split('\n')[0].trim()||'';
  const description=(parts[2]??'').trim().split('\n')[0].replace(/^功能[：:]\s*/,'')
    .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replaceAll('\\','').replaceAll('\x60','');
  return {id:d.id,title:d.title,section:d.section.replaceAll('\\',''),declaration,description,url:d.url};
}
