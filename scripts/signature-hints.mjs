// Read-only, optional guidance. A match is not a fix or part of the stored
// BM25 evidence. Never pass user code to the compiler or to a model here.
import {readRecord,compileView,sha256} from '../web/report.mjs';
import {workbenchSignatures} from './workbench-signatures.mjs';
import {signatureDigest,briefEntry} from './signature-snapshot.mjs';
import {rankApiSignatures} from './api-signature-ranking.mjs';
import {fieldSignature} from './class-signature-hints.mjs';
import {scanCangjieSource} from '../web/scope-guidance.mjs';

const invalid=(message,status=400)=>Object.assign(new Error(message),{status});
export function explainEntry(doc) {
  const clean=s=>s.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replaceAll('\\','').replace(/[*\x60]/g,'').trim();
  const args=[];
  for(const [,name,body] of doc.text.matchAll(/^- ([A-Za-z_]\w*!?): [^\n]+? - (.+)$/gm)) {
    args.push({name,meaning:clean(body)});
    if(args.length>=6)break;
  }
  const note=doc.text.split('\n').find(s=>/^>\s*[^>\s*]/.test(s));
  return {...briefEntry(doc),parameters:args,note:note?clean(note.slice(1)):''};
}

// A workbench-only check prompted by a documented failure. It cannot rewrite
// historical ranks, records or user code. Require an exact zero-argument call
// and a unique, matching property on a receiver known to the frozen ranker.
function propertySite(source,d,corpus,entries) {
  if(d.code!=='sema_no_match_operator_function_call')return null;
  const tokens=scanCangjieSource(source);
  if(!tokens)return null;
  const i=tokens.findIndex(t=>t.line===d.line && Buffer.byteLength(source.slice(t.lineStart,t.start))+1===d.column);
  if(i<0 || tokens[i+1]?.value!=='.' || tokens[i+3]?.value!=='(' ||
      tokens[i+3].pair!==i+4 || tokens[i+4].line!==d.line)return null;
  const open=tokens[i+3].start,end=tokens[i+4].start+1;
  if(!/^\([ \t]*\)$/.test(source.slice(open,end)))return null;
  const probe=source.slice(0,open)+' '.repeat(end-open)+source.slice(end);
  const {evidence}=rankApiSignatures({corpus,source:probe,diagnostics:[d],baseline:[]});
  const match=evidence[0];
  if(!match || match.ids.length!==1 || match.member!==tokens[i+2].value)return null;
  const doc=entries.get(match.ids[0]);
  if(!doc || doc.title!==match.owner || !/^public (?:mut )?prop /.test(briefEntry(doc).declaration))return null;
  return match;
}

function readingCue(d,candidates,site,property) {
  if(property)return '官方声明中的 prop 表示属性。先核对 .'+site.member+' 后面是否多写了空括号，再检查返回值的类型。';
  if(site.field){
    const scope='这里调用的是类中声明为 '+site.owner+' 的字段。';
    return scope+(candidates.length>1?'同名方法有多个重载。请根据要传入的值，核对每个重载的参数名和类型。':'请按字段类型核对 '+site.member+' 的参数和返回值。');
  }
  const counts=d.hint?.match(/^expected (\d+) arguments?, found (\d+)$/);
  if(d.code==='sema_wrong_number_of_arguments' && counts){
    if(candidates.length>1)return '当前给了 '+counts[2]+' 个参数。这个方法有多个重载，先根据要传入的值确定声明，再核对数量和参数名。';
    let hint='编译器需要 '+counts[1]+' 个参数，当前给了 '+counts[2]+' 个。';
    if(candidates.length===1 && candidates[0].parameters.length===Number(counts[1]) && counts[1]!=='0'){
      const parts=candidates[0].parameters.map(p=>p.name);
      if(site.member==='slice' && parts.join(',')==='start,len')
        hint+='请分别给出起点 start 和长度 len。第二个数表示取多少个元素。';
      else hint+='对照声明逐个核对 '+parts.join('、')+'。';
    }
    return hint;
  }
  const missing=d.message.match(/missing argument prefix '(\w+):'/)?.[1];
  if(missing && candidates.some(c=>c.declaration.includes(missing+'!:')))
    return '编译器要求写出参数名。核对声明中的 '+missing+'!，调用时在对应的值前加 '+missing+':。';
  const unknown=d.message.match(/(?:invalid named arguments|unknown named argument) prefix '(\w+):'/)?.[1];
  if(unknown)return '编译器不接受这里的 '+unknown+':。先看声明是否要求参数名，再对照参数顺序和类型。';
  if(d.code==='sema_mismatched_types' && candidates.length>1)
    return '这个调用有多个重载。展开下方声明，逐一核对参数类型和顺序，再决定使用哪一种。';
  return '';
}

