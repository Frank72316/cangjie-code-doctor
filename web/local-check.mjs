import {validateRevision,validRevisionId} from './revision.mjs';
import {sha256, compileView} from './report.mjs';

export const LOCAL_LABELS={passed:'本次输出符合预期',output_mismatch:'输出与题目要求不符',ran:'已运行，尚未判断结果',compile_failed:'修改后仍有编译错误',runtime_failed:'程序运行失败',tool_error:'本次验证未完成'};
export function outputText(base64){return new TextDecoder().decode(Uint8Array.from(atob(base64),c=>c.charCodeAt(0)));}
function comparableOutput(stdout) {
  const bytes = Uint8Array.from(atob(stdout), c => c.charCodeAt(0));
  return new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes).replace(/\r\n/g, '\n');
}
function describeChar(ch) {
  return ({'\n':'换行','\t':'制表符',' ':'空格','\r':'回车','\uFEFF':'字节序标记（BOM）','\0':'空字符'})[ch]
    ?? (ch === undefined ? '输出结束' : '“' + ch + '”');
}
function linePreview(chars, offset) {
  const line = chars.slice(offset, offset + 41).join('').split('\n')[0];
  if (!line) return '空行';
  if (!line.trim()) return '只包含空白字符的一行';
  return '“' + [...line].slice(0, 40).join('') + ([...line].length > 40 ? '…' : '') + '”';
}
// Derive a human-readable explanation from the same bytes as localOutcome.
// Columns count Unicode code points, not UTF-16 units or display width.
export function localOutputDiff(stdout, expectedStdout) {
  if (expectedStdout === null) return null;
  let actual;
  try { actual = comparableOutput(stdout); }
  catch { return {line:null, message:'实际输出含无效的 UTF-8 字节，无法按文本逐行比较。请查看 JSON 原始记录。'}; }
  const expected = expectedStdout.replace(/\r\n/g, '\n');
  if (actual === expected) return null;
  const got = [...actual], want = [...expected];
  let i = 0, line = 1, column = 1;
  while (i < got.length && got[i] === want[i]) {
    if (got[i] === '\n') { line++; column = 1; } else column++;
    i++;
  }
  let message;
  if (i === got.length && want[i] === '\n' && i + 1 === want.length) message = '实际输出第 ' + line + ' 行末尾少了一个换行。';
  else if (i === want.length && got[i] === '\n' && i + 1 === got.length) message = '实际输出第 ' + line + ' 行末尾多了一个换行。';
  else if (column === 1 && i === want.length) message = '第 ' + line + ' 行多输出了' + linePreview(got,i) + '。';
  else if (column === 1 && i === got.length) message = '实际输出在第 ' + line + ' 行前结束，还应输出' + linePreview(want,i) + '。';
  else message = '第 ' + line + ' 行第 ' + column + ' 个字符应为' + describeChar(want[i]) + '，实际是' + describeChar(got[i]) + '。';
  return {line, message};
}
// Only project validated, failed checks. The revision, original capture and
// execution report remain separate. Both peers hash this same projection.
export function localDiagnosticRecord(r) {
  if (r.status !== 'compile_failed' || r.run || r.compile.exitCode !== 1 ||
      r.compile.reason || r.compile.signal || !/^Cangjie Compiler: 1\.0\.5(?:\s|$)/.test(r.compilerVersion)) return null;
  const record = {
    schemaVersion:1, kind:'trusted-development-capture', producer:'trusted-local-check',
    checkId:r.checkId, revisionId:r.revision.revisionId, capturedAt:r.finishedAt,
    source:r.revision.source,
    compiler:{inputName:'input.cj', version:r.compilerVersion, exitCode:1, timedOut:false,
      artifactCreated:false, stdout:outputText(r.compile.stdout), stderr:outputText(r.compile.stderr)},
    execution:{attempted:false, testStatus:'not_run'}
  };
  const view = compileView(record);
  return view.status === 'compile_failed' && view.parseState === 'complete' &&
    view.diagnostics.some(d => d.severity === 'error') ? record : null;
}

