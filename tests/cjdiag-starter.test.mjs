import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {makeServer} from '../scripts/preview.mjs';
import {readStarter,release,starterHash,starterName,starterSize,editorRelease,batchRelease,batchName,batchSize,batchHash,readBatchProject} from '../scripts/cjdiag-release.mjs';
import {programs} from '../web/library-programs.mjs';
import {createHash} from 'node:crypto';

const endpoint='/downloads/cjdiag-starter.zip',batchEndpoint='/downloads/cjdiag-batch.zip';
async function start(t,options){
  const server=makeServer(options);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return (path,method='GET')=>fetch('http://127.0.0.1:'+server.address().port+path,{method});
}

test('library route, fixed examples and both versioned installation paths are reachable',async t=>{
  const get=await start(t,{workbenchTheme:'voxel'});
  const response=await get('/library?refresh=1');
  assert.equal(response.status,200);
  const page=await response.text();
  assert.match(page,/<body data-page="library" data-theme="voxel">/);
  assert.match(page,/class="nav-item" href="\/library"/);
  assert.ok(page.includes('download="'+starterName+'"'));
  assert.ok(page.includes('download="'+batchName+'"'));
  assert.equal(batchName,'cjdiag-'+batchRelease.tag.replace('-v','-')+'.zip');
  assert.ok(page.includes('/blob/'+editorRelease.tag+'/docs/vscode.md'));
  assert.ok(page.includes('/blob/'+batchRelease.tag+'/examples/batch/README.md'));
  assert.match(batchRelease.commit,/^[a-f0-9]{40}$/);
  for(const asset of ['source-batch','batch-panel','batch-copies','batch-report','batch-guidance','together','together-panel']){
    const response=await get('/'+asset+'.mjs');
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/javascript/);
  }
  const js=await (await get('/library.mjs')).text();
  assert.ok(js.includes('git = "'+release.origin+'", tag = "v'+release.version+'"'));
  assert.ok(js.includes('path = "../cjdiag"'));
  assert.equal((await get('/library.css')).status,200);
  assert.equal((await get('/library-programs.mjs')).status,200);
  assert.deepEqual(Object.keys(programs),['singlefile','review','decisions','arguments','together']);
  for(const [id,p] of Object.entries(programs)){
    assert.ok(page.includes('value="'+id+'"'));
    assert.ok(p.source.startsWith('package '+id+'\n\nimport cjdiag.compiler.*'));
    assert.ok(p.expected.trim().length>10);
  }
  for(const path of [endpoint+'/source','/downloads/'+starterName,'/downloads/cjdiag-source.zip','/target/debug/'+starterName])
    assert.equal((await get(path)).status,404,path);
  assert.equal((await get(endpoint,'POST')).status,405);
  assert.equal((await get(batchEndpoint,'POST')).status,405);
  for(const path of [batchEndpoint+'/extra','/downloads/'+batchName,'/target/debug/'+batchName])
    assert.equal((await get(path)).status,404,path);
});

test('the original student session has no library page or package',async t=>{
  const get=await start(t,{studentTrial:true,workbenchTheme:'voxel'});
  const page=await (await get('/tutorial')).text();
  assert.doesNotMatch(page,/href="\/library"|id="library"|开源库接入/);
  for(const path of ['/library',endpoint,batchEndpoint]){
    for(const method of ['GET','HEAD'])assert.equal((await get(path,method)).status,404);
  }
});

test('missing, truncated, same-length substituted and non-file packages are rejected',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'doctor-starter-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const bad=join(dir,starterName);
  await assert.rejects(readStarter(bad),{code:'ENOENT'});
  await assert.rejects(readStarter(dir),/不完整/);
  await writeFile(bad,'wrong');
  await assert.rejects(readStarter(bad),/不完整/);
  await writeFile(bad,Buffer.alloc(starterSize));
  await assert.rejects(readStarter(bad),/版本不一致/);
  await assert.rejects(readBatchProject(bad),/不完整/);
  await writeFile(bad,Buffer.alloc(batchSize));
  await assert.rejects(readBatchProject(bad),/版本不一致/);
});

test('offline demo serves exactly the digest-checked example bytes and no HEAD body',
  {skip:process.env.DOCTOR_TEST_CJDIAG!=='1'},async t=>{
  const get=await start(t,{studentTrial:true,offlineDemo:true,workbenchTheme:'voxel'});
  assert.equal((await get('/library')).status,200);
  const head=await get(endpoint,'HEAD');
  assert.equal(head.status,200);
  assert.equal(head.headers.get('content-type'),'application/zip');
  assert.equal(head.headers.get('content-length'),String(starterSize));
  assert.equal(head.headers.get('content-disposition'),'attachment; filename="'+starterName+'"');
  assert.equal(await head.text(),'');
  const file=await get(endpoint);
  assert.equal(createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'),starterHash);
});

test('both regular and offline modes serve the fixed batch project without reading request parameters',
  {skip:process.env.DOCTOR_TEST_BATCH!=='1'},async t=>{
  for(const mode of [{},{studentTrial:true,offlineDemo:true}]){
    const get=await start(t,{...mode,workbenchTheme:'voxel'});
    const head=await get(batchEndpoint,'HEAD');
    assert.equal(head.status,200);
    assert.equal(head.headers.get('content-type'),'application/zip');
    assert.equal(head.headers.get('content-length'),String(batchSize));
    assert.equal(head.headers.get('content-disposition'),'attachment; filename="'+batchName+'"');
    assert.equal(await head.text(),'');
    const file=await get(batchEndpoint+'?path=other.cj&version=latest');
    assert.equal(file.status,200);
    assert.equal(createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'),batchHash);
  }
});
