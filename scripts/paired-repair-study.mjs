// The study id selects both the public package and its dedicated private state.
export function pairedRepairStudy(id='repair-context') {
  const prior = {'repair-context':7_707_732,'type-api-repair':7_750_908};
  if (!Object.hasOwn(prior,id)) throw new Error('Unknown paired repair study');
  const suffix='2026-12-02-'+id;
  return {id,folder:'docs/experiments/'+suffix,ledger:'runs/'+suffix+'-generation',
    privateDir:'tmp/'+id+'-private',scoreFolder:'runs/'+id+'-score',priorMicros:prior[id],
    secretName:'DOCTOR_'+id.toUpperCase().replaceAll('-','_')+'_KEY',
    hmacContext:'doctor-'+id+'/output-evidence/v1'};
}
