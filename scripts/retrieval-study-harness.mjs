import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {copyFile, mkdir, mkdtemp, stat, unlink, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {NativeBridge, runNative} from './native-bridge.mjs';
import {corpusSnapshot} from './retrieval.mjs';
import {sha} from './pilot-common.mjs';

export async function retrievalStudyHarness(prefix) {
  const windows = process.platform === 'win32';
  const executable = resolve('target/debug/doctor' + (windows ? '.exe' : ''));
  const compiler = process.env.CANGJIE_HOME ? join(process.env.CANGJIE_HOME,'bin',windows ? 'cjc.exe' : 'cjc') : 'cjc';
  await mkdir('tmp', {recursive:true});
  const root = await mkdtemp(resolve('tmp/'+prefix+'-'));
  const snapshot = await corpusSnapshot(process.cwd());
  await mkdir(join(root,'data/docs'),{recursive:true});
  for (const name of ['manifest.json','cangjie-1.0.5.json']) {
    await copyFile(join('data/docs',name),join(root,'data/docs',name));
  }
  const bridge = new NativeBridge({root, executable, compiler});
  const health = await bridge.probe();
  assert.equal(health.available,true,health.detail);
  const args = ['--diagnostic-format=json','--error-count-limit','8','input.cj','-o','program.exe'];

  async function compile(folder, source, expected) {
    await mkdir(folder);
    await writeFile(join(folder,'input.cj'),source);
    const p = await runNative(compiler,args,{cwd:folder,timeout:60000});
    assert.equal(p.reason,''); assert.equal(p.signal,null);
    assert.equal(p.code,expected,p.stderr + p.stdout);
    const artifact = join(folder,'program.exe');
    const created = existsSync(artifact);
    assert.equal(created,expected===0);
    if (created) {
      assert.ok((await stat(artifact)).size > 0);
      await unlink(artifact);
    }
    const raw = p.stderr + p.stdout;
    await writeFile(join(folder,'diagnostics.json'),raw);
    const parsed = await runNative(executable,['parse','diagnostics.json',String(p.code)],{cwd:folder});
    assert.equal(parsed.code,0,parsed.stdout + parsed.stderr);
    const normalized = JSON.parse(parsed.stdout);
    assert.equal(normalized.status,expected===0 ? 'compile_passed' : 'compile_failed');
    if (expected===1) assert.equal(normalized.parseState,'complete');
    return {schemaVersion:1,kind:'trusted-development-capture',producer:'cangjie-core',
      source:{name:'input.cj',text:source,sha256:sha(source)},
      compiler:{version:health.compilerVersion,inputName:'input.cj',arguments:args,
        exitCode:p.code,stdout:p.stdout,stderr:p.stderr,timedOut:false,artifactCreated:created},
      execution:{attempted:false,testStatus:'not_run'},normalized};
  }
  return {bridge,root,health,snapshot,compile};
}
