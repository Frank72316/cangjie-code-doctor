// Read-only study viewer. Render all external strings as text. There is no
// path from any model submission here to the local manual-code runner.
const $=id=>document.getElementById(id);
const arms=['A','B','C','D'];
const names={A:'无文档',B:'普通检索',C:'签名检索',D:'重复 C'};
const formats={same:'B、C 的提示完全相同',order:'B、C 仅改变了片段顺序',set:'B、C 看到的文档有变化'};
const pct=(n,d)=>Number((100*n/d).toFixed(1))+'%';
const delta=v=>(v>0?'+':'')+Number(v.toFixed(2));
const probability=v=>v<.0001?'< 0.0001':'= '+Number(v.toFixed(5));
const rankText=n=>n?'第 '+n+' 位':'未进前三';
const verdict=a=>a.passed?'全域通过':!a.compiled?'编译失败':a.abnormal?'运行异常':'输出不符';
const node=(tag,text='',css='')=>{
  const el=document.createElement(tag);
  if(css)el.className=css;
  el.textContent=text;
  return el;
};
const box=(...children)=>{const section=node('section','','study-card');section.append(...children);return section;};
const label=(s)=>node('span',s,'study-kicker');
const title=(s)=>node('h2',s);
const note=(s)=>node('p',s,'study-note');
const link=(url,name)=>{
  const a=node('a',name+' ↗','study-link');a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;
};
function act(name,callback,css=''){
  const btn=node('button',name,css);
  btn.type='button';btn.addEventListener('click',callback);return btn;
}
function table(head,body){
  const frame=node('div','','study-table-scroll'), table=node('table'), header=table.createTHead().insertRow();
  for(const name of head){const th=node('th',name);th.scope='col';header.append(th);}
  const tb=table.createTBody();
  for(const row of body) {
    const tr=tb.insertRow();
    for(const [i,value] of row.entries()){
      if(i===0){const th=node('th',String(value));th.scope='row';tr.append(th);}
      else tr.insertCell().textContent=String(value);
    }
  }
  frame.append(table);return frame;
}
function bar(caption,value,n,group) {
  const row=node('div','','study-bar '+group);
  const track=node('div','','study-track');
  track.setAttribute('aria-hidden','true');
  for(let i=0;i<n;i++)track.append(node('i','',i<value?'filled':''));
  row.append(node('span',caption),track,node('b',value+' / '+n));return row;
}
function overview({summary:s,rows},choose) {
  const {n,deltaPP,wins,losses,both,neither,exactP}=s.primary;
  const {ranking:r,conditions:c,family:f,repeat:d}=s;
  const grid=node('div','','study-summary-grid');
  grid.append(
    box(label('01 / 找到依据'),title('目标文档进入前三'),
      bar('普通检索',r.B.top3,n,'b'),bar('仅匹配签名',r.noOwner.top3,n,'plain'),
      bar('签名＋对象类型',r.C.top3,n,'c'),
      note('加入对象类型后，目标条目进入前三的题数从 '+r.noOwner.top3+' 变为 '+r.C.top3+'。中间一行只重放检索，没有额外请求模型。')),
    box(label('02 / 程序修复'),title('编译成功且 100 组输出全对'),
      ...arms.map(a=>bar(a+'  '+names[a],c[a].passed,n,a.toLowerCase())),
      note('C 使用签名匹配和对象类型约束。D 重复 C 的输入，单独报告。')));
  const result=node('div','','study-finding');
  const headline=node('div');
  headline.append(label('主要比较  /  C 对 A'),node('strong',delta(deltaPP)+' 个百分点'),
    node('p','仅 C 通过 '+wins+' 题   ·   仅 A 通过 '+losses+' 题   ·   同过 '+both+' 题   ·   同未过 '+neither+' 题'));
  const uncertainty=node('div');
  uncertainty.append(node('b','双侧精确检验 p '+probability(exactP)),
    node('p','按类型块重采样的 95% 区间为 '+f.percentile95PP.map(delta).join(' 至 ')+' 个百分点。'));
  const explore=act('查看胜负题 →',()=>choose('primary'),'study-go');
  if(!wins && !losses)explore.textContent='逐题查看 →';
  result.append(headline,uncertainty,explore);
  const caveat=node('p',exactP<.05
    ? '这批题的差异达到预设阈值，差异全部来自编译阶段。按类型分组后的不确定性见“方法与凭据”。'
    : '主要比较未达到预设的 0.05 阈值。现有结果不足以断言效果稳定，也不能说明两种方法等效。','study-caution');
  const blocks=box(label('03 / 配对结果'),title('每格代表一道题'));
  const cases=node('div','','study-matrix');
  for(const [i,t] of rows.entries()) {
    const a=t.arms.A.passed, c=t.arms.C.passed;
    const style=a?(c?'both':'a-win'):(c?'c-win':'neither');
    const reason=a?(c?'都通过':'仅 A 通过'):(c?'仅 C 通过':'都未通过');
    const btn=act(String(i+1).padStart(2,'0'),()=>choose('all',t.id),'study-cell '+style);
    btn.setAttribute('aria-label','第 '+(i+1)+' 题 '+t.owner+' · '+reason);btn.title=t.owner+' · '+reason;
    cases.append(btn);
  }
  const legend=node('div','','study-legend');
  for(const [k,text] of [['both','都通过'],['c-win','仅 C 通过'],['a-win','仅 A 通过'],['neither','都未通过']])legend.append(node('span',text,k));
  blocks.append(legend,cases,note('点击任意题号，查看同一道题的四份候选。'));
  const controls=box(label('04 / 同提示重复'),title('同样的输入，结果会变吗？'),
    node('p','C 和 D 分别请求一次。'+d.codePairs+' 对候选里，'+d.sameCode+' 对源码完全相同，'+d.discordance+' 对的通过判定不同。'),
    note('D 单独报告，不与 C 择优，也不增加样本量。'),
    act(d.discordance?'查看分歧题 →':'查看同提示对照 →',()=>choose(d.discordance?'repeat':'same'),'study-link-btn'));
  const lower=node('div','','study-summary-grid study-lower');lower.append(blocks,controls);
  $('study-overview').replaceChildren(grid,result,caveat,lower);
}
function testStrength(s) {
  const keys=[['swap','参数互换','b'],['cap','边界截断','c'],['literal','常量偏差','d']];
  const section=box(label('检错实验  /  人工变体'),title('已通过编译，为什么还要测试？'),
    node('p','对 '+s.controls+' 份已通过程序各注入三种独立变化。'+s.total.planned+' 个变体都能编译并正常退出。切换批次，查看当时已经查出的输出差异。'));
  const field=node('label','累计测试的输入对数','strength-control'),pick=node('select');
  pick.id='strength-stage';
  for(const [i,v] of s.stages.entries())pick.add(new Option(v.pairs+' 对',String(i)));
  field.append(pick);
  const live=node('div','','strength-live');live.setAttribute('aria-live','polite');
  const show=()=>{
    const v=s.stages[pick.selectedIndex],last=s.stages.at(-1);
    live.replaceChildren(node('strong','查出 '+v.total+' / '+s.total.compiled.n+' 个变体'),
      ...keys.map(([key,name,k])=>bar(name,v.counts[key],s.metrics[key].compiled.n,k)),
      note(v.total===last.total?'已查出本轮能够区分的全部变体。另有 '+s.total.compiled.survived+' 个变体在给定输入内没有表现出差异。':
        '与全部 100 对的结果相比，还有 '+(last.total-v.total)+' 个变体没有被发现。'));
  };
  pick.onchange=show;show();
  const body=node('div','','strength-explore');
  body.append(field,live);
  section.append(body,node('p','首批 8 对查出 '+s.total.compiled.first+' 个，100 对查出 '+s.total.compiled.full+' 个。新增的 '+s.total.compiled.additional+' 个里，有 '+s.metrics.cap.compiled.additional+' 个来自把输入上限误写为 8。'),
    note('此处是人为注入的变化，只检验测试的区分能力。这些变体不计入模型修复成绩。'));
  return section;
}

