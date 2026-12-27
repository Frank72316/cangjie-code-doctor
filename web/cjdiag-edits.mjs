// Positions are relative to the LF textarea, not absolute offsets in an
// unnormalized file. cjc omits an initial BOM from the first line's columns.
import {lineRange,validateSource} from './report.mjs';

const el=(tag,text='',cls='')=>{
  const n=document.createElement(tag);
  n.textContent=text;
  if(cls)n.className=cls;
  return n;
};

export function sourceSpan(text,range,line){
  const {start,end}=range ?? {};
  if(!start || !end || !Number.isSafeInteger(start.line) || start.line!==end.line || start.line!==line-1)return null;
  const bounds=lineRange(text,line);
  if(!bounds)return null;
  const first=bounds.start+(line===1 && text.startsWith('\uFEFF')?1:0);
  const within=n=>Number.isSafeInteger(n) && n>=0 && n<=bounds.end-first;
  if(!within(start.character) || !within(end.character) || end.character<start.character)return null;
  const from=first+start.character,to=first+end.character;
  const split=p=>/[\uD800-\uDBFF]/.test(text.charAt(p-1)) && /[\uDC00-\uDFFF]/.test(text.charAt(p));
  return split(from)||split(to)?null:{start:from,end:to,first,last:bounds.end};
}

// Preview only the known classes of single-line edits. Refuse surprising text,
// incomplete code points, multiple lines and obsolete snapshots.
const kinds=Object.freeze({
  number_word:'sema_undeclared_identifier',integer_text:'sema_mismatched_types',boolean_text:'sema_mismatched_types',
  similar_function:'sema_undeclared_identifier',similar_local:'sema_undeclared_identifier',
  property_read:'sema_no_match_operator_function_call',array_slice:'sema_wrong_number_of_arguments',
  boolean_case:'sema_undeclared_identifier',text_literal:'sema_cannot_convert_literal',
  float_literal:'sema_cannot_convert_literal',mutable_binding:'sema_cannot_assign_to_immutable',
  array_length:'sema_not_member_of',boolean_call:'sema_mismatched_types',compare_equal:'sema_mismatched_types'
});
const word=/^[\p{L}_][\p{L}\p{N}_]*$/u;
function shape({kind,before,after}){
  switch(kind) {
    case 'number_word':return word.test(before) && /^\d+$/.test(after);
    case 'integer_text':return /^"[^"\\]+"$/u.test(before) && /^-?\d+$/.test(after);
    case 'boolean_text':return ['true','false'].includes(after) && before==='"'+after+'"';
    case 'similar_function':case 'similar_local':return word.test(before) && word.test(after);
    case 'property_read':return word.test(after) && before===after+'()';
    case 'array_slice':return /^\d+\.\.\d+$/.test(before) && /^\d+, \d+$/.test(after);
    case 'boolean_case':return ['true','false'].includes(after) && before.toLowerCase()===after;
    case 'text_literal':return /^(?:-?\d+|true|false)$/.test(before) && after==='"'+before+'"';
    case 'float_literal':return /^-?\d+$/.test(before) && after===before+'.0';
    case 'mutable_binding':return before==='let' && after==='var';
    case 'array_length':return (before==='length()'||before==='length') && after==='size';
    case 'boolean_call':return word.test(before) && after===before+'()';
    case 'compare_equal':return before==='=' && after==='==';
    default:return false;
  }
}
export function editPreview(text,issue) {
  const edit=issue?.suggestion;
  if(!edit || !Object.hasOwn(kinds,edit.kind) || (issue.code && issue.code!==kinds[edit.kind]))return null;
  const {before,after}=edit;
  const part=s=>typeof s==='string' && s.length>0 && s.length<=192 && s.isWellFormed() &&
    !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(s);
  if(!part(before) || !part(after) || before===after || !shape(edit))return null;
  let line=issue.line;
  if(edit.kind==='mutable_binding'){
    const clue=issue.clues?.[0];
    if(issue.code!==kinds.mutable_binding || issue.clues?.length!==1 || clue?.kind!=='immutable_binding' ||
       clue.name!=='let' || !Number.isSafeInteger(clue.line) || clue.line>issue.line)return null;
    line=clue.line;
    const fact=sourceSpan(text,clue.range,line);
    const patch=sourceSpan(text,edit.range,line);
    const reported=sourceSpan(text,issue.range,issue.line);
    if(!fact || !patch || !reported || fact.start!==patch.start || fact.end!==patch.end ||
        fact.end>=reported.start || !/^let\s+/u.test(text.slice(patch.start,patch.end+1)))return null;
  }
  const span=sourceSpan(text,edit.range,line);
  if(!span || text.slice(span.start,span.end)!==before)return null;
  const changed=text.slice(0,span.start)+after+text.slice(span.end);
  try{validateSource('input.cj',changed);}catch{return null;}
  const prefix=text.slice(span.first,span.start),suffix=text.slice(span.end,span.last);
  const head=Array.from(prefix.trimStart()),tail=Array.from(suffix.trimEnd());
  return {before,after,changed,line,start:span.start,end:span.end,
    prefix:(head.length>62?'…':'')+head.slice(-62).join(''),suffix:tail.slice(0,52).join('')+(tail.length>52?'…':'')};
}

