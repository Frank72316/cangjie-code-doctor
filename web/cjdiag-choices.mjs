// Only the pinned bridge can offer these mutually exclusive actions. Recheck
// every replacement, range and literal here; never manufacture an option.
import {sourceSpan} from './cjdiag-edits.mjs';
import {validateSource} from './report.mjs';

const numbers=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven',
  'twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'];
const chinese=Array.from('零一二三四五六七八九十');
const identifier=/^[\p{L}_][\p{L}\p{N}_]*$/u;
const short=s=>typeof s==='string' && s.length>0 && s.length<=150 && !/[\u0000-\u001F\u007F\u202a-\u202e\u2066-\u2069]/.test(s);
const comparisons=[
  ['if_positive',' > 0','只在正数时进入','例如 -1 和 0 都不进入，1 进入。'],
  ['if_nonzero',' != 0','只在非零时进入','例如 -1 和 1 都进入，0 不进入。'],
  ['if_zero',' == 0','只在零时进入','例如 -1 和 1 都不进入，0 进入。'],
  ['if_negative',' < 0','只在负数时进入','例如 -1 进入，0 和 1 不进入。']
];

function expected(text,issue,origin,edit) {
  const {before,start,end}=edit;
  const left=text.slice(origin.first,start),right=text.slice(end,origin.last);
  if(issue.code==='chir_idx_out_of_bounds'){
    const raw=text.slice(origin.start,origin.end);
    const access=/^([\p{L}_][\p{L}\p{N}_]*)\s*\[\s*(-?[0-9]{1,18})\s*\]$/u.exec(raw);
    if(!access || access[2]!==before || start!==origin.start+raw.indexOf(before,access[1].length) ||
       issue.range.fromHint!==true)return [];
    // A concrete let binding, in addition to the compiler and library checks.
    // Whitespace and digit-only literal elements cannot include user expressions.
    const declarations=[...text.slice(0,origin.start).matchAll(
      /(?<![\p{L}\p{N}_])let\s+([\p{L}_][\p{L}\p{N}_]*)\s*=\s*\[([0-9,\s]+)\]/gu)]
      .filter(m=>m[1]===access[1]);
    if(!declarations.length)return [];
    const values=declarations.at(-1)[2].trim().replace(/,$/,'').split(',');
    if(!values.length || values.length>6 || !values.every(x=>/^\d{1,18}$/.test(x.trim())) ||
       (Number(before)>=0 && Number(before)<values.length))return [];
    return values.map((_,i)=>['index_'+i,String(i),access[1]+'['+i+']','取第 '+(i+1)+' 项']);
  }
  if(!identifier.test(before) || origin.start!==start || origin.end>end)return [];
  if(issue.code==='sema_mismatched_types'){
    if(!/(?<![\p{L}\p{N}_.])if\s*\(\s*$/u.test(left) || !/^\s*\)/.test(right))return [];
    return comparisons.map(([kind,op,title,reason])=>[kind,before+op,'if ('+before+op+')',title,reason]);
  }
  if(issue.code!=='sema_undeclared_identifier' || before!==issue.identifier)return [];
  const print=/(?<![\p{L}\p{N}_.])(println|print)\s*\(\s*$/u.exec(left);
  if(!print || !/^\s*\)/.test(right))return [];
  const values=[];
  const n=Math.max(numbers.indexOf(before),chinese.indexOf(before));
  if(n>=0)values.push(['print_number',String(n),'输出数字 '+n]);
  else if(['True','False','TRUE','FALSE'].includes(before))values.push(['print_bool',before.toLowerCase(),'输出布尔值 '+before.toLowerCase()]);
  values.push(['print_text','"'+before+'"','输出文字 '+before]);
  return values.map(([kind,after,title])=>[kind,after,print[1]+'('+after+')',title]);
}

export function optionsForEditor(text,report){
  const plan=report?.repairPlan;
  if(report?.schemaVersion!==1 || report.status!=='compile_failed' || report.parseState!=='complete' ||
     report.exitCode!==1 || report.diagnosticCount!==1 || !Array.isArray(report.issues) || report.issues.length!==1 ||
     plan?.state!=='none' || plan.covered!==0 || plan.count!==0)return [];
  const [issue]=report.issues;
  if(!issue || issue.suggestion!==null || issue.severity!=='error' || !issue.matched ||
     !Array.isArray(issue.choices) || !issue.choices.length || issue.choices.length>6 ||
     !Array.isArray(issue.clues) || issue.clues.length)return [];
  const origin=sourceSpan(text,issue.range,issue.line);
  if(!origin)return [];
  const options=[];
  let desired;
  for(const [i,offer] of issue.choices.entries()){
    const bounds=sourceSpan(text,offer?.range,issue.line);
    if(!bounds || ![offer.kind,offer.before,offer.after,offer.title,offer.reason].every(short))return [];
    const {start,end}=bounds;
    const {before,after,kind,title,reason}=offer;
    if(text.slice(start,end)!==before || before===after ||
       (i && (start!==options[0].start || end!==options[0].end)))return [];
    if(!i)desired=expected(text,issue,origin,{before,start,end});
    // The label the user clicks must describe the exact edit, including its sign.
    if(desired.length!==issue.choices.length || desired[i][0]!==kind || desired[i][1]!==after ||
       desired[i][3]!==title || (desired[i][4] && desired[i][4]!==reason))return [];
    const changed=text.slice(0,start)+after+text.slice(end);
    try{validateSource('input.cj',changed);}catch{return [];}
    options.push(Object.freeze({kind,start,end,before,after,line:issue.line,title,reason,example:desired[i][2]}));
  }
  return Object.freeze(options);
}

export function choiceTitle(options){
  const kind=options[0]?.kind;
  if(kind?.startsWith('index_'))return '想取数组的第几项？';
  if(kind?.startsWith('if_'))return '什么情况下进入 if 分支？';
  return '想输出什么？';
}
