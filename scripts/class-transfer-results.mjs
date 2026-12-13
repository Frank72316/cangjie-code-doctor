// Publish method names, ranks and counts, never program source or compiler logs.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {hash,root,readPublic,serialize,revision} from './class-transfer-materials.mjs';
import {evaluate} from './class-transfer.mjs';
import {signatureSnapshot,briefEntry} from './signature-snapshot.mjs';

const receipt='fc014988e3a8fd257469fd1b8da42de1cad10a9951944d3bc45da0bd16cf8316';
export async function transferView(base=root) {
  assert.equal(resolve(root),resolve(base));
  const replay=await evaluate();
  assert.equal(hash(await readPublic('result.json')),receipt);
  assert.equal(hash(serialize(replay)),receipt);
  const {entries}=await signatureSnapshot();
  const {stats,records,flow,compileCount,freezeSha256,checksSha256}=replay;
  const rows=records.map(r=>({
    id:r.id,line:r.line,family:r.owner+'.'+r.member,field:r.field,
    localized:r.legacyEvidence,rank:r.rank,
    docs:Object.fromEntries(['B','C','G'].map(a=>[a,r[a].map(id=>{
      const doc=briefEntry(entries.get(id));
      return {title:doc.title,signature:doc.declaration,hit:r.target.includes(id)};
    })]))
  }));
  return {stats,rows,excluded:{noSite:flow['no-site'].length,noTarget:flow['out-of-snapshot'].length},
    evidence:{receipt,freezeSha256,checksSha256,compileCount,revision,commit:'91588d873d405803525719239c26c8a511cf494b'}};
}
