// A compilation-only experiment. Never execute any ClassEval binary, never
// request a model, never include the original/probe program in the query.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile,unlink,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runNative} from './native-bridge.mjs';
import {lockedClassInputs,readPublic,folder,root,probe,hash,serialize,forms} from './class-transfer-materials.mjs';
import {signatureSnapshot} from './signature-snapshot.mjs';
import {nativeRanking} from './native-api-ranking.mjs';
import {rankApiSignatures} from './api-signature-ranking.mjs';
import {fieldSignature} from './class-signature-hints.mjs';
import {challengeQuery} from './challenge-design.mjs';
import {paired} from './replication-statistics.mjs';

const file=n=>join(root,folder,n+'.json');
const sdk=process.env.CANGJIE_HOME;
const exe=process.platform==='win32'?'.exe':'';
const compiler=sdk?join(sdk,'bin','cjc'+exe):'cjc';
const args=['--diagnostic-format=json','--error-count-limit','8','input.cj','-o','program.exe'];
async function working(){
  await mkdir(join(root,'tmp'),{recursive:true});
  return mkdtemp(join(root,'tmp','class-transfer-'));
}
async function compile(work,t,src,kind){
  const dir=join(work,'class-'+t.id+'-'+kind);
  await mkdir(dir);
  await writeFile(join(dir,'input.cj'),src,{flag:'wx'});
  const p=await runNative(compiler,args,{cwd:dir,timeout:60000});
  assert.ok(!p.reason&&!p.signal&&[0,1].includes(p.code),'Abnormal compilation '+kind+' '+t.id);
  const raw=p.stdout+p.stderr;
  const report=raw.trim()?JSON.parse(raw):{Diags:[]};
  const errors=report.Diags.filter(d=>d.Severity==='error').map(d=>({
    severity:d.Severity,code:d.DiagKind,message:d.Message,hint:d.MainHint?.Content??'',
    line:d.Location?.Line??null,column:d.Location?.Column??null
  }));
  assert.equal(p.code===0,errors.length===0);
  if(p.code===0){
    const product=join(dir,'program.exe');
    assert.ok((await stat(product)).size>0);
    await unlink(product);
  }
  assert.ok(!/[A-Za-z]:[\\/]|\/(?:home|tmp|Users)\//.test(JSON.stringify(errors)));
  return {sha256:hash(src),exitCode:p.code,artifactCreated:p.code===0,diagnosticSha256:hash(raw),errors};
}

export function receiverType(t,check){
  const {site}=t;
  if(!check || check.exitCode!==1)return null;
  const prefix=t.source.split('\n')[site.line-1].slice(0,site.memberColumn-1);
  const column=Buffer.byteLength(prefix)+1;
  const matches=check.errors.filter(e=>e.code==='sema_not_member_of'&&e.line===site.line&&e.column===column);
  if(matches.length!==1)return null;
  const candidate=matches[0].message;
  const m=/^'(\w+)' is not a member of (?:struct|class|enum|interface) '(\w+)(?:<.*>)?'$/.exec(candidate);
  return m?.[1]===probe?m[2]:null;
}

export function qualify(t,q,methods){
  if(!t.site)return {reason:'no-site'};
  if(q.original.exitCode!==0)return {reason:'original-failed'};
  const owner=receiverType(t,q.type);
  if(!owner)return {reason:'unknown-type'};
  const target=methods.filter(v=>v.owner===owner&&v.member===t.site.member).map(v=>v.id);
  if(!target.length)return {reason:'out-of-snapshot'};
  if(q.missing.exitCode===0)return {reason:'still-valid'};
  const raw=t.source.split('\n')[t.site.line-1],at=i=>Buffer.byteLength(raw.slice(0,i-1))+1;
  const left=at(t.site.column),right=at(t.site.from)+1;
  if(!q.missing.errors.some(d=>d.line===t.site.line&&d.column>=left&&d.column<=right&&d.code.startsWith('sema_')))
    return {reason:'not-localized'};
  return {reason:'included',owner,member:t.site.member,target};
}

export function replayRankers(corpus,source,diagnostics,baseline){
  // Intentionally no task ID, labels, original source or probe result here.
  const legacy=rankApiSignatures({corpus,source,diagnostics,baseline});
  let field=null;
  if(!legacy.evidence.length){
    for(const d of diagnostics){
      field=fieldSignature(source,d,corpus,baseline);
      if(field)break;
    }
  }
  const extended=field?[...new Set([...field.ids,...baseline])].slice(0,3):legacy.ids;
  return {B:baseline,C:legacy.ids,G:extended,legacyEvidence:legacy.evidence.length>0,field:field?.kind??null};
}
function validateCheck(item,src){
  assert.equal(item.sha256,hash(src));
  assert.match(item.diagnosticSha256,/^[a-f0-9]{64}$/);
  assert.ok([0,1].includes(item.exitCode));
  assert.equal(item.artifactCreated,item.exitCode===0);
  assert.equal(item.exitCode===0,item.errors.length===0);
  for(const d of item.errors)assert.ok(d.severity==='error' && typeof d.code==='string');
}

async function collect(){
  const {inputs,freezeSha256}=await lockedClassInputs();
  const version=await runNative(compiler,['--version']);
  assert.equal(version.code,0);
  assert.match(version.stdout,/\b1\.0\.5\b/);
  const work=await working(),startedAt=new Date().toISOString();
  const rows=[];
  for(const t of inputs){
    if(!t.site)continue;
    const sources=forms(t),row={id:t.id};
    // Every selected source gets all three compiles, even if excluded later.
    for(const k of ['original','type','missing'])row[k]=await compile(work,t,sources[k],k);
    rows.push(row);
    await writeFile(join(work,t.id+'.json'),serialize(row),{flag:'wx'});
    if(rows.length%10===0)console.log('Completed compile triplets:',rows.length);
  }
  const result={freezeSha256,startedAt,finishedAt:new Date().toISOString(),sdk:'1.0.5',
    platform:process.platform,compiler:version.stdout.trim(),args,executed:false,rows};
  await writeFile(file('checks'),serialize(result),{flag:'wx'});
  console.log('Completed',rows.length*3,'compiles; no program executed.');
}

const methods=['B','C','G'];
const byKey=(items,key)=>Object.fromEntries([...new Set(items.map(key))].sort().map(k=>[k,items.filter(i=>key(i)===k)]));
function statistics(rows){
  const part=group=>Object.fromEntries(methods.map(a=>[a,{n:group.length,
    first:group.filter(r=>r.rank[a]===1).length,top3:group.filter(r=>r.rank[a]>0).length}]));
  const total=part(rows);
  const pairs=(x,y)=>rows.length?paired(rows,r=>r.rank[x]>0,r=>r.rank[y]>0):null;
  const byFamily=Object.fromEntries(Object.entries(byKey(rows,r=>r.owner+'.'+r.member)).map(([name,set])=>[name,part(set)]));
  const gaps=Object.values(byFamily).map(g=>g.C.top3-g.B.top3);
  // Unit for this sensitivity is the target API family, not a new task.
  const denom=Object.values(byFamily);
  let distribution=new Map([[0,1]]);
  for(const gap of gaps){
    const next=new Map();
    for(const [sum,count] of distribution)for(const sign of [-1,1]){
      const v=sum+sign*gap;next.set(v,(next.get(v)??0)+count);
    }
    distribution=next;
  }
  const observed=Math.abs(total.C.top3-total.B.top3);
  const extremes=[...distribution].reduce((n,[v,count])=>n+(Math.abs(v)>=observed?count:0),0);
  const leaveOneOut=denom.map((v,i)=>rows.length===v.B.n?null:
    (total.C.top3-total.B.top3-gaps[i])/(rows.length-v.B.n)*100).filter(v=>v!==null);
  return {total,primary:pairs('C','B'),extension:pairs('G','C'),
    unchanged:rows.filter(r=>!r.legacyEvidence).length,field:rows.filter(r=>r.field).length,byFamily,
    familyCount:gaps.length,familySignFlipP:gaps.length?extremes/(2**gaps.length):null,positive:gaps.filter(x=>x>0).length,negative:gaps.filter(x=>x<0).length,
    leaveOneOutPP:leaveOneOut.length?[Math.min(...leaveOneOut),Math.max(...leaveOneOut)].map(x=>+x.toFixed(6)):null};
}

export async function evaluate({native=false}={}){
  const {inputs,freezeSha256,m}=await lockedClassInputs(), {corpus}=await signatureSnapshot();
  const bytes=await readPublic('checks.json'), log=JSON.parse(bytes);
  assert.equal(log.freezeSha256,freezeSha256);
  assert.equal(log.executed,false);assert.equal(log.sdk,m.sdk);
  assert.deepEqual(log.args,args);
  assert.deepEqual(log.rows.map(r=>r.id),m.selected);
  const work=native?await working():null;
  const filePath=work?join(work,'corpus.json'):null;
  const published=native?null:JSON.parse(await readPublic('result.json'));
  if(native)await writeFile(filePath,JSON.stringify(corpus)+'\n',{flag:'wx'});
  const records=[],flow={};
  for(const t of inputs){
    const check=log.rows.find(r=>r.id===t.id),variants=t.site?forms(t):null;
    if(variants)for(const [k,src] of Object.entries(variants))validateCheck(check[k],src);
    const q=qualify(t,check,m.methods);
    (flow[q.reason]??=[]).push(t.id);
    if(q.reason!=='included')continue;
    const diagnostics=check.missing.errors,source=variants.missing;
    const query=challengeQuery({task:'',source:{text:source}},{diagnostics});
    assert.ok(!query.includes(probe));
    const baseline=native?(await nativeRanking(work,t,query,filePath,corpus)).map(d=>d.id)
      :published.records[records.length].B;
    assert.ok(baseline.length>0 && baseline.length<=3 && new Set(baseline).size===baseline.length);
    for(const id of baseline)assert.ok(corpus.documents.some(d=>d.id===id));
    const results=replayRankers(corpus,source,diagnostics,baseline);
    const rank=Object.fromEntries(methods.map(a=>[a,results[a].findIndex(id=>q.target.includes(id))+1]));
    records.push({id:t.id,line:t.site.line,querySha256:hash(query),...q,...results,rank});
  }
  return {freezeSha256,checksSha256:hash(bytes),compileCount:log.rows.length*3,flow,
    stats:statistics(records),records};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const arg=process.argv[2];
  if(arg==='--collect')await collect();
  else{
    assert.ok([undefined,'--rank','--replay'].includes(arg));
    const result=await evaluate({native:Boolean(arg)});
    if(arg==='--rank')await writeFile(file('result'),serialize(result),{flag:'wx'});
    else assert.equal(hash(serialize(result)),hash(await readFile(file('result'))),'Transfer result mismatch');
    const {byFamily,...summary}=result.stats;
    console.log(JSON.stringify({flow:Object.fromEntries(Object.entries(result.flow).map(([k,s])=>[k,s.length])),...summary}));
  }
}
