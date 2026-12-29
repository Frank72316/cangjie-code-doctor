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

// Plain replacements stay on one line. Insertions require additional source
// evidence. A single standard import is the only permitted extra line.
const kinds=Object.freeze({
  input_symbol:['lex_illegal_unicode','lex_unknown_start_of_token','lex_expected_digit'],
  string_quotes:['lex_unknown_start_of_token','lex_illegal_unicode'],
  string_join:'sema_invalid_binary_expr',
  array_count:['sema_no_match_operator_function_call','sema_invalid_access_control','sema_undeclared_identifier'],
  parameter_colon:'parse_expected_right_delimiter',local_colon:'parse_expected_one_of_type_or_initializer',
  return_colon:'parse_missing_body',argument_comma:'parse_expected_right_delimiter',
  array_comma:'parse_expected_right_delimiter',close_quote:'lex_unterminated_single_line_string',
  builtin_type:'sema_undeclared_type_name',output_name:'sema_undeclared_identifier',
  number_word:'sema_undeclared_identifier',integer_text:'sema_mismatched_types',boolean_text:'sema_mismatched_types',
  similar_function:'sema_undeclared_identifier',similar_local:'sema_undeclared_identifier',
  property_read:'sema_no_match_operator_function_call',array_slice:'sema_wrong_number_of_arguments',
  boolean_case:'sema_undeclared_identifier',text_literal:'sema_cannot_convert_literal',
  float_literal:'sema_cannot_convert_literal',mutable_binding:'sema_cannot_assign_to_immutable',
  array_length:'sema_not_member_of',boolean_call:'sema_mismatched_types',compare_equal:'sema_mismatched_types',
  similar_member:'sema_not_member_of',escaped_keyword:'parse_expected_one_of_identifier_or_pattern',
  named_argument:'sema_need_named_argument',condition_parentheses:'parse_expected_left_paren_after',
  close_delimiter:'parse_expected_right_delimiter',collection_import:'sema_undeclared_identifier'
});
const word=/^[\p{L}_][\p{L}\p{N}_]*$/u;
const markMap=new Map(Object.entries({
  '：':':','，':',','；':';','（':'(','）':')','［':'[','］':']',
  '｛':'{','｝':'}','＝':'=','。':'.','．':'.','　':' '
}));
function accepts(kind,code) {
  if(!Object.hasOwn(kinds,kind))return false;
  const expected=kinds[kind];
  if(Array.isArray(expected))return expected.includes(code);
  return !code || code===expected || (kind==='collection_import' && code==='sema_undeclared_type_name');
}
function matchesNewEdit(text,issue,patch) {
  const {kind,before,after}=issue.suggestion;
  const report=sourceSpan(text,issue.range,issue.line);
  if(!report || issue.severity!=='error' || !issue.code || !patch)return false;
  if(kind==='string_join'){
    if(text[report.start]!=='+' || !word.test(before) || after!==before+'.toString()')return false;
    const at=report.start;
    return (patch.end<=at && /^[ \t]*$/.test(text.slice(patch.end,at))) ||
      (patch.start>at && /^[ \t]*$/.test(text.slice(at+1,patch.start)));
  }
  if(report.start!==patch.start)return false;
  if(kind==='input_symbol')return report.end===patch.end && markMap.get(before)===after;
  if(kind==='array_count'){
    const name=after.slice(0,-5);
    if(!word.test(name) || after!==name+'.size')return false;
    if(issue.code==='sema_undeclared_identifier')return ['len('+name+')','length('+name+')'].includes(before);
    return before===name+(issue.code==='sema_invalid_access_control'?'.len':'.len()');
  }
  const content=before.slice(1,-1);
  return kind==='string_quotes' && report.end===patch.start+1 && before.length>=2 &&
    ['“”','＂＂'].includes(before[0]+before.at(-1)) && after==='"'+content+'"' &&
    !/["\\$“”＂]|\/\/|\/\*|\*\//u.test(content);
}
function shape({kind,before,after}){
  switch(kind) {
    case 'builtin_type':return /^(?:U?Int(?:8|16|32|64)|Bool|String)$/.test(after) && word.test(before) &&
      (before.toLowerCase()===after.toLowerCase() || (before.toLowerCase()==='boolean' && after==='Bool'));
    case 'output_name':return word.test(before) && ['print','println'].includes(after);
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
    case 'similar_member':return word.test(before.replace(/\(\)$/,'')) && word.test(after);
    case 'condition_parentheses':return word.test(before) && after==='('+before+')';
    case 'escaped_keyword':return word.test(before) && after==='\x60'+before+'\x60';
    case 'named_argument':{
      const head=after.indexOf(': ');
      return head>0 && word.test(after.slice(0,head)) && after.slice(head+2)===before &&
        (word.test(before) || /^\d+$/.test(before) || /^"(?:[^"\\]|\\.)*"$/u.test(before));
    }
    default:return false;
  }
}
function insertionAt(text,issue) {
  const {suggestion:edit,clues}=issue;
  const line=edit.range?.start?.line+1;
  const where=sourceSpan(text,edit.range,line),reported=sourceSpan(text,issue.range,issue.line);
  if(!issue.code || edit.before!=='' || typeof edit.after!=='string' || !where || !reported ||
     where.start!==where.end || !Number.isSafeInteger(line))return null;
  if(['parameter_colon','local_colon','return_colon','argument_comma','array_comma','close_quote'].includes(edit.kind)){
    const fact=clues?.[0],point=sourceSpan(text,fact?.range,fact?.line);
    if(line!==issue.line || fact?.line!==line || !Array.isArray(clues) || clues.length!==1 || !point ||
        !fact.name || text.slice(point.start,point.end)!==fact.name || issue.code!==kinds[edit.kind])return null;
    if(edit.kind==='close_quote'){
      if(!["'",'"'].includes(edit.after) || fact.kind!=='opening_quote' || fact.name!==edit.after ||
          point.start!==reported.start || point.end>=where.start)return null;
      const value=text.slice(point.end,where.start);
      if(value.length>192 || value.includes(edit.after) || /[\\$\t(){}[\];]|\/\/|\/\*|\*\//u.test(value) ||
          !/^\)?[ \t]*(?:;[ \t]*)?\}?[ \t]*$/u.test(text.slice(where.start,where.last)))return null;
    }else{
      const colon=edit.kind.endsWith('_colon');
      if(fact.kind!=='separator_after' || where.start!==reported.start || point.end!==where.start ||
          edit.after!==(colon?':':',') || !/^[ \t]{1,12}\S/u.test(text.slice(where.start,where.last)))return null;
      if(colon && !(edit.kind==='return_colon'?fact.name===')':word.test(fact.name)))return null;
    }
    return {line,after:edit.after};
  }
  if(edit.kind==='close_delimiter'){
    const clue=clues?.[0],pairs=new Map([['(',')'],['[',']'],['{',' }']]);
    if(!Array.isArray(clues) || clues.length!==1 || clue?.kind!=='opening_delimiter' ||
       !pairs.has(clue.name) || pairs.get(clue.name)!==edit.after || reported.start!==where.start ||
       line!==issue.line || (clue.name==='{' && text.slice(where.start).trim()))return null;
    const opening=sourceSpan(text,clue.range,clue.line);
    if(!opening || text.slice(opening.start,opening.end)!==clue.name || opening.end>=where.start)return null;
    return {line,after:edit.after};
  }
  if(edit.kind!=='collection_import' || line>issue.line || where.start!==where.first ||
     !/^main[ \t]*\(/.test(text.slice(where.start)))return null;
  const match=/^import std\.collection\.(ArrayList|HashSet|HashMap)\r?\n$/.exec(edit.after);
  if(!match || match[0]!==edit.after || !text.startsWith(match[1],reported.start) ||
     /[\p{L}\p{N}_.]/u.test(text.charAt(reported.start-1)) ||
     /[\p{L}\p{N}_]/u.test(text.charAt(reported.start+match[1].length)) ||
     /^\s*import\s/m.test(text.slice(0,where.start)))return null;
  return {line,after:edit.after.replace('\r\n','\n')};
}

