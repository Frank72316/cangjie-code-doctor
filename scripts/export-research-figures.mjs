// Standalone, scalable figures. All plotted values come from checked receipts.
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadResearch} from './signature-line-results.mjs';

const dark='#112f42', slate='#465e70',green='#096952',blue='#30639a',orange='#ad4623',
      purple='#655394',pale='#e3eaf0', cool='#edf5f2',soft='#f2f5f8',white='#ffffff';
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const t=(x,y,value,size=29,color=dark,weight=400,anchor='start')=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+color+'" font-weight="'+weight+'" text-anchor="'+anchor+'">'+escape(value)+'</text>';
const rect=(x,y,w,h,f)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" fill="'+f+'"/>';
const rule=(x1,y1,x2,y2,stroke=pale,width=2)=>'<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+stroke+'" stroke-width="'+width+'"/>';
const fixed=(v,p=2)=>v.toFixed(p);
const pc=(v,n)=>fixed(100*v/n)+'%';
const width=1600;
function page(id,heading,sub,panel,note,source='主实验'){
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900" role="img">'+
    '<title>'+escape(heading)+'</title><desc>'+escape(sub+'。'+note)+'</desc>'+
    '<g font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif">'+rect(0,0,width,900,white)+
    t(68,59,'仓颉 Doctor    /    '+source,25,blue,700)+t(1532,59,'研究图 '+id,25,slate,500,'end')+
    t(68,134,heading,52,dark,700)+t(70,193,sub,30,slate)+
    panel+rule(68,796,1532,796)+t(68,852,note,26,slate)+'</g></svg>\n';
}
function bar(x,y,len,v,n,color,height=40){
  return rect(x,y,len,height,pale)+rect(x,y,len*v/n,height,color);
}
export function resultFigures({summary:s,rows,supplement:l,strength,transfer},paperOnly=false){
  const files={};
  const c=s.conditions,n=s.primary.n,q=s.primary,r=s.ranking;
  let panel='';
  const stages=[
    ['固定题目','12 类各 4 题','每题 1 个编译错误','每题 1 个目标条目'],
    ['先验收参考解','原故障逐题复现','Python 计算预期值','仓颉参考解逐一核验'],
    ['每组独立作答','固定模型和参数','只改变文档条件','四种顺序轮换'],
    ['最后隔离评分','先独立编译','再核对 100 对输入','每题只记通过或失败']
  ];
  stages.forEach(([name,...lines],i)=>{
    const x=68+i*376;
    panel+=rule(x,261,x+334,261,i===2?green:blue,5)+t(x,324,'0'+(i+1),32,i===2?green:blue,700)+
      t(x,382,name,37,dark,700);
    lines.forEach((val,j)=>{panel+=t(x,444+j*53,val,29,slate);});
  });
  panel+=rect(68,618,1464,124,cool)+t(100,670,'每题四次请求',31,green,700)+
    t(100,717,'A   无文档',30,dark,600)+t(370,717,'B   普通检索前三条',30,dark,600)+
    t(800,717,'C   签名检索前三条',30,dark,600)+t(1223,717,'D   原样重复 C',30,dark,600);
  files['01_配对设计']=page('01','同一道错误，改变模型拿到的文档',
    n+' 道自建题共 '+s.receipts.attempts+' 次请求。预先指定 C 对 A 的一次修复通过率差为主要比较。',panel,
    '仓颉 1.0.5，DeepSeek Flash，温度 0。D 单独报告。每题必须通过编译，且 100 对输入全部符合预期。','实验设计');
  panel=t(68,273,'各组一次修复通过数',32,dark,700)+t(1034,273,'C 与 A 逐题配对',32,dark,700);
  const groups=[['A  无文档',c.A,slate],['B  普通检索',c.B,blue],['C  签名检索',c.C,green],['D  重复 C',c.D,purple]];
  groups.forEach(([name,row,color],i)=>{
    const y=334+i*95;
    panel+=t(70,y+30,name,30,color,600)+bar(286,y,492,row.passed,n,color)+
      t(965,y+30,row.passed+' / '+n,34,color,700,'end');
  });
  const cells=[['两组都通过',q.both,dark],['仅 C 通过',q.wins,green],['仅 A 通过',q.losses,orange],['两组都失败',q.neither,slate]];
  cells.forEach(([name,num,color],i)=>{
    const y=334+i*95;
    panel+=t(1034,y+30,name,30,color)+t(1504,y+31,num+' 题',34,color,700,'end')+rule(1034,y+52,1510,y+52);
  });
  panel+=t(69,744,'签名检索相比无文档',30,slate)+t(391,744,pc(q.control,n)+'   →   '+pc(q.exposed,n),38,green,700)+
    t(1510,744,'双侧精确 p = '+fixed(q.exactP,5),33,green,700,'end');
  files['02_修复结果']=page('02','签名检索净多通过 '+(q.wins-q.losses)+' 题，提升 '+fixed(q.deltaPP)+' 个百分点',
    '普通检索比无文档少通过 1 题。替换检索方式后，差异集中在编译阶段。',panel,
    '分母均为同一批 48 题。158 份编译成功的候选全部通过规定输入，结论限于本题库和模型设置。');
  panel=t(68,274,'预先标注的目标文档',32,dark,700)+t(600,274,'首位命中',30,slate,600)+t(1080,274,'前三命中',30,slate,600);
  [['普通 BM25',r.B,blue],['签名匹配，忽略接收类型',r.noOwner,purple],['签名匹配，约束接收类型',r.C,green]].forEach(([name,v,color],i)=>{
    const y=330+i*103;
    panel+=t(70,y+30,name,30,color,600);
    for(const [offset,score] of [[600,v.first],[1080,v.top3]]){
      panel+=bar(offset,y,310,score,n,color)+t(offset+427,y+30,score+' / '+n,30,color,700,'end');
    }
  });
  panel+=rect(68,643,1464,110,cool)+t(100,691,'26 题新增前三命中，其中 11 题从未通过变为通过，另 15 题两组都过。',32,green,700)+
    t(100,732,'这个分解描述同题关联。仅凭命中次数，无法判断模型是否正确使用了声明。',26,slate);
  files['03_检索机制']=page('03','定位调用对象后，目标文档更常排在前面',
    '用同一份 339 条官方 API 快照。中间一行只移除接收类型约束，重放排序，不调用模型。',panel,
    '标注指参考解涉及的关键条目，其他依据也可能有用。检索消融只考察文档位置。','检索消融');
  const fam=s.family;
  panel=t(70,268,'每个类型块有 4 题',30,dark,700)+t(916,268,'按块检查结论是否稳定',30,dark,700);
  const colors={both:'#dae4eb',onlyC:green,onlyA:orange,neither:'#68707d'};
  const labels={both:'都通过',onlyC:'仅 C',onlyA:'仅 A',neither:'都失败'};
  for(const [i,b] of fam.blocks.entries()){
    const col=Math.floor(i/6),row=i%6,x=68+col*414,y=313+row*61;
    panel+=t(x,y+28,b.family,24,dark,600);
    rows.slice(i*4,i*4+4).forEach((item,j)=>{
      const a=item.arms.A.passed,z=item.arms.C.passed;
      const k=a?(z?'both':'onlyA'):(z?'onlyC':'neither');
      const xx=x+172+j*49;
      panel+=rect(xx,y,43,40,colors[k])+t(xx+21.5,y+28,i*4+j+1,20,k==='both'?dark:white,600,'middle');
    });
  }
  Object.entries(colors).forEach(([key,color],i)=>{
    const x=70+i*195;panel+=rect(x,721,25,25,color)+t(x+38,744,labels[key],26,slate);
  });
  panel+=rule(864,248,864,756,pale,2)+t(917,340,'12 个类型块整体翻转，穷举 4,096 种',27,slate)+
    t(917,398,'p = '+fixed(fam.exactSignFlipP,5),42,green,700)+t(917,497,'逐块删除，剩余 44 题的净差范围',27,slate)+
    t(917,553,fam.leaveOutRangePP.map(a=>'+'+fixed(a)).join(' 至 ')+' 个百分点',38,dark,700)+
    t(917,653,'按块重采样 50,000 次的 95% 区间',27,slate)+
    t(917,713,fam.percentile95PP.map(a=>'+'+fixed(a)).join(' 至 ')+' 个百分点',38,dark,700);
  if(paperOnly)return {'04_类型分块_文内':'<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="550" viewBox="50 225 1500 550"><title>各类型配对结果与分块统计</title><g font-family="Microsoft YaHei, sans-serif">'+rect(50,225,1500,550,white)+panel+'</g></svg>\n'};
  files['04_类型分块']=page('04','逐一删去一个类型块，C 对 A 的净差仍为正',
    '每格对应一道题，数字是冻结顺序。LinkedList 出现了唯一一道仅 A 通过的反例。',panel,
    '类型块由编题方预先确定。分块复核可以检验样本构成的影响，无法解决自建题的外部代表性问题。','稳健性分析');
  const cmp=l.contrast;
  panel=t(70,277,'只保留首条的类型名与声明',32,dark,700)+t(906,277,'把 48 题按实际提示分开看',32,dark,700);
  for(const [i,[lab,v,color]] of [['E  普通首条',l.conditions.E,blue],['F  签名首条',l.conditions.F,green]].entries()){
    const y=341+i*97;panel+=t(70,y+30,lab,30,color,600)+bar(284,y,390,v.passed,n,color)+
      t(819,y+31,v.passed+' / '+n,33,color,700,'end');
  }
  panel+=t(906,365,'首条相同的 16 题',30,dark,700)+t(1524,365,'两组都过 14 题',30,slate,500,'end')+
    t(906,463,'首条不同的 32 题',30,dark,700)+t(1524,463,'E 过 22，F 过 28',30,slate,500,'end')+
    rect(68,540,1464,200,soft)+t(102,609,'仅 F 过 '+cmp.wins+' 题，仅 E 过 '+cmp.losses+' 题',35,dark,700)+
    t(1506,609,'双侧精确 p = '+fixed(cmp.exactP,5),35,orange,700,'end')+
    t(102,683,'两组总输入相差 16 tokens。差异方向与主实验一致，尚不足以确认单行检索的优势。',29,slate);
  files['05_单行声明']=page('05','只给一行声明，净多通过 6 题，未达到显著性阈值',
    '主实验之后的探索性对照。仍用原 48 题，另做 96 次生成，不扩大独立样本量。',panel,
    '该轮只比较 E 和 F。跨轮改变了片段数量、内容和请求时间，不能据此认定单行提示与完整片段等效。','补充实验');
  const z=strength.total.compiled;
  panel=t(68,277,'同一份程序分别改动一处',31,dark,700)+t(1127,277,'首批',27,blue,700,'end')+
    t(1300,277,'新增',27,orange,700,'end')+t(1515,277,'仍未区分',27,slate,700,'end');
  for(const [i,[key,label]] of [['swap','交换两个参数'],['cap','上界 9 改为 8'],['literal','整数常量加一']].entries()){
    const v=strength.metrics[key].compiled,y=336+88*i,x=355,h=39,unit=650/v.n;
    panel+=t(70,y+30,label,30,dark,600)+rect(x,y,650,h,pale)+rect(x,y,unit*v.first,h,blue)+
      rect(x+unit*v.first,y,unit*v.additional,h,orange)+t(1127,y+32,v.first,33,blue,700,'end')+
      t(1300,y+32,'+'+v.additional,33,orange,700,'end')+t(1515,y+32,v.survived,33,slate,700,'end');
  }
  panel+=rect(68,600,1464,155,soft)+t(100,658,'累计检出',30,slate,600)+
    t(100,719,'新增的 '+z.additional+' 个分布在 '+strength.total.additionalTasks+' 道题里，其中 '+strength.metrics.cap.compiled.additional+' 个是边界偏差。最后 32 对输入未新增检出。',30,dark);
  strength.stages.forEach(({pairs,total},i)=>{
    const x=354+i*296;
    panel+=t(x,658,pairs+' 对',28,slate)+t(x+112,659,total+' 个',34,i===0?blue:green,700);
  });
  files['06_检错能力']=page('06','从 8 对输入扩到 100 对，多查出 '+z.additional+' 个变体',
    strength.controls+' 份已通过的程序各做 3 个变体。'+z.n+' 个都能编译并正常退出，首批查出 '+z.first+' 个，全部输入查出 '+z.full+' 个。',panel,
    '人工变体只检验测试的区分能力，不能算作模型的实际错误。还有 '+z.survived+' 个在规定输入上未表现出差异。','检错实验');
  const a=transfer.stats,extN=transfer.rows.length,one=a.byFamily['ArrayList.add'];
  panel=t(68,270,'前三条找对类型和方法名',32,dark,700)+t(935,270,'为什么不能直接推广？',32,dark,700);
  for(const [i,[name,key,color]] of [['B   普通检索','B',blue],['C   签名检索','C',green],['G   增加字段识别','G',purple]].entries()){
    const y=330+i*84,v=a.total[key].top3;
    panel+=t(70,y+32,name,29,color,600)+bar(334,y,365,v,extN,color)+t(851,y+32,v+' / '+extN,34,color,700,'end');
  }
  panel+=rule(898,254,898,562)+t(936,355,extN+' 份程序共用 '+a.familyCount+' 种接口。',31,dark,600)+
    t(936,425,'C 比 B 多命中 '+a.primary.wins+' 份，其中 '+(one.C.top3-one.B.top3)+' 份',30,slate)+
    t(936,474,'都来自 ArrayList.add。',30,slate)+
    t(936,551,'按接口整组翻转，p = '+fixed(a.familySignFlipP,3),32,orange,700)+
    rect(68,610,1464,135,soft)+t(103,663,'工作台的改进',27,slate,700)+
    t(103,717,'原签名规则无法确定接收类型时，再检查类字段的显式声明。G 在 C 的基础上多命中 '+a.extension.wins+' 份。',29,dark);
  files['07_外部程序']=page('07','换成公开类程序，签名检索的优势集中在少数接口',
    '从 CangjieBench 的 84 份类程序中，排除旧题和无合格调用的程序。每份最多一处人为删参。',panel,
    '仅检验文档定位，同名重载均计命中。未调用修复模型，不能把 '+a.total.G.top3+' / '+extN+' 解读成修复率或原榜单成绩。','外部程序检查');
  return files;
}

