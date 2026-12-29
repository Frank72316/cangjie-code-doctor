// An explicit preview uses the same trusted compile-only and read-only
// explanation endpoints as a single check. It never asks for local execution.
import {compileView,validateSource} from './report.mjs';
import {sourceSnapshot,readSourceResult} from './source-capture.mjs';
import {editPreview} from './cjdiag-edits.mjs';
import {matchesRecord} from './cjdiag.mjs';

export const MAX_ROUNDS=3, MAX_EDITS=8;

function overlaps(a,b) {
  return a.start===a.end || b.start===b.end
    ? a.start<=b.end && b.start<=a.end
    : a.start<b.end && b.start<a.end;
}

// Validate every single suggestion on the exact same editor snapshot before
// combining any of them. An unsupported edit blocks the entire round.
export function planForEditor(text,report) {
  const stop=state=>({state});
  const plan=report?.repairPlan;
  if(!plan || report.status!=='compile_failed' || report.parseState!=='complete' || report.exitCode!==1 ||
     report.schemaVersion!==1 || !Array.isArray(report.issues) || report.diagnosticCount!==report.issues.length ||
     report.issues.length>32 || !report.issues.some(x=>x?.severity==='error'))return stop('incomplete');
  if(plan.state!=='ready'){
    if(plan.count!==0 || plan.covered!==0)return stop('incomplete');
    if(plan.state==='none')return stop(report.issues.some(x=>x?.suggestion)?'incomplete':'needs_input');
    return stop(['overlap','stale','too_large','limit_exceeded'].includes(plan.state)?plan.state:'incomplete');
  }
  const changes=[];
  let covered=0;
  for(const issue of report.issues){
    if(issue?.suggestion===null)continue;
    if(issue?.severity!=='error' || !issue.code || !issue.suggestion)return stop('incomplete');
    const preview=editPreview(text,issue);
    if(!preview)return stop('unsupported');
    covered++;
    const {start,end,before,after,line}=preview;
    if(changes.some(c=>c.start===start && c.end===end && c.before===before && c.after===after))continue;
    if(changes.some(c=>overlaps(c,preview)))return stop('overlap');
    if(changes.length>=MAX_EDITS)return stop('limit_exceeded');
    changes.push({start,end,line,before,after,kind:issue.suggestion.kind,title:issue.title,reason:issue.reason});
  }
  if(!changes.length || changes.length!==plan.count || covered!==plan.covered)return stop('incomplete');
  changes.sort((a,b)=>a.start-b.start);
  let changed='',cursor=0;
  for(const change of changes){
    changed+=text.slice(cursor,change.start)+change.after;
    cursor=change.end;
  }
  changed+=text.slice(cursor);
  try{validateSource('input.cj',changed);}catch{return stop('too_large');}
  if(!changed.isWellFormed() || changed===text)return stop('cycle');
  return {state:'ready',changes,changed};
}

// Call only from the explicit, compile-only preview action for trusted code.
// A check represents an original or a distinct proposed copy, never a run.
// No compile result is reused after a source change.
export async function reviewConfirmedSource({name,text,token,version,signal,request=fetch,progress=()=>{}}) {
  if(!token || !version)throw Error('请先检查本机编译和诊断环境。');
  const ask=async(url,input)=>{
    signal?.throwIfAborted();
    const response=await request(url,{method:'POST',signal,
      headers:{'Content-Type':'application/json','X-Doctor-Token':token},
      body:JSON.stringify(input)});
    const body=await response.json();
    signal?.throwIfAborted();
    if(!response.ok)throw Error(body?.error||'本地检查未完成，请稍后重试。');
    return body;
  };
  const seen=new Set([text]),steps=[];
  let count=0,source=text,last=null;
  const finish=state=>({state,steps,count,last,candidate:state==='verified'?source:null});
  for(let round=0;round<=MAX_ROUNDS;round++){
    signal?.throwIfAborted();
    const snapshot=await sourceSnapshot(name,source);
    signal?.throwIfAborted();
    progress(round,count);
    const raw=await ask('/api/local-sources',{source:snapshot,confirmed:true});
    const record=await readSourceResult(raw,snapshot);
    signal?.throwIfAborted();
    const view=compileView(record);
    if(view.status==='compile_passed'){
      if(!['complete','empty'].includes(view.parseState) || record.compiler.exitCode!==0 ||
         !record.compiler.artifactCreated || view.diagnostics.some(x=>x.severity==='error'))return finish('incomplete');
      last=null;
      return {...finish(round?'verified':'already_passed'),warnings:view.diagnostics.filter(x=>x.severity==='warning').length};
    }
    if(view.status!=='compile_failed' || view.parseState!=='complete' ||
       !view.diagnostics.length || view.diagnostics.length>32)return finish('incomplete');
    const report=await ask('/api/cjdiag',{record});
    if(!matchesRecord(report,record,version))return finish('stale');
    last=report.issues.find(x=>x.severity==='error')??null;
    const plan=planForEditor(source,report);
    if(plan.state!=='ready')return finish(plan.state);
    if(round===MAX_ROUNDS)return finish('round_limit');
    if(count+plan.changes.length>MAX_EDITS)return finish('limit_exceeded');
    if(seen.has(plan.changed))return finish('cycle');
    seen.add(plan.changed);
    steps.push({changes:plan.changes});
    count+=plan.changes.length;
    source=plan.changed;
    last=null; // Explanations apply only to the source that produced them.
  }
  return finish('round_limit');
}
