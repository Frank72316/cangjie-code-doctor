import {confirmedCountExample, validateLocalCheck, localCheckHTML, localResultTitle, outputText, localOutputDiff, localPassHint, localDiagnosticRecord, compareRuns, countTypeConflict, canCompareRun, runIndicator, presetSummary, comparisonSummary} from './local-check.mjs';

import {sliceElement} from './check-report.mjs';
import {exerciseFor} from './source-capture.mjs';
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
export function initLocalCheckUI({context, retryOption, saveRevision, refreshHealth, download, onStateChange, onLookup, onLocate, onRecords, onResume, onPastDocuments, onReview}) {
  let busy = false, controller = null, previousBase = null, recoveryTimer = null;
  let lastOutput = null, historyTicket = 0, previous = null;
  // Keep a pointer only for this editing path. Switching the original record
  // resets it. Restoring an older check intentionally creates a new branch.
  function updateContinuation() {
    $('check-continuation').hidden=!previous;
    $('check-new-trail').disabled=busy;
    if (!previous) return;
    $('check-continuation-tip').textContent=$('check-new-trail').checked
      ? '下一次将单独记录'
      : '下一次接着验证 '+previous.checkId.slice(0,8)+(previous.retrievalId?'，保留查阅的文档':'');
  }
  $('check-new-trail').addEventListener('change',updateContinuation);
  function rememberEvidence(target,evidence) {
    if (previous && diagnosis() === target && previous.checkId === target.checkId) {
      previous.retrievalId=evidence.retrievalId;
      updateContinuation();
    }
  }
  function reviewAction(item) {
    const action=el('button',item.continued?'查看修复过程':'回看报告','review-check');
    action.type='button';
    action.addEventListener('click',async()=>{
      action.disabled=true;
      try { await onReview(item); }
      finally { action.disabled=false; }
    });
    return action;
  }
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
    for(const button of $('local-check-history').querySelectorAll('.history-resume'))
      button.disabled=busy || c.loading;
    const example = exerciseFor(c.record,c.source.name,c.health.localCheck?.examples);
    if (previousBase !== c.record) {
      previousBase = c.record;
      previous = null;
      $('check-new-trail').checked=false;
      $('check-continuation').open=false;
      lastOutput = null;
      $('local-custom').checked = false;
      $('local-stdin').value = $('local-expected').value = '';
      $('local-newline').checked = $('local-compare').checked = true;
      attempt = null; expanded = false;
      $('local-result').replaceChildren();
      delete $('local-result').dataset.status;
    }
    updateContinuation();
    const custom = $('local-custom').checked;
    $('local-options').hidden = !custom;
    const preset = example?.test?.expectedStdout;
    $('local-preset').hidden = typeof preset !== 'string';
    $('local-preset').textContent = custom ? '正在使用自定义设置。取消勾选即可恢复题目默认值。'
      : presetSummary(preset);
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
    const historical = active && !stale && attempt.restored;
    $('verdict-title').textContent = historical ? '历史验证结果' : '当前验证结果';
    $('verdict-mode').textContent = historical ? '本机记录' : '本机运行';
    const [tone, label] = runIndicator({
      changed:c.changed, saved:c.saved, stale, pending:busy && attempt && !attempt.status,
      status:attempt?.status, conflict:attempt?.conflict
    });
    for (const badge of [$('local-run-state'),$('saved-run-state')]) {
      badge.dataset.tone = tone;
      badge.textContent = active && !stale && attempt.restored ? '历史记录 · ' + label : label;
    }
    $('saved-run-state').hidden = savedRun.hidden;
    if (active && !stale && attempt.restored) {
      $('saved-run-note').textContent = '已载入当时的结果，未重新运行。';
    } else if (active && !stale && canCompareRun(attempt.status)) {
      $('saved-run-note').textContent = '本次已运行。两个入口执行相同操作，无需重复点击。';
    }
    $('local-stale').hidden = !stale;
    $('local-stale').textContent = stale;
    $('local-result').hidden = Boolean(stale);
    const retry=$('retry-repair');
    if(retry){
      retry.hidden=!active || historical || Boolean(stale) || attempt.status!=='output_mismatch' ||
        !retryOption?.(attempt.source.text);
      retry.disabled=busy || c.loading || c.health.busy;
    }
    updatePrior(active);
    guide = !active ? null : stale ? ['当前版本尚未验证',stale] : attempt.guide;
  }
  function diagnosis() {
    const c = context();
    return attempt?.diagnosis && c.changed && !staleReason(c,attempt) ? attempt.diagnosis : null;
  }
  function restore(r,settings) {
    const c = context();
    $('local-custom').checked = settings.custom;
    $('local-stdin').value = settings.stdin;
    $('local-compare').checked = settings.compare;
    $('local-expected').value = settings.expected;
    $('local-newline').checked = settings.newline;
    lastOutput = null;
    attempt = {base:c.record,source:{...c.source},test:customTest(),
      revisionId:r.revision.revisionId,restored:settings.note};
    show(r,attempt);
    render();
    onStateChange?.();
  }
  function show(r, request) {
    const area = $('local-result');
    area.replaceChildren();
    area.dataset.status = r.status;
    if (request.restored) {
      const notice = el('div','','replay-notice');
      notice.append(el('strong','历史结果 · 未重新运行'),el('p',dateText(r)+'（北京时间） · 验证 '+r.checkId.slice(0,8)),
        el('p',request.restored));
      area.append(notice);
    }
    const custom = request.test !== null && (!request.restored || r.testMode === 'custom');
    request.status = r.status;
    previous = {checkId:r.checkId,sha256:r.sha256,retrievalId:null};
    $('check-new-trail').checked=false;
    $('check-continuation').open=false;
    request.conflict = countTypeConflict(r);
    const title = localResultTitle(r);
    request.diagnosis = localDiagnosticRecord(r);
    const errors = request.diagnosis ? compileView(request.diagnosis).diagnostics.filter(d => d.severity === 'error') : [];
    const guides = localDiagnosticTips(errors,r.revision.source.text);
    const hint = errors.length ? '这次修改有 ' + errors.length + ' 处编译错误。先看第一处，再查对应的文档。' : describeResult(r,custom);
    request.guide = [title,hint];
    const verdict = el('div','','verdict-summary');
    if (request.conflict) verdict.classList.add('type-conflict');
    verdict.append(el('h3',title));
    if (r.status === 'passed') {
      const reminder = el('div','','pass-reminder');
      const heading=confirmedCountExample(r)?'整数声明与输出已核对':request.conflict?'请改用整数变量':'还需自己确认';
      reminder.append(el('strong',heading),el('p',hint));
      verdict.append(reminder);
    } else verdict.append(el('p',hint));
    if(r.status==='output_mismatch' && !request.restored && !staleReason(context(),request)){
      const option=retryOption?.(request.source.text);
      if(option){
        const retry=el('button',option.label,'repair-retry');
        retry.id='retry-repair';retry.type='button';
        retry.addEventListener('click',()=>{
          if(attempt===request && !busy && !staleReason(context(),request))option.back();
        });
        verdict.append(retry);
      }
    }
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
        locate.addEventListener('click', () => { if (diagnosis() === request.diagnosis) onLocate(first.line,first); });
        actions.append(locate);
      }
      const lookup = el('button','查这次报错的文档 →','primary');
      lookup.id = 'check-lookup';
      lookup.addEventListener('click', () => { if (diagnosis() === request.diagnosis) onLookup(); });
      const past = el('button','查看历史文档','past-lookup');
      past.id = 'check-past-documents';
      past.addEventListener('click', () => { if (diagnosis() === request.diagnosis) onPastDocuments(); });
      if (request.restored) {
        lookup.classList.remove('primary');
        lookup.textContent = '重新检索 →';
        past.classList.add('primary');
        actions.append(past,lookup);
      } else actions.append(lookup,past);
      panel.append(actions);
      area.append(panel);
    }
    if (r.run) {
      const boxes = el('div','','output-pair');
      const diff = r.status === 'output_mismatch' && localOutputDiff(r.run.stdout,r.test.expectedStdout);
      if (r.test.expectedStdout !== null)
        boxes.append(showOutput(custom ? '自定义期望' : '期望输出',r.test.expectedStdout,diff?.line));
      boxes.append(showOutput('实际输出',outputText(r.run.stdout),diff?.line));
      const figure=sliceElement(r);
      if (figure) area.append(figure);
      area.append(boxes);
      if (r.test.expectedStdout !== null && (r.status === 'passed' || diff))
        area.append(el('p','只统一 Windows 与 Linux 换行，空格和末尾换行也要一致。','small-label'));
    }
    if (canCompareRun(r.status) && !staleReason(context(),request)) {
      const next = {stdout:r.run.stdout,stdin:r.test.stdin,checkId:r.checkId};
      if (lastOutput) {
        const comparison = showComparison(lastOutput,next);
        const choose = el('a','从历史记录任选两次对比 →','context-link');
        choose.href = '/records';
        const previousId = lastOutput.checkId;
        choose.addEventListener('click',event=>{
          if (event.button || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
          event.preventDefault();
          openHistory(previousId,r.checkId);
        });
        comparison.append(choose);
        area.append(comparison);
      }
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
    if (r.previous) files.append(reviewAction({checkId:r.checkId,reportSha256:r.sha256,continued:true}));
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
  const historyPanel = $('local-history');
  const compareArea = $('history-compare');
  let preferredPair = null, pairTicket = 0;
  const dateText = item => new Date(item.finishedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'});
  const outcomeLabel = item => localResultTitle(item,Boolean(item.typeConflict));

  async function loadChecked(item) {
    const res = await fetch('/api/local-checks/'+item.checkId,{headers:{'X-Doctor-Token':context().health.token}});
    const data = await res.json();
    if (!res.ok) throw Error('读取记录失败，请刷新后重试。');
    const r = await validateLocalCheck(data);
    if (r.checkId !== item.checkId || r.revision.revisionId !== item.revisionId ||
        (item.reportSha256 && r.sha256 !== item.reportSha256) || r.revision.source.name !== item.sourceName ||
        r.finishedAt !== item.finishedAt || r.status !== item.status ||
        (item.baseSha256 && r.revision.baseRecord.source.sha256 !== item.baseSha256))
      throw Error('当前报告与选择的记录不一致，请刷新后重试。');
    return r;
  }
  function openHistory(first,second) {
    preferredPair = [first,second];
    onRecords();
    if (historyPanel.open) history();
    else historyPanel.open = true;
    historyPanel.scrollIntoView({block:'start'});
  }
  function renderPicker(items) {
    compareArea.replaceChildren();
    if (items.length < 2) {
      compareArea.append(el('p','有两次正常结束的运行后，就能在这里对比实际输出。编译失败和异常退出不参与对比。'));
      return;
    }
    const first = el('select',''), second = el('select','');
    first.id='history-first'; second.id='history-second';
    const controls = el('div','','history-pickers');
    const output = el('div','','history-output');
    output.setAttribute('role','status');
    const byId = new Map(items.map(item=>[item.checkId,item]));
    const chosen = preferredPair?.every(id=>byId.has(id)) ? preferredPair : [items[1].checkId,items[0].checkId];
    for (const [i,menu] of [first,second].entries()) {
      const label = el('label',i ? '右侧运行' : '左侧运行');
      for (const [idx,item] of items.entries()) {
        const name = '#' + (items.length-idx) + '  ' + item.sourceName + ' · ' + dateText(item) + ' · ' + outcomeLabel(item);
        menu.append(new Option(name,item.checkId));
      }
      menu.value=chosen[i];
      label.append(menu); controls.append(label);
    }
    compareArea.append(el('p','任选两次已正常结束的运行。只读取保存的结果，不会重新执行代码。','small-label'),controls,output);
    async function compare() {
      const ticket = ++pairTicket;
      const left = byId.get(first.value), right = byId.get(second.value);
      if (!left || !right || left===right) {
        output.textContent = '请选择两次不同的运行。';
        return;
      }
      preferredPair = [left.checkId,right.checkId];
      output.textContent='正在核对两份验证记录…';
      try {
        const [a,b]=await Promise.all([loadChecked(left),loadChecked(right)]);
        if (ticket!==pairTicket || !output.isConnected) return;
        if (!canCompareRun(a.status) || !canCompareRun(b.status)) throw Error('所选记录缺少正常结束的运行结果。');
        const diff=compareRuns(a.run.stdout,b.run.stdout);
        if (!diff) throw Error('输出含无效的 UTF-8 字节，请核对原始记录。');
        const notes=[];
        if (a.revision.baseRecord.source.sha256!==b.revision.baseRecord.source.sha256 ||
            a.revision.source.name!==b.revision.source.name) notes.push('两次运行的原始文件不同');
        if (a.test.stdin!==b.test.stdin) notes.push('输入不同，输出可能随之变化');
        if (a.test.expectedStdout!==b.test.expectedStdout) notes.push('期望输出设置不同');
        const meta = el('p',notes.length ? notes.join('。')+'。' : '两次运行的原始文件、输入与期望设置相同。',notes.length?'comparison-warning':'small-label');
        const pair = el('div','','output-pair');
        for (const [label,r,value] of [['左侧实际输出',a,diff.before],['右侧实际输出',b,diff.after]]) {
          const box=showOutput(label,value,diff.line);
          const info=el('details','');
          info.append(el('summary','核对代码与输入'),el('p','验证编号 '+r.checkId),
            el('pre','输入 '+JSON.stringify(r.test.stdin)+'\n期望 '+(r.test.expectedStdout===null?'未设置':JSON.stringify(r.test.expectedStdout))),
            el('pre',r.revision.source.text));
          box.append(info);pair.append(box);
        }
        output.replaceChildren(el('strong',comparisonSummary(diff)),meta,pair,
          el('p','· 空格　⇥ 制表符　↵ 换行　␍ 单独的回车','small-label'));
        for (const mark of pair.querySelectorAll('mark')) {
          const pre=mark.parentElement;
          pre.scrollTop=mark.getBoundingClientRect().top-pre.getBoundingClientRect().top-pre.clientHeight/2;
        }
      } catch(e) { if (ticket===pairTicket) output.textContent=e.message; }
    }
    first.addEventListener('change',compare);
    second.addEventListener('change',compare);
    compare();
  }
  function resetHistory(){
    // A row can restore an entire editor state. Never leave an older list
    // clickable during a refresh, or let a closed panel accept a late read.
    ++historyTicket;
    ++pairTicket;
    $('local-check-history').replaceChildren();
    compareArea.replaceChildren();
  }
  async function history(){
    resetHistory();
    if(!historyPanel.open)return;
    const area=$('local-check-history');
    if (!context().health.token) {
      compareArea.textContent='连接本机工作台后可对比运行记录。';
      return;
    }
    const ticket=historyTicket;
    compareArea.textContent='正在读取运行记录…';
    try {
      const res = await fetch('/api/local-checks',{headers:{'X-Doctor-Token':context().health.token}});
      if (!res.ok) throw Error('读取失败');
      const data=await res.json();
      if (ticket!==historyTicket || !historyPanel.open) return;
      renderPicker(data.comparable ?? data.checks.filter(c=>canCompareRun(c.status)));
      for (const item of data.checks) {
        const row=el('div','','local-history-row');
        const actions=el('div','','local-check-actions');
        const resume=el('button','继续修改','history-resume');
        resume.disabled=busy || context().loading;
        const notice=el('p','','history-warning');
        notice.hidden=true;
        notice.setAttribute('role','status');
        resume.addEventListener('click',async()=>{
          notice.hidden=true;
          resume.disabled=true;
          try {
            if (busy) throw Error('请等当前验证完成再载入。');
            await onResume(()=>loadChecked(item),()=>ticket===historyTicket && row.isConnected && historyPanel.open && !busy);
          } catch(e) { notice.hidden=false; notice.textContent=e.message; }
          finally { resume.disabled=busy || context().loading; }
        });
        const b=el('button','下载验证报告');
        b.addEventListener('click',async()=>{
          b.disabled=true;
          try {
            const r=await loadChecked(item);
            download('doctor-local-check-'+r.checkId+'.html',localCheckHTML(r),'text/html;charset=utf-8');
          } catch(e) { row.append(el('p',e.message)); }
          finally { b.disabled=false; }
        });
        const info=el('div','','history-info');
        info.append(el('strong',item.sourceName+' · '+outcomeLabel(item)),
          el('span',dateText(item)+'（北京时间） · 验证 '+item.checkId.slice(0,8),'small-label'));
        actions.append(resume,reviewAction(item),b);
        row.append(info,actions,notice);
        area.append(row);
      }
      if (!data.checks.length) area.append(el('p','尚无本机验证结果。在编译诊断页修改后，点“运行并验证”。'));
      if (data.unreadable) area.append(el('p',data.unreadable+' 份任务缺少完整或有效结果，不能当作通过。'));
    } catch {
      if (ticket!==historyTicket) return;
      compareArea.textContent='验证记录暂时无法读取，请刷新重试。';
      area.replaceChildren();
    }
  }
  historyPanel.addEventListener('toggle',()=>{
    if (historyPanel.open) history();
    else resetHistory();
  });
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
  $('show-recent-checks').addEventListener('click',()=>{
    $('recent-checks').focus({preventScroll:true});
    $('recent-checks').scrollIntoView({block:'start'});
  });
  // Both controls enter the same explicit, revision-bound local check.
  $('run-saved').addEventListener('click', () => {
    if (context().saved && !$('run-saved').disabled) $('local-check-run').click();
  });
  $('local-check-run').addEventListener('click',async () => {
    if (busy || $('local-check-run').disabled) return;
    clearTimeout(recoveryTimer);
    const c = context();
    const sample = exerciseFor(c.record,c.source.name,c.health.localCheck?.examples);
    const request = {base:c.record, source:{...c.source}, test:customTest(),
      previous:previous && !$('check-new-trail').checked ? {...previous} : null,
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
        body:JSON.stringify({revisionId:revision.revisionId,confirmed:true,test:request.test,
          ...(request.previous ? {previous:request.previous} : {})}),signal:controller.signal
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || '本机验证失败。');
      const checked = await validateLocalCheck(data);
      if ((request.previous ? checked.previous?.checkId!==request.previous.checkId ||
          checked.previous?.sha256!==request.previous.sha256 || checked.previous?.retrievalId!==request.previous.retrievalId : checked.previous) ||
          checked.revision.revisionId !== revision.revisionId ||
          checked.revision.source.text !== request.source.text || checked.revision.source.name !== request.source.name ||
          expectedTest.stdin !== checked.test.stdin || expectedTest.expectedStdout !== checked.test.expectedStdout)
        throw Error('返回结果与本次修改或测试条件不一致。');
      if (attempt === request) show(checked,request);
    } catch (e) {
      if (attempt !== request) return;
      area.dataset.status = 'incomplete';
      const message = e.name === 'AbortError'
        ? '已请求停止。请在“记录与报告 → 本机修改验证”核对最终记录。没有完整报告不表示通过。'
        : e.message + (request.previous ? ' 如果前次依据无法读取，可在运行按钮下展开设置，选择“下一次单独记录”。' : '');
      request.status = 'incomplete';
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
  return {refresh:render, history, diagnosis, restore, rememberEvidence, guidance:() => guide};
}