// For comparing successive runs neither side is an "expected" output.
export function compareRuns(before, after) {
  let a, b;
  try { a = comparableOutput(before); b = comparableOutput(after); }
  catch { return null; }
  const left = [...a], right = [...b];
  let i = 0, line = 1, column = 1;
  while (i < left.length && left[i] === right[i]) {
    if (left[i++] === '\n') { line++; column = 1; } else column++;
  }
  const visible = value => value.replace(/ /g,'·').replace(/\t/g,'⇥').replace(/\r/g,'␍').replace(/\n/g,'↵\n');
  return {
    before:visible(a), after:visible(b), line:a === b ? null : line,
    message:a === b ? '两次输出相同' : '第 ' + line + ' 行第 ' + column + ' 个字符从' +
      describeChar(left[i]) + '变为' + describeChar(right[i])
  };
}
function processResult(p){
  if(!p||!(p.exitCode===null||Number.isSafeInteger(p.exitCode))||!(p.signal===null||typeof p.signal==='string')||typeof p.reason!=='string')throw Error('本机进程记录无效。');
  for(const name of ['stdout','stderr']){
    if(typeof p[name]!=='string'||p[name].length>1500000||p[name].length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(p[name]))throw Error('输出字节无效。');
    try{atob(p[name]);}catch{throw Error('输出字节无效。');}
  }
}
export function localOutcome(compile,run,expectedStdout){
  if(!compile||compile.reason||compile.signal)return 'tool_error';
  if(compile.exitCode===1)return 'compile_failed';
  if(compile.exitCode!==0)return 'tool_error';
  if(!run||run.reason||run.signal)return 'tool_error';
  if(run.exitCode!==0)return 'runtime_failed';
  if(expectedStdout===null)return 'ran';
  // Local console text: Windows println uses CRLF. Preserve raw output in the
  // report; normalize only CRLF for this explicit local comparison policy.
  let actual;
  try{actual=comparableOutput(run.stdout);}catch{return 'output_mismatch';}
  return actual===expectedStdout.replace(/\r\n/g,'\n')?'passed':'output_mismatch';
}
export async function validateLocalCheck(data){
  if(data?.kind!=='doctor-local-check'||data.schemaVersion!==1||!validRevisionId(data.checkId)||data.mode!=='trusted-local'||!LOCAL_LABELS[data.status]||!Number.isFinite(Date.parse(data.startedAt))||!Number.isFinite(Date.parse(data.finishedAt)))throw Error('不支持的本机验证报告。');
  if(data.comparison!=='text-crlf-to-lf')throw Error('本机比较规则无效。');
  await validateRevision(data.revision);
  if(typeof data.test?.stdin!=='string'||new TextEncoder().encode(data.test.stdin).length>4096||!(data.test.expectedStdout===null||typeof data.test.expectedStdout==='string')||new TextEncoder().encode(data.test.expectedStdout||'').length>16384)throw Error('测试内容无效。');
  processResult(data.compile);if(data.run)processResult(data.run);
  if(data.run&&(data.compile.exitCode!==0||data.compile.reason||data.compile.signal))throw Error('编译未完成却记录了运行结果。');
  if(data.status!==localOutcome(data.compile,data.run,data.test.expectedStdout))throw Error('本机验证结论与输出不一致。');
  const {sha256:hash,...payload}=data;
  if(hash!==await sha256(JSON.stringify(payload)))throw Error('本机验证报告摘要不一致。');
  return data;
}
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// The original sample is identified by its source hash, never by a filename alone.
// A match here is a reason to show the task reminder, not a source-level pass.
export function localPassHint(r) {
  if (r.status !== 'passed') return '';
  if (r.revision.baseRecord.source.sha256 === '59cb8d96def152e2c5e358ddeb7137426328b8b5652f36a6c8dc684ff2a53534') {
    const source = r.revision.source?.text || '';
    if (/^\s*main\s*\(\s*\)\s*\{\s*(let|var)\s+count\s*:\s*String\s*=/.test(source))
      return '请核对 count 的类型。当前声明写的是 String，题目要求使用整数变量。即使字符串 "3" 也能打印出 3，仍需改回整数类型并使用整数值。';
    return '请核对 count 的类型。整数 3 和字符串 "3" 的输出相同，题目要求使用整数变量。请对照源码中的 Int64 和初始值。';
  }
  return '仅检查本次输入和输出，其他输入和代码写法仍需核对。';
}
export function localCheckHTML(r){
  const diff = r.status === 'output_mismatch' ? localOutputDiff(r.run.stdout,r.test.expectedStdout) : null;
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本机修改验证</title><style>body{font:17px system-ui;max-width:980px;margin:40px auto;padding:20px;color:#20352b}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f0f4ef;padding:20px}h1{color:#355d38}</style><h1>${escape(LOCAL_LABELS[r.status])}</h1>${r.status === "passed" ? "<p>" + escape(localPassHint(r)) + "</p>" : ""}${diff ? "<p><strong>首处差异</strong>　" + escape(diff.message) + "</p>" : ""}<p>本机实际编译与运行 · ${escape(r.finishedAt)} · 编号 ${escape(r.checkId)}</p><p>仅针对本次输入与期望，不是所有输入正确、容器隔离验收或正式 A/B。只运行自己信任的源码。</p><h2>修改后的源码</h2><pre>${escape(r.revision.source.text)}</pre><p>修改编号 ${escape(r.revision.revisionId)} / SHA-256 ${escape(r.revision.source.sha256)}</p><h2>编译输出</h2><pre>${escape(outputText(r.compile.stderr)+outputText(r.compile.stdout)||'无编译器输出')}</pre><h2>运行输入</h2><pre>${escape(JSON.stringify(r.test.stdin))}</pre><h2>比较规则</h2><p>本机文本比较仅将 CRLF 统一为 LF；空格及末尾换行仍参与比较。原始输出以 JSON 中的 Base64 字段保留。不是正式容器的逐字节比较。</p><h2>期望输出</h2><pre>${escape(r.test.expectedStdout??'未设置，仅展示运行输出')}</pre><h2>实际输出</h2><pre>${escape(r.run?outputText(r.run.stdout):'未运行')}</pre><h2>运行状态 / 标准错误</h2><pre>${escape(r.run?JSON.stringify({exitCode:r.run.exitCode,reason:r.run.reason,stderr:outputText(r.run.stderr)},null,2):'编译未完成，未运行')}</pre><p>报告摘要 ${escape(r.sha256)}（一致性校验，不是数字签名）</p></html>`;
}
