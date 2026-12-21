// The research loader and its two input archives are frozen. A standalone
// workbench may ship just their merged public SDK documentation instead.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {signatureDigest,signatureSnapshot} from './signature-snapshot.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
export async function workbenchSignatures(directory=root) {
  let packed;
  try { packed=await readFile(join(directory,'data','docs','api-signatures-1.0.5.json')); }
  catch(e) {
    if(e.code==='ENOENT')return signatureSnapshot(directory);
    throw e;
  }
  assert.equal(createHash('sha256').update(packed).digest('hex'),signatureDigest,'Packaged SDK declarations changed');
  const text=packed.toString('utf8'),corpus=JSON.parse(text);
  return {text,corpus,entries:new Map(corpus.documents.map(d=>[d.id,d]))};
}