// These separate figures use form counts only; the seven research plots remain frozen.
export function practiceFigure({forms,items}) {
  const rows=[['navigation','找到下一步'],['documentation','文档帮助修改'],['output','判断输出是否符合题意']];
  const colors=[green,blue,orange,'#d9dfe4'];
  const labels=['4 或 5 分','3 分','1 或 2 分','未体验'];
  let panel=labels.map((label,i)=>rect(74+256*i,247,25,25,colors[i])+t(111+256*i,269,label,25,slate)).join('');
  panel+=t(1518,269,'4 或 5 分 / 有效作答',25,slate,500,'end');
  if(!Number.isInteger(forms)||forms<=0) throw Error('Invalid number of forms');
  for (const [i,[key,label]] of rows.entries()) {
    const {scores1To5:n,notExperienced:na}=items[key];
    if(n.length!==5||![...n,na].every(x=>Number.isInteger(x)&&x>=0)
      ||n.reduce((sum,x)=>sum+x,na)!==forms||na===forms) throw Error('Invalid frequencies for '+key);
    const y=314+i*102, counts=[n[3]+n[4],n[2],n[0]+n[1],na];
    panel+=t(70,y+43,label,30,dark,600);
    let x=425;
    for(const [k,count] of counts.entries()) {
      if(!count)continue;
      const w=865*count/forms;
      panel+=rect(x,y,w-3,62,colors[k])+t(x+w/2,y+43,count,32,k===3?dark:white,700,'middle');
      x+=w;
    }
    panel+=t(1505,y+46,counts[0]+' / '+(forms-na),40,dark,700,'end');
  }
  panel+=rect(68,636,1464,123,cool)+t(100,684,'据此改了什么',28,green,700)+
    t(100,731,'保存后可直接运行。结果页标出缺失的换行，同样打印出 3 时仍提醒核对变量类型。',31,dark);
  return page('08','首轮 '+forms+' 份试用问卷反映了哪些使用困难',
    '同一项类型修正练习，按五分量表作答。色块内是问卷份数，“未体验”单列。',panel,
    '首轮问卷记录使用感受。两轮对照见图 09，模型修复实验另按 48 道题统计。','课程试用反馈');
}

