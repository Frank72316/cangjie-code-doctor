'use strict';
const by=id=>document.getElementById(id);
const text=(id,value)=>{by(id).textContent=value;};
const data=JSON.parse(by('data').textContent);
const {shots,array,samples,current,before,matrix,reviews,choices}=data;
const pad=n=>String(n).padStart(2,'0');
const create=(tag,label)=>{const el=document.createElement(tag);el.textContent=label;return el;};
const topicNames=['多轮修复','计数练习','跨行传参','选择输出','判断条件','数组下标','缺少冒号','导入文件'];
// The text guides a reading of real screenshots. The page never runs code.
const steps=[
  [0,'02-locate','7 条提示，先看 4 处标点',
    'main() {\n    let count|：| Int64 = three\n    count += 1\n    println（“你好，仓颉！”）\n    println(count)\n}',
    '全角冒号、左右括号和弯引号让编译器读不懂代码。同一处可能引出好几条报错。',
    '把重复提示合在一起，保留编译器原文。字符串里的中文逗号和叹号不动。'],
  [0,'03-review','第 2 轮才看清类型和赋值问题',
    'let count: Int64 = three\ncount += 1\n\n↓ 核对修改\n|var count: Int64 = 3|\ncount += 1',
    '第一轮只改标点。重新编译后，Int64 需要整数，下一行又要给 count 重新赋值。',
    '两轮共 6 处。每一轮都检查临时副本，全部编译通过后，才让你决定是否采用。'],
  [0,'07-counter-output','再运行一次，确认输出',
    'var count: Int64 = 3\ncount += 1\nprintln("你好，仓颉！")\nprintln(count)\n\n|你好，仓颉！\n4|',
    '确认修改后单独点“运行并验证”。这里明确填写了两行期望输出，还要求末尾换行。',
    '实际输出与这次预期相同。其他输入和其他程序还需要各自验证。'],
  [1,'09-new-error','删掉引号，为什么还报错？',
    'main() {\n    let count: Int64 = |three|\n    println(count)\n}',
    '仓颉会把 three 当作名字。这里没有它的声明，但左侧明确写着 Int64，题目也要求输出整数 3。',
    '建议把 three 改成 3。确认原意后再应用到副本。'],
  [1,'12-verified','改成 3，实际输出是多少？',
    'main() {\n    let count: Int64 = |3|\n    println(count)\n}',
    '应用建议只会更改编辑框。用户在 Doctor 中点“运行并验证”后，工作台才编译并运行这份练习。',
    '实际输出为 3，与本次练习的预期输出一致。'],
  [1,'07-types','最初有引号时，哪里不对？',
    'main() {\n    let count: Int64 = |"three"|\n    println(count)\n}',
    '带引号的 "three" 是字符串，不能直接赋给这里的整数变量。去掉引号又会让编译器查找一个叫 three 的变量。',
    '两种报错来自不同原因。对于这道明确要求整数 3 的练习，都可直接写 3。'],
  [2,'24-parameter','报错在第 2 行，依据在第 1 行',
    'func square(n:|Int64|):Int64 {n*n}\nmain(){println(square(three))}',
    '调用处没有写明参数类型。库先找到同一文件内的函数声明，再核对参数位置，确认第一个参数 n 需要整数。',
    '点诊断中的行号可跳回形参。确认本意是数字三后，才改成 square(3)。'],
  [3,'36-ambiguous','只有 println(three)，该怎么改？',
    'main() {\n    println(|three|)\n}',
    '这里缺少整数类型线索。既可能想输出数字 3，也可能要显示英文单词 three，或者读取一个尚未声明的变量。',
    '点“选择输出内容”。读变量时请手动补上声明，或者检查拼写。'],
  [3,'42-options-output','同一个报错可以有两种写法',
    'main() {\n    println(|three|)\n}',
    '想打印数字，就把 three 改成 3。想显示单词，就给它加一对英文双引号。两者的实际输出不一样。',
    '点选前没有默认答案。这里按“打印单词”的要求选择输出文字。'],
  [3,'43-chosen','先看只改了哪里',
    'main() {\n    println(|"three"|)\n}',
    '工作台只把选中的写法送到本机复编。差异中可以看到，改动只涉及参数 three。',
    '确认后点“采用这 1 处修改”，也可以点“换一种改法”。原文件没有改动。'],
  [3,'44-print_text','按要求打印英文单词',
    'main() {\n    println(|"three"|)\n}',
    '执行这份已核对的示例，实际输出为 three。双引号是源码中的字符串标记，不会跟着输出。',
    '对没有标准答案的文件，工作台展示真实输出，是否符合要求由使用者核对。'],
  [3,'44-print_number','改选数字，输出就变了',
    'main() {\n    println(|3|)\n}',
    '回到同一份原始代码，这次选择数字，核对后再次运行，输出为 3。',
    '两份程序都能通过编译。选对哪一份取决于题目要求，所以库让用户自己选。'],
  [4,'42-options-condition','整数要满足什么条件？',
    'let n = -2\nif (|n|) {\n    println("进入分支")\n}',
    'if 需要布尔条件。n 是整数，只知道它的类型还不能确定应该比较正负、非零还是等于零。',
    '对同一个负数分别试正数和非零两种条件，观察哪条分支会执行。'],
  [4,'44-if_positive','只在正数时进入',
    'let n = -2\nif (|n > 0|) { … } else { … }',
    '选择正数，-2 大于 0 的判断为假。复编并运行后，实际输出为“跳过分支”。',
    '保持 n 不变，换一种判断，再核对输出。'],
  [4,'44-if_nonzero','非零也包含负数',
    'let n = -2\nif (|n != 0|) { … } else { … }',
    '这次 -2 不等于 0，判断为真。相同输入下，实际输出变为“进入分支”。',
    '两个合法条件在负数上有差别。不能仅靠“编译通过”选出正确条件。'],
  [5,'42-options-index','数组有四项，为什么取不到第 4 项？',
    'let scores = [52, 81, 94, 66]\nprintln(scores[|4|])',
    '四个元素的下标从 0 到 3。写下标 4 会越界。用户界面同时列出第几项和对应的源码写法。',
    '假设要取第二个分数，选“取第 2 项”，查看改动是否为 scores[1]。'],
  [5,'44-index_1','用真实输出核对下标',
    'let scores = [52, 81, 94, 66]\nprintln(scores[|1|])',
    '只把常量下标 4 换成 1。复编通过后单独运行，输出为 81，与数组中的第二个元素相符。',
    '这里只给短整数数组的常量越界提供选择。复杂的下标表达式需要自己检查。'],
  [6,'30-param-colon','第一条报错只说括号有问题',
    'func twice(|n Int64|):Int64 {n*2}\nmain(){println(twice(3))}',
    '这对括号已经闭合。结合后续关于冒号的诊断，库核对了相邻的形参名与类型。',
    '只在 n 后补一个冒号。点上方“30 例复核”可看另一个同类程序的两条原始报错。'],
  [7,'22-own-diagnostic','导入一份新的 .cj 文件',
    'main() {\n    let scores = [81, 94]\n    println(scores.|szie|)\n}',
    '测试从工作台“检查我的代码”入口导入独立文件。第一次只编译，结合接收对象为数组以及属性拼写，建议核对 size。',
    '先读建议，再确认是否修改副本。这个文件没有绑定练习答案。'],
  [7,'23-own-output','只展示这一次的真实输出',
    'main() {\n    let scores = [81, 94]\n    println(scores.|size|)\n}',
    '确认后运行程序，得到 2。数组中确实有两个元素，但工作台没有收到用户的预期输出。',
    '工作台记录“已运行”和输出，不会自行替用户判断题目是否完成。']
];
let position=0,largeKey='';
const showTab=id=>{
  window.scrollTo(0,0);
  document.querySelectorAll('main section').forEach(n=>n.hidden=n.id!==id);
  document.querySelectorAll('nav button').forEach(n=>{
    if(n.dataset.tab===id)n.setAttribute('aria-current','page');else n.removeAttribute('aria-current');
  });
};
document.querySelectorAll('nav button').forEach(n=>n.onclick=()=>showTab(n.dataset.tab));
function demo(i){
  position=i;
  const [topic,key,title,code,why,what]=steps[position];
  const [a,em,b]=code.split('|');
  by('snippet').replaceChildren(a,create('mark',em),b);
  text('step',pad(i+1)+' / '+pad(steps.length)+'　'+topicNames[topic]);
  text('stepTitle',title);
  text('why',why);
  text('what',what);
  by('picture').alt=title+' · Doctor 界面记录';
  by('picture').src=shots[key];
  by('prev').disabled=i===0;
  text('next',i===steps.length-1?'看输出验证 →':'下一步 →');
  [...by('topics').children].forEach((n,j)=>n.setAttribute('aria-pressed',j===topic?'true':'false'));
}
topicNames.forEach((label,j)=>{
  const btn=create('button',label);
  btn.onclick=()=>demo(steps.findIndex(s=>s[0]===j));
  by('topics').append(btn);
});
by('prev').onclick=()=>demo(Math.max(0,position-1));
by('next').onclick=()=>position<steps.length-1?demo(position+1):showTab('output');
document.addEventListener('keydown',e=>{
  if(by('zoom').open || by('demo').hidden || e.ctrlKey || e.metaKey || e.altKey)return;
  if(e.key==='ArrowLeft' && position>0)demo(position-1);
  if(e.key==='ArrowRight' && position<steps.length-1)demo(position+1);
});
function showShot(key,title){
  largeKey=key;
  text('bigTitle',title);
  by('large').src=shots[key];
  by('large').alt=title;
  by('zoom').showModal();
  by('zoom').scrollTop=0;
}
function download(name,url){
  const a=document.createElement('a');
  a.href=url;
  a.download=name;
  document.body.append(a);a.click();a.remove();
}
by('download').onclick=()=>download(steps[position][1]+'.png',shots[steps[position][1]]);
by('save').onclick=()=>download(largeKey+'.png',shots[largeKey]);
by('openShot').onclick=()=>showShot(steps[position][1],steps[position][2]);
document.querySelectorAll('[data-img]').forEach(n=>n.onclick=()=>showShot(n.dataset.img,n.innerText||n.firstChild.alt));
text('signature',array.signature);
by('extra').src=shots['03-extra'];
by('correct').src=shots['04-correct'];
for(const [index,id] of ['first','second'].entries())text(id,array.outputs[index].trim().split('\n').join('　'));
text('trail','运行 1　'+array.ids[0]+'\n运行 2　'+array.ids[1]+'\n过程 SHA-256　'+array.sha256);
const subset={
  all:()=>true,new:s=>!!s.changed&&!s.wasEdited,fixed:s=>!!s.changed,
  explain:s=>s.error&&!s.changed,compiled:s=>!s.error
};
function sample(){
  const s=samples[Number(by('which').value)],e=s.error;
  text('original',s.source.trimEnd());
  by('after').hidden=!s.changed;
  text('patched',s.changed?'第 '+s.line+' 行　'+s.changed.split('\n')[s.line-1].trim():'');
  text('outcome',s.changed?(s.wasEdited?'保留原改法':'新增改法')+'　/　副本复编通过':e?'保留原文　/　请判断原意':'原文编译通过　/　本次未运行');
  text('findingTitle',e?.title||s.title);
  text('findingReason',e?.reason|| (s.initial==='fails-public-tests'?
    '早期课程记录显示原程序未通过公开测试。通过编译，仍可能算错。':'早期课程记录显示原程序通过了公开测试。'));
  text('action',e?.action||'本次只复查编译行为，未运行该程序。该题不计入 19 个编译错误。');
  by('raw').hidden=!e;
  by('raw').open=Boolean(e && e.raw.length>1);
  text('messages',e?e.raw.map(r=>'第 '+r.line+' 行　'+r.code+'\n'+r.message+(r.hint?'\n'+r.hint:'')).join('\n\n'):'');
}
function filter(){
  const select=by('which');
  select.replaceChildren();
  samples.forEach((s,i)=>{
    if(subset[by('filter').value](s))select.add(new Option(pad(i+1)+'　'+s.title,String(i)));
  });
  sample();
}
by('which').onchange=sample;
by('filter').onchange=filter;
filter();
text('dep','cjdiag = { git = "https://gitcode.com/A72316/cjdiag.git", tag = "v'+current.library+'" }');
const reviewCode=`import cjdiag.compiler.*

main() {
    let source = "main() {\\n    let count： Int64 = three\\n    count += 1\\n    println(count)\\n}\\n"
    let report = reviewSource(source)
    println(report.toText(diff: true))
    println(report.state)
    if (let Some(copy) <- report.verifiedCopy(source)) {
        println(copy)
    }
}`;
const choiceCode=`import cjdiag.compiler.*

main() {
    let source = "main() { println（three） }"
    let report = reviewSource(source)
    for (item in report.choices) {
        println(item.kind + "  " + item.title + "  →  " + item.after)
    }
    // 本例任务明确要求显示单词。实际应用需从用户选择中取得此项。
    if (let Some(checked) <- report.choose(source, "print_text")) {
        if (let Some(copy) <- checked.verifiedCopy(source)) {
            println(copy)
        }
    }
}`;
function showExample(decision){
  by('useChoice').setAttribute('aria-pressed',String(decision));
  by('useReview').setAttribute('aria-pressed',String(!decision));
  text('explanation',decision?'输入同时有全角括号和未声明的 three。先修标点，再列出改法。本例要求打印单词，所以明确传入 print_text。实际接入时，请使用用户选中的选项。':
    '示例把全角冒号换成英文冒号，再将 let 改成 var、three 改成 3。每轮都在临时副本上重新编译。');
  text('code',decision?choiceCode:reviewCode);
  text('meaning',decision?'预期打印的前两行是备选项，最后一行是经过复编的源码。':'应当看到 verified 和下列代码。完整输出还包括各轮的变动。');
  text('expected',decision?'print_number  输出数字 3  →  3\nprint_text  输出文字 three  →  "three"\nmain() { println("three") }':
    'verified\nmain() {\n    var count: Int64 = 3\n    count += 1\n    println(count)\n}');
  text('selected','');
}
by('useChoice').onclick=()=>showExample(true);
by('useReview').onclick=()=>showExample(false);
showExample(true);
for(const button of document.querySelectorAll('[data-select-code]')){
  const label=button.textContent;
  const idle=()=>{button.textContent=label;};
  document.addEventListener('selectionchange',()=>{
    if(!window.getSelection()?.containsNode(by(button.dataset.selectCode),true))idle();
  });
  button.onclick=()=>{
    const block=by(button.dataset.selectCode);
    const range=document.createRange();
    range.selectNodeContents(block);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    button.textContent='已选中，按 Ctrl+C 或 ⌘C 复制';
    text('selected',button.textContent);
  };
}
for(const [label,name,content] of [
  ['30 例原文与解释','cases',{samples,current,before}],['188 例单处修改','regression',matrix],
  ['54 例多轮检查','reviews',reviews],['44 种选择','choices',choices],['截图摘要','captures',data.receipt]
]){
  const btn=create('button',label+' ↓');btn.className='text';
  btn.onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:'application/json'}));
    download('cjdiag-'+current.library+'-'+name+'.json',url);
    setTimeout(()=>URL.revokeObjectURL(url),15000);
  };
  by('exports').append(btn);
}
for(const [label,url] of [
  ['GitCode 主仓','https://gitcode.com/A72316/cjdiag'],
  ['Doctor 接入','https://gitcode.com/A72316/cangjie-code-doctor/blob/main/docs/cjdiag.md'],
  ['库测试','https://github.com/Frank72316/cjdiag/actions/runs/52516838272'],
  ['工作台复核记录','https://github.com/Frank72316/cangjie-code-doctor/actions/workflows/cjdiag.yml']
]){
  const a=create('a',label+' ↗');a.href=url;a.target='_blank';a.rel='noopener noreferrer';by('repos').append(a);
}
demo(0);
