// An ordered series of explicit retries. Never join attempts using a filename,
// timestamp, shared code hash or coincidentally identical compiler output.
import {sha256,compileView} from './report.mjs';
import {validRevisionId,lineDiff} from './revision.mjs';
import {validateLocalCheck,localDiagnosticRecord,localResultTitle,localPassHint,
  countTypeConflict,localOutputDiff,outputText} from './local-check.mjs';
import {validateSignatureReference} from './signature-reference.mjs';
import {validateDocumentEvidence} from './document-evidence.mjs';

export const MAX_TRAIL_CHECKS = 100;
export const MAX_TRAIL_BYTES = 32 * 1024 * 1024;
const encoder = new TextEncoder();
function requireThat(valid,message) { if(!valid) throw Error(message); }
const exact=(value,keys)=>value !== null && typeof value==='object' && !Array.isArray(value)
  && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));

export function validContinuation(input) {
  return exact(input,['checkId','sha256','retrievalId']) && validRevisionId(input.checkId)
    && typeof input.sha256 === 'string' && /^[0-9a-f]{64}$/.test(input.sha256)
    && (input.retrievalId === null || validRevisionId(input.retrievalId));
}

export async function validateCheckTrail(data) {
  const withAPI=data?.schemaVersion===2;
  requireThat(exact(data,['kind','schemaVersion','exportedAt','steps','sha256',...(withAPI?['apiReference']:[])]) &&
    data.kind==='doctor-check-trail' && (withAPI || data.schemaVersion===1) && typeof data.exportedAt==='string'
    && Number.isFinite(Date.parse(data.exportedAt)) && new Date(data.exportedAt).toISOString()===data.exportedAt
    && Array.isArray(data.steps) && data.steps.length>0 && data.steps.length<=MAX_TRAIL_CHECKS,
    '修复过程格式或次数无效。');
  requireThat(encoder.encode(JSON.stringify(data)).length<=MAX_TRAIL_BYTES,'修复过程超过 32 MiB。');
  const seen = new Set(), revisions = new Map();
  let previous=null;
  for (const step of data.steps) {
    requireThat(exact(step,['check','documentEvidence']),'修复步骤字段无效。');
    const r=await validateLocalCheck(step.check);
    requireThat(!seen.has(r.checkId),'修复过程中存在重复的验证记录。');
    seen.add(r.checkId);
    const id = r.revision.revisionId, revisionHash = await sha256(JSON.stringify(r.revision));
    requireThat(!revisions.has(id)||revisions.get(id)===revisionHash,'同一修改编号的内容不一致。');
    revisions.set(id,revisionHash);
    if (!previous) requireThat(!r.previous,'缺少更早的验证记录，无法展示完整过程。');
    else {
      const parent=previous.check;
      requireThat(r.previous?.checkId===parent.checkId && r.previous.sha256===parent.sha256 &&
        parent.revision.recordSha256===r.revision.recordSha256,
        '前后验证记录不连续或原诊断不一致。');
      const document=previous.documentEvidence;
      requireThat(r.previous.retrievalId===(document?.retrievalId??null) &&
        r.previous.documentSha256===(document ? await sha256(JSON.stringify(document)) : null),
        '前次报错的文档与后续修改记录不匹配。');
    }
    if (step.documentEvidence!==null) {
      const diagnostic = localDiagnosticRecord(r);
      requireThat(diagnostic,'没有可核对的编译错误，不能附加报错文档。');
      await validateDocumentEvidence(step.documentEvidence,diagnostic);
    }
    previous=step;
  }
  requireThat(previous.documentEvidence===null,'最后一次验证后查阅的文档未被后续验证记录引用。');
  if (withAPI) await validateSignatureReference(data.apiReference,data.steps[0].check.revision);
  const {sha256:digest,...payload}=data;
  requireThat(digest===await sha256(JSON.stringify(payload)),'修复过程摘要不匹配。');
  return data;
}

