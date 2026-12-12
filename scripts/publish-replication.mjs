// The same model and presentation projection serves both CSV and the web UI.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pairedRepairStudy} from './paired-repair-study.mjs';
import {loadResults} from './replication-results.mjs';
import {studyCSV} from '../web/research.mjs';
const {summary,rows}=await loadResults();
const {folder}=pairedRepairStudy('api-replication');
for(const [file,text] of [['analysis.json',JSON.stringify(summary,null,2)+'\n'],['paired.csv',studyCSV(rows)]]) {
  if(process.argv.includes('--write'))await writeFile(join(folder,file),text,{flag:'wx'});
  else assert.equal(await readFile(join(folder,file),'utf8'),text,'Recomputed result differs: '+file);
}
console.log(JSON.stringify({primary:summary.primary,ranking:summary.ranking,familyP:summary.family.exactSignFlipP,
  repeat:summary.repeat.DC,receipt:summary.receipts.scoreRun}));
