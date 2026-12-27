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
const supported=new Set(['number_word','integer_text','boolean_text','similar_function','similar_local','property_read','array_slice']);
export function editPreview(text,issue) {
  const edit=issue?.suggestion;
  if(!edit || !supported.has(edit.kind))return null;
  const {before,after}=edit;
  const part=s=>typeof s==='string' && s.length>0 && s.length<=192 && s.isWellFormed() &&
    !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/u.test(s);
  if(!part(before) || !part(after) || before===after)return null;
  const span=sourceSpan(text,edit.range,issue.line);
  if(!span || text.slice(span.start,span.end)!==before)return null;
  const changed=text.slice(0,span.start)+after+text.slice(span.end);
  try{validateSource('input.cj',changed);}catch{return null;}
  const prefix=text.slice(span.first,span.start),suffix=text.slice(span.end,span.last);
  const head=Array.from(prefix.trimStart()),tail=Array.from(suffix.trimEnd());
  return {before,after,changed,start:span.start,end:span.end,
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
    notice.replaceChildren(el('span','第 '+issue.line+' 行已改在副本里。'+
      (canRun?'下一步，点下方「运行并验证」。':'尚未验证，请检查本机运行条件。')),undo);
    notice.hidden=false;
    editor.focus({preventScroll:true});
    editor.scrollTop=Math.max(0,(issue.line-3)*25);
    notice.scrollIntoView({block:'center'});
  }
  return {apply,refresh};
}

export function renderEdit(body,issue,text,active,apply){
  const preview=editPreview(text,issue);
  if(!preview)return false;
  const box=el('div','','cjdiag-proposal');
  box.dataset.kind=issue.suggestion.kind;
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
