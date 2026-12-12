import test from 'node:test';
import assert from 'node:assert/strict';
import {paired,exactMcNemar,byBlock,holm} from '../scripts/replication-statistics.mjs';
test('two-sided paired null handles no informative pairs and the known 3 vs 0 pilot',()=>{
  assert.equal(exactMcNemar(0,0),1);
  assert.equal(exactMcNemar(3,0),.25);
  assert.equal(exactMcNemar(1,3),.625);
  assert.equal(exactMcNemar(2,2),1);
  assert.equal(exactMcNemar(6,0),.03125);
  assert.throws(()=>exactMcNemar(2,-1));
  assert.deepEqual(holm([.01,.25,.001,1]),[.03,.5,.004,1]);
  assert.deepEqual(holm([.03,.025,.01,.02]),[.06,.06,.04,.06]);
});
test('family sensitivity does not turn repetitions within one block into independent experiments',()=>{
  const rows=Array.from({length:48},(_,i)=>({family:String(Math.floor(i/4)),x:i<4,y:false}));
  const s=byBlock(rows,r=>r.x,r=>r.y);
  assert.equal(s.flips,4096);
  assert.equal(s.exactSignFlipP,1);
  assert.equal(s.leaveOut[0].deltaPP,0);
  assert.equal(s.percentile95PP[0],0);
  assert.deepEqual(s,byBlock(rows,r=>r.x,r=>r.y));
  const a=paired(rows,r=>r.x,r=>r.y),b=paired(rows,r=>r.y,r=>r.x);
  assert.equal(a.exactP,b.exactP);
  assert.equal(a.deltaPP,-b.deltaPP);
  assert.equal(b.losses,4);
});
