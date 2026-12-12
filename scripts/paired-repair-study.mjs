import assert from 'node:assert/strict';
import {join} from 'node:path';

// The post-primary compression experiment reuses the exact same tasks,
// compiler records and hidden checks. No new copy of the private key is needed.
const shared=new Set(['tasks.json','controls.enc.json','labels.json','materials.json.gz','qualification.json']);
export function studyFile(study,name,folder=study.folder) {
  return join(study.sharedFolder && shared.has(name)?study.sharedFolder:folder,name);
}

// Each full cycle places every condition in each position equally often.
const replicationOrders=['ABDC','BCAD','CDBA','DACB'];
const pairedOrders=['AB','BA'];
const threeArmOrders=['ABC','BCA','CAB','ACB','CBA','BAC'];

export function pairedRepairStudy(id='repair-context') {
  if (id==='signature-line') {
    const main=pairedRepairStudy('api-replication'), suffix='2026-12-13-'+id;
    return {...main,id,compressed:true,sharedFolder:main.folder,folder:'docs/experiments/'+suffix,
      parentFreeze:'67859083144317bd9e26fe9dd9554209e661c5ee5c39dbfd0cdf2abeb2a38c8a',
      ledger:'runs/'+suffix+'-generation',scoreFolder:'runs/'+id+'-score',priorMicros:8_529_322,
      capMicros:3_000_000,arms:['E','F'],orderAt:i=>[...(['EF','FE','FE','EF'][i%4])]};
  }
  const prior = {'repair-context':7_707_732,'type-api-repair':7_750_908,'signature-repair':7_822_024,'api-replication':7_937_456};
  if (!Object.hasOwn(prior,id)) throw new Error('Unknown paired repair study');
  const signature=id==='signature-repair';
  const replication=id==='api-replication';
  const suffix=(replication?'2026-12-12-':signature?'2026-12-03-':'2026-12-02-')+id;
  const orders=replication?replicationOrders:signature?threeArmOrders:pairedOrders;
  return {id,folder:'docs/experiments/'+suffix,ledger:'runs/'+suffix+'-generation',
    privateDir:'tmp/'+id+'-private',scoreFolder:'runs/'+id+'-score',priorMicros:prior[id],
    arms:replication?[...'ABCD']:[...orders[0]],orderAt:i=>[...orders[i%orders.length]],capMicros:replication?8_000_000:signature?1_500_000:1_000_000,
    replication,standalone:id!=='repair-context',
    secretName:'DOCTOR_'+id.toUpperCase().replaceAll('-','_')+'_KEY',
    hmacContext:'doctor-'+id+'/output-evidence/v1'};
}

// Validate the actual serialized user prompts. Equal document lists between B
// and C are valid; they still represent two separate scheduled model calls.
export function checkSignatureDesign(study,freeze,tasks,inputs) {
  if (study.id!=='signature-repair' && !study.replication) return;
  assert.equal(freeze.kind,study.compressed?'signature-line-pair':study.replication?'api-replication-domain':'signature-repair-three-arm');
  assert.equal(freeze.cases,study.replication?48:12);
  if (study.replication) {
    assert.deepEqual(freeze.arms,study.arms);
    assert.deepEqual(freeze.batchSizes,[8,30,30,32]);
    if(study.compressed) assert.equal(freeze.parentFreeze,study.parentFreeze);
    else assert.ok(inputs.every(row=>row.D===row.C),'Repeat must be identical to C');
  }
  assert.equal(tasks.length,freeze.cases);
  assert.equal(freeze.calls,freeze.cases*study.arms.length);
  assert.equal(freeze.capCNY,study.capMicros/1e6);
  assert.deepEqual(inputs.map(r=>r.caseId),tasks.map(t=>t.id));
  assert.deepEqual(freeze.schedule,tasks.flatMap((t,i)=>study.orderAt(i).map(arm=>({caseId:t.id,arm}))));
  for (const [i,input] of inputs.entries()) {
    let shared;
    for (const arm of study.arms) {
      const {documents,...common}=JSON.parse(input[arm]);
      assert.equal(common.source,tasks[i].source);
      assert.equal(common.requirement,tasks[i].requirement);
      if (arm===study.arms[0]) shared=common;
      else assert.deepEqual(common,shared,'Non-document fields differ for '+input.caseId+'/'+arm);
      assert.ok(Array.isArray(documents));
      if(study.compressed) {
        assert.equal(documents.length,1);
        const [line]=documents;
        assert.deepEqual(Object.keys(line),['title','text']);
        assert.ok(typeof line.title==='string' && /^[A-Za-z0-9]+$/.test(line.title));
        assert.match(line.text,/^public [^\r\n]+$/);
        continue;
      }
      assert.equal(documents.length,arm==='A'?0:3);
      assert.equal(new Set(documents.map(d=>d.id)).size,documents.length);
      for (const d of documents) {
        assert.ok(typeof d.id==='string' && d.id && typeof d.text==='string' && d.text);
      }
    }
  }
}
