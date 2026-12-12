// Exploratory, paired comment-only transformations of the *same* 48 cases.
// No hidden answers, candidate programs, or network requests are used.
import assert from 'node:assert/strict';
import {join,resolve} from 'node:path';
import {readFile,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {pairedRepairStudy} from './paired-repair-study.mjs';
import {signatureSnapshot,signatureDigest} from './signature-snapshot.mjs';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {challengeQuery} from './challenge-design.mjs';
import {runNative} from './native-bridge.mjs';
import {validatedResult} from './retrieval.mjs';
import {rankApiSignatures} from './api-signature-ranking.mjs';
import {compileView} from '../web/report.mjs';
import {paired} from './replication-statistics.mjs';

const study=pairedRepairStudy('api-replication');
const read=name=>readFile(join(study.folder,name));
const digest=b=>createHash('sha256').update(b).digest('hex');
const f=JSON.parse(await read('freeze.json'));
const {root,compile}=await retrievalStudyHarness('robustness');
const {corpus,text}=await signatureSnapshot();
assert.equal(f.corpusSha256,signatureDigest);
await writeFile(join(root,'corpus.json'),text,{flag:'wx'});
for(const file of Object.keys(f.retrievalHashes)) assert.equal(digest(await readFile(file)),f.retrievalHashes[file]);
const raw=await read('tasks.json'), labelsRaw=await read('labels.json'), material=await read('materials.json.gz');
assert.equal(digest(raw),f.tasksSha256);assert.equal(digest(labelsRaw),f.labelsSha256);
assert.equal(digest(material),f.materialsSha256);
const tasks=JSON.parse(raw),baseline=JSON.parse(gunzipSync(material));
const labels=JSON.parse(labelsRaw);
const executable=resolve('target/debug/doctor'+(process.platform==='win32'?'.exe':''));
const markers={
  neutral:'// Notes: zAxxxxx zBxxxx zCxxxxxxx zDxxxxxx zExxxxxxxx zFxxxxx zGxx zHxxxxx zIxxxxx zJxxxxxxxxx zKxxxxxxxx zLxxxxxx zMxxxxxxxxx',
  api:'// Notes: TreeMap retain addBefore removeIf ArrayDeque reserve peek addLast flatMap removeFirst ArrayStack splitOff lastIndexOf'
};
// Matched number and lengths of tokens before query deduplication. A shared,
// fixed distractor across all tasks can coincide with a target by chance.
function summarize(ids,target){const rank=ids.indexOf(target)+1;return {ids,rank};}
function diagnosticsOf(r){return compileView(r).diagnostics.map(({severity,code,message,hint,line,column})=>({severity,code,message,hint,line,column}));}
const rows=[];
for (const [i,task] of tasks.entries()){
  const prior=baseline[i], target=labels[i].goldId;
  assert.equal(prior.caseId,task.id);assert.equal(labels[i].id,task.id);
  const original=diagnosticsOf(prior.record);
  const row={id:task.id,original:{B:summarize(prior.retrieval.results.map(d=>d.id),target),C:summarize(prior.localized.ids,target)}};
  for(const [kind,comment] of Object.entries(markers)) {
    const source=task.source.trimEnd()+'\n'+comment+'\n';
    const record=await compile(join(root,task.id+'-'+kind),source+'main() {}\n',1);
    const diagnostics=diagnosticsOf(record);
    assert.deepEqual(diagnostics,original,'Diagnostic changed for '+task.id);
    const query=challengeQuery({task:task.requirement,source:{text:source}},{diagnostics});
    const file=task.id+'-'+kind+'.json';
    await writeFile(join(root,file),JSON.stringify({sdkVersion:'1.0.5',query,topK:3}),{flag:'wx'});
    const res=await runNative(executable,['retrieve','corpus.json',file],{cwd:root,timeout:20000});
    assert.ok(res.code===0 && !res.reason && !res.signal && !res.stderr.trim(),task.id);
    const retr=validatedResult(JSON.parse(res.stdout),corpus,query);
    const rank=rankApiSignatures({corpus,source,diagnostics,baseline:retr.results});
    row[kind]={sourceSha256:record.source.sha256,diagnosticsSha256:digest(JSON.stringify(diagnostics)),querySha256:digest(query),
      B:summarize(retr.results.map(d=>d.id),target),C:summarize(rank.ids,target)};
  }
  rows.push(row);
}
const count=fn=>rows.filter(fn).length;
const stats={};
for(const arm of ['B','C']){
  const part=(condition)=>({first:count(r=>r[condition][arm].rank===1),top3:count(r=>r[condition][arm].rank>0),
    changedFirst:count(r=>r[condition][arm].ids[0]!==r.original[arm].ids[0]),
    changedList:count(r=>r[condition][arm].ids.join()!==r.original[arm].ids.join())});
  stats[arm]={original:part('original'),neutral:part('neutral'),api:part('api'),
    noisyVsNeutral:paired(rows,r=>r.api[arm].rank>0,r=>r.neutral[arm].rank>0)};
}
const result={kind:'exploratory-comment-sensitivity',freezeSha256:digest(await read('freeze.json')),tasks:rows.length,
  newCompilerRuns:rows.length*2,identicalDiagnostics:rows.length*2,markers,stats,rows};
const out=JSON.stringify(result,null,2)+'\n';
if(process.argv.includes('--audit')) assert.equal((await read('robustness.json')).toString(),out);
else await writeFile(join(study.folder,'robustness.json'),out,{flag:'wx'});
console.log(JSON.stringify(stats));
