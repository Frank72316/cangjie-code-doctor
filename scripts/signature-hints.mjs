// Read-only, optional guidance. A match is not a fix or part of the stored
// BM25 evidence. Never pass user code to the compiler or to a model here.
import {readRecord,compileView} from '../web/report.mjs';
import {signatureSnapshot,signatureDigest,briefEntry} from './signature-snapshot.mjs';
import {rankApiSignatures} from './api-signature-ranking.mjs';

const invalid=(message,status=400)=>Object.assign(new Error(message),{status});
function explainEntry(doc) {
  const clean=s=>s.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replaceAll('\\','').replace(/[*\x60]/g,'').trim();
  const args=[];
  for(const [,name,body] of doc.text.matchAll(/^- ([A-Za-z_]\w*!?): [^\n]+? - (.+)$/gm)) {
    args.push({name,meaning:clean(body)});
    if(args.length>=6)break;
  }
  const note=doc.text.split('\n').find(s=>/^>\s*[^>\s*]/.test(s));
  return {...briefEntry(doc),parameters:args,note:note?clean(note.slice(1)):''};
}

export function createSignatureHints(load=signatureSnapshot) {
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
      const {evidence}=rankApiSignatures({source,diagnostics,corpus,baseline:[]});
      for(const site of evidence.slice(0,3)){
        const candidates=site.ids.map(id=>entries.get(id)).filter(d=>d?.title===site.owner).map(explainEntry);
        if(candidates.length) result.matches.push({line:site.line,owner:site.owner,member:site.member,candidates});
      }
      return result;
    } catch {
      pending=undefined;
      throw invalid('暂时无法核验 API 签名库，仍可使用常规文档检索。',503);
    }
  };
}
