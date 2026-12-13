// Narrow live fallback. Field declarations are never added to a historical
// prompt. Only a declared field on this class can supply the receiver type.
import {scanCangjieSource} from '../web/scope-guidance.mjs';
import {briefEntry} from './signature-snapshot.mjs';

const ident=/^[\p{ID_Start}_]\p{ID_Continue}*$/u;
function enclosingClass(tokens,site){
  for (let b=tokens[site].block;b>=0;b=tokens[b].block){
    // Reject complex supertype lists, generic or nested type declarations.
    if(['class','struct'].includes(tokens[b-2]?.value) && ident.test(tokens[b-1]?.value) &&
       tokens[b].block===-1)return b;
  }
  return -1;
}
function ownerAt(tokens,i,explicit){
  const b=enclosingClass(tokens,i);
  if(b<0 || tokens[i].block===b)return null;
  const name=tokens[i].value;
  const declarations=[];
  for(let j=b+1;j<tokens[b].pair;j++){
    if(tokens[j].block!==b || !['let','var'].includes(tokens[j].value) || tokens[j+1]?.value!==name)continue;
    if(tokens[j-1]?.value==='static' || tokens[j+2]?.value!==':')return null;
    const type=tokens[j+3]?.value;
    if(!ident.test(type??'') || ['.','?','-','|','&'].includes(tokens[j+4]?.value))return null;
    declarations.push(type);
  }
  if(declarations.length!==1)return null;
  if(!explicit){
    // Bare names can be hidden by parameters or local bindings. Abstain even
    // when an earlier name might just be a use, not a declaration.
    let body=tokens[i].block;
    while(body>0 && tokens[body].block!==b)body=tokens[body].block;
    const close=tokens[body-1]?.value===')'?body-1:
      tokens.slice(0,body).findLastIndex(t=>t.value===')' && t.block===b);
    if(close<=b || tokens[close].pair<=b || tokens[close].pair>=body)return null;
    const open=tokens[close].pair;
    if(tokens[open-2]?.value!=='func' && tokens[open-1]?.value!=='init')return null;
    if(tokens.slice(open+1,i).some(t=>t.value===name||t.value==='=>'))return null;
  }
  return {owner:declarations[0],kind:explicit?'this-field':'unqualified-field'};
}

export function fieldSignature(source,d,corpus,baseline=[]){
  if(!d.code?.startsWith('sema_') || d.severity!=='error' || !Number.isInteger(d.column) || d.column<1)return null;
  const tokens=scanCangjieSource(source);
  if(!tokens)return null;
  const pos=tokens.findIndex(t=>t.line===d.line && Buffer.byteLength(source.slice(t.lineStart,t.start))+1===d.column);
  if(pos<0)return null;
  const choices=[];
  for(let i=Math.max(pos-4,0);i<=pos;i++){
    if(!ident.test(tokens[i].value) || tokens[i+1]?.value!=='.' ||
       !ident.test(tokens[i+2]?.value??'') || tokens[i+3]?.value!=='(')continue;
    const explicit=tokens[i-2]?.value==='this' && tokens[i-1]?.value==='.';
    if(!explicit && ['.','?'].includes(tokens[i-1]?.value))continue;
    if(tokens[i-2]?.value==='this' && tokens[i-3]?.value==='.')continue;
    if(tokens[i].line!==d.line || tokens[i+3].line!==d.line || pos>i+3)continue;
    const binding=ownerAt(tokens,i,explicit);
    if(binding)choices.push({...binding,member:tokens[i+2].value});
  }
  // If the diagnostic marks "this" itself, above iteration sees no receiver.
  // Retry at its own field, with the same field/type and single-call checks.
  if(tokens[pos].value==='this' && tokens[pos+1]?.value==='.' &&
     tokens[pos+3]?.value==='.' && tokens[pos+5]?.value==='(' && tokens[pos+5].line===d.line){
    const binding=ownerAt(tokens,pos+2,true);
    if(binding)choices.push({...binding,member:tokens[pos+4].value});
  }
  if(choices.length!==1)return null;
  const {member,owner,kind}=choices[0];
  const base=baseline.map(d=>typeof d==='string'?d:d.id);
  const priority=id=>base.includes(id)?base.indexOf(id):base.length;
  const ids=corpus.documents.filter(doc=>{
    if(doc.title!==owner)return false;
    const decl=briefEntry(doc).declaration;
    return !/\b(?:static|operator)\b/.test(decl) && /\bfunc\s+(\w+)\s*\(/.exec(decl)?.[1]===member;
  }).map(doc=>doc.id).sort((a,b)=>priority(a)-priority(b)).slice(0,3);
  return ids.length?{member,owner,kind,field:true,line:d.line,ids}:null;
}
