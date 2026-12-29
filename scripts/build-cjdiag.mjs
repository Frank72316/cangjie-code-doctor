// Stages only the dependency-free library and this repository's fixed bridge.
// No npm or Maven packages, no hooks, no compiler invocation on user source.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {exeName, hashFile, installedBridge, release, starterName, starterHash, readStarter, batchName, batchHash, readBatchProject} from './cjdiag-release.mjs';
import {assembleStarter,assembleBatch} from './make-cjdiag-starter.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (file, args, cwd) => execFileSync(file, args, {
  cwd, encoding:'utf8', windowsHide:true, timeout:180000, stdio:['ignore','pipe','inherit'],
  env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'}
});

async function files(project, library) {
  const src = join(project,'src');
  assert.ok((await lstat(src)).isDirectory(),'Expected a source directory');
  const paths = ['cjpm.toml', ...(library ? ['LICENSE'] : []),
    ...(await readdir(src)).filter(n=>n.endsWith('.cj') && !n.endsWith('_test.cj')).sort().map(n=>'src/'+n)];
  const values = new Map();
  const hash = createHash('sha256');
  for (const name of paths) {
    const file = join(project,name);
    assert.ok((await lstat(file)).isFile(),'Symlinks are not accepted');
    const data = (await readFile(file,'utf8')).replaceAll('\r\n','\n');
    hash.update(name+'\0'+Buffer.byteLength(data)+'\0'+data);
    values.set(name,data);
  }
  const digest = hash.digest('hex');
  if (library) assert.equal(digest, release.sourceDigest,
    'cjdiag source differs from v'+release.version+'. Use --from-gitcode for the pinned release.');
  return {values,digest};
}

async function stage(snapshot,dest) {
  await mkdir(join(dest,'src'),{recursive:true});
  for (const [name,data] of snapshot.values) await writeFile(join(dest,name),data);
}

export async function withBridge(library,fn) {
  const base = resolve(/^[\x20-\x7e]+$/.test(tmpdir()) ? tmpdir() :
    process.platform === 'win32' ? join(process.env.SystemRoot,'Temp') : '/tmp');
  assert.match(base,/^[\x20-\x7e]+$/,'Use an ASCII temp directory for cjc');
  const scratch = await mkdtemp(join(base,'doctor-cjdiag-'));
  try {
    if (library === '--from-gitcode') {
      library = join(scratch,'upstream');
      run('git',['clone','--depth','1','--branch','v'+release.version,'--single-branch',release.origin,library], scratch);
      assert.equal(run('git',['rev-parse','HEAD'],library).trim(),release.commit,'Unexpected cjdiag tag target');
    }
    const snapshot = await files(library,true);
    const adapter = await files(join(root,'scripts','cjdiag-bridge'),false);
    const cwd = join(scratch,'consumer');
    await stage(snapshot,join(scratch,'cjdiag'));
    await stage(adapter,cwd);
    run('cjpm',['build','--skip-script'],cwd);
    const executable = join(cwd,'target','release','bin',process.platform === 'win32' ? 'main.exe' : 'main');
    assert.equal(run(executable,['--version'],cwd).trim(),release.version,'Unexpected bridge version');
    return await fn({cwd,executable,sourceDir:library,adapter:adapter.digest,license:snapshot.values.get('LICENSE')});
  } finally {
    assert.ok(dirname(scratch) === base && /^doctor-cjdiag-[A-Za-z0-9]{6}$/.test(basename(scratch)));
    await rm(scratch,{recursive:true,force:true,maxRetries:3});
  }
}

// Verify the separately versioned batch project without running it or build scripts.
async function batchProject(library){
  const dir=join(root,'target','debug');
  const pack=await assembleBatch(library);
  assert.equal(pack.sha256,batchHash,'Batch sources differ from the pinned release.');
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,batchName),pack.bytes);
  await readBatchProject(join(dir,batchName));
}

async function install(args) {
  if(args[0]==='--batch-only'){
    assert.ok(args.length<=2 && !args[1]?.startsWith('-'),'Usage: node scripts/build-cjdiag.mjs --batch-only [../cjdiag]');
    await batchProject(resolve(args[1]??join(root,'..','cjdiag')));
    console.log('Verified '+batchName+' from local source, without invoking the compiler.');
    return;
  }
  const auto = args[0] === '--if-available';
  if (auto) args.shift();
  assert.ok(args.length <= 1 && (!args[0]?.startsWith('-') || args[0] === '--from-gitcode'),
    'Usage: node scripts/build-cjdiag.mjs [../cjdiag | --from-gitcode | --if-available]');
  const local=resolve(args[0]??join(root,'..','cjdiag'));
  if(args[0]!=='--from-gitcode' &&
     !await readBatchProject(join(root,'target','debug',batchName)).then(()=>true).catch(()=>false) &&
     await lstat(join(local,'examples','batch','src','next_step.cj')).then(s=>s.isFile()).catch(()=>false)){
    try{await batchProject(local);}
    catch{console.warn('批量工程包版本核对未通过，单份诊断仍可使用。');}
  }
  if (auto) {
    const existing = await installedBridge(root).catch(()=>null);
    if (existing && existing.info.adapter === (await files(join(root,'scripts','cjdiag-bridge'),false)).digest &&
        await readStarter(join(existing.dir,starterName)).then(()=>true).catch(()=>false)) return;
  }
  const library = args[0] === '--from-gitcode' ? args[0] : resolve(args[0] ?? join(root,'..','cjdiag'));
  if (auto && !await lstat(join(library,'cjpm.toml')).then(s=>s.isFile()).catch(()=>false)) return;
  await withBridge(library, async ({executable,adapter,license,sourceDir})=>{
    const dir = join(root,'target','debug');
    await mkdir(dir,{recursive:true});
    if(args[0]==='--from-gitcode')await batchProject(sourceDir);
    const executableDigest = await hashFile(executable);
    await copyFile(executable,join(dir,exeName));
    await writeFile(join(dir,'cjdiag-LICENSE.txt'),license);
    await writeFile(join(dir,'cjdiag-bridge.json'),JSON.stringify({...release,adapter,executableDigest},null,2)+'\n');
    await installedBridge(root);
    try {
      const pack=await assembleStarter(sourceDir);
      assert.equal(pack.sha256,starterHash,'Starter sources differ from the pinned release');
      await writeFile(join(dir,starterName),pack.bytes);
      await readStarter(join(dir,starterName));
    }catch(error){
      if(!auto)throw error;
      console.warn('cjdiag 示例工程暂不可用，已保留本地诊断。');
    }
    console.log('Doctor + cjdiag '+release.version+' ready. No student program was compiled or run.');
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  install(process.argv.slice(2)).catch(e=>{console.error(e.message); process.exitCode=1;});
}
