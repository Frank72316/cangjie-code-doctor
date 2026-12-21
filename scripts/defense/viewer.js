'use strict';
const $ = (s) => document.querySelector(s),
  $$ = (s) => Array.from(document.querySelectorAll(s));
const data = JSON.parse($('#assets').content.textContent);
const decode = (name) =>
  new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(data[name]), (c) => c.charCodeAt(0)));
const steps = [
  {
    label: '原始程序 · 编译失败',
    title: '第 3 行少了一个参数',
    explain: '这里把 1..3 当作一个区间传给了 slice。仓颉编译器指出，这个方法需要两个参数，代码只传了一个。',
    caption: '原始调用',
    code: ['scores.slice(', '1..3', ')'],
    note: ['先看报错位置。', ' Doctor 从编译器的诊断中定位到第 3 行第 30 列，提示核对 Array.slice 的参数。'],
    warn: true,
    view: '原始诊断',
    images: [
      ['01-diagnostic', '报错特写', '编译器期望两个参数，实际只传了一个', 'error'],
      ['01-diagnostic', '完整截图', '编译器在第 3 行提示需要两个参数，当前只有一个'],
    ],
  },
  {
    label: '仓颉 1.0.5 · Array.slice',
    title: '第二个数表示取几项',
    explain:
      '查看同版本的 API 声明。start 指定从哪个下标开始，len 指定取多少项。数组下标从 0 开始，81 的下标是 1。',
    caption: '方法声明中的两个参数',
    code: ['slice(start: Int64, ', 'len: Int64', ')'],
    note: ['容易混淆的地方', '　如果把区间末端的 3 直接填到 len，程序会从 81 开始，连续取出 3 项。'],
    view: '参数说明',
    images: [
      ['02-parameters', '参数特写', 'start 是起点，len 是要取的长度', 'params'],
      ['02-parameters', '完整截图', '仓颉 1.0.5 的 Array.slice 声明、参数说明和参考来源'],
    ],
  },
  {
    label: '第一次修改 · 编译通过，输出有误',
    title: '为什么多出了 66？',
    explain: '把区间拆成两个整数后，程序可以运行了。但从下标 1 开始取 3 项，实际输出了 81、94、66。',
    caption: '第一次修改',
    code: ['scores.slice(1, ', '3', ')'],
    note: ['与题目期望逐行对照。', ' 前两行正确，第三行多出了 66。需要调整的是长度，起点仍是 1。'],
    warn: true,
    view: '第一次验证',
    images: [
      ['03-extra', '切片图', '取 3 项，多取了 66'],
      ['05-first', '验证记录', '第一次修改的代码差异、期望输出和实际输出'],
      ['03-workspace', '工作台', '第一次验证时的完整工作台'],
    ],
  },
  {
    label: '第二次修改 · 本题输出符合预期',
    title: '只改长度，再跑一次',
    explain: '保留起点 1，把长度从 3 改成 2。重新编译并运行，实际输出只有 81 和 94，与题目要求逐行一致。',
    caption: '第二次修改',
    code: ['scores.slice(1, ', '2', ')'],
    note: [
      '这道题通过了。',
      ' 两次修改都能编译，只有第二次输出符合预期。要判断检索能否帮助模型修复，还需要看独立的对照实验。',
    ],
    view: '第二次验证',
    images: [
      ['04-correct', '切片图', '取 2 项，实际得到 81 和 94'],
      ['06-second', '验证记录', '第二次修改的代码差异、期望输出和实际输出'],
      ['04-workspace', '工作台', '第二次验证时的完整工作台'],
    ],
  },
];
// Only zoom a region when the captured card still has the measured layout.
// A different font, device scale or window size falls back to the full screenshot.
for (const s of steps) {
  s.images = s.images.filter(
    ([, , , focus]) => !focus || (data.canFocus[focus] && CSS.supports('width', '1cqh'))
  );
}
let stage = 0,
  which = 'story';
const tabs = $$('nav button'),
  stepButtons = $$('#steps button'),
  modal = $('dialog');
function panel(id) {
  which = id;
  for (const el of tabs) el.setAttribute('aria-pressed', el.dataset.tab === id);
  for (const el of $$('main>section')) el.hidden = el.id !== id;
  if (id !== 'story') {
    const box = id === 'report' ? $('#runs') : $('#research');
    if (!box.hasAttribute('srcdoc')) box.srcdoc = decode(id);
  }
  $('main').scrollTop = 0;
}
tabs.forEach((b) => (b.onclick = () => panel(b.dataset.tab)));
$('#go-study').onclick = () => panel('study');
$('#html').href = 'data:text/html;base64,' + data.report;
$('#json').href = 'data:application/json;base64,' + data.json;
function picture(j) {
  const [key, label, description, focus = ''] = steps[stage].images[j];
  $('#picture').dataset.focus = focus;
  $('#shot').alt = description;
  $('#shot').src = 'data:image/png;base64,' + data[key];
  $('#picture').classList.toggle('portrait', stage === 0 && !focus);
  $$('#views button').forEach((b, k) => b.setAttribute('aria-pressed', j === k));
  $('#large-title').textContent = steps[stage].view + ' · ' + (focus ? '完整截图' : label);
}
function step(n) {
  stage = Math.min(steps.length - 1, Math.max(0, n));
  const d = steps[stage];
  for (const [q, t] of Object.entries({
    '#label': d.label,
    '#headline': d.title,
    '#explain': d.explain,
    '#code-title': d.caption,
    '#view-title': d.view,
    '#progress': stage + 1 + ' / ' + steps.length,
  }))
    $(q).textContent = t;
  const focus = document.createElement('b'),
    note = document.createElement('strong');
  focus.textContent = d.code[1];
  note.textContent = d.note[0];
  $('#code').replaceChildren(d.code[0], focus, d.code[2]);
  $('#note').replaceChildren(note, d.note[1]);
  $('#note').classList.toggle('warn', !!d.warn);
  $('#prev').disabled = stage === 0;
  $('#next').textContent = stage < steps.length - 1 ? '下一步 →' : '看验证记录 →';
  stepButtons.forEach((b, k) =>
    k === stage ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')
  );
  $('#views').replaceChildren();
  if (d.images.length > 1)
    d.images.forEach((item, k) => {
      const button = document.createElement('button');
      button.textContent = item[1];
      button.onclick = () => picture(k);
      $('#views').append(button);
    });
  picture(0);
  $('main').scrollTop = 0;
}
function fit(original = false) {
  $('#big-picture').classList.toggle('original', original);
  $('#size').textContent = original ? '适应窗口' : '原始尺寸';
  $('#big-picture').scrollTo(0, 0);
}
function enlarge() {
  const img = $('#large');
  img.alt = $('#shot').alt;
  img.src = $('#shot').src;
  fit();
  modal.showModal();
}
$('#close').onclick = () => modal.close();
$('#size').onclick = $('#large').onclick = () => fit(!$('#big-picture').classList.contains('original'));
$('#picture').onclick = $('#zoom').onclick = enlarge;
stepButtons.forEach((b, i) => (b.onclick = () => step(i)));
$('#prev').onclick = () => step(stage - 1);
$('#next').onclick = () => (stage === steps.length - 1 ? panel('report') : step(stage + 1));
document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || modal.open || which !== 'story') return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    step(stage + (e.key === 'ArrowLeft' ? -1 : 1));
    if (stepButtons.includes(document.activeElement)) stepButtons[stage].focus({ preventScroll: true });
  }
});
step(0);
