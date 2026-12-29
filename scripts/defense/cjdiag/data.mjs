// Only approved development fixtures. These checks catch stale/mixed evidence.
// The hashes are reproducibility checks, not an authenticity guarantee.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {validateCheckTrail} from '../../../web/check-trail.mjs';
import {release,readStarter,starterName} from '../../cjdiag-release.mjs';
import {togetherDemo} from '../../../web/together.mjs';
import {programs} from '../../../web/library-programs.mjs';

export const hash=value=>createHash('sha256').update(value).digest('hex');
const keys=['81-shared-preview','82-call-error','83-candidate','85-revised','86-shared-pass',
  '02-locate','03-review','07-counter-output','07-types','09-new-error','12-verified','24-parameter','36-ambiguous',
  '42-options-output','43-chosen','44-print_text','44-print_number','42-options-condition','44-if_positive','44-if_nonzero','42-options-index','44-index_1',
  '61-argument','62-zero','64-output-2','62-fill','63-preview','65-output-5',
  '30-param-colon',
  '22-own-diagnostic','23-own-output','01-diagnostic','02-parameters','03-extra','04-correct'];
const load=async(path,bytes=2_000_000)=>{
  const info=await stat(path);
  assert.ok(info.isFile() && info.size>0 && info.size<=bytes);
  return readFile(path);
};
async function readCaptures(folder) {
  const shots={},checksums={};
  for(const key of keys){
    const file=key+'.png',png=await load(join(folder,file));
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a',file);
    const width=png.readUInt32BE(16),height=png.readUInt32BE(20);
    assert.ok(width>=720 && width<4000 && height>=280 && height<6000,'Need high-resolution captures for '+file);
    checksums[file]=hash(png);
    shots[key]='data:image/png;base64,'+png.toString('base64');
  }
  const trail=await load(join(folder,'array-demo.json'));
  checksums['array-demo.json']=hash(trail);
  const evidence=await validateCheckTrail(JSON.parse(trail));
  assert.equal(evidence.steps.length,2);
  assert.equal(evidence.apiReference.matches[0].line,3);
  const signature=evidence.apiReference.matches[0].candidates[0].declaration;
  assert.equal(signature,'public func slice(start: Int64, len: Int64): Array<T>');
  const initial='main() {\n    let scores = [52, 81, 94, 66]\n    let middle = scores.slice(1..3)\n    for (score in middle) { println(score) }\n}\n';
  const outputs=evidence.steps.map(({check},i)=>{
    assert.equal(check.revision.baseRecord.source.text,initial);
    assert.equal(check.revision.source.text,initial.replace('1..3',i?'1, 2':'1, 3'));
    assert.equal(check.status,i?'passed':'output_mismatch');
    const stdout=Buffer.from(check.run.stdout,'base64').toString('utf8').replaceAll('\r\n','\n');
    assert.equal(stdout,i?'81\n94\n':'81\n94\n66\n');
    return stdout;
  });
  const ids=evidence.steps.map(({check})=>check.checkId);
  return {checksums,shots,array:{signature,outputs,ids,sha256:evidence.sha256}};
}
export async function recordReview(folder,version){
  assert.equal(version,release.version);
  const {checksums}=await readCaptures(folder);
  await writeFile(join(folder,'cjdiag-captures.json'),JSON.stringify({
    version,commit:release.commit,checksums
  },null,2)+'\n','utf8');
}

