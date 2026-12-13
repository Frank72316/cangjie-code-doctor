// Rebuild a non-generative transfer test from third-party ClassEval solutions.
// No generation, tests, query rankings or prior outcome data are read here.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {briefEntry,signatureSnapshot,signatureDigest} from './signature-snapshot.mjs';

export const folder='docs/experiments/2026-12-13-class-transfer';
export const root=fileURLToPath(new URL('../',import.meta.url));
export const hash=x=>createHash('sha256').update(x).digest('hex');
export const serialize=v=>JSON.stringify(v,null,2)+'\n';
export const revision='68ed8f1cd96d5139a10de8da55561dcf7fd82dc3';
const datasetHash='720eee01a1a53849ff336d3e177d52e375c7accd6de125a9c611c7646806ad5f';
const excluded=['7','8','11','13','18','22','24','42','68','73'];
export const probe='doctorCheckReceiverType';
const seed='class-transfer-20261213-v1';
export const readPublic=name=>readFile(join(root,folder,name));
const license='data/experiments/challenge-v1/licenses/CangjieBench-MIT.txt';

export function methodInventory(corpus){
  const methods=[];
  for(const raw of corpus.documents){
    const d=briefEntry(raw);
    const name=/\bfunc\s+(\w+)\s*\(/.exec(d.declaration)?.[1];
    if(name && !/\b(?:static|operator)\b/.test(d.declaration))
      methods.push({id:d.id,owner:d.title,member:name});
  }
  return methods;
}

// Only single-line calls with named receivers, nonempty, non-nested arguments
// and no comments before the site. The independent type probe is authoritative.
// Matching a name never presumes a type, an overload, or a retriever result.
export function eligibleSites(source,methods){
  const names=new Set(methods.map(m=>m.member)),sites=[];
  if(/@|\bmacro\b|^\s*(?:package|foreign)\s|\bmain\s*\(/m.test(source)||source.includes(probe))
    return sites;
  const lines=source.split('\n');
  for(const [j,line] of lines.entries()){
    if(/^\s*(?:\/\/|\/\*|\*)/.test(line))continue;
    const pattern=/(?<![\w.])((?:this\.)?[a-z_]\w*)\.(\w+)\(([^\n()]+)\)/g;
    for(const m of line.matchAll(pattern)){
      if(!m[3].trim()||!names.has(m[2])) continue;
      const before=line.slice(0,m.index);
      if(/["']|\/\/|\/\*/.test(before))continue;
      const col=m.index+1,memberAt=col+m[1].length+1;
      sites.push({line:j+1,column:col,memberColumn:memberAt,receiver:m[1],member:m[2],
        from:memberAt+m[2].length+1,to:memberAt+m[2].length+1+m[3].length});
    }
  }
  return sites;
}

export function fixedSite(id,source,methods){
  const sites=eligibleSites(source,methods);
  const key=s=>hash([seed,id,s.line,s.column,s.member].join('/'));
  const sorted=sites.map(s=>[key(s),s]).sort(([a],[b])=>a<b?-1:a>b?1:0);
  return {choices:sites.length,site:sorted[0]?.[1]??null};
}

export function forms({source,site}){
  assert.ok(site);
  const lines=source.split('\n'),i=site.line-1,line=lines[i];
  const edit=(from,to,value)=>{
    const copy=[...lines];
    copy[i]=line.slice(0,from-1)+value+line.slice(to-1);
    return copy.join('\n')+'\nmain() {}\n';
  };
  const original=source+'\nmain() {}\n';
  const type=edit(site.memberColumn,site.memberColumn+site.member.length,probe);
  const missing=edit(site.from,site.to,'');
  assert.ok(missing.split('\n')[i].slice(site.column-1).startsWith(site.receiver+'.'+site.member+'()'));
  assert.ok(type.split('\n')[i].slice(site.column-1).startsWith(site.receiver+'.'+probe+'('));
  return {original,type,missing};
}

async function build(file){
  const raw=await readFile(file);
  assert.equal(hash(raw),datasetHash,'Use the exact upstream Git blob');
  const data=raw.toString('utf8').trimEnd().split('\n').map(x=>JSON.parse(x));
  assert.equal(data.length,84);
  assert.equal(new Set(data.map(s=>s.id)).size,84);
  const catalog=JSON.parse(await readFile(join(root,'data/experiments/challenge-v1/catalog.json')));
  const used=catalog.cases.filter(t=>t.origin?.benchmark==='CangjieBench-ClassEval');
  assert.ok(used.every(t=>t.origin.revision===revision));
  assert.deepEqual(used.map(t=>t.origin.id).sort((a,b)=>Number(a)-Number(b)),excluded);
  const {corpus}=await signatureSnapshot(), methods=methodInventory(corpus);
  const items=data.filter(t=>!excluded.includes(t.id)).map(t=>{
    const source=t.solution;
    return {id:t.id,source,sourceSha256:hash(source),...fixedSite(t.id,source,methods)};
  });
  assert.equal(items.length,74);
  const inputs={revision,blob:'513e621095da1672cb55739962fa40eef5b55fe0',datasetHash,excluded,
    license,seed,items};
  await writeFile(join(root,folder,'inputs.json'),serialize(inputs),{flag:'wx'});
}

const watched=['scripts/api-signature-ranking.mjs','scripts/signature-snapshot.mjs',
  'web/scope-guidance.mjs','scripts/challenge-design.mjs','scripts/class-transfer-materials.mjs',
  'scripts/class-transfer.mjs','scripts/class-signature-hints.mjs','scripts/replication-statistics.mjs',
  'scripts/native-api-ranking.mjs','src/main.cj','src/retrieval.cj','src/json.cj',folder+'/protocol.md',folder+'/inputs.json'];
async function manifest(){
  const fileHashes={};
  for(const name of watched)fileHashes[name]=hash(await readFile(join(root,name)));
  const inputs=JSON.parse(await readPublic('inputs.json'));
  const {corpus}=await signatureSnapshot(),methods=methodInventory(corpus);
  assert.deepEqual(inputs.excluded,excluded);
  assert.equal(inputs.items.length,74);
  for(const t of inputs.items){
    assert.equal(t.sourceSha256,hash(t.source));
    assert.deepEqual(fixedSite(t.id,t.source,methods),{choices:t.choices,site:t.site});
    if(t.site){
      assert.ok(!/\b(?:macro|foreign|unsafe|package)\b|@/.test(t.source));
      assert.ok((t.source.match(/^\s*import\s+.+$/gm)??[]).every(l=>l.trim().startsWith('import std.')));
      forms(t);
    }
  }
  return {version:1,study:'class-transfer',sdk:'1.0.5',corpusSha256:signatureDigest,
    sourceRevision:revision,original:84,excluded,available:inputs.items.length,
    selected:inputs.items.filter(t=>t.site).map(t=>t.id),methods,fileHashes};
}

export async function lockedClassInputs(){
  const bytes=await readPublic('freeze.json'),m=await manifest();
  assert.equal(hash(bytes),hash(serialize(m)),'Transfer inputs or analysis changed since lock');
  return {m,freezeSha256:hash(bytes),inputs:JSON.parse(await readPublic('inputs.json')).items};
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  if(process.argv[2]==='--extract'){
    await build(process.argv[3]);
    const {items}=JSON.parse(await readPublic('inputs.json'));
    console.log('Eligible source programs:',items.length,'Selected sites:',items.filter(t=>t.site).length);
  }else{
    if(process.argv[2]==='--freeze')await writeFile(join(root,folder,'freeze.json'),serialize(await manifest()),{flag:'wx'});
    const {m,freezeSha256}=await lockedClassInputs();
    console.log(JSON.stringify({eligible:m.available,selected:m.selected.length,freezeSha256}));
  }
}
