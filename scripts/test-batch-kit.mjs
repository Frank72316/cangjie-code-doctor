// Verify both launchers in an unmodified extracted kit, with a temporary
// PATH containing only System32. Compile our own fixed sample programs only.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {batchRelease,release} from './cjdiag-release.mjs';

export async function testBatchKit({packed,packageEnv,sessionRoot,ComSpec}){
  const dir=join(packed,'app','cli');
  const meta=JSON.parse(await readFile(join(dir,'batch-build.json'),'utf8'));
  assert.equal(meta.example,batchRelease.commit);
  assert.equal(meta.tag,batchRelease.tag);
  assert.equal(meta.library,release.commit);
  assert.equal(meta.libraryVersion,release.version);
  const bytes=await readFile(join(dir,'cjdiag-batch.exe'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),meta.sha256);
  const bad=join(sessionRoot,'题目 (1) & 3 !.cj'),ok=join(sessionRoot,'正确的 副本.cj');
  const source='main() {\r\n    let count: Int64 = three\r\n    println(count)\r\n}\r\n';
  await writeFile(bad,source,{flag:'wx'});
  await writeFile(ok,source.replace('three','3'),{flag:'wx'});
  const command=(slots,rc,json=false)=>{
    // Filenames are passed through fixed, quoted slots, never as cmd.exe syntax.
    assert.ok(slots.every(x=>['TEST_OK','TEST_BAD','TEST_UNKNOWN'].includes(x)));
    const args=slots.map(s=>' "%'+s+'%"').join('');
    const env={...packageEnv,TEST_OK:ok,TEST_BAD:bad,TEST_UNKNOWN:join(sessionRoot,'missing.cj')};
    const result=spawnSync(ComSpec,['/d','/c','批量检查.cmd'+(json?' --json':'')+args],{
      cwd:packed,env,windowsHide:true,windowsVerbatimArguments:true,
      encoding:'utf8',timeout:110000,stdio:['ignore','pipe','pipe']
    });
    assert.equal(result.status,rc,[result.error,result.stderr,result.stdout].join('\n'));
    assert.equal(result.stderr,'');
    return json?JSON.parse(result.stdout):result.stdout;
  };
  const label=command([],1);
  assert.match(label,/three → 3/);
  assert.match(label,/第 1 行声明.*add 的第 2 个参数 b（Int64）/);
  assert.match(label,/ok\.cj.*编译通过[\s\S]*count\.cj.*第 2 行[\s\S]*add\.cj.*第 3 行/);
  assert.match(command(['TEST_BAD','TEST_OK'],1),/题目 \(1\) & 3 !\.cj.*第 2 行[\s\S]*正确的 副本\.cj.*编译通过/);
  assert.equal(command(['TEST_OK'],0,true).passed,1);
  const mix=command(['TEST_BAD','TEST_UNKNOWN','TEST_OK'],2,true);
  assert.equal(mix.executed,false);
  assert.deepEqual(mix.items.map(i=>i.status),['compile_failed','input_error','compile_passed']);
  assert.equal(mix.items[0].firstErrorLine,2);
  assert.doesNotMatch(JSON.stringify(mix),/three|\.cj|\\|题目|正确/);
  const all=command([...Array(7).fill('TEST_UNKNOWN'),'TEST_OK'],2,true);
  assert.equal(all.total,8);
  assert.equal(all.items[7].status,'compile_passed');
  assert.equal(command(Array(9).fill('TEST_UNKNOWN'),2,true).error,'file_count');
  assert.match(command(Array(9).fill('TEST_UNKNOWN'),2),/没有检查任何文件/);
  assert.equal(await readFile(bad,'utf8'),source);
  assert.equal(await readFile(ok,'utf8'),source.replace('three','3'));
  console.log('PASS packaged batch: no SDK on PATH, Chinese names with punctuation, input order, 1/2/3/8/9 files, 0/1/2 status, JSON, unchanged sources.');
}
