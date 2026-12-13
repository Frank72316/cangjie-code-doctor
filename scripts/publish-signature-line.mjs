// Produce, or verify, public supplementary tables. Refuse to overwrite a record.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pairedRepairStudy} from './paired-repair-study.mjs';
import {loadResearch} from './signature-line-results.mjs';
import {lineCSV} from '../web/research.mjs';

const {supplement:s,rows}=await loadResearch();
const {folder}=pairedRepairStudy('signature-line');
for(const [file,source] of [['analysis.json',JSON.stringify(s,null,2)+'\n'],['paired.csv',lineCSV(rows)]]) {
  const path=join(folder,file);
  if(process.argv.includes('--write'))await writeFile(path,source,{flag:'wx'});
  else assert.equal(await readFile(path,'utf8'),source,'Published supplement differs: '+file);
}
console.log(JSON.stringify({contrast:s.contrast,blockP:s.family.exactSignFlipP,identical:s.identical,different:s.different,
  receipt:s.receipts.scoreRun}));