function methods({summary:s,strength}) {
  const p=s.receipts, families=s.family, c=s.conditions, g=s.ranking;
  const steps=box(label('01 / 研究问题'),title('同版本文档能否提高一次修复的通过率？'),
    node('p','固定 48 道自建 API 误用题，按类型分为 12 块。每题的两个输入都是 0 至 9 的整数，按 8、30、30、32 对分四批核对。统计单位是题，每题全部通过才计 1。'),
    node('p','模型为 '+p.model+'，关闭思考，温度 0，每题每组只生成一次。A 不带文档，B 取 BM25 前三条，C 优先匹配报错位置和 API 签名，D 原样重复 C。每四题轮换一次完整顺序。'),
    note('先冻结题面、诊断、官方快照和密文，独立核验参考解。全部候选锁定后才在 Linux 容器内计分。全域仅指本题规定的 100 组输入。'));
  const outcomes=box(label('02 / 通过条件'),title('从编译到全域验证'),
    table(['条件','编译通过','首批 8 对','全部 100 对','整题通过率','费用上估'],
      arms.map(a=>[a+' '+names[a],c[a].compiled,c[a].small,c[a].passed,pct(c[a].passed,c[a].n),'¥'+c[a].billedUpperCNY.toFixed(3)])),
    note('共 '+p.attempts+' 次调用。以高峰价、全部未命中缓存估算约 ¥'+p.estimateCNY.toFixed(3)+'。每列数字均按题计数。'));
  const stats=box(label('03 / 不确定性'),title('只预设一个主要比较'),
    table(['比较','净差（百分点）','胜 / 负','精确 p','调整后 p'],
      [['C 对 A · 整题',s.primary],['B 对 A · 整题',s.secondary.BA],['C 对 B · 整题',s.secondary.CB],
       ['C 对 B · 首位命中',s.secondary.first],['C 对 B · 前三命中',s.secondary.top3]].map(([name,v])=>[
        name,delta(v.deltaPP),v.wins+' / '+v.losses,probability(v.exactP),v.holmP===undefined?'主比较':probability(v.holmP)])),
    node('p','主要比较采用配对双侧精确 McNemar 检验，其余四项做 Holm 校正。12 个类型块整体翻转的双侧 p '+probability(families.exactSignFlipP)+'。逐块删除后的差值范围为 '+families.leaveOutRangePP.map(delta).join(' 至 ')+' 个百分点。'),
    note('这些题由同一方编写和标注，存在同类题相关性。结果不代表真实作业、学生学习效果或其他模型。'));
  const ablation=box(label('04 / 检索机制'),title('识别调用对象有什么用？'),
    table(['方法','首位命中','前三命中','前三名倒数排名均值'],[['B 普通检索',g.B],['仅匹配签名',g.noOwner],['C 签名＋对象类型',g.C]]
      .map(([k,v])=>[k,v.first,v.top3,v.mrr3.toFixed(3)])),
    note('关闭接收类型限制只重放排序，没有额外请求模型。标注的是参考解涉及的关键条目，其他写法也可能正确。'));
  const base='https://github.com/Frank72316/cangjie-code-doctor/';
  const receipts=box(label('05 / 复核凭据'),title('从结论回到材料'),
    node('p','仓颉 '+p.sdk+' · '+p.corpusEntries+' 条官方 API 文档 · '+p.attempts+' 个独立请求'),
    link(base+'tree/'+p.freezeCommit+'/docs/experiments/2026-12-12-api-replication','冻结协议与逐题输入'),
    link(base+'actions/runs/'+p.referenceRun,'参考解验收'),
    link(base+'tree/'+p.scoreCommit+'/docs/experiments/2026-12-12-api-replication','候选锁'),
    link(base+'actions/runs/'+p.scoreRun,'主实验评分'),
    link(base+'tree/'+strength.evidence.commit+'/docs/experiments/2026-12-13-test-strength','变异测试计划'),
    link(base+'actions/runs/'+strength.evidence.runId,'检错实验评分'),
    note('以上为外部 GitHub 链接。本页只读本地材料，不调用模型。'),
    node('code','score.json · SHA-256 · '+p.scoreSha256,'study-hash'));
  $('study-method').replaceChildren(steps,outcomes,stats,ablation,receipts);
}

