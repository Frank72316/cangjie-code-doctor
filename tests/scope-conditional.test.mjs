import test from 'node:test';
import assert from 'node:assert/strict';
import {scopeGuidance} from '../web/scope-guidance.mjs';

function locate(source,name,line,version) {
  const text = source.split('\n')[line-1];
  const offset = text.lastIndexOf(name);
  assert.ok(offset >= 0);
  const column = Buffer.byteLength(text.slice(0,offset)) + 1;
  return scopeGuidance(source,[{severity:'error',code:'sema_undeclared_identifier',
    message:"undeclared identifier '"+name+"'",hint:'',line,column,canLocate:true}],version);
}

test('if-let points to its pattern from outside the then block, including the else branch', () => {
  const start = 'main() {\n let maybe: ?Int64 = Some(5)\n if (let Some(credits) <- maybe) {\n  println(credits)\n';
  for (const tail of [' }\n println(credits)\n}', ' } else {\n  println(credits)\n }\n}']) {
    const source = start+tail;
    assert.equal(locate(source,'credits',6).closed,3);
    assert.equal(locate(source,'credits',6,'source-context-v1').closed,null);
  }
});

test('the if-let pattern is not a later declaration for the surrounding block or its own input', () => {
  const before = 'main() {\n println(credits)\n if (let Some(credits) <- Some(5)) {\n  println(credits)\n }\n}';
  const rhs = 'main() {\n if (let Some(credits) <- credits) {\n  println(credits)\n }\n}';
  for (const source of [before,rhs]) {
    const clue = locate(source,'credits',2);
    assert.equal(clue.later,null);
    assert.equal(clue.closed,null);
  }
});

test('a typed lambda reports the binding line for any parameter', () => {
  for (const [name,line] of [['base',2],['delta',3]]) {
    const source = 'main() {\n let plus = { base: Int64,\n   delta: Int64 => base + delta }\n println(plus(7,1))\n println('+name+')\n}';
    assert.equal(locate(source,name,5).closed,line);
    assert.equal(locate(source,name,5,'source-context-v1').closed,null);
  }
});

test('a declared single-payload constructor binds a name only in its match arm', () => {
  const source = 'enum Score { | Earned(Int64) | Empty }\nmain() {\n let result = Earned(4)\n match (result) {\n  case Earned(points) => println(points)\n  case Empty => println(points)\n }\n}';
  assert.equal(locate(source,'points',6).closed,5);
  assert.equal(locate(source,'points',6,'source-context-v1').closed,null);
  // In this synthetic partial excerpt the constructor declaration is unavailable.
  assert.equal(locate(source.replace('enum Score { | Earned(Int64) | Empty }',''),'points',6).closed,null);
});

test('calling a known constructor in a catch body does not declare its argument', () => {
  const source = 'enum Failure { | Tagged(Exception) | Empty }\nmain() {\n try { throw Exception() } catch (reason: Exception) {\n  let _ = Tagged(reason)\n }\n println(reason)\n}';
  assert.notEqual(locate(source,'reason',6)?.closed,4);
});
