// Reuse the exact validators used by the single-file editor. A hint describes
// a possible next step only. It never changes the editor or schedules a build.
import {argumentPrompt} from './cjdiag-argument.mjs';
import {optionsForEditor} from './cjdiag-choices.mjs';
import {editPreview,sourceSpan} from './cjdiag-edits.mjs';

const safe=value=>typeof value==='string' && value.length>0 && value.length<=360 &&
  value.isWellFormed() && !/[\x00-\x1F\x7F-\x9F\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/u.test(value);
const hint=(kind,body)=>safe(body)?{kind,body}:null;

// Only call after matching source hash, compiler ID and every diagnostic.
// Refuse malformed suggestions instead of falling back to free-form patch text.
export function explainFirst(text,report,at){
  const issue=report?.issues?.[at];
  if(report?.parseState!=='complete' || report.status!=='compile_failed' || issue?.severity!=='error' ||
     issue.matched!==true || !sourceSpan(text,issue.range,issue.line))return null;
  if(issue.argument){
    const q=argumentPrompt(text,text,report);
    return q?hint('argument','对照第 '+q.declarationLine+' 行声明。'+q.question):null;
  }
  if(issue.choices){
    const options=optionsForEditor(text,report);
    if(!options.length)return null;
    const kind=options[0].kind;
    if(kind.startsWith('index_'))return hint('index','下标从 0 开始。先确定要取第几项，可用下标为 0 到 '+(options.length-1)+'。');
    if(kind.startsWith('if_'))return hint('condition','按题意选择条件。'+options.map(o=>o.title+' 用 '+o.after).join('，')+'。');
    if(kind.startsWith('print_'))return hint('output',options.map(o=>o.title+' 用 '+o.after).join('，')+'。若要读取变量，请先核对声明。');
    return null;
  }
  if(issue.suggestion){
    const edit=editPreview(text,issue);
    if(!edit)return null;
    const location=edit.line===issue.line?'':'第 '+edit.line+' 行，';
    if(issue.suggestion.kind==='input_symbol' && edit.after===' ')return hint('edit',location+'把全角空格改为普通空格。');
    if(!edit.before)return hint('edit',location+'核对位置后补上 '+edit.after.trim()+'。');
    return hint('edit',location+'核对改法  '+edit.before+' → '+edit.after+'　修改后再编译。');
  }
  if(!safe(issue.action))return null;
  const clue=issue.clues?.[0];
  const related=clue && clue.line!==issue.line && sourceSpan(text,clue.range,clue.line);
  const checked=related && text.slice(related.start,related.end)===clue.name;
  return hint('inspect',(checked?'对照第 '+clue.line+' 行。':'')+issue.action);
}

// Only fixed labels and positional indexes go into the printable report.
// No identifier, choice, source-derived fragment or compiler response is copied.
const categories=[
  ['argument','核对参数','先核对声明及已传的参数，再按题意补值。'],
  ['output','确认输出','区分输出数字、文字和读取变量。'],
  ['index','检查下标','下标从 0 起算，最大下标比元素个数少 1。'],
  ['condition','确认条件','用负数、零、正数分别检查分支是否符合题意。'],
  ['edit','核对改法','打开诊断看修改前后差异，确认后复编。'],
  ['inspect','对照诊断','先看报错行及相关声明，再核对编译器原文。']
];
export function groupSteps(rows){
  const groups=new Map(categories.map(([kind,title,action])=>[kind,{title,action,first:[],current:[]}]));
  const add=(state,key,index)=>{
    if(state?.status!=='compile_failed')return;
    const group=groups.get(state.hint?.kind)??groups.get('inspect');
    group[key].push(String(index+1).padStart(2,'0'));
  };
  rows.forEach((row,i)=>{
    add(row.first??row,'first',i);
    add(row,'current',i);
  });
  return Array.from(groups.values()).filter(g=>g.first.length || g.current.length);
}
