// Local compile-only batch consumer. File reading and compilation are separate
// so neither selecting a file nor opening a previous result makes a request.
import {MAX_SOURCE_BYTES,compileView} from './report.mjs';
import {validateOwnFile,sourceSnapshot,readSourceResult} from './source-capture.mjs';
import {matchesRecord} from './cjdiag.mjs';
import {explainFirst} from './batch-guidance.mjs';

export const batchLimit=8;
export const examples=[
  ['ok.cj','main() {\n    println(5)\n}'],
  ['count.cj','main() {\n    let count: Int64 = three\n    println(count)\n}'],
  ['add.cj','func add(a: Int64, b: Int64): Int64 { a + b }\nmain() {\n    println(add(2))\n}']
];

export async function readOwnInput(file) {
  if(file.size>MAX_SOURCE_BYTES)throw Error('文件超过 64 KiB，请选择小一些的单文件。');
  const buffer=await file.arrayBuffer();
  if(buffer.byteLength>MAX_SOURCE_BYTES)throw Error('文件超过 64 KiB。');
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(buffer);}
  catch{throw Error('请将文件另存为 UTF-8 后再选择。');}
  // Match the textarea used by the single-file editor and hash precisely that text.
  validateOwnFile(file.name,text);
  return text.replace(/\r\n?/g,'\n');
}

export async function readBatch(files) {
  if(!files.length || files.length>batchLimit)
    throw Error('每次最多选择 8 份独立的 .cj 文件。本次没有读取文件，请重新选择。');
  const rows=[];
  for(const file of files) {
    const index=rows.length+1;
    let displayName='文件 '+index;
    try{
      validateOwnFile(file.name,'x');
      displayName=file.name;
      const text=await readOwnInput(file);
      rows.push({index,name:displayName,text,status:'pending'});
    }catch(e){
      // File-system errors may include arbitrary text. Never show paths.
      const detail=e.name==='Error'?e.message:'无法读取这份文件，请检查文件是否仍可打开。';
      rows.push({index,name:displayName,status:'input_error',detail});
    }
  }
  return rows;
}

export async function compileInput(file,text,token,signal,request=fetch) {
  const source=await sourceSnapshot(file,text);
  signal.throwIfAborted();
  const response=await request('/api/local-sources',{method:'POST',
    headers:{'Content-Type':'application/json','X-Doctor-Token':token},
    body:JSON.stringify({source,confirmed:true}),signal});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'编译未完成，请检查本机环境。');
  const record=await readSourceResult(data,source);
  signal.throwIfAborted();
  return record;
}

// A previous local compile can seed round zero only while its exact result
// object is still in this batch. Neither a JSON import nor an equal filename
// authorizes reuse. Later rounds always compile the changed candidate.
const confirmedFailures=new WeakMap();
export function forgetResult(record){if(record)confirmedFailures.delete(record);}
export function batchStart({record,target,token,version,name,text}){
  const saved=confirmedFailures.get(record);
  if(!saved || !token || target!==record || saved.token!==token || saved.version!==version ||
     name!==record.source?.name || text!==record.source?.text || saved.snapshot!==JSON.stringify(record) ||
     !matchesRecord(saved.report,record,version))return null;
  return structuredClone(saved.report);
}

export async function checkItem(name,text,{token,cjdiag},signal,request=fetch) {
  const record=await compileInput(name,text,token,signal,request);
  const {status,diagnostics,parseState}=compileView(record);
  const at=diagnostics.findIndex(d=>d.severity==='error');
  const first=diagnostics[at];
  let hint=null;
  let detail=status==='compile_passed'?'编译通过，程序还没有运行。':
    first?.message || '编译报错，请打开这份诊断，查看原始记录。';
  // The optional explanation must belong to this exact capture. The trusted
  // compiler remains the authority even if a local explanation is unavailable.
  if(first && parseState==='complete' && cjdiag?.available){
    try{
      const response=await request('/api/cjdiag',{method:'POST',signal,
        headers:{'Content-Type':'application/json','X-Doctor-Token':token},body:JSON.stringify({record})});
      if(response.ok){
        const data=await response.json();
        const issue=data?.issues?.[at];
        if(matchesRecord(data,record,cjdiag.version)){
          if(issue?.matched && typeof issue.title==='string' && issue.title.trim())detail=issue.title;
          hint=explainFirst(text,data,at);
          if(status==='compile_failed' && diagnostics.length<=32){
            const snapshot=JSON.stringify(record);
            if(snapshot.length<=262144)confirmedFailures.set(record,{snapshot,report:data,token,version:cjdiag.version});
          }
        }
      }
    }catch{ /* Original diagnostic remains available. */ }
  }
  signal.throwIfAborted();
  return {record,status,text,detail,hint,firstErrorLine:first?.canLocate?first.line:0};
}

export const readyToCheck=row=>row.status==='pending' || row.status==='tool_error';
export function countRows(rows){
  const count=state=>rows.filter(r=>r.status===state).length;
  const passed=count('compile_passed'),failed=count('compile_failed');
  return {total:rows.length,passed,failed,unchecked:rows.length-passed-failed};
}

// Match the public examples/batch schema. Use an allowlist rather than
// serializing rows (which contain private source, names and compiler output).
export function batchSummary(rows,version){
  if(!rows.length || rows.some(r=>!['compile_passed','compile_failed','input_error','tool_error'].includes(r.status)))
    throw Error('请先完成本批检查。');
  const items=rows.map(({status,firstErrorLine},i)=>({
    index:i+1,status,firstErrorLine:status==='compile_failed' && Number.isSafeInteger(firstErrorLine) &&
      firstErrorLine>0 && firstErrorLine<=200?firstErrorLine:0
  }));
  return {schemaVersion:1,libraryVersion:typeof version==='string' && /^\d+\.\d+\.\d+$/.test(version)?version:null,
    executed:false,...countRows(rows),items};
}

export function revisedText(row,context){
  if(!row?.record || !row.opened || row.opened!==context.record || context.name!==row.name ||
     typeof context.editor!=='string' || row.text===context.editor)return null;
  return context.editor;
}
