// Public replay of the expected byte streams. Each successful block must
// match both the pre-run expected digest and the stored actual stdout digest.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {domains} from './repair-context-domains.mjs';

const directory = 'docs/experiments/2026-12-02-repair-context/';
const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
const raw = await readFile(directory+'domains.json');
const result = JSON.parse(raw);
for (const [name,hash] of [['lock',result.lockSha256],['freeze',result.freezeSha256],['candidates',result.candidatesSha256]]) {
  assert.equal(sha(await readFile(directory+name+'.json')),hash,name);
}
assert.equal(sha(await readFile(directory+'domain-protocol.md')),result.domainProtocolSha256);
assert.equal(sha(await readFile(new URL('./repair-context-domains.mjs',import.meta.url))),result.oracleSha256);
const tasks = JSON.parse(await readFile(directory+'tasks.json'));
assert.deepEqual(result.rows.map(r=>r.caseId),tasks.map(t=>t.id));
const totals = {};
for (const arm of ['reference','A','B']) {
  let cases=0, requested=0, covered=0, matched=0, equalBlocks=0;
  for (const row of result.rows) {
    const domain=domains[row.caseId], evidence=row[arm], outputs=[];
    for (let a=domain.a[0];a<=domain.a[1];a++) {
      for (let b=domain.b[0];b<=domain.b[1];b++) outputs.push(outputs.length+':'+domain.expected(a,b)+'\n');
    }
    assert.equal(evidence.total,outputs.length);
    let cursor=0, observed=0, correct=0;
    for (const block of evidence.blocks) {
      assert.equal(block.start,cursor);
      assert.equal(block.count,Math.min(result.chunkSize,outputs.length-cursor));
      assert.ok(block.count>0 && block.covered>=0 && block.covered<=block.count && block.matched>=0 && block.matched<=block.covered);
      const expected = sha(outputs.slice(cursor,cursor+block.count).join(''));
      assert.equal(expected,block.expectedSha256);
      if (block.status==='passed') {
        assert.equal(block.actualSha256,expected);
        assert.equal(block.matched,block.count);
        equalBlocks++;
      }
      observed+=block.covered; correct+=block.matched; cursor+=block.count;
    }
    assert.equal(evidence.covered,observed);assert.equal(evidence.matched,correct);
    const passed=correct===outputs.length;
    assert.equal(evidence.status==='passed',passed);
    if (passed) assert.equal(cursor,outputs.length);
    if (arm==='reference') assert.ok(passed,'Mismatched material: '+row.caseId);
    cases+=Number(passed);requested+=outputs.length;covered+=observed;matched+=correct;
  }
  totals[arm]={cases,requested,covered,matched,equalBlocks};
}
console.log(JSON.stringify({run:result.runId,sha256:sha(raw),totals},null,2));