export function checkCourse(current,before,run){
  assert.deepEqual(run.result,current);
  assert.equal(current.commit,release.commit);
  assert.equal(current.library,release.version);
  assert.equal(current.library,'0.14.0','Inspect the original reports again when updating this comparison.');
  assert.equal(before.library,'0.9.0');
  assert.equal(before.catalogSha256,current.catalogSha256);
  assert.deepEqual([current.executed,before.executed],[false,false]);
  assert.deepEqual([run.details.length,current.rows.length,before.rows.length],[30,30,30]);
  assert.equal(new Set(current.rows.map(r=>r.id)).size,30);
  assert.equal(hash(JSON.stringify(run.details)),'53996add4da04c8710b45e8ed970e1d319145040bf9b27c9fb3687c69bba9dc6',
    'The reviewed compiler messages and source notes changed. Inspect the differences before publishing.');
  return current.rows.map((row,i)=>{
    const previous=before.rows[i],d=run.details[i];
    assert.equal(row.id,previous.id);
    assert.equal(row.id,d.id);
    assert.equal(row.sourceSha256,previous.sourceSha256);
    assert.equal(hash(d.source),row.sourceSha256);
    assert.equal(previous.initial,row.initial);
    assert.equal(Boolean(d.error),row.initial==='compile-error');
    assert.deepEqual(d.error?.raw.map(entry=>entry.code)??[],row.diagnostics);
    if(previous.edit)assert.deepEqual(previous.edit,row.edit);
    if(row.edit){
      assert.equal(row.edit.changedSha256,hash(d.changed));
      assert.equal(row.recompiled,'compile_passed');
    }else{
      assert.equal(d.changed,null);
      assert.equal(row.recompiled,null);
    }
    return {...d,initial:row.initial,line:row.edit?.line??null,wasEdited:!!previous.edit};
  });
}
export function checkMatrix(matrix){
  assert.match(matrix.compiler[0],/^Cangjie Compiler: 1\.0\.5 \(/);
  assert.equal(matrix.scope,'developer regression; no example executed');
  assert.equal(matrix.rows.length,188);
  assert.equal(new Set(matrix.rows.map(r=>r.case)).size,188);
  const edits=matrix.rows.filter(r=>r.proposal);
  assert.equal(edits.length,92);
  assert.equal(new Set(edits.map(r=>r.proposal)).size,28);
  for(const r of matrix.rows){
    assert.equal(r.originalExit,1);
    assert.equal(r.recompiledExit,r.proposal?0:null);
  }
  // Pinned to the reviewed, ordered development cases. Do not accept a report
  // with the same totals but a different set of transformations.
  assert.equal(hash(JSON.stringify(matrix.rows)),'215ea9687cc1d9f1ea208a76db8fca75172d6102c46a1e0092d2fb743c3e9cdc');
}
export async function reviewData(folder,report,run){
  const {shots,array,checksums}=await readCaptures(folder);
  const receipt=JSON.parse(await load(join(folder,'cjdiag-captures.json')));
  assert.deepEqual(receipt,{version:release.version,commit:release.commit,checksums});
  const course=async v=>JSON.parse(await readFile(new URL('../../../docs/cjdiag/course-'+v+'.json',import.meta.url)));
  const current=await course(release.version),before=await course('0.9.0');
  const samples=checkCourse(current,before,run);
  const matrix=JSON.parse(await load(report));
  checkMatrix(matrix);
  const reviews=JSON.parse(await readFile(new URL('../../../docs/cjdiag/reviews-'+release.version+'.json',import.meta.url)));
  assert.equal(reviews.scope,'developer regression, no program executed');
  assert.deepEqual(reviews.compiler,matrix.compiler);
  assert.equal(reviews.cases.length,54);
  assert.equal(hash(JSON.stringify(reviews.cases)),'824d38928e90487be4357b929ce1f902dde8a4b12f66a7828e1d95c1daa370c1');
  assert.deepEqual(reviews.counts,{verified:26,needs_input:22,already_passed:2,round_limit:1,limit_exceeded:1,incomplete:1,overlap:1});
  assert.deepEqual(reviews.counts,reviews.cases.reduce((acc,r)=>{acc[r.state]=(acc[r.state]||0)+1;return acc;},{}));
  const choices=JSON.parse(await readFile(new URL('../../../docs/cjdiag/choices-'+release.version+'.json',import.meta.url)));
  assert.equal(choices.library,current.library);
  assert.equal(choices.scope,reviews.scope);
  assert.deepEqual(choices.compiler,matrix.compiler);
  assert.equal(hash(JSON.stringify(choices.cases)),'5ce97c384fb08edb421e7506b2c734baa5776dda0949ae8de1d03195fd4cfa4c');
  assert.equal(hash(JSON.stringify(choices.withheld)),'cf986b3608a4afc596bf5f7467beab25d83aafae203c4baa22621aaabb7d45ab');
  assert.equal(Object.keys(choices.cases).length,18);
  assert.equal(choices.selections,44);
  assert.equal(choices.selections,Object.values(choices.cases).flat().length);
  assert.equal(choices.withheld.length,19);
  const answers=JSON.parse(await readFile(new URL('../../../docs/cjdiag/arguments-'+release.version+'.json',import.meta.url)));
  assert.equal(answers.library,current.library);
  assert.equal(answers.scope,reviews.scope);
  assert.deepEqual(answers.compiler,matrix.compiler);
  assert.equal(hash(JSON.stringify(answers.verified)),'026b36d2666f08a458b0318ad4020a1d0a049e08c9344ef33fdaa7096a660751');
  assert.equal(hash(JSON.stringify(answers.withheld)),'86db7205f44b431b18c10f617e8c40e2e7afc1c30095fb904e8c6493b241f80f');
  assert.deepEqual([answers.verified.length,answers.withheld.length,answers.invalid,answers.cancelled],[16,26,23,4]);
  // Only this checked, source-only package downloaded by the browser test is embedded.
  const kit=await readStarter(join(folder,starterName));
  const starter={name:starterName,archive:kit.toString('base64'),programs};
  // Only the two fixed tutorial strings may be offered as source downloads.
  assert.deepEqual(togetherDemo,[
    ['entry.cj','main() {\n    println(add(2))\n}'],
    ['math.cj','func add(a: Int64, b: Int64): Int64 {\n    a + b\n}']
  ]);
  return {shots,array,samples,current,before,matrix,reviews,choices,answers,receipt,starter,togetherDemo};
}