export function initEditNotice({editor,notice,getBase}) {
  let saved=null;
  function clear(){
    saved=null;
    notice.hidden=true;
    notice.replaceChildren();
  }
  editor.addEventListener('input',clear);
  document.getElementById('local-check-run').addEventListener('click',clear);
  function refresh(){
    if(saved && (saved.base!==getBase() || editor.value!==saved.changed))clear();
  }
  function apply(issue,source){
    if(editor.value!==source || editor.readOnly || editor.disabled || !getBase())return;
    const preview=editPreview(source,issue);
    if(!preview)return;
    const {start,end,after,changed}=preview;
    const base=getBase();
    editor.setRangeText(after,start,end,'select');
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    if(editor.value!==changed || getBase()!==base)return;
    const transaction={base,changed};
    saved=transaction;
    const undo=el('button','撤销建议','cjdiag-undo');
    undo.type='button';
    undo.addEventListener('click',()=>{
      if(saved!==transaction || editor.value!==changed || getBase()!==base)return;
      editor.setRangeText(preview.before,start,start+after.length,'select');
      editor.dispatchEvent(new Event('input',{bubbles:true}));
      editor.focus({preventScroll:true});
    });
    const canRun=!document.getElementById('local-check-run').disabled;
    notice.replaceChildren(el('span','第 '+preview.line+' 行已改在副本里。'+
      (canRun?'下一步，点下方「运行并验证」。':'尚未验证，请检查本机运行条件。')),undo);
    notice.hidden=false;
    editor.focus({preventScroll:true});
    editor.scrollTop=Math.max(0,(preview.line-3)*25);
    notice.scrollIntoView({block:'center'});
  }
  return {apply,refresh};
}

export function renderEdit(body,issue,text,active,apply){
  const preview=editPreview(text,issue);
  if(!preview)return false;
  const box=el('div','','cjdiag-proposal');
  box.dataset.kind=issue.suggestion.kind;
  if(preview.line!==issue.line){
    box.append(el('p','第 '+issue.line+' 行报错，下面修改第 '+preview.line+' 行的声明。','cjdiag-change-line'));
  }
  for(const [key,label] of [['before','修改前'],['after','建议']]){
    const line=el('div','','cjdiag-'+key);
    const code=el('code');
    code.append(preview.prefix,el('mark',preview[key]),preview.suffix);
    line.append(el('span',label),code);
    box.append(line);
  }
  const button=el('button','应用到副本','primary cjdiag-apply');
  button.type='button';
  button.addEventListener('click',()=>{if(active())apply(issue,text);});
  const bar=el('div','','cjdiag-edit-actions');
  bar.append(button,el('span','只改这一处，运行前可撤销'));
  box.append(bar);
  body.append(box);
  return true;
}

export function renderClues(body,issue,text,active,locate) {
  let count=0;
  for(const c of issue.clues??[]){
    const span=sourceSpan(text,c.range,c.line);
    if(!span || text.slice(span.start,span.end)!==c.name)continue;
    const row=el('div','','cjdiag-clue');
    const button=el('button','第 '+c.line+' 行 ↗');
    button.type='button';
    button.addEventListener('click',()=>{if(active())locate(c.line,span,text);});
    row.append(button,el('span',c.detail));
    body.append(row);
    count++;
  }
  return count>0;
}