export function editPreview(text,issue) {
  const edit=issue?.suggestion;
  if(!edit || !accepts(edit.kind,issue.code))return null;
  const {before}=edit;
  let {after}=edit;
  let line=issue.line;
  const part=s=>typeof s==='string' && s.length>0 && s.length<=192 && s.isWellFormed() &&
    !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(s);
  if(['close_delimiter','collection_import','close_quote','parameter_colon','local_colon','return_colon',
      'argument_comma','array_comma'].includes(edit.kind)){
    const checked=insertionAt(text,issue);
    if(!checked)return null;
    ({line,after}=checked);
  }else if(['input_symbol','string_quotes','array_count','string_join'].includes(edit.kind)){
    if(!part(before) || !part(after) || before===after ||
        !matchesNewEdit(text,issue,sourceSpan(text,edit.range,line)))return null;
  }else if(!part(before) || !part(after) || before===after || !shape(edit))return null;
  if(['similar_member','named_argument','condition_parentheses','escaped_keyword','builtin_type','output_name'].includes(edit.kind)){
    const report=sourceSpan(text,issue.range,issue.line),patch=sourceSpan(text,edit.range,line);
    if(issue.code!==kinds[edit.kind] || !patch || !report || report.start!==patch.start)return null;
    if(edit.kind==='similar_member' && text.slice(0,patch.start).trimEnd().at(-1)!=='.')return null;
  }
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
  function commit(source,preview,batch=0){
    if(!preview || editor.value!==source || editor.readOnly || editor.disabled || !getBase())return false;
    const {start,end,after,changed}=preview;
    const base=getBase(),selection=[editor.selectionStart,editor.selectionEnd],top=editor.scrollTop;
    editor.setRangeText(after,start,end,batch?'preserve':'select');
    if(batch){
      const where=lineRange(changed,preview.line);
      if(where)editor.setSelectionRange(where.start,where.end);
    }
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    if(editor.value!==changed || getBase()!==base)return false;
    const transaction={base,changed};
    saved=transaction;
    const undo=el('button',batch?'撤销整次修复':'撤销建议','cjdiag-undo');
    undo.type='button';
    undo.addEventListener('click',()=>{
      if(saved!==transaction || editor.value!==changed || getBase()!==base || editor.disabled || editor.readOnly)return;
      if(batch){
        editor.setRangeText(source,0,changed.length,'preserve');
        editor.setSelectionRange(...selection);
        editor.scrollTop=top;
      }else editor.setRangeText(preview.before,start,start+after.length,'select');
      editor.dispatchEvent(new Event('input',{bubbles:true}));
      editor.focus({preventScroll:true});
    });
    const canRun=!document.getElementById('local-check-run').disabled;
    const note=batch?'已在副本中采用 '+batch+' 处修改，尚未运行。':'第 '+preview.line+' 行已改在副本里。';
    notice.replaceChildren(el('span',note+
      (canRun?'下一步，点下方「运行并验证」。':'尚未验证，请检查本机运行条件。')),undo);
    notice.hidden=false;
    editor.focus({preventScroll:true});
    editor.scrollTop=Math.max(0,(preview.line-3)*25);
    notice.scrollIntoView({block:'center'});
    return true;
  }
  function apply(issue,source){return commit(source,editPreview(source,issue));}
  function applyReview(source,report){
    if(report?.state!=='verified' || !Number.isSafeInteger(report.count) || report.count<1 || report.count>8 ||
       !report.candidate || report.candidate===source || !report.steps?.length)return false;
    const changed=report.candidate;
    return commit(source,{start:0,end:source.length,after:changed,changed,line:report.steps[0].changes[0].line},report.count);
  }
  return {apply,applyReview,refresh};
}

export function renderEdit(body,issue,text,active,apply){
  const preview=editPreview(text,issue);
  if(!preview)return false;
  const box=el('div','','cjdiag-proposal');
  box.dataset.kind=issue.suggestion.kind;
  const importing=issue.suggestion.kind==='collection_import';
  if(importing){
    box.append(el('p','在第 '+preview.line+' 行的 main 前新增一行，原来的代码保留。','cjdiag-change-line'));
  }else if(preview.line!==issue.line){
    box.append(el('p','第 '+issue.line+' 行报错，下面修改第 '+preview.line+' 行的声明。','cjdiag-change-line'));
  }
  for(const [key,label] of [['before','修改前'],['after','建议']]){
    const line=el('div','','cjdiag-'+key);
    const code=el('code');
    if(importing && key==='before')code.append(preview.suffix);
    else if(importing)code.append(el('mark',preview.after.trimEnd()),'\n',preview.suffix);
    else {
      const space=issue.suggestion.kind==='input_symbol' && preview.after===' ';
      const mark=el('mark',space?(key==='before'?'全角空格':'普通空格'):preview[key]||'▏');
      if(!preview[key])mark.setAttribute('aria-label','插入位置');
      code.append(preview.prefix,mark,preview.suffix);
    }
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
