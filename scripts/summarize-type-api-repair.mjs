// Public analysis of the locked candidates, blinded document labels and
// isolated score. The paired unit is a task, irrespective of its test count.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const dir = 'docs/experiments/2026-12-02-type-api-repair/';
const read = async name => JSON.parse(await readFile(dir+name+'.json','utf8'));
const [tasks,anchors,labels,pack,score,lock] = await Promise.all(
  ['tasks','anchors','document-review','candidates','score','lock'].map(read));
assert.equal(score.candidatesSha256,lock.candidatesSha256);
assert.equal(score.candidatesSha256,createHash('sha256').update(await readFile(dir+'candidates.json')).digest('hex'));
const seen = source => {
  const out = new Set(), tokens = /\/\/[^\n]*|\/\*|#+(?=["'])|"{3}|'{3}|["']|[\p{L}_][\p{L}\p{N}_]*/gu;
  for (let match;(match=tokens.exec(source));) {
    const t=match[0];
    if (t.startsWith('//')) continue;
    if (t==='/*') {
      let depth=1;
      const marker=/\/\*|\*\//g;
      marker.lastIndex=tokens.lastIndex;
      for(let next;depth && (next=marker.exec(source));) depth+=next[0]==='/*'?1:-1;
      tokens.lastIndex=depth?source.length:marker.lastIndex;
    } else if (t.startsWith('#')) {
      const q=source[tokens.lastIndex], end=source.indexOf(q+t,tokens.lastIndex+1);
      tokens.lastIndex=end<0?source.length:end+1+t.length;
    } else if (t.startsWith('"') || t.startsWith("'")) {
      let i=tokens.lastIndex;
      while (i<source.length && !source.startsWith(t,i)) i+=source[i]==='\\'?2:1;
      tokens.lastIndex=Math.min(source.length,i+t.length);
    } else out.add(t);
  }
  return out;
};
function pairedP(a,b) {
  const n=a+b;
  if (!n) return 1;
  let term=1,sum=1;
  for(let k=1;k<=Math.min(a,b);k++) {term*= (n-k+1)/k; sum+=term;}
  return Math.min(1,2*sum/2**n);
}
const rows = tasks.map(t=>{
  const anchor=anchors.find(r=>r.id===t.id), label=labels.find(r=>r.id===t.id);
  assert.ok(seen(t.source).has(anchor.token) && ['direct','related','unrelated'].includes(label.grade),t.id);
  const r=score.rows.find(r=>r.caseId===t.id);
  const row={id:t.id,token:anchor.token,documents:label.grade};
  for(const arm of ['A','B']) {
    const answer=pack.results.find(x=>x.caseId===t.id && x.arm===arm);
    row[arm]={outcome:r[arm].status,compiled:r[arm].compileStatus==='compile_passed',
      matched:r[arm].tests.filter(x=>x.passed===true).length,checks:r[arm].tests.length,
      retainsToken:answer.code==null?null:seen(answer.code).has(anchor.token)};
  }
  return row;
});
const {aOnly,bOnly,cases}=score.summary;
function pairedCounts(group) {
  const counts={cases:group.length,A:0,B:0,bothPassed:0,aOnly:0,bOnly:0,neither:0};
  for (const r of group) {
    const a=r.A.outcome==='passed', b=r.B.outcome==='passed';
    counts.A+=Number(a); counts.B+=Number(b);
    counts[a?(b?'bothPassed':'aOnly'):(b?'bOnly':'neither')]++;
  }
  return counts;
}
assert.deepEqual(pairedCounts(rows),score.summary);
const amendedIds=score.rows.filter(r=>r.originalReference).map(r=>r.caseId);
const unchanged=pairedCounts(rows.filter(r=>!amendedIds.includes(r.id)));
const byDocumentGrade=Object.fromEntries(['direct','related','unrelated'].map(g=>[g,pairedCounts(rows.filter(r=>r.documents===g))]));
console.log(JSON.stringify({rows,paired:score.summary,differencePercentagePoints:100*(bOnly-aOnly)/cases,
  exactTwoSidedP:pairedP(aOnly,bOnly),byDocumentGrade,
  ...(amendedIds.length?{sensitivityExcludingAmendedReference:{excluded:amendedIds,counts:unchanged,
    exactTwoSidedP:pairedP(unchanged.aOnly,unchanged.bOnly)}}:{})},null,2));
