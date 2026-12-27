// Input and result contract for a user-confirmed, local compile-only check.
// The display name is never a path or an argument to cjc.
import {validateSource,readRecord,compileView,sha256} from './report.mjs';

export const ownProgram=record=>record?.producer==='trusted-local-source';
export function validateOwnFile(name,text){
  if(typeof name!=='string' || name.length>128 || !name.isWellFormed() ||
     /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069/\\:*?"<>|]/u.test(name) ||
     name.includes('..') || !name.slice(0,-3).trim())
    throw Error('请用不含路径的 .cj 文件名，最多 128 个字符。');
  if(typeof text!=='string' || !text.isWellFormed() || !text.trim())
    throw Error('请粘贴非空的仓颉源码，或选择一个 UTF-8 编码的 .cj 文件。');
  return validateSource(name,text);
}

export async function sourceSnapshot(name,text){
  validateOwnFile(name,text);
  return {name,text,sha256:await sha256(text)};
}

export async function readSourceResult(data,expected){
  const record=await readRecord(JSON.stringify(data));
  if(!ownProgram(record) || record.source.name!==expected.name || record.source.text!==expected.text ||
      record.source.sha256!==expected.sha256 || record.compiler.artifactCreated!==(record.compiler.exitCode===0) || !/^Cangjie Compiler: 1\.0\.5(?:\s|$)/.test(record.compiler.version) ||
      compileView(record).status==='tool_error')
    throw Error('编译结果与本次选择的文件不一致，已保留之前的内容。');
  return record;
}

// A pasted or imported file is never a course task, even if it happens to
// have exactly the sample's filename AND contents.
export function exerciseFor(record,name,examples){
  if(!record || ownProgram(record) || name!==record.source?.name)return undefined;
  return examples?.find(item=>item.sourceSha256===record.source.sha256);
}
