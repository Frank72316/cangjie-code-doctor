'use strict';
const by=id=>document.getElementById(id);
const text=(id,value)=>{by(id).textContent=value;};
const data=JSON.parse(by('data').textContent);
const {shots,array,samples,current,before,matrix}=data;
const pad=n=>String(n).padStart(2,'0');
const create=(tag,label)=>{const el=document.createElement(tag);el.textContent=label;return el;};
const topicNames=['计数练习','跨行传参','原意不明','缺少冒号','导入自己的代码'];
// The text guides a reading of real screenshots. The page never runs code.
const steps=[
  [0,'09-new-error','删掉引号，为什么还报错？',
    'main() {\n    let count: Int64 = |three|\n    println(count)\n}',
    '仓颉会把 three 当作名字。这里没有它的声明，但左侧明确写着 Int64，题目也要求输出整数 3。',
    '建议把 three 改成 3。确认原意后再应用到副本。'],
  [0,'12-verified','改成 3，实际输出是多少？',
    'main() {\n    let count: Int64 = |3|\n    println(count)\n}',
    '应用建议只会更改编辑框。用户在 Doctor 中点“运行并验证”后，工作台才编译并运行这份练习。',
    '实际输出为 3，与本次练习的预期输出一致。'],
  [0,'07-types','最初有引号时，哪里不对？',
    'main() {\n    let count: Int64 = |"three"|\n    println(count)\n}',
    '带引号的 "three" 是字符串，不能直接赋给这里的整数变量。去掉引号又会让编译器查找一个叫 three 的变量。',
    '两种报错来自不同原因。对于这道明确要求整数 3 的练习，都可直接写 3。'],
  [1,'24-parameter','报错在第 2 行，依据在第 1 行',
    'func square(n:|Int64|):Int64 {n*n}\nmain(){println(square(three))}',
    '调用处没有写明参数类型。库先找到同一文件内的函数声明，再核对参数位置，确认第一个参数 n 需要整数。',
    '点诊断中的行号可跳回形参。确认本意是数字三后，才改成 square(3)。'],
  [2,'36-ambiguous','只有 println(three)，该怎么改？',
    'main() {\n    println(|three|)\n}',
    '这里缺少整数类型线索。既可能想输出数字 3，也可能要显示英文单词 three，或者读取一个尚未声明的变量。',
    '分别说明 println(3)、println("three") 和声明变量的用法。这里不提供一键替换。'],
  [3,'30-param-colon','第一条报错只说括号有问题',
    'func twice(|n Int64|):Int64 {n*2}\nmain(){println(twice(3))}',
    '这对括号已经闭合。结合后续关于冒号的诊断，库核对了相邻的形参名与类型。',
    '只在 n 后补一个冒号。点上方“30 例复核”可看另一个同类程序的两条原始报错。'],
  [4,'22-own-diagnostic','导入一份新的 .cj 文件',
    'main() {\n    let scores = [81, 94]\n    println(scores.|szie|)\n}',
    '测试从工作台“检查我的代码”入口导入独立文件。第一次只编译，结合接收对象为数组以及属性拼写，建议核对 size。',
    '先读建议，再确认是否修改副本。这个文件没有绑定练习答案。'],
  [4,'23-own-output','只展示这一次的真实输出',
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
text('code',`import cjdiag.compiler.*

main() {
    let code = "main() { let count: Int64 = three; println(count) }"
    let report = checkSource(code, verify: true)
    println(report.original.toText())
    if (let Some(next) <- report.verified) {
        println("建议副本  " + report.proposedSource.getOrThrow())
        println("复编结果  " + next.result.status)
    }
}`);
for(const [label,name,content] of [
  ['30 例原文与解释','cases',{samples,current,before}],['188 例回归','regression',matrix],['截图摘要','captures',data.receipt]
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
  ['Doctor 接入','https://gitcode.com/A72316/cangjie-code-doctor/blob/8fc53b2c8e8e677bc5a9d4afeb342424cd337533/docs/cjdiag.md'],
  ['库测试','https://github.com/Frank72316/cjdiag/actions/runs/52132116894'],
  ['工作台复核','https://github.com/Frank72316/cangjie-code-doctor/actions/runs/52133098259']
]){
  const a=create('a',label+' ↗');a.href=url;a.target='_blank';a.rel='noopener noreferrer';by('repos').append(a);
}
demo(0);