function markedSource(code, errors) {
  const lines = code.split('\n');
  const marked = new Set(errors.map(e=>e.line));
  const pre = node('pre','','study-source study-numbered');
  pre.tabIndex = 0;
  pre.setAttribute('aria-label','只读源码，带行号。编译错误行以底色标出。');
  for (const [i,line] of lines.entries()) {
    if (i) pre.append('\n');
    if (!line && i === lines.length-1) break;
    const item = node('span',line,marked.has(i+1)?'has-error':'');
    item.dataset.line = String(i+1);
    pre.append(item);
  }
  return pre;
}

function submissionCard(t,key) {
  const a=t.arms[key];
  const pane=node('section','','study-answer');
  pane.dataset.arm=key;
  const heading=node('h3');
  heading.append(node('span',key+' · '+names[key]),node('b',verdict(a),a.passed?'study-pass':'study-fail'));
  const steps=!a.compiled?'编译未通过，未运行测试。':
    '编译通过　/　首批 8 对'+(a.firstBatch?'通过':'未通过')+'　/　全部 100 对'+(a.passed?'通过':'未通过');
  const code=markedSource(a.code,a.errors);
  pane.append(heading,node('p',steps,'study-stage'),code);
  const error=e=>node('p','第 '+e.line+' 行 · '+e.message+(e.hint?' · '+e.hint:''),'study-error');
  if(a.errors.length) pane.append(error(a.errors[0]));
  if(a.errors.length>1) {
    const more=node('details');
    more.append(node('summary','其余 '+(a.errors.length-1)+' 条编译诊断'),...a.errors.slice(1).map(error));
    pane.append(more);
  }
  pane.append(note('输入 '+a.promptTokens.toLocaleString('en-US')+' tokens，输出 '+a.completionTokens.toLocaleString('en-US')+' tokens。'));
  return pane;
}

