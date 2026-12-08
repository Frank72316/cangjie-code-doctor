import test from 'node:test';
import assert from 'node:assert/strict';
import {access, mkdtemp, readFile, realpath, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {createStudentWorkspace} from '../scripts/student-trial.mjs';
import {NativeBridge, EXAMPLE_IDS} from '../scripts/native-bridge.mjs';
import {makeServer} from '../scripts/preview.mjs';
import {corpusSnapshot} from '../scripts/retrieval.mjs';

async function temporaryParent(t) {
  const parent = await mkdtemp(join(tmpdir(), 'doctor-trial-test-'));
  t.after(() => rm(parent, {recursive:true, force:true}));
  return realpath(parent);
}

test('a trial workspace contains the public task and versioned corpus without prior records or settings', async t => {
  const parent = await temporaryParent(t);
  const root = await createStudentWorkspace(parent);
  assert.equal(root, await realpath(root));
  assert.equal(dirname(root), parent);
  const publicInputs = ['data/cases/catalog.json', ...EXAMPLE_IDS.map(id => `examples/${id}.cj`)];
  for (const file of publicInputs) {
    const original = await readFile(new URL('../' + file, import.meta.url));
    assert.deepEqual(await readFile(join(root, file)), original);
  }
  const snapshot = await corpusSnapshot(root);
  assert.equal(snapshot.corpus.sdkVersion, '1.0.5');
  for (const excluded of ['.env.local', '.git', 'data/holdout', 'data/experiments', 'runs/revisions']) {
    await assert.rejects(access(join(root, excluded)), {code:'ENOENT'});
  }
});

async function openWorkbench(t, root) {
  const server = makeServer({bridge:new NativeBridge({root})});
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const health = await (await fetch(origin + '/api/health')).json();
  const headers = {'X-Doctor-Token':health.token, 'Content-Type':'application/json', Origin:origin};
  return (path, options = {}) => fetch(origin + path, {headers, ...options});
}

test('a later participant starts with an empty revision history while the previous edit stays in its session', async t => {
  const parent = await temporaryParent(t);
  const first = await createStudentWorkspace(parent);
  const requestA = await openWorkbench(t, first);
  const baseRecord = await (await requestA('/fixtures/type_mismatch.json')).json();
  const source = {name:baseRecord.source.name, text:baseRecord.source.text.replace('"three"', '3')};
  const saved = await requestA('/api/revisions', {
    method:'POST', body:JSON.stringify({baseRecord, source, confirmed:true})
  });
  assert.equal(saved.status, 200);
  const {revisionId} = await saved.json();

  const second = await createStudentWorkspace(parent);
  assert.notEqual(second, first);
  const requestB = await openWorkbench(t, second);
  const index = await requestB('/api/revisions');
  assert.equal(index.status, 200);
  assert.deepEqual(await index.json(), {revisions:[], unreadable:0});
  const missing = await requestB('/api/revisions/' + revisionId);
  assert.equal(missing.status, 404);
  const original = await requestA('/api/revisions/' + revisionId);
  assert.equal(original.status, 200);
  assert.equal((await original.json()).source.text, source.text);
});
