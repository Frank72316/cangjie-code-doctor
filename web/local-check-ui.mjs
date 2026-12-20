import {validateLocalCheck, localCheckHTML, LOCAL_LABELS, outputText, localOutputDiff, localPassHint, localDiagnosticRecord, compareRuns} from './local-check.mjs';

import {compileView} from './report.mjs';
import {localDiagnosticTips} from './document-guide.mjs';

const $ = id => document.getElementById(id);
const el = (tag,text,cls) => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
function customTest() {
  if (!$('local-custom').checked) return null;
  return {
    stdin: $('local-stdin').value,
    expectedStdout: $('local-compare').checked
      ? $('local-expected').value + ($('local-newline').checked ? '\n' : '') : null
  };
}
function showOutput(label, text, highlight) {
  const box = el('div', '', 'output-box');
  const pre = el('pre','');
  const lines = text.replace(/\r\n/g,'\n').split('\n');
  if (!text) pre.append(el('span','（空输出）','empty-output'));
  else if (highlight && highlight <= lines.length) {
    const i = highlight - 1;
    pre.append(i ? lines.slice(0,i).join('\n') + '\n' : '',
      el('mark',lines[i] || (i === lines.length - 1 ? '（输出结束）' : '（空行）')),
      i + 1 < lines.length ? '\n' + lines.slice(i+1).join('\n') : '');
  } else pre.textContent = text;
  box.append(el('strong',label),pre);
  if (text) box.append(el('small',text.endsWith('\n') ? '末尾有换行' : '末尾无换行'));
  return box;
}
function showComparison(previous, next) {
  const box = el('details','','run-comparison');
  const diff = compareRuns(previous.stdout,next.stdout);
  box.append(el('summary','对比上次运行 · ' + (diff?.message || '无法按 UTF-8 文本比较')));
  if (!diff) return box;
  const pair = el('div','','output-pair');
  pair.append(showOutput('上次实际输出',diff.before,diff.line), showOutput('本次实际输出',diff.after,diff.line));
  box.append(el('p',previous.stdin === next.stdin ? '两次运行输入相同。' : '两次运行输入不同，输出也可能随输入变化。'),
    pair,el('p','· 空格　⇥ 制表符　↵ 换行　␍ 单独的回车','small-label'));
  return box;
}
function describeResult(r, custom) {
  switch (r.status) {
    case 'passed': return localPassHint(r);
    case 'ran': return '未设置期望输出。这里只展示运行结果，无法判断是否符合题意。';
    case 'compile_failed': return '程序还没有运行。先看下方编译器报错，再回到代码框修改。';
    case 'runtime_failed': return '程序异常退出。请检查下方的标准错误和运行输入。';
    case 'tool_error': return '没有得到完整结果（' + (r.run?.reason || r.compile.reason || '工具异常') + '）。请检查环境或运行限制。';
    case 'output_mismatch': return localOutputDiff(r.run.stdout,r.test.expectedStdout).message;
  }
}
export function initLocalCheckUI({context, saveRevision, refreshHealth, download, onStateChange, onLookup, onLocate}) {
  let busy = false, controller = null, previousBase = null, recoveryTimer = null;
  let lastOutput = null;
  let attempt = null, expanded = false, guide = null;
  async function refreshAfterStop() {
    await refreshHealth(); render(); await history();
    if (context().health.busy) recoveryTimer=setTimeout(refreshAfterStop,1000);
  }
  function updatePrior(active) {
    $('live-verdict').hidden = !active;
    $('prior-diagnosis').hidden = active && !expanded;
    $('toggle-prior').setAttribute('aria-expanded',String(expanded));
    $('toggle-prior').textContent = expanded ? '收起修改前的诊断' : '查看修改前的诊断';
  }
  function staleReason(c, request) {
    if (request.base !== c.record || request.source.text !== c.source.text || request.source.name !== c.source.name)
      return '代码已修改，请重新验证当前副本。';
    if (JSON.stringify(customTest()) !== JSON.stringify(request.test))
      return '输入或期望输出已改变，请按当前设置重新验证。';
    if (request.revisionId && request.revisionId !== c.savedId)
      return '当前修改记录或附带的文档已变化，请重新保存并验证。';
    return '';
  }
  function render() {
    const c = context();
    const example = c.source.name === c.record?.source.name &&
      c.health.localCheck?.examples?.find(x => x.sourceSha256 === c.record?.source.sha256);
    if (previousBase !== c.record) {
      previousBase = c.record;
      lastOutput = null;
      $('local-custom').checked = false;
      $('local-stdin').value = $('local-expected').value = '';
      $('local-newline').checked = $('local-compare').checked = true;
      attempt = null; expanded = false;
      $('local-result').replaceChildren();
      delete $('local-result').dataset.status;
    }
    $('local-options').hidden = !$('local-custom').checked;
    $('local-expected').disabled = $('local-newline').disabled = !$('local-compare').checked;
    $('local-task').textContent = example ? '本样例要求：' + example.task.replace(' LF 换行','换行')
      : '修改后可直接运行并查看输出。需要自动判断时，在下方填写期望输出。';
    $('local-check-run').disabled = busy || c.loading || !c.changed || !c.health.localCheck?.available || c.health.busy;
    $('local-check-run').textContent = busy ? '正在编译并运行…' : '运行并验证';
    const savedRun = $('run-saved');
    savedRun.hidden = !c.saved || !c.changed;
    savedRun.disabled = savedRun.hidden || $('local-check-run').disabled;
    savedRun.textContent = $('local-check-run').textContent;
    $('saved-run-note').hidden = savedRun.hidden;
    $('saved-run-note').textContent = !c.health.localCheck?.available ? '当前仅能保存。本机运行尚未就绪，请检查环境。'
      : $('local-custom').checked ? '将按上方自定义设置在本机运行，只运行自己信任的代码。'
      : '已保存。信任这份代码时，点击“运行并验证”查看输出。';
    $('local-check-cancel').hidden = !busy;
    $('local-availability').textContent = c.health.localCheck?.available
      ? (c.saved ? '将运行已保存的副本。' : '点击后先保存副本，编译通过再运行。') + '只运行自己信任的代码。'
      : c.health.token ? '本机运行尚未就绪，请展开“环境详情”检查。仍可单独保存修改。' : '未连接本机运行服务。';
    const active = Boolean(attempt && c.changed);
    const stale = active ? staleReason(c,attempt) : '';
    $('local-stale').hidden = !stale;
    $('local-stale').textContent = stale;
    $('local-result').hidden = Boolean(stale);
    updatePrior(active);
    guide = !active ? null : stale ? ['当前版本尚未验证',stale] : attempt.guide;
  }
  function diagnosis() {
    const c = context();
    return attempt?.diagnosis && c.changed && !staleReason(c,attempt) ? attempt.diagnosis : null;
  }
  function show(r, request) {
    const area = $('local-result');
    area.replaceChildren();
    area.dataset.status = r.status;
    const custom = request.test !== null;
    const title = custom && r.status === 'passed' ? '本次输出符合自定义期望' : custom && r.status === 'output_mismatch' ? '输出与自定义期望不符' : LOCAL_LABELS[r.status];
    request.diagnosis = localDiagnosticRecord(r);
    const errors = request.diagnosis ? compileView(request.diagnosis).diagnostics.filter(d => d.severity === 'error') : [];
    const guides = localDiagnosticTips(errors,r.revision.source.text);
    const hint = errors.length ? '这次修改有 ' + errors.length + ' 处编译错误。先看第一处，再查对应的文档。' : describeResult(r,custom);
    request.guide = [title,hint];
    const verdict = el('div','','verdict-summary');
    verdict.append(el('h3',title));
    if (r.status === 'passed') {
      const reminder = el('div','','pass-reminder');
      reminder.append(el('strong','还需自己确认'),el('p',hint));
      verdict.append(reminder);
    } else verdict.append(el('p',hint));
    area.append(verdict);
    const compiled = r.compile.exitCode === 0 && !r.compile.reason && !r.compile.signal;
    const runState = !r.run ? '未运行' : r.run.reason || r.run.signal ? '未完成' : r.run.exitCode === 0 ? '正常结束' : '异常退出';
    area.append(el('p','编译：' + (compiled ? '通过' : r.status === 'compile_failed' ? '未通过' : '未完成') + '　运行：' + runState, 'run-summary'));
    if (errors.length) {
      const panel = el('div','','check-diagnosis');
      const first = errors[0];
      const heading = el('strong',guides[0]?.title || first.message);
      panel.append(heading);
      if (guides[0]?.code) panel.append(el('pre',guides[0].code.trim()));
      if (guides[0]?.check) panel.append(el('p',guides[0].check));
      const actions = el('div','','local-check-actions');
      if (first.canLocate) {
        const locate = el('button','定位第 ' + first.line + ' 行');
        locate.addEventListener('click', () => { if (diagnosis() === request.diagnosis) onLocate(first.line); });
        actions.append(locate);
      }
      const lookup = el('button','查这次报错的文档 →','primary');
      lookup.id = 'check-lookup';
      lookup.addEventListener('click', () => { if (diagnosis() === request.diagnosis) onLookup(); });
      actions.append(lookup);
      panel.append(actions);
      area.append(panel);
    }
    if (r.run) {
      const boxes = el('div','','output-pair');
      const diff = r.status === 'output_mismatch' && localOutputDiff(r.run.stdout,r.test.expectedStdout);
      if (r.test.expectedStdout !== null)
        boxes.append(showOutput(custom ? '自定义期望' : '期望输出',r.test.expectedStdout,diff?.line));
      boxes.append(showOutput('实际输出',outputText(r.run.stdout),diff?.line));
      area.append(boxes);
      if (r.test.expectedStdout !== null && (r.status === 'passed' || diff))
        area.append(el('p','只统一 Windows 与 Linux 换行，空格和末尾换行也要一致。','small-label'));
    }
    if (['passed','ran','output_mismatch'].includes(r.status) && !staleReason(context(),request)) {
      const next = {stdout:r.run.stdout,stdin:r.test.stdin};
      if (lastOutput) area.append(showComparison(lastOutput,next));
      lastOutput = next;
    }
    const details = el('details','');
    details.open = !errors.length && ['compile_failed','runtime_failed','tool_error'].includes(r.status);
    details.append(el('summary','编译器输出、运行输入与记录编号'),
      el('pre',outputText(r.compile.stderr) + outputText(r.compile.stdout) || '编译器没有输出'),
      el('pre',r.run ? outputText(r.run.stderr) || '运行没有标准错误' : '程序未运行'),
      el('pre','输入：' + JSON.stringify(r.test.stdin)),
      el('p','修改 ' + r.revision.revisionId + ' · 验证 ' + r.checkId));
    area.append(details);
    const files = el('div','','verdict-downloads');
    for (const [label,extension,body,type] of [
      ['下载验证报告 HTML','html',localCheckHTML(r),'text/html;charset=utf-8'],
      ['下载验证记录 JSON','json',JSON.stringify(r,null,2),'application/json']
    ]) {
      const button = el('button',label);
      button.addEventListener('click', () => download('doctor-local-check-' + r.checkId + '.' + extension,body,type));
      files.append(button);
    }
    area.append(files,el('p','仅覆盖这次输入，不计入正式实验成绩。','small-label'));
  }
  async function history(){
    const area=$('local-check-history');if(!context().health.token)return;
    try{const response=await fetch('/api/local-checks',{headers:{'X-Doctor-Token':context().health.token}});if(!response.ok)return;
      const data=await response.json();area.replaceChildren();
      for(const item of data.checks){const row=el('div','', 'local-history-row');row.append(el('span',`${item.sourceName} · ${LOCAL_LABELS[item.status]} · ${new Date(item.finishedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}`));
        const b=el('button','下载验证报告');b.addEventListener('click',async()=>{b.disabled=true;try{const res=await fetch('/api/local-checks/'+item.checkId,{headers:{'X-Doctor-Token':context().health.token}});const json=await res.json();if(!res.ok)throw Error(json.error);const r=await validateLocalCheck(json);download(`doctor-local-check-${r.checkId}.html`,localCheckHTML(r),'text/html;charset=utf-8');}catch(e){row.append(el('p',e.message));}finally{b.disabled=false;}});row.append(b);area.append(row);
      }
      if(!data.checks.length)area.append(el('p','尚无本机验证结果。在编译诊断页修改后，点“运行并验证”。'));
      if(data.unreadable)area.append(el('p',`${data.unreadable} 份任务缺少完整或有效结果，不能当作通过。`));
    }catch{area.textContent='验证记录暂时无法读取，请刷新重试。';}
  }
  $('toggle-prior').addEventListener('click', () => {
    expanded = !expanded; updatePrior(true);
    if (expanded) $('prior-diagnosis').scrollIntoView({block:'nearest'});
  });
  for (const id of ['local-custom','local-compare','local-newline','local-stdin','local-expected']) {
    $(id).addEventListener($(id).type === 'checkbox' ? 'change' : 'input', () => {
      render(); onStateChange?.();
    });
  }
  $('local-check-cancel').addEventListener('click', () => controller?.abort());
  $('local-refresh-history').addEventListener('click',history);
  // Both controls enter the same explicit, revision-bound local check.
  $('run-saved').addEventListener('click', () => {
    if (context().saved && !$('run-saved').disabled) $('local-check-run').click();
  });
  $('local-check-run').addEventListener('click',async () => {
    if (busy || $('local-check-run').disabled) return;
    clearTimeout(recoveryTimer);
    const c = context();
    const sample = c.record?.source.name === c.source.name && c.health.localCheck?.examples?.find(x => x.sourceSha256 === c.record.source.sha256);
    const request = {base:c.record, source:{...c.source}, test:customTest(),
      guide:['正在验证当前修改','编译通过后会自动运行，请稍候。']};
    const expectedTest = request.test || sample?.test || {stdin:'',expectedStdout:null};
    attempt = request; expanded = false;
    busy = true; controller = new AbortController();
    const area = $('local-result');
    area.dataset.status = 'pending';
    area.replaceChildren(el('p',c.saved ? '正在编译已保存的副本，成功后会自动运行。' : '正在保存副本并编译。编译成功后会自动运行。'));
    render(); onStateChange?.();
    try {
      const revision = await saveRevision();
      if (attempt !== request) return;
      if (!revision?.revisionId) throw Error('未取得已确认的修改记录，请核对保存状态。');
      request.revisionId = revision.revisionId;
      const now = context();
      if (staleReason(now,request)) throw Error('保存期间代码或测试条件发生变化，本次没有运行。请重新核对。');
      const res = await fetch('/api/local-checks',{
        method:'POST',headers:{'Content-Type':'application/json','X-Doctor-Token':now.health.token},
        body:JSON.stringify({revisionId:revision.revisionId,confirmed:true,test:request.test}),signal:controller.signal
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || '本机验证失败。');
      const checked = await validateLocalCheck(data);
      if (checked.revision.revisionId !== revision.revisionId ||
          checked.revision.source.text !== request.source.text || checked.revision.source.name !== request.source.name ||
          expectedTest.stdin !== checked.test.stdin || expectedTest.expectedStdout !== checked.test.expectedStdout)
        throw Error('返回结果与本次修改或测试条件不一致。');
      if (attempt === request) show(checked,request);
    } catch (e) {
      if (attempt !== request) return;
      area.dataset.status = 'incomplete';
      const message = e.name === 'AbortError'
        ? '已请求停止。请在“记录与报告 → 本机修改验证”核对最终记录。没有完整报告不表示通过。' : e.message;
      request.guide = ['本次验证未完成',message];
      area.replaceChildren(el('h3',request.guide[0]),el('p',message));
    } finally {
      busy = false; controller = null;
      render(); onStateChange?.();
      if (attempt === request && !$('workspace').hidden && !$('live-verdict').hidden && !area.hidden) {
        $('live-verdict').scrollIntoView({behavior:'instant',block:'start'});
        for (const mark of area.querySelectorAll('.output-box mark')) {
          const box = mark.parentElement;
          box.scrollTop = mark.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight/2;
        }
      }
      await refreshAfterStop();
    }
  });
  return {refresh:render, history, diagnosis, guidance:() => guide};
}