function pairedPanel(t,i,view) {
  const header=node('div','','study-pair-header');
  const heading=node('div');
  heading.append(label('同题对照　/　第 '+String(i+1).padStart(2,'0')+' 题　/　'+t.id),
    title(t.owner+' · '+t.target.section));
  const choice=node('label','查看答案');
  const mode=node('select');
  mode.id='study-pair';
  for(const [group,entries] of [
    ['两组对照',[['AC','A 和 C · 主要比较'],['AB','A 和 B · 普通检索'],['BC','B 和 C · 检索方法'],['CD','C 和 D · 相同提示']]],
    ['单独查看',arms.map(k=>[k,k+' · '+names[k]])]
  ]) {
    const items=node('optgroup');items.label=group;
    for(const [value,name] of entries) items.append(new Option(name,value));
    mode.append(items);
  }
  choice.append(mode);
  mode.value=view;
  header.append(heading,choice);
  const overview=node('div','','study-arm-strip');
  for(const key of arms){
    const a=t.arms[key];
    overview.append(node('span',key+'　'+verdict(a),a.passed?'study-pass':'study-fail'));
  }
  const cards=node('div','','study-comparison');
  const show=()=>{
    const keys=Array.from(mode.value);
    cards.replaceChildren(...keys.map(key=>submissionCard(t,key)));
    cards.classList.toggle('is-pair',keys.length===2);
  };
  mode.onchange=show;
  show();
  const section=box(header,overview,cards,note('以上是锁定的模型原答，红色标出编译器报错行。这里只展示历史记录，不运行代码。'));
  section.classList.add('study-paired-panel');
  return section;
}

function renderTask(t,i,view) {
  const d=t.diagnostics.find(v=>v.severity==='error');
  const original=node('details');
  original.append(node('summary','展开原程序，查看第 '+d.line+' 行'),markedSource(t.source,t.diagnostics.filter(e=>e.severity==='error')));
  const intro=box(label('题目与原始报错'),node('p',t.requirement),
    node('p','第 '+d.line+' 行 · '+d.message+(d.hint?' · '+d.hint:''),'study-error'),original);
  const goal=box(label('文档变化'),title(formats[t.change]),
    node('p','预先标注的目标条目为 '+t.target.declaration+'。普通检索排在'+rankWord(t.rank.B)+'，签名检索排在'+rankWord(t.rank.C)+'。'));
  const decks=node('div','','study-doc-grid');
  for(const arm of ['B','C']){
    const column=node('section');
    column.append(node('b',arm+' · '+names[arm]));
    for(const [j,doc] of t.documents[arm].entries()){
      const row=node('div','','study-doc'+(t.target.id===doc.id?' is-target':''));
      const anchor=link(doc.url,(j+1)+'  '+doc.title+' · '+doc.section);
      row.append(anchor);
      if(doc.id===t.target.id)row.append(node('span','目标','study-badge'));
      column.append(row);
    }
    decks.append(column);
  }
  goal.append(decks,note('A 没有文档。D 与 C 使用相同的三条文档和相同顺序。高亮只表示命中标注目标。'));
  $('study-detail').replaceChildren(intro,pairedPanel(t,i,view),goal);
}
function rankWord(rank){ return rank?'第 '+rank+' 位':'前三之外'; }
const filters=[
  ['all','全部题目',()=>true],['primary','C 和 A 胜负不同',t=>t.arms.C.passed!==t.arms.A.passed],
  ['better','仅 C 通过（对 A）',t=>t.arms.C.passed&&!t.arms.A.passed],
  ['worse','仅 A 通过（对 C）',t=>t.arms.A.passed&&!t.arms.C.passed],
  ['bc','C 和 B 胜负不同',t=>t.arms.C.passed!==t.arms.B.passed],
  ['same','B 和 C 提示相同',t=>t.change==='same'],
  ['repeat','C 与重复组判定不同',t=>t.arms.C.passed!==t.arms.D.passed],
  ['hit','新命中但 C 未通过',t=>!t.rank.B && t.rank.C>0 && !t.arms.C.passed],
  ['fail','至少一组输出未通过',t=>arms.some(a=>t.arms[a].compiled && !t.arms[a].passed)]
];
export function studyCSV(rows) {
  const csvRow=cells=>cells.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',');
  const content=[csvRow(['序号','题目','类型块','目标条目','B位置','C位置','B和C提示',
    ...arms.flatMap(k=>[k+'编译通过',k+'首批8对',k+'全域100对',k+'状态',k+'输入tokens',k+'输出tokens'])])];
  for(const [i,t] of rows.entries()){
    // Only controlled identifiers and categorical/numeric values are exported.
    if(![t.id,t.family,t.target.id].every(v=>/^[A-Za-z][\w-]*$/.test(v)))throw Error('无效的题号或条目');
    content.push(csvRow([i+1,t.id,t.family,t.target.id,rankText(t.rank.B),rankText(t.rank.C),formats[t.change],
      ...arms.flatMap(k=>{
        const a=t.arms[k];return [+a.compiled,a.compiled?+a.firstBatch:'未执行',+a.passed,verdict(a),a.promptTokens,a.completionTokens];
      })]));
  }
  return '\uFEFF'+content.join('\r\n')+'\r\n';
}

