import test from 'node:test';
import assert from 'node:assert/strict';
import {signatureSnapshot} from '../scripts/signature-snapshot.mjs';
import {fieldSignature} from '../scripts/class-signature-hints.mjs';
import {fixedSite,forms,methodInventory,probe,lockedClassInputs} from '../scripts/class-transfer-materials.mjs';
import {qualify,receiverType,replayRankers} from '../scripts/class-transfer.mjs';

const {corpus}=await signatureSnapshot();
const methods=methodInventory(corpus);
const source='class Bag {\n    let items: ArrayList<Int64> = ArrayList<Int64>()\n    func store(): Unit {\n        this.items.add(1)\n    }\n}';
const d={severity:'error',code:'sema_wrong_number_of_arguments',line:4,column:23};
const task={id:'demo',source,...fixedSite('demo',source,methods)};
const {original,type,missing}=forms(task);

test('injected missing arguments and receiver probes are disjoint and keep their source lines',()=>{
  assert.equal(task.choices,1);
  assert.equal(missing,original.replace('add(1)','add()'));
  assert.equal(type,original.replace('add(1)',probe+'(1)'));
  assert.ok(!missing.includes(probe));
  assert.equal(fixedSite('demo','// a.add(1)\nvar x = "items.add(123)"',methods).site,null);
  assert.equal(fixedSite('demo','a.add()\nfoo.add(call())',methods).site,null);
  assert.equal(fixedSite('demo','@Test\na.add(1)',methods).site,null);
});
test('an independent compiler probe is required for labels; uncertain or valid edits stay excluded',()=>{
  const e={code:'sema_not_member_of',line:4,column:20,message:"'"+probe+"' is not a member of class 'ArrayList<Int64>'"};
  const q={original:{exitCode:0},type:{exitCode:1,errors:[e]},missing:{exitCode:1,errors:[d]}};
  assert.equal(receiverType(task,q.type),'ArrayList');
  assert.equal(qualify(task,q,methods).reason,'included');
  assert.ok(qualify(task,q,methods).target.length>1);
  assert.equal(qualify(task,{...q,original:{exitCode:1}},methods).reason,'original-failed');
  assert.equal(qualify(task,{...q,missing:{exitCode:0}},methods).reason,'still-valid');
  assert.equal(qualify(task,{...q,missing:{exitCode:1,errors:[{...d,line:5}]}},methods).reason,'not-localized');
  assert.equal(receiverType(task,{exitCode:1,errors:[e,e]}),null);
  assert.equal(receiverType(task,{exitCode:1,errors:[{...e,column:15}]}),null);
});
test('field advice requires simple scope, a direct declaration, a precise byte span and supported members',()=>{
  const a=fieldSignature(missing,d,corpus);
  assert.equal(a.owner,'ArrayList');assert.equal(a.kind,'this-field');
  assert.equal(fieldSignature(missing,{...d,column:9},corpus).member,'add');
  assert.equal(fieldSignature(missing,{...d,column:10},corpus),null);
  const implicit=missing.replace('this.items','items');
  const hint=src=>fieldSignature(src,{...d,column:18},corpus);
  assert.equal(hint(implicit).kind,'unqualified-field');
  assert.equal(hint(implicit.replace('store()','store(items: HashSet<Int64>)')),null);
  assert.equal(hint(implicit.replace('let items:','let other:')),null);
  assert.equal(hint(implicit.replace('let items: ArrayList<Int64>','let items')),null);
  assert.equal(hint(implicit.replace('items.add','items.xyz')),null);
  assert.equal(hint(implicit.replace('items.add','other.add')),null);
  assert.equal(hint(implicit.replace('class Bag','class Bag<T>')),null);
  assert.equal(hint(implicit.replace('items.add()','items.add() // this.items.add()')).owner,'ArrayList');
  const x=replayRankers(corpus,missing,[d],['one','two','three']);
  assert.equal(x.field,'this-field');assert.deepEqual(x.C,x.B);assert.deepEqual(x.G,a.ids);
  assert.ok(!x.legacyEvidence);
});
test('the third-party transfer set excludes old challenge IDs and selects at most one call per source',async()=>{
  const {inputs,m}=await lockedClassInputs();
  assert.equal(inputs.length,74);
  assert.equal(m.selected.length,54);
  assert.equal(new Set(m.selected).size,54);
  assert.ok(inputs.every(t=>!m.excluded.includes(t.id)));
});

import {transferView} from '../scripts/class-transfer-results.mjs';
import {transferCSV,strengthCSV} from '../web/research.mjs';
import {strengthView} from '../scripts/analyze-test-strength.mjs';
import {readFile} from 'node:fs/promises';
test('external result remains separate, complete and directly exportable without program text',async()=>{
  const t=await transferView(),s=await strengthView();
  assert.equal(t.rows.length,51);
  assert.equal(t.evidence.compileCount,162);
  assert.deepEqual(t.excluded,{noSite:20,noTarget:3});
  assert.deepEqual(t.stats.primary,{n:51,both:13,wins:16,losses:0,neither:22,exposed:29,control:13,
    deltaPP:31.372549,exactP:0.000030517578125});
  assert.equal(t.stats.familySignFlipP,0.125);
  assert.equal(t.stats.familyCount,10);
  assert.equal(t.stats.total.G.top3,43);
  assert.equal(t.stats.total.G.first,42);
  assert.deepEqual(t.rows.find(r=>r.id==='4').rank,{B:0,C:0,G:1});
  assert.doesNotMatch(JSON.stringify(t),/doctorCheckReceiverType|"source":|stdoutHmacSha256|class Bag/);
  assert.equal(transferCSV(t),await readFile(new URL('../docs/experiments/2026-12-13-class-transfer/ranking.csv',import.meta.url),'utf8'));
  assert.equal(strengthCSV(s),await readFile(new URL('../docs/experiments/2026-12-13-test-strength/counts.csv',import.meta.url),'utf8'));
  const one={...t.rows[0],family:'@failed'};
  assert.throws(()=>transferCSV({rows:[one]}));
  one.family='  =unsafe';
  assert.throws(()=>transferCSV({rows:[one]}));
});
