import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

export const revision = 'c6aa169ce8c6aaeb65cb1262bddb3700aebe8cb9';
const sourceDirs = ['2026-11-26-api-evidence','2026-11-27-api-families'];
const digest = bytes=>createHash('sha256').update(bytes).digest('hex');

export async function corpusSnapshot() {
  const entries = new Map(), manifests = [];
  for (const name of sourceDirs) {
    const folder=join('docs/experiments',name);
    const [source,raw]=await Promise.all(['sources.json','corpus.json'].map(f=>readFile(join(folder,f))));
    const manifest=JSON.parse(source), index=JSON.parse(raw);
    assert.equal(manifest.corpusSha256,digest(raw));
    assert.equal(manifest.repository,'https://github.com/cangjielanguage/cangjie_runtime');
    assert.equal(manifest.revision,revision);
    assert.equal(index.sourceRevision,revision);
    assert.equal(index.sdkVersion,'1.0.5');
    assert.equal(index.documents.length,manifest.entries);
    manifests.push({folder:name,corpusSha256:digest(raw),manifestSha256:digest(source),entries:manifest.entries});
    for (const d of index.documents) {
      const prefix=manifest.repository+'/blob/'+revision+'/';
      assert.ok(d.url.startsWith(prefix));
      const [path,lines]=d.url.slice(prefix.length).split('#');
      assert.match(lines,/^L[0-9]+-L[0-9]+$/);
      assert.ok(Object.hasOwn(manifest.sourceSha256,path));
      if (entries.has(d.id)) assert.deepEqual(d,entries.get(d.id),'Conflicting API entries: '+d.id);
      else entries.set(d.id,d);
    }
  }
  assert.equal(entries.size,339);
  const corpus={schemaVersion:1,sdkVersion:'1.0.5',snapshotId:'type-api-merged-1',
    sourceRevision:revision,documents:[...entries.values()]};
  const text=JSON.stringify(corpus)+'\n';
  assert.ok(Buffer.byteLength(text)<=262144);
  return {corpus,text,manifests};
}
