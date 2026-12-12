// The 48-task replication uses a *bounded* problem domain, not a random
// sample of student errors. No inputs, labels or expected outputs go to the model.
import assert from 'node:assert/strict';
export const groupSizes = [8,30,30,32];

export function domainBatches(checks) {
  assert.ok(Array.isArray(checks) && checks.length===100,'Expected 100 input pairs');
  const seen=new Set();
  for (const t of checks) {
    assert.ok([t.a,t.b,t.expected].every(Number.isSafeInteger) && t.a>=0 && t.a<10 && t.b>=0 && t.b<10,'Invalid domain member');
    seen.add(t.a*10+t.b);
  }
  assert.equal(seen.size,100,'All input pairs must occur exactly once');
  let offset=0;
  return groupSizes.map((size,index)=>{
    const batch=checks.slice(offset,offset+size);
    offset+=size;
    return {id:'check-'+(index+1),stdin:size+'\n'+batch.map(t=>t.a+'\n'+t.b+'\n').join(''),
      expectedStdout:batch.map(t=>t.expected+'\n').join('')};
  });
}

export function domainDriver(code) {
  return 'import std.convert.*\nimport std.env.*\n'+code+'\n\nmain() {\n'
    +'    let n: Int64 = Int64.parse(getStdIn().readln().getOrThrow())\n'
    +'    for (i in 0..n) {\n'
    +'        let a: Int64 = Int64.parse(getStdIn().readln().getOrThrow())\n'
    +'        let b: Int64 = Int64.parse(getStdIn().readln().getOrThrow())\n'
    +'        let result: Int64 = solve(a,b)\n        println(result)\n    }\n}\n';
}

export function validateLabels(labels,tasks,corpus) {
  const docs=new Map(corpus.documents.map(d=>[d.id,d]));
  assert.equal(labels.length,48);
  assert.equal(labels.length,tasks.length);
  assert.equal(new Set(labels.map(t=>t.goldId)).size,48);
  const families=new Set();
  for (const [i,l] of labels.entries()) {
    assert.equal(l.id,tasks[i].id);
    const d=docs.get(l.goldId);
    assert.ok(d && l.owner===d.title && l.section===d.section,'Invalid reference entry for '+l.id);
    assert.equal(l.family,['ArrayQueue','ArrayStack'].includes(l.owner)?'QueueStack':l.owner);
    if (i%4===0) families.add(l.family);
    else assert.equal(l.family,labels[i-i%4].family);
  }
  assert.equal(families.size,12);
}
