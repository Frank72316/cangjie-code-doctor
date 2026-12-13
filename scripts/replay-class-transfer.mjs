// Cangjie 1.0.5 on Windows may reject a non-ASCII absolute path before
// reading a query. Stage a byte-identical public bundle in a temporary folder.
// Default mode uses recorded diagnostics. --recompile checks fresh compiler
// receipts against the originals. The external programs are never executed.
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {dirname,join,resolve,sep,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {runNative} from './native-bridge.mjs';
import {hash,root,folder,lockedClassInputs,readPublic} from './class-transfer-materials.mjs';
const command=process.argv[2]??'--replay';
assert.ok(['--rank','--replay','--recompile'].includes(command));
const {m,freezeSha256}=await lockedClassInputs();
assert.equal(freezeSha256,'067a28ea06e1993eb0948140db99ee6379c0d94efeaa4f0eb2b4eb33b063bfe4');
const checks=await readPublic('checks.json');
assert.equal(hash(checks),'37d1f29958b92a8e1cd31e4b6d4ea67d3e1c7b23b3ea42137008028bcbfaeacb');
const parent=resolve(tmpdir());
const work=await mkdtemp(join(parent,'doctor-transfer-'));
const copied=new Set();

async function copy(name) {
  if(copied.has(name))return;
  assert.ok(!name.split(/[\\/]/).includes('..') && resolve(work,name).startsWith(work+sep));
  const from=join(root,name),to=join(work,name);
  await mkdir(dirname(to),{recursive:true});
  await copyFile(from,to);
  copied.add(name);
  const data=await readFile(to);
  assert.equal(hash(data),hash(await readFile(from)));
  if(name.endsWith('.mjs')){
    for(const [,dep] of data.toString('utf8').matchAll(/\bfrom\s*['"](\.\.?\/[^'"]+\.mjs)['"]/g)){
      const fname=relative(root,resolve(dirname(from),dep)).replaceAll('\\','/');
      assert.match(fname,/^(?:web|scripts)\/[\w-]+\.mjs$/);
      await copy(fname);
    }
  }
}
try{
  assert.ok(process.platform!=='win32'||/^[\x20-\x7e]+$/.test(work),'Set TEMP to an ASCII path.');
  const bin='target/debug/doctor'+(process.platform==='win32'?'.exe':'');
  for(const name of [...Object.keys(m.fileHashes),folder+'/freeze.json',bin,
    'docs/experiments/2026-11-26-api-evidence/corpus.json','docs/experiments/2026-11-27-api-families/corpus.json'])await copy(name);
  if(command!=='--recompile')await copy(folder+'/checks.json');
  if(command==='--replay')await copy(folder+'/result.json');
  const run=async step=>{
    const res=await runNative(process.execPath,['scripts/class-transfer.mjs',step],{cwd:work,timeout:480000});
    assert.ok(!res.reason && !res.signal && res.code===0,res.reason||res.stderr.slice(0,1500));
    console.log(res.stdout.trim());
  };
  if(command==='--recompile'){
    await run('--collect');
    const fresh=JSON.parse(await readFile(join(work,folder,'checks.json')));
    const brief=log=>log.rows.map(t=>[t.id,...['original','type','missing'].map(k=>{
      const {sha256,exitCode,artifactCreated,errors}=t[k];
      return {sha256,exitCode,artifactCreated,errors};
    })]);
    assert.equal(fresh.freezeSha256,freezeSha256);
    assert.equal(fresh.executed,false);
    assert.deepEqual(brief(fresh),brief(JSON.parse(checks)),'Normalized compilation changed');
    await run('--rank');
    const ranked=JSON.parse(await readFile(join(work,folder,'result.json')));
    const {checksSha256:expectedChecks,...original}=JSON.parse(await readPublic('result.json'));
    const {checksSha256:currentChecks,...actual}=ranked;
    assert.equal(expectedChecks,hash(checks));
    assert.equal(currentChecks,hash(await readFile(join(work,folder,'checks.json'))));
    assert.deepEqual(actual,original,'Scoring changed after recompilation');
    console.log('Matched sources, normalized diagnostics and all per-class results on '+fresh.platform+'.');
  }else{
    await run(command);
    const bytes=await readFile(join(work,folder,'result.json')),data=JSON.parse(bytes);
    assert.equal(data.freezeSha256,freezeSha256);
    assert.equal(data.checksSha256,hash(checks));
    if(command==='--rank')await writeFile(join(root,folder,'result.json'),bytes,{flag:'wx'});
  }
} finally {
  // Only the new, unique directory just allocated by this invocation.
  assert.ok(dirname(work)===parent && /^doctor-transfer-[a-zA-Z0-9]{6}$/.test(relative(parent,work)));
  await rm(work,{recursive:true,force:false,maxRetries:3});
}
