// Compile two interpretations of each error. Execute only when the caller
// explicitly supplies the existing Linux sandbox's immutable image ID.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {sha} from './pilot-common.mjs';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {validateVerification,verifyPublic} from './sandbox-verify.mjs';

const planText = await readFile('docs/experiments/2026-12-02-scope-transfer/controls-plan.json','utf8');
const plan = JSON.parse(planText);
const [mode,image,...extra] = process.argv.slice(2);
if (mode || image || extra.length) {
  assert.ok(mode === '--sandbox' && process.platform === 'linux' && /^sha256:[a-f0-9]{64}$/.test(image) && !extra.length,
    'Use no arguments for compile-only or --sandbox sha256:<image> on Linux.');
}
const {compile,root,health} = await retrievalStudyHarness('scope-repair-controls');
assert.ok(health.compilerVersion.startsWith('Cangjie Compiler: '+plan.sdk+' '));
const receipt = {planSha256:sha(planText),startedAt:new Date().toISOString(),compiler:health.compilerVersion,
  mode:mode ? 'linux-isolated' : 'compile-only',cases:[]};
if (mode) receipt.image = image;
const variants = ['original','current','opening'];
function sourceFor(c,variant) {
  const lines = [...c.program];
  const index = lines.indexOf('    let label = '+c.unresolved);
  assert.ok(index > 0 && lines[index+1].startsWith('    let '+c.unresolved+' = '));
  if (variant === 'current') lines[index] = '    let label = '+c.accumulator;
  if (variant === 'opening') [lines[index],lines[index+1]] = [lines[index+1],lines[index]];
  const main = ['','main() {'];
  for (const [i,{args}] of c.examples.entries()) {
    main.push('    let (label'+i+', closing'+i+', opening'+i+') = '+c.functionName+'('+args.map(x=>JSON.stringify(x)).join(', ')+')');
    for (const field of ['label','closing','opening']) main.push('    println('+field+i+')');
  }
  return [...lines,...main,'}',''].join('\n');
}
for (const c of plan.cases) {
  const different = c.examples.filter(x=>JSON.stringify(x.current)!==JSON.stringify(x.opening));
  assert.equal(different.length,3);
  assert.equal(c.examples.length-different.length,1);
  const row = {id:c.id,examples:c.examples.length,differentExpectations:different.length,variants:[]};
  for (const variant of variants) {
    const source = sourceFor(c,variant);
    const r = await compile(join(root,c.id+'-'+variant),source,variant==='original'?1:0);
    if (variant === 'original') {
      const errors = r.normalized.diagnostics.filter(d=>d.severity==='error');
      assert.equal(errors.length,1);
      assert.equal(errors[0].code,'sema_undeclared_identifier');
      assert.equal(errors[0].message,"undeclared identifier '"+c.unresolved+"'");
    }
    const result = {variant,sourceSha256:r.source.sha256,exitCode:r.compiler.exitCode,
      artifactCreated:r.compiler.artifactCreated,diagnostics:r.normalized.diagnostics,execution:'not_run'};
    if (variant !== 'original') {
      const tests = ['current','opening'].map(id=>({id,stdin:'',
        expectedStdout:c.examples.flatMap(x=>x[id]).join('\n')+'\n'}));
      const request = validateVerification({source:{name:'input.cj',text:source},tests});
      await writeFile(join(root,c.id+'-'+variant+'-request.json'),JSON.stringify(request,null,2)+'\n',{flag:'wx'});
      if (mode === '--sandbox') {
        const report = await verifyPublic(request,{root:process.cwd(),core:resolve('target/debug/doctor'),image});
        assert.equal(report.status,'test_failed',report.detail);
        assert.equal(report.image,image);
        assert.equal(report.source.sha256,result.sourceSha256);
        assert.equal(report.sdkVersion,plan.sdk);
        assert.deepEqual(report.tests.map(t=>t.id),tests.map(t=>t.id));
        assert.ok(report.containers.length && report.containers.every(x=>x.cleanup?.removed));
        for (const test of report.tests) {
          assert.equal(test.status,test.id===variant?'passed':'failed');
          assert.equal(test.process.exitCode,0);
          assert.equal(test.process.stdout,tests.find(t=>t.id===variant).expectedStdout);
        }
        result.execution = 'linux-isolated';
        result.reportId = report.id;
        result.tests = report.tests.map(t=>({id:t.id,status:t.status,stdout:t.process.stdout}));
      }
    }
    row.variants.push(result);
  }
  receipt.cases.push(row);
}
receipt.finishedAt = new Date().toISOString();
await writeFile(join(root,'controls-results.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({mode:receipt.mode,cases:receipt.cases.length,compilations:variants.length*receipt.cases.length,root}));
