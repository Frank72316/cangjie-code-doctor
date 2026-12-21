// Pinned, rendered SDK entries. The server derives the catalogue from the two
// original SDK 1.0.5 sources. Reports carry its sorted digest list plus only
// the actual candidates, so offline validation needs neither a server nor a model.
import {compileView,sha256} from './report.mjs';
export const SIGNATURE_SNAPSHOT='2ccdad13f6cfb36310ad71fe96d44d06362cfc6ba9e3767f9962731470bf098f';
export const ENTRY_INDEX='943d493cac4d8839ed8925e2442e5f973b86bebc2abb4796b7ed2c9772392316';
const upstream='https://github.com/cangjielanguage/cangjie_runtime/blob/c6aa169ce8c6aaeb65cb1262bddb3700aebe8cb9/';
const exact=(obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
const requireThat=(ok,message)=>{if(!ok)throw Error(message);};

export async function validateSignatureReference(reference,revision) {
  const record=revision.baseRecord;
  requireThat(exact(reference,['sdkVersion','recordSha256','corpusSha256','entryHashes','matches']) &&
    reference.sdkVersion==='1.0.5' && /^Cangjie Compiler: 1\.0\.5(?:\s|$)/.test(record.compiler.version) &&
    reference.recordSha256===revision.recordSha256 && reference.corpusSha256===SIGNATURE_SNAPSHOT &&
    Array.isArray(reference.entryHashes) && reference.entryHashes.length===339 &&
    await sha256(JSON.stringify(reference.entryHashes))===ENTRY_INDEX,'API 声明目录与原诊断或固定版本不一致。');
  const view=compileView(record);
  requireThat(view.status==='compile_failed' && view.parseState==='complete' &&
    Array.isArray(reference.matches) && reference.matches.length>0 && reference.matches.length<=3,
    '原诊断没有可用于核对声明的完整报错。');
  const errors=new Set(view.diagnostics.filter(d=>d.canLocate&&d.severity==='error').map(d=>d.line));
  const hashes=new Set(reference.entryHashes);
  for(const match of reference.matches) {
    requireThat(exact(match,['line','candidates']) && errors.has(match.line) && Array.isArray(match.candidates) &&
      match.candidates.length>0 && match.candidates.length<=hashes.size,'API 声明没有对应到原诊断的报错行。');
    const ids=new Set();
    for(const entry of match.candidates) {
      requireThat(hashes.has(await sha256(JSON.stringify(entry))) && entry.url.startsWith(upstream) &&
        !ids.has(entry.id),'API 声明、参数、来源或条目编号不在固定目录中。');
      ids.add(entry.id);
    }
  }
  return reference;
}