// Supplement stays separate from A–D. E/F are new requests on the same tasks.
function singleLine({supplement:s,rows}){
  const {contrast:v,conditions:c,family,receipts}=s;
  const brief=box(label('补充实验  /  同一批 48 题'),title('只给一行声明，还有帮助吗？'),
    node('p','取普通检索或签名检索排在第一的条目，只留类型名和一行声明。模型、题目和评分方式不变。每组重新请求 48 次。'),
    bar('E  普通首条',c.E.passed,v.n,'b'),bar('F  签名首条',c.F.passed,v.n,'c'),
    note('E 输入 '+c.E.promptTokens.toLocaleString('en-US')+' tokens，F 输入 '+c.F.promptTokens.toLocaleString('en-US')+' tokens，两组相差 '+Math.abs(c.F.promptTokens-c.E.promptTokens)+'。'));
  const compare=box(label('探索性比较  /  F 对 E'),title('净多通过 '+(v.wins-v.losses)+' 题，未达显著性阈值'),
    node('p','仅 F 通过 '+v.wins+' 题，仅 E 通过 '+v.losses+' 题。双侧精确检验 p '+probability(v.exactP)+'，按类型块翻转 p '+probability(family.exactSignFlipP)+'。'),
    node('p',s.identical.n+' 题提示相同，判定均一致。其余 '+s.different.n+' 题提示不同，E 通过 '+s.different.control+' 题，F 通过 '+s.different.exposed+' 题。'),
    note('看过主实验后提出的问题。结果有方向性，证据不足以认定单行提示有效或能替代完整片段。'));
  const main=node('div','','study-summary-grid');
  main.append(brief,compare);
  const selector=node('select'),filter=node('select'),result=node('div');
  selector.id='study-line-item';filter.id='study-line-filter';
  filter.add(new Option('所有分歧题 · '+(v.wins+v.losses),'unequal'));
  filter.add(new Option('仅 E 通过 · '+v.losses,'loss'));
  filter.add(new Option('提示相同 · '+s.identical.n,'same'));
  filter.add(new Option('全部题目 · '+rows.length,'all'));
  const lower=box(label('逐题核对  /  只读'),title('两种检索各给了哪一行？'));
  const picker=node('div','','study-picker');
  const p=node('label','筛选题目'),q=node('label','选择题目');p.append(filter);q.append(selector);
  const move=d=>{const idx=selector.selectedIndex+d;if(idx>=0&&idx<selector.options.length){selector.selectedIndex=idx;render();}};
  const prev=act('←',()=>move(-1)),next=act('→',()=>move(1));
  prev.setAttribute('aria-label','上一道单行题');next.setAttribute('aria-label','下一道单行题');
  picker.append(p,q,prev,next);
  const render=()=>{
    prev.disabled=selector.selectedIndex<=0;next.disabled=selector.selectedIndex===selector.options.length-1;
    const t=rows.find(r=>r.id===selector.value);
    if(!t){result.replaceChildren(note('本条件没有题目。'));return;}
    const grid=node('div','','study-doc-grid');
    for(const key of ['E','F']){
      const arm=t.line.arms[key],d=t.line.declarations[key],col=node('section','','study-single-doc');
      col.append(node('b',key+' · '+(key==='E'?'普通检索':'签名检索')+'   /   '+verdict(arm),arm.passed?'study-pass':'study-fail'),
        node('pre',d.title+'\n'+d.text,'study-source study-decl'));
      const details=node('details');
      details.append(node('summary','查看本组代码和编译结果'));
      for(const err of arm.errors)details.append(node('p','第 '+err.line+' 行 · '+err.message,'study-error'));
      details.append(node('pre',arm.code.trim(),'study-source'),note('输入 '+arm.promptTokens+' tokens，输出 '+arm.completionTokens+' tokens。'));
      col.append(details);grid.append(col);
    }
    const orig=node('details');orig.append(node('summary','查看错误原程序'),node('pre',t.source.trim(),'study-source'));
    result.replaceChildren(node('p',t.requirement),orig,grid);
  };
  const select=()=>{
    selector.replaceChildren();
    for(const [i,t] of rows.entries()){
      const {E,F}=t.line.arms;
      const keep={all:true,same:t.line.identical,loss:E.passed&&!F.passed,unequal:E.passed!==F.passed};
      if(keep[filter.value])selector.add(new Option((i+1)+' · '+t.id+' · '+t.owner,t.id));
    }
    render();
  };
  filter.onchange=select;selector.onchange=render;select();
  result.setAttribute('aria-live','polite');
  lower.append(picker,result);
  const base='https://github.com/Frank72316/cangjie-code-doctor/';
  const links=box(label('复核凭据'),title('96 份单独锁定的响应'),
    link(base+'tree/'+receipts.freezeCommit+'/docs/experiments/2026-12-13-signature-line','单行实验方案与输入'),
    link(base+'tree/'+receipts.scoreCommit+'/docs/experiments/2026-12-13-signature-line','候选锁'),
    link(base+'actions/runs/'+receipts.scoreRun,'隔离评分'),
    note('外部链接前往 GitHub。两轮共用同一批题，不能将它们相加扩大样本量。'),
    node('code','score.json · SHA-256 · '+receipts.scoreSha256,'study-hash'));
  $('study-line').replaceChildren(main,lower,links);
}