function checkDistribution(row, labels, total) {
  if(!row||Object.keys(row).length!==labels.length||
    labels.some(key=>!Number.isInteger(row[key])||row[key]<0)||
    labels.reduce((sum,key)=>sum+row[key],0)!==total) throw Error('Invalid distribution');
}
export function followupFigure(first,second) {
  // Use the same valid-response rule as the first-round chart. No IDs or pairing.
  for (const round of [first,second]) practiceFigure(round);
  const {forms,experienceChange:change,selfReportedRun:run}=second;
  checkDistribution(change,['明显变差','略有变差','没有明显变化','略有改善','明显改善','记不清'],forms);
  checkDistribution(run,['运行成功','运行失败','未尝试运行','不确定','环境故障'],forms);
  const better=change.略有改善+change.明显改善;
  const rows=[['navigation','找到下一步'],['documentation','文档帮助修改'],['output','判断实际输出']];
  const colors=[green,'#a4bed8','#eceff1'];
  let panel=['4 或 5 分','1 至 3 分','未体验'].map((label,i)=>rect(72+225*i,232,24,24,colors[i])+t(108+225*i,254,label,25,slate)).join('');
  panel+=t(1525,254,'条内为问卷份数，右侧为高分份数 / 有效评分',25,slate,500,'end');
  for(const [j,round] of [first,second].entries()) {
    const x=350+600*j;
    panel+=t(x,318,(j?'第二轮':'第一轮')+'  ·  '+round.forms+' 份',31,dark,700);
    for(const [i,[key,label]] of rows.entries()) {
      const y=347+92*i;
      if(!j) panel+=t(70,y+43,label,33,dark,600);
      const {notExperienced:na,scores1To5:n}=round.items[key];
      const valid=round.forms-na, good=n[3]+n[4];
      let left=x;
      for(const [k,count] of [good,valid-good,na].entries()){
        if(!count) continue;
        const len=390*count/round.forms;
        panel+=rect(left,y,len-3,60,colors[k])+t(left+len/2-1,y+41,count,31,k?dark:white,700,'middle');
        left+=len;
      }
      panel+=t(x+535,y+43,good+' / '+valid,37,dark,700,'end');
    }
  }
  panel+=rect(68,627,1464,138,cool)+
    t(94,681,'自评体验',29,green,700)+t(285,681,'略有改善 '+change.略有改善+' 份，明显改善 '+change.明显改善+' 份，无明显变化 '+change.没有明显变化+' 份，记不清 '+change.记不清+' 份。',31,dark)+
    t(94,735,'自报运行',29,green,700)+t(285,735,'成功 '+run.运行成功+' 份，失败 '+run.运行失败+' 份。未提供现场观察表，无法推算独立完成率。',31,dark);
  const docShare=round=>{
    const {scores1To5:n,notExperienced}=round.items.documentation;
    return (n[3]+n[4])/(round.forms-notExperienced);
  };
  const trend=docShare(second)-docShare(first);
  return page('09','第二轮有 '+better+' 份反馈体验改善，文档帮助高分占比'+(trend<0?'下降':trend>0?'上升':'持平'),
    '同一道类型修正练习，两轮均按五分量表作答。“未体验”单列，不计入评分分母。',panel,
    '两轮问卷无法逐人配对。重复练习可能影响体验，不能将变化单独归因于改版。','两轮试用反馈');
}

export async function exportFigures(directory){
  const files=resultFigures(await loadResearch());
  const forms=JSON.parse(await readFile(new URL('../docs/student-trial/summary.json',import.meta.url),'utf8'));
  files['08_试用反馈']=practiceFigure(forms);
  const second=JSON.parse(await readFile(new URL('../docs/student-trial/round2/summary.json',import.meta.url),'utf8'));
  files['09_两轮试用对照']=followupFigure(forms,second);
  await mkdir(directory,{recursive:true});
  for(const [name,content] of Object.entries(files))await writeFile(join(directory,name+'.svg'),content);
  return Object.keys(files);
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  console.log(await exportFigures(resolve(process.argv[2]??'output/research/figures')));
