// An explicit preview uses the same trusted compile-only and read-only
// explanation endpoints as a single check. It never asks for local execution.
import {compileView,validateSource} from './report.mjs';
import {sourceSnapshot,readSourceResult} from './source-capture.mjs';
import {editPreview} from './cjdiag-edits.mjs';
import {optionsForEditor} from './cjdiag-choices.mjs';
import {argumentPrompt} from './cjdiag-argument.mjs';
import {matchesRecord} from './cjdiag.mjs';
import {batchStart} from './source-batch.mjs';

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

// Every compiler request checks the exact current text, file identity and
// artifact. It does not authorize execution, saving, or any model call.
async function compileCopy({name,token,version,request=fetch},source,signal) {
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
  signal?.throwIfAborted();
  const snapshot=await sourceSnapshot(name,source);
  const raw=await ask('/api/local-sources',{source:snapshot,confirmed:true});
  const record=await readSourceResult(raw,snapshot);
  signal?.throwIfAborted();
  const view=compileView(record);
  if(view.status==='compile_passed'){
    if(!['complete','empty'].includes(view.parseState) || record.compiler.exitCode!==0 ||
       !record.compiler.artifactCreated || view.diagnostics.some(x=>x.severity==='error'))return {state:'incomplete'};
    return {state:'passed',warnings:view.diagnostics.filter(x=>x.severity==='warning').length};
  }
  if(view.status!=='compile_failed' || view.parseState!=='complete' ||
     !view.diagnostics.length || view.diagnostics.length>32)return {state:'incomplete'};
  const report=await ask('/api/cjdiag',{record});
  if(!matchesRecord(report,record,version))return {state:'stale'};
  return {state:'failed',report};
}

function pause(options,report,source,steps,count) {
  const last=report.issues.find(x=>x.severity==='error')??null;
  const stopped={state:'needs_input',steps,count,last,candidate:null};
  const choices=optionsForEditor(source,report);
  const argument=argumentPrompt(source,source,report);
  if(!choices.length && !argument)return stopped;
  if(steps.length>=MAX_ROUNDS)return {...stopped,state:'round_limit'};
  if(count>=MAX_EDITS)return {...stopped,state:'limit_exceeded'};
  const original=options.text;
  // Capture the exact snapshot privately. Only a verified final result may
  // supply a complete string for adoption by the editor.
  const prompt=argument?{argument,snippet(value){
    const edit=argument.edit(source,value);
    const row=source.split('\n')[argument.callLine-1];
    const offset=last.argument.insertion.character;
    const line=argument.callLine===1 && row.startsWith('\uFEFF')?row.slice(1):row;
    return {before:line.slice(0,offset),insert:edit?.after??(argument.ordinal===1?'□':', □'),
      after:line.slice(offset),valid:Boolean(edit)};
  }}:{choices};
  return {...stopped,...prompt,async choose(current,key,signal){
    signal?.throwIfAborted();
    if(current!==original)throw Error('代码已经变化，请重新检查。');
    let selected;
    if(argument){
      const edit=key?.kind==='supply_argument' && argument.edit(source,key.value);
      if(!edit)throw Error('请核对参数类型和填写的值。');
      selected={...edit,line:argument.callLine};
    }else {
      selected=choices.find(c=>c.kind===key);
      if(!selected)throw Error('请从当前给出的改法中选择。');
    }
    const {start,end,after}=selected;
    const candidate=source.slice(0,start)+after+source.slice(end);
    if(candidate===original)throw Error('改法与原文相同，已停止复编。');
    const checked=await compileCopy(options,candidate,signal);
    signal?.throwIfAborted();
    const state=checked.state==='passed'?'verified':checked.state==='failed'?'needs_input':checked.state;
    return {state,selected:selected.kind,steps:[...steps,{changes:[selected],selected:selected.kind}],count:count+1,
      last:checked.report?.issues.find(x=>x.severity==='error')??null,
      warnings:checked.warnings,candidate:state==='verified'?candidate:null};
  }};
}

// Open an already confirmed, live diagnostic. Merely viewing the menu never
// causes another compilation. The UI separately gates the origin of records.
export function fromConfirmedRecord(options,record,report) {
  if(!options.token || !options.version || !record || !matchesRecord(report,record,options.version) ||
     !record.source || record.source.name!==options.name ||
     record.source.text.replace(/\r\n?/g,'\n')!==options.text ||
     planForEditor(options.text,report).state!=='needs_input')return null;
  const result=pause(options,report,options.text,[],0);
  return result.choices?.length || result.argument?result:null;
}

// Call only from the explicit, compile-only preview action for trusted code.
export async function reviewConfirmedSource(options) {
  const {text,signal,progress=()=>{}}=options;
  const seen=new Set([text]),steps=[];
  let count=0,source=text;
  const finish=(state,last=null)=>({state,steps,count,last,candidate:state==='verified'?source:null});
  for(let round=0;round<=MAX_ROUNDS;round++){
    signal?.throwIfAborted();
    progress(round,count);
    const initial=round===0?batchStart(options):null;
    const checked=initial?{state:'failed',report:initial}:await compileCopy(options,source,signal);
    signal?.throwIfAborted();
    if(checked.state==='passed')return {...finish(round?'verified':'already_passed'),warnings:checked.warnings};
    if(checked.state!=='failed')return finish(checked.state);
    const {report}=checked;
    const last=report.issues.find(x=>x.severity==='error')??null;
    const plan=planForEditor(source,report);
    if(plan.state==='needs_input')return pause(options,report,source,steps,count);
    if(plan.state!=='ready')return finish(plan.state,last);
    if(round===MAX_ROUNDS)return finish('round_limit',last);
    if(count+plan.changes.length>MAX_EDITS)return finish('limit_exceeded',last);
    if(seen.has(plan.changed))return finish('cycle',last);
    seen.add(plan.changed);
    steps.push({changes:plan.changes});
    count+=plan.changes.length;
    source=plan.changed;
  }
  return finish('round_limit');
}