export function lineCSV(rows) {
  const keys=['E','F'];
  const csv=cells=>cells.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',');
  const lines=[csv(['序号','题目','类型块','提示相同',...keys.flatMap(a=>
    [a+'类型',a+'声明',a+'编译通过',a+'首批8对',a+'全域100对',a+'状态',a+'输入tokens',a+'输出tokens'])])];
  for(const [i,t] of rows.entries()){
    if(![t.id,t.family].every(v=>/^[A-Za-z][\w-]*$/.test(v)))throw Error('无效的题号或类型');
    lines.push(csv([i+1,t.id,t.family,+t.line.identical,...keys.flatMap(k=>{
      const a=t.line.arms[k],d=t.line.declarations[k];
      if(!/^\w+$/.test(d.title)||!/^public [^\r\n]+$/.test(d.text))throw Error('声明格式有误');
      return [d.title,d.text,+a.compiled,a.compiled?+a.firstBatch:'未执行',+a.passed,verdict(a),a.promptTokens,a.completionTokens];
    })]));
  }
  return '\uFEFF'+lines.join('\r\n')+'\r\n';
}

const transferArms=['B','C','G'];
const externalLabels={B:'B 普通检索',C:'C 签名检索',G:'G 补充字段类型'};
const opNames={swap:'互换两个参数',cap:'上界从 9 改为 8',literal:'整数常量加一'};