export function createSignatureHints(load=workbenchSignatures) {
  let pending;
  return async function hints(input) {
    if (!input || Object.keys(input).length!==1 || !Object.hasOwn(input,'record')) throw invalid('这里只接收一份诊断记录。');
    let record;
    try { record=await readRecord(JSON.stringify(input.record)); }
    catch { throw invalid('请使用含原始源码和有效摘要的诊断记录。'); }
    if(!/^Cangjie Compiler: 1\.0\.5(?:\s|$)/.test(record.compiler.version))
      throw invalid('签名提示仅适用于仓颉 1.0.5 诊断。',422);
    const view=compileView(record), source=record.source.text;
    const result={sdkVersion:'1.0.5',sourceSha256:record.source.sha256,corpusSha256:signatureDigest,matches:[]};
    if (view.status!=='compile_failed' || view.parseState!=='complete' || Buffer.byteLength(source)>16384) return result;
    const diagnostics=view.diagnostics.filter(d=>d.canLocate && d.severity==='error' && d.code.startsWith('sema_')).slice(0,8);
    if (!diagnostics.length) return result;
    try {
      pending??=load();
      const {corpus,entries}=await pending;
      // Use only matches supported by a known receiver. No free-text fallback
      // in this channel, so unrelated keyword hits cannot look like signatures.
      const seen=new Set();
      for(const d of diagnostics) {
        const {evidence}=rankApiSignatures({source,diagnostics:[d],corpus,baseline:[]});
        const site=evidence[0]??fieldSignature(source,d,corpus)??propertySite(source,d,corpus,entries);
        if(!site)continue;
        const key=[site.line,site.owner,site.member,site.ids.join(',')].join('/');
        if(seen.has(key))continue;
        seen.add(key);
        const candidates=site.ids.map(id=>entries.get(id)).filter(doc=>doc?.title===site.owner).map(explainEntry);
        if(candidates.length){
          const cue=readingCue(d,candidates,site,!evidence.length&&!site.field);
          result.matches.push({line:site.line,owner:site.owner,member:site.member,candidates,cue});
        }
        if(result.matches.length===3)break;
      }
      return result;
    } catch {
      pending=undefined;
      throw invalid('暂时无法核验 API 签名库，仍可使用常规文档检索。',503);
    }
  };
}

// Export-time reading aid. This is separate from what the user retrieved
// during the repair, and never sends a query to a model or compiler.
export function createReportSignatures(load=workbenchSignatures) {
  let cached, hashes;
  const snapshot=()=>cached??=load().catch(e=>{cached=null;throw e;});
  const hints=createSignatureHints(snapshot);
  return async revision=>{
    if(!/^Cangjie Compiler: 1\.0\.5(?:\s|$)/.test(revision.baseRecord.compiler.version))return null;
    let result;
    try { result=await hints({record:revision.baseRecord}); }
    catch(e) {
      if(e.status===503)return null; // Optional hints cannot hide verified history.
      throw e;
    }
    if(!result.matches.length)return null;
    const {entries}=await snapshot();
    hashes??=Promise.all([...entries.values()].map(d=>sha256(JSON.stringify(explainEntry(d))))).then(items=>items.sort());
    return {sdkVersion:result.sdkVersion,recordSha256:revision.recordSha256,corpusSha256:result.corpusSha256,
      entryHashes:await hashes,matches:result.matches.map(({line,candidates})=>({line,candidates}))};
  };
}
