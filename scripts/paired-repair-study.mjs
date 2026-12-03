import assert from 'node:assert/strict';

// Each full cycle places every condition in each position equally often.
const pairedOrders=['AB','BA'];
const threeArmOrders=['ABC','BCA','CAB','ACB','CBA','BAC'];

export function pairedRepairStudy(id='repair-context') {
  const prior = {'repair-context':7_707_732,'type-api-repair':7_750_908,'signature-repair':7_822_024};
  if (!Object.hasOwn(prior,id)) throw new Error('Unknown paired repair study');
  const signature=id==='signature-repair';
  const suffix=(signature?'2026-12-03-':'2026-12-02-')+id;
  const orders=signature?threeArmOrders:pairedOrders;
  return {id,folder:'docs/experiments/'+suffix,ledger:'runs/'+suffix+'-generation',
    privateDir:'tmp/'+id+'-private',scoreFolder:'runs/'+id+'-score',priorMicros:prior[id],
    arms:[...orders[0]],orderAt:i=>[...orders[i%orders.length]],capMicros:signature?1_500_000:1_000_000,
    standalone:id!=='repair-context',
    secretName:'DOCTOR_'+id.toUpperCase().replaceAll('-','_')+'_KEY',
    hmacContext:'doctor-'+id+'/output-evidence/v1'};
}

// Validate the actual serialized user prompts. Equal document lists between B
// and C are valid; they still represent two separate scheduled model calls.
export function checkSignatureDesign(study,freeze,tasks,inputs) {
  if (study.id!=='signature-repair') return;
  assert.equal(freeze.kind,'signature-repair-three-arm');
  assert.equal(freeze.cases,12);
  assert.equal(tasks.length,freeze.cases);
  assert.equal(freeze.calls,36);
  assert.equal(freeze.capCNY,study.capMicros/1e6);
  assert.deepEqual(inputs.map(r=>r.caseId),tasks.map(t=>t.id));
  assert.deepEqual(freeze.schedule,tasks.flatMap((t,i)=>study.orderAt(i).map(arm=>({caseId:t.id,arm}))));
  for (const [i,input] of inputs.entries()) {
    let shared;
    for (const arm of study.arms) {
      const {documents,...common}=JSON.parse(input[arm]);
      assert.equal(common.source,tasks[i].source);
      assert.equal(common.requirement,tasks[i].requirement);
      if (arm==='A') shared=common;
      else assert.deepEqual(common,shared,'Non-document fields differ for '+input.caseId+'/'+arm);
      assert.ok(Array.isArray(documents));
      assert.equal(documents.length,arm==='A'?0:3);
      assert.equal(new Set(documents.map(d=>d.id)).size,documents.length);
      for (const d of documents) {
        assert.ok(typeof d.id==='string' && d.id && typeof d.text==='string' && d.text);
      }
    }
  }
}
