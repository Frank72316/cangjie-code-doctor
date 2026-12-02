import test from 'node:test';
import assert from 'node:assert/strict';
import {rankApiSignatures} from '../scripts/api-signature-ranking.mjs';

const doc = (id,title,signature) => ({id,title,text:'\x60\x60\x60cangjie\n'+signature+'\n\x60\x60\x60'});
const corpus = {documents:[
  doc('alpha-range','Alpha','public func erase(range: Range<Int64>): Unit'),
  doc('alpha-index','Alpha','public func erase(position!: Int64): Unit'),
  doc('beta-range','Beta','public func erase(range: Range<Int64>): Unit'),
  doc('alpha-prop','Alpha','public prop length: Int64'),
  doc('alpha-empty','Alpha','public init()'),
  doc('beta-empty','Beta','public init()'),
  doc('beta-copy','Beta','public init(source: Beta)'),
]};
const baseline=['alpha-range','alpha-index','beta-empty'];
function run(source,fragment,code='sema_mismatched_types',useOwner=true) {
  const index=source.lastIndexOf(fragment);
  assert.notEqual(index,-1);
  const prefix=source.slice(0,index).split('\n');
  return rankApiSignatures({corpus,source,baseline,useOwner,diagnostics:[{
    code,severity:'error',message:'mismatched types',line:prefix.length,
    column:Buffer.byteLength(prefix.at(-1))+1
  }]});
}
test('pairs each diagnosed expression with its lexical receiver across same-name calls and UTF-8 columns',()=>{
  const source='func f(x: Alpha, y: Beta) {\n    let 中文 = "x.erase(0..4)"; x.erase(0..4); y.erase(1..3)\n}';
  const full=run(source,'1..3'), ablated=run(source,'1..3','sema_mismatched_types',false);
  assert.equal(full.ids[0],'beta-range');
  assert.equal(ablated.ids[0],'alpha-range');
  assert.equal(full.evidence[0].member,ablated.evidence[0].member);
  assert.equal(full.evidence[0].owner,'Beta');
});
test('respects typed shadowing, infers constructor bindings, and orders overloads by labels',()=>{
  const source='func f(x: Beta) {\n    if (true) { let x = Alpha(); x.erase(position: 3) }\n}';
  const {ids,evidence}=run(source,'position');
  assert.equal(ids[0],'alpha-index');
  assert.equal(evidence[0].owner,'Alpha');
});
test('distinguishes constructors from regular methods and exits on missing evidence',()=>{
  assert.equal(run('func f(x: Beta) { let result = Beta(x) }','Beta(x)').ids[0],'beta-copy');
  assert.deepEqual(run('func f(x: Missing) { x.erase(3) }','x.erase').ids,baseline);
  assert.equal(run('func f(x: Beta) { x.erase(missing) }','missing','sema_undeclared_identifier').mode,'baseline');
  assert.equal(run('func f(x: Alpha) { /* x.erase(3) */ let val = 2 }','x.erase').mode,'baseline');
  assert.equal(run('func f(x: Beta) { let s = x.erase(3); s.erase(3) }','s.erase').mode,'baseline');
});
