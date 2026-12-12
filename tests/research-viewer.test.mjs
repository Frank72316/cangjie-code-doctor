import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {makeServer} from '../scripts/preview.mjs';
import {pairedRepairStudy} from '../scripts/paired-repair-study.mjs';
import {loadResults,readDesign,checkScore} from '../scripts/replication-results.mjs';
import {studyCSV} from '../web/research.mjs';
const study=pairedRepairStudy('api-replication');
const read=name=>readFile(join(study.folder,name),'utf8');
test('recomputing locked study on a clean checkout reproduces public tables, outcome controls and CSV',async()=>{
  const {rows,summary}=await loadResults();
  assert.deepEqual(summary,JSON.parse(await read('analysis.json')));
  assert.equal(studyCSV(rows),await read('paired.csv'));
  assert.equal(studyCSV(rows).trim().split('\n').length,49);
  assert.deepEqual(Object.values(summary.conditions).map(c=>c.passed),[35,34,45,44]);
  assert.deepEqual([summary.primary.wins,summary.primary.losses,summary.primary.exactP],[11,1,0.00634765625]);
  assert.equal(summary.secondary.CB.holmP,0.001953125);
  assert.deepEqual(summary.family.percentile95PP,[6.25,35.416667]);
  assert.equal(summary.family.exactSignFlipP,0.03125);
  assert.equal(summary.promptChanges.same.n,14);
  assert.equal(summary.mechanism.top3GainedAndOnlyC.length,11);
  assert.equal(summary.repeat.sameCode,37);
  assert.throws(()=>studyCSV([{...rows[0],id:'=unsupported'}]));
});
test('public proof rejects a modified reference HMAC, row identity or aggregate',async()=>{
  const data=await readDesign(), r=JSON.parse(await read('score.json'));
  for(const modify of [x=>x.rows.reverse(),x=>x.summary.A++,x=>x.rows[0].reference.tests[0].stdoutHmacSha256='0'.repeat(64)]){
    const copy=structuredClone(r);modify(copy);
    assert.throws(()=>checkScore(copy,data));
  }
});
test('the formal study viewer needs same-origin token, never serves the raw archive and cannot run a candidate',async t=>{
  for(const studentTrial of [true,false]) {
    const bridge={token:'trial-access',health:{available:false}};
    const server=makeServer({bridge,studentTrial});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    t.after(()=>new Promise(r=>server.close(r)));
    const host='http://127.0.0.1:'+server.address().port;
    const doGet=(path,options={})=>fetch(host+path,{headers:{'X-Doctor-Token':bridge.token},...options});
    assert.equal((await doGet('/research')).status,studentTrial?404:200);
    assert.equal((await doGet('/'+study.folder+'/score.json')).status,404);
    assert.equal((await doGet('/api/research',{headers:{}})).status,403);
    assert.equal((await doGet('/api/research',{headers:{'X-Doctor-Token':bridge.token,Origin:'https://outside.invalid'}})).status,403);
    assert.equal((await doGet('/api/research',{method:'POST'})).status,studentTrial?404:405);
    const resp=await doGet('/api/research');
    assert.equal(resp.status,studentTrial?404:200);
    if(!studentTrial) {
      const text=await resp.text(), view=JSON.parse(text);
      assert.equal(view.rows.length,48);
      assert.equal(view.summary.conditions.D.passed,44);
      assert.doesNotMatch(text,/stdoutHmacSha256|ciphertext|secretName|responseId|expectedStdout|authorization|key\.b64/i);
    }
  }
});