function externalData({stats:s,rows,excluded,evidence}){
  const n=rows.length;
  const intro=box(label('外部程序  /  文档定位'),title('换成别人写的类程序，还能找到方法吗？'),
    node('p','从 CangjieBench 的 84 份类程序中排除以前用过的 10 份，'+excluded.noSite+' 份没有符合规则的调用，'+
      excluded.noTarget+' 份在快照中没有对应方法。剩下 '+n+' 份，每份只删去一处调用的参数。'),
    node('p','下图统计前三条里有多少份能找到对应方法。每一格代表一份程序。'),
    ...transferArms.map((a,i)=>bar(externalLabels[a],s.total[a].top3,n,['b','c','d'][i])),
    note('以接收类型和方法名共同命中为准，不要求选中精确重载。本次没有让模型作答，不计入 48 题修复率。'));
  const context=box(label('如何解读'),title(n+' 份程序只涉及 '+s.familyCount+' 种方法'),
    node('p','签名检索比普通检索多命中 '+(s.primary.wins-s.primary.losses)+' 份，其中 '+(s.byFamily['ArrayList.add'].C.top3-s.byFamily['ArrayList.add'].B.top3)+' 份集中在 ArrayList.add。'),
    node('p','按接口一起翻转胜负，双侧 p '+probability(s.familySignFlipP)+'。提升集中在少数接口，尚不能推断其他接口也有相同效果。'),
    node('p','原算法不确定类型时会保留普通检索结果。补充规则会再找类中明确声明的字段类型，本轮多命中 '+s.extension.wins+' 份。'),
    link('https://github.com/cjhCoder7/CangjieBench/tree/'+evidence.revision,'上游程序与许可'),
    link('https://github.com/Frank72316/cangjie-code-doctor/tree/'+evidence.commit+'/docs/experiments/2026-12-13-class-transfer','冻结规则与选点'));
  const top=node('div','','study-summary-grid');
  top.append(intro,context);
  const field=node('label','查看外部程序'),pick=node('select');
  pick.id='transfer-case';field.append(pick);
  for(const r of rows)pick.add(new Option('ID '+r.id+' · '+r.family,r.id));
  const sample=rows.find(r=>!r.rank.C && r.rank.G);
  if(sample)pick.value=sample.id;
  const area=node('div','','transfer-sample'), detail=node('div','','transfer-record');
  detail.setAttribute('aria-live','polite');
  const show=()=>{
    const r=rows[pick.selectedIndex];
    const meaning=r.field?'查到了字段的显式类型。':r.localized?'原签名规则已定位到调用。':'未能可靠识别类型，保留普通检索排序。';
    const title=node('p','第 '+r.line+' 行的判分目标是 '+r.family+'。'+meaning);
    const summary=table(['方法','第一条所在类型','目标所在位置'],transferArms.map(k=>[externalLabels[k],r.docs[k][0].title,rankText(r.rank[k])]));
    const more=node('details');
    more.append(node('summary','展开三种检索各自返回的原始声明'));
    for(const k of transferArms){
      more.append(node('h3',externalLabels[k]));
      for(const [i,d] of r.docs[k].entries()){
        more.append(node('code',(i+1)+'. '+(d.hit?'命中 · ':'')+d.title+'   '+d.signature,d.hit?'transfer-hit':''));
      }
    }
    detail.replaceChildren(title,summary,more);
  };
  pick.onchange=show;show();area.append(field,detail);
  const per=box(label('逐份复核'),title('接收类型和方法名必须一起对上'),area,
    note('用单独的编译器报错确认变量类型。该报错只负责判分，检索使用删去实参后的程序与诊断。'));
  const method=box(label('按接口统计'),title('哪些方法贡献了差异？'),
    table(['接收类型与方法','程序数','B 前三','C 前三','G 前三'],Object.entries(s.byFamily).map(([k,g])=>
      [k,g.B.n,...transferArms.map(a=>g[a].top3)])),
    note('共 '+evidence.compileCount+' 次编译，依次检查原版、类型探测版和缺参版。未运行外部程序。此处是改编的定位任务，与原榜单的代码生成分数分开。'));
  $('study-transfer').replaceChildren(top,per,method);
}
function safeRows(data){
  return '\uFEFF'+data.map(row=>row.map(cell=>{
    const text=String(cell);
    if(/^[\s]*[=+@-]|[\r\n\t]/.test(text))throw Error('导出字段不符合格式');
    return '"'+text.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n')+'\r\n';
}
export function transferCSV(t) {
  return safeRows([['上游ID','源码行','目标类型与方法','B名次','C名次','G名次','C定位到调用','G使用字段'],
    ...t.rows.map(r=>[r.id,r.line,r.family,...transferArms.map(a=>r.rank[a]||'未进前三'),+r.localized,+!!r.field])]);
}
export function strengthCSV(s){
  const names=Object.keys(opNames);
  return safeRows([['单处修改','变体数',...s.stages.map(b=>b.pairs+'对累计检出'),'新增检出','未区分'],
    ...names.map(k=>[opNames[k],s.metrics[k].compiled.n,...s.stages.map(t=>t.counts[k]),s.metrics[k].compiled.additional,s.metrics[k].compiled.survived]),
    ['合计',s.total.compiled.n,...s.stages.map(t=>t.total),s.total.compiled.additional,s.total.compiled.survived]]);
}
function strengthPage(s) {
  const group=box(label('检出明细'),title('把每一种变化分开看'),
    table(['改动','变体数','首批 8 对','全部 100 对','新增检出','未区分'],
      [...Object.keys(opNames),'all'].map(k=>{
        const v=k==='all'?s.total.compiled:s.metrics[k].compiled;
        return [opNames[k]??'合计',v.n,v.first,v.full,v.additional,v.survived];
      })),
    node('p','新增检出来自 '+s.total.additionalTasks+' 道题。例如 rotor-bands 的上界改错后，四批中分别有 0、5、1、4 对输出错误。只跑首批会漏掉这处问题。'),
    note('在 100 对输入上没有差异，只能说明这些输入未区分两个程序。最终没有再多查出新变体，也不能用来推断其他任务只需 68 对。'),
    link('https://github.com/Frank72316/cangjie-code-doctor/actions/runs/'+s.evidence.runId,'查看隔离评分'));
  $('study-strength').replaceChildren(testStrength(s),group);
}

function bind(data,download){
  const {rows}=data;
  const tabs=['overview','cases','line','strength','transfer','method'];
  const csv=$('study-export');
  const go=view=>{
    const files={
      line:['单行对照','Doctor-48-declarations.csv',()=>lineCSV(rows)],
      strength:['检错汇总','Doctor-test-strength.csv',()=>strengthCSV(data.strength)],
      transfer:['外部检索','Doctor-class-retrieval.csv',()=>transferCSV(data.transfer)]
    };
    const [name,file,content]=files[view]??['主实验','Doctor-48-paired-results.csv',()=>studyCSV(rows)];
    csv.textContent='下载'+name+' CSV ↓';
    csv.onclick=()=>download(file,content(),'text/csv;charset=utf-8');
    for(const k of tabs){
      $('study-'+k+'-tab').setAttribute('aria-pressed',String(k===view));
      $('study-'+k).hidden=k!==view;
    }
  };
  for(const k of tabs)$('study-'+k+'-tab').onclick=()=>go(k);
  const filter=$('study-filter'),pick=$('study-item'),prev=$('study-prev'),next=$('study-next');
  const groups=new Map();
  filter.replaceChildren();
  for(const [k,name,keep] of filters){
    const subset=rows.filter(keep);groups.set(k,subset);
    const option=new Option(name+' · '+subset.length,k);option.disabled=!subset.length;filter.add(option);
  }
  function display(resetPair=false) {
    const t=rows.find(r=>r.id===pick.value);
    if(!t)return;
    renderTask(t,rows.indexOf(t),resetPair===true?'AC':$('study-pair')?.value??'AC');
    prev.disabled=pick.selectedIndex<=0;
    next.disabled=pick.selectedIndex>=pick.options.length-1;
  }
  function select(k,id){
    filter.value=groups.get(k)?.length?k:'all';
    const sub=groups.get(filter.value);
    pick.replaceChildren();
    for(const t of sub)pick.add(new Option(String(rows.indexOf(t)+1).padStart(2,'0')+' · '+t.owner+' · '+t.target.section,t.id));
    if(id && sub.some(t=>t.id===id))pick.value=id;
    display(Boolean(id) || k==='primary');
  }
  filter.onchange=()=>select(filter.value);pick.onchange=()=>display();
  prev.onclick=()=>{if(pick.selectedIndex>0){pick.selectedIndex--;display();}};
  next.onclick=()=>{if(pick.selectedIndex<pick.options.length-1){pick.selectedIndex++;display();}};
  overview(data,(k,id)=>{
    select(k,id);go('cases');$('study-cases-tab').scrollIntoView({block:'center'});
  });
  methods(data);
  singleLine(data);
  strengthPage(data.strength);
  externalData(data.transfer);
  select('all');
  go('overview');
  csv.hidden=false;
  $('study-status').hidden=true;
  $('study-body').hidden=false;
}
export function initResearch({download}) {
  if(!$('research'))return;
  let loaded=false;
  async function load(){
    if(loaded)return;
    loaded=true;
    const status=$('study-status');
    status.replaceChildren('正在校验实验记录…');
    try{
      const health=await (await fetch('/api/health')).json();
      if(!health.token)throw Error('请通过正式工作台打开实验复核。');
      const res=await fetch('/api/research',{headers:{'X-Doctor-Token':health.token}});
      if(!res.ok)throw Error('实验凭据未通过校验，暂不展示成绩。');
      bind(await res.json(),download);
    }catch{
      loaded=false;
      status.replaceChildren('暂时无法核验实验记录。请检查正式服务和材料是否完整。 ',act('重新读取',load));
    }
  }
  document.addEventListener('doctor-page',e=>{if(e.detail==='/research')load();});
  if(document.body.dataset.page==='research')load();
}
