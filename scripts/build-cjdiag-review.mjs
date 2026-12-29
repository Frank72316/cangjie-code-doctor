// Build a self-contained review, using only verified development artifacts.
// No browser history, AI config, report directory scan or external requests.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {reviewData} from './defense/cjdiag/data.mjs';

const args=process.argv.slice(2);
assert.deepEqual(args.filter((_,i)=>i%2===0),['--captures','--details','--report','--output'],
  'Usage: node scripts/build-cjdiag-review.mjs --captures dir --details verified-30.json --report regression.json --output new.html');
assert.equal(args.length,8);
const [,folder,,details,,report,,out]=args;
assert.match(out,/\.html$/i,'Use a new .html file');
const input=await readFile(resolve(details),'utf8');
assert.ok(input.length<1_000_000);
const run=JSON.parse(input.replace(/^\uFEFF/,''));
const data=await reviewData(resolve(folder),resolve(report),run);
const local=async file=>(await readFile(new URL('./defense/cjdiag/'+file,import.meta.url),'utf8')).replaceAll('\r\n','\n');
const page=await local('page.html'),css=await local('view.css'),js=await local('view.js');
const digest=text=>"'sha256-"+createHash('sha256').update(text).digest('base64')+"'";
const parts={
  DATA:JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026'),
  SCRIPT:js,CSS:css,
  CSP:"default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; script-src "+digest(js)+"; style-src "+digest(css)
};
const html=page.replace(/\{\{([A-Z]+)\}\}/g,(_,key)=>{assert.ok(Object.hasOwn(parts,key));return parts[key];});
await writeFile(resolve(out),html,{flag:'wx'});
console.log('Built offline review for cjdiag '+data.current.library+', '+Object.keys(data.shots).length+' images, '+data.samples.length+' course records and '+data.matrix.rows.length+' single-edit checks, '+data.reviews.cases.length+' multi-round checks, '+data.choices.selections+' explicit choices and '+data.answers.verified.length+' typed arguments.');