export function checkOutcome(r) {
  const compiled=r.compile.exitCode===0 && !r.compile.reason && !r.compile.signal;
  const compileLabel=compiled?'编译通过':r.status==='compile_failed'?'编译未通过':'编译未完成';
  const testLabel=!r.run?'未运行':r.run.reason || r.run.signal?'运行未完成':
    r.run.exitCode===0?'运行正常结束':'运行异常退出';
  const diagnosis=localDiagnosticRecord(r);
  const errors=diagnosis?compileView(diagnosis).diagnostics.filter(d=>d.severity==='error'):[];
  const diff=r.status==='output_mismatch' && localOutputDiff(r.run.stdout,r.test.expectedStdout);
  const detail=diff?'首处差异　'+diff.message : r.status==='passed'?localPassHint(r) :
    r.status==='ran'?'未设置期望输出，无法判断结果是否符合要求。':
    errors.length?'第 '+(errors[0].line??'未知')+' 行　'+errors[0].message:
    r.status==='compile_failed'?'未获得可完整解析的诊断，请核对编译器输出。':
    r.status==='runtime_failed'?'请核对退出码和标准错误。':'本次操作未完成，请检查工具状态。';
  return {label:localResultTitle(r),tone:r.status==='passed'&&!countTypeConflict(r)?'good':'warning',
    compileLabel,testLabel,errors,detail};
}

export function stepChanges(before,after) {
  const lines=lineDiff(before.source.text.replace(/\r\n?/g,'\n'),after.source.text.replace(/\r\n?/g,'\n'));
  const changes=lines.filter(row=>row.kind!=='equal');
  const notes=[];
  if(before.source.name!==after.source.name)notes.push('文件名已更改');
  if(!changes.length) notes.push(before.source.text===after.source.text?'源码未改动':'仅换行格式变化');
  return {notes,lines:changes.map(row=>
    (row.kind==='remove'?'− ':'+ ')+String(row.beforeLine??row.afterLine).padStart(3,' ')+'  '+row.text)};
}

export function describeSteps(steps) {
  const base=steps[0].check.revision.baseRecord;
  return steps.map(({check:r,documentEvidence},index)=>{
    const previous=steps[index-1]?.check;
    const changes=stepChanges(previous?.revision??base,r.revision);
    if(previous && previous.test.stdin!==r.test.stdin)changes.notes.push('输入已改变');
    if(previous && previous.test.expectedStdout!==r.test.expectedStdout)changes.notes.push('期望输出已改变');
    if(previous && previous.compilerVersion!==r.compilerVersion)changes.notes.push('编译器版本已改变');
    return {check:r,index,changes,documentEvidence,outcome:checkOutcome(r),
      output:r.run?outputText(r.run.stdout):null,expected:r.test.expectedStdout,
      mode:r.testMode==='custom'?'自定义设置':r.testMode==='default'?'默认设置':'旧记录未标明设置来源'};
  });
}


// Only the audited scores exercise. Require an exact source template, an
// in-bounds literal range and confirmation from the actual captured stdout.
// This does not evaluate Cangjie expressions or predict an unexecuted result.
export function verifiedSlice(r) {
  const {source,baseRecord:base}=r.revision;
  if (!['passed','output_mismatch'].includes(r.status) || !r.run ||
      r.testMode!=='default' || r.test.stdin!=='' || r.test.expectedStdout!=='81\n94\n' ||
      base.source.sha256!=='d8f41598287f22fc2a5d40655964cccf9d71f2b96e39da22b056405a718aa694' ||
      source.name!==base.source.name) return null;
  const call=source.text.match(/scores\.slice\([ \t]*(0|[1-9]\d*)[ \t]*,[ \t]*([1-9]\d*)[ \t]*\)/);
  if(!call || base.source.text.replace('scores.slice(1..3)',call[0])!==source.text)return null;
  const start=Number(call[1]), length=Number(call[2]),values=[52,81,94,66];
  if(start+length>values.length || outputText(r.run.stdout).replace(/\r\n/g,'\n')!==
       values.slice(start,start+length).map(n=>n+'\n').join(''))return null;
  const boxes=values.map((value,index)=>{
    const picked=index>=start&&index<start+length, wanted=index===1||index===2;
    const state=picked ? wanted?'right':'extra' : wanted?'missed':'skip';
    return {value,index,state,label:{right:'取到',extra:'多取',missed:'漏取',skip:'未取'}[state]};
  });
  const note=boxes.filter(b=>b.state==='extra'||b.state==='missed').map(b=>b.label+'了 '+b.value);
  return {start,length,boxes,summary:note.length ? note.join('，')+'。第二个参数 len 表示要取的个数。'
    : '正好取到中间两个成绩 81、94，与本次输出一致。'};
}
