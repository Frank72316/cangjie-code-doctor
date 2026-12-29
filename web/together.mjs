// One cjc result for an ordered set of related files. Display names stay in
// the browser. No path, user-supplied compiler option or command is transmitted.
import {sourceSnapshot} from './source-capture.mjs';

export const togetherDemo=[
  ['entry.cj','main() {\n    println(add(2))\n}'],
  ['math.cj','func add(a: Int64, b: Int64): Int64 {\n    a + b\n}']
];
const encoder=new TextEncoder();
const fail=()=>{throw Error('无法核对这次一起编译的结果。代码仍在，请重新编译。');};
const check=ok=>{if(!ok)fail();};
const exact=(x,names)=>x && typeof x==='object' && !Array.isArray(x) &&
  Object.keys(x).length===names.length && names.every(k=>Object.hasOwn(x,k));
export const partName=i=>'part'+(i+1)+'.cj';

export async function togetherSources(texts){
  if(!Array.isArray(texts)||texts.length<2||texts.length>8)throw Error('一起编译需要 2 至 8 份文件。');
  return Promise.all(texts.map(async(text,i)=>{
    if(typeof text!=='string' || text.includes('\r') || text.startsWith('\ufeff'))
      throw Error('请使用 UTF-8 源码，按页面显示的换行重新确认。');
    const source=await sourceSnapshot(partName(i),text);
    return {text:source.text,sha256:source.sha256};
  }));
}

// cjc counts UTF-8 bytes, whereas textarea selection counts UTF-16 units.
// Require both coordinates to point to exactly the same scalar boundary.
export function pointOffset(sources,point,roles){
  check(exact(point,['part','line','column','utf16Column','role']) && roles.includes(point.role));
  const {part,line,column,utf16Column}=point;
  check([part,line,column,utf16Column].every(Number.isSafeInteger) && part>=1 && part<=sources.length &&
    line>0 && column>0 && utf16Column>=0);
  const lines=sources[part-1].text.split('\n');
  const row=lines[line-1];
  check(typeof row==='string' && utf16Column<=row.length);
  const prefix=row.slice(0,utf16Column);
  check(prefix.isWellFormed() && encoder.encode(prefix).length+1===column);
  const start=lines.slice(0,line-1).reduce((sum,s)=>sum+s.length+1,0);
  return {start,end:start+row.length,cursor:start+utf16Column};
}

export function readTogether(data,sources,version){
  check(exact(data,['schemaVersion','libraryVersion','mode','parts','status','parseState','exitCode',
    'truncated','issues','executed','hashes']) && data.schemaVersion===1 && data.mode==='together' &&
    data.libraryVersion===version && data.executed===false && data.parts===sources.length &&
    Array.isArray(data.hashes) && data.hashes.length===sources.length &&
    sources.every((s,i)=>s.sha256===data.hashes[i]));
  const pass=data.exitCode===0;
  check((pass||data.exitCode===1) && data.status===(pass?'compile_passed':'compile_failed') &&
    (pass?['complete','empty']:['complete','partial']).includes(data.parseState));
  check(Array.isArray(data.issues) && data.issues.length<=64 && typeof data.truncated==='boolean' &&
    (!data.truncated || data.issues.length===64) && (data.parseState!=='empty'||!data.issues.length));
  const fields=['code','title','reason','action','message','hint'];
  for(const issue of data.issues){
    check(exact(issue,['severity','location','references',...fields]) &&
      fields.every(k=>typeof issue[k]==='string' && issue[k].isWellFormed()) &&
      issue.title.trim() && issue.message.trim() &&
      ['error','warning','note'].includes(issue.severity) && (!pass || issue.severity!=='error'));
    if(issue.location!==null)pointOffset(sources,issue.location,['primary']);
    check(Array.isArray(issue.references) && issue.references.length<=8);
    for(const ref of issue.references){
      check(data.parseState==='complete' && issue.location && ref?.part!==issue.location.part);
      pointOffset(sources,ref,['candidate','conflict','package','related']);
    }
  }
  if(!pass && data.parseState==='complete' && !data.truncated)check(data.issues.some(d=>d.severity==='error'));
  return data;
}

export async function compileTogether(texts,{token,version,signal,request=fetch}){
  const sources=await togetherSources(texts);
  signal.throwIfAborted();
  const res=await request('/api/local-program',{method:'POST',signal,
    headers:{'Content-Type':'application/json','X-Doctor-Token':token},
    body:JSON.stringify({confirmed:true,sources})});
  const data=await res.json();
  signal.throwIfAborted();
  if(!res.ok)throw Error(data?.error || '一起编译未完成，请核对本机编译环境。');
  return readTogether(data,sources,version);
}
