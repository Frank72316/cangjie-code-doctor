// Offline signature retrieval, indexed only from the supplied SDK snapshot.
import {scanCangjieSource} from '../web/scope-guidance.mjs';

const identifier = /^[\p{ID_Start}_]\p{ID_Continue}*$/u;

function typeName(text) {
  if (text.startsWith('?')) return 'Option';
  if (text.startsWith('(') && text.includes('->')) return 'Function';
  return text.match(/^\w+/)?.[0] ?? null;
}

// Split at top-level commas, preserving callback, tuple and generic types.
function signatureParameters(declaration, open) {
  if (open < 0) return [];
  const parts = [];
  let start = open + 1, depth = 0;
  for (let i = start; i < declaration.length; i++) {
    const c = declaration[i];
    if (!depth && (c === ',' || c === ')')) {
      if (i > start) parts.push(declaration.slice(start,i).trim());
      if (c === ')') break;
      start = i + 1;
    } else if ('(<['.includes(c)) depth++;
    else if (')>]'.includes(c) && declaration[i-1] !== '-') depth--;
  }
  return parts.map(param => {
    const match = /^(\w+)(!)?\s*:\s*(.*)$/.exec(param);
    return {label:match?.[2] ? match[1] : null,type:typeName(match?.[3] ?? param)};
  });
}

function sdkEntries(corpus) {
  const entries = [];
  for (const doc of corpus.documents) {
    const declaration = doc.text.match(/\x60{3}cangjie\s*\n([^\n]+)/)?.[1];
    if (!declaration || /\boperator\b/.test(declaration)) continue;
    const match = /\b(?:(func|prop|const|let)\s+(\w+)|(init)\s*\()/.exec(
      declaration.replace(/\bconst\s+init\s*\(/,'init('));
    if (!match) continue;
    const name = match[2] ?? match[3];
    const kind = name === 'init' ? 'constructor' : match[1] === 'func' ? 'method' : 'property';
    entries.push({id:doc.id,owner:doc.title,name,kind,isStatic:/\bstatic\b/.test(declaration),
      params:signatureParameters(declaration,declaration.indexOf('('))});
  }
  return entries;
}

function afterTypeArguments(tokens, start) {
  let depth=1;
  for (let i=start+1;i<tokens.length;i++) {
    if (tokens[i].value==='>' && --depth===0) return i+1;
    if (tokens[i].value==='<') depth++;
    if ([';','{','}'].includes(tokens[i].value)) break;
  }
  return null;
}

function callOpen(tokens, name) {
  const next=name+1;
  const i=tokens[next]?.value==='<'?afterTypeArguments(tokens,next):next;
  return tokens[i]?.value === '(' ? i : null;
}

function argumentsAt(tokens, open) {
  const parts=[];
  let first=open+1;
  for (let i=first;i<=tokens[open].pair;i++) {
    const t=tokens[i];
    if (t.value===',' || i===tokens[open].pair) {
      if (first<i) parts.push([first,i]);
      first=i+1;
    } else if (t.pair>i) i=t.pair;
    else if (t.value==='<') {
      // A typed argument declaration can contain e.g. (map: Map<K,V>, n: Int64).
      const name=i-1;
      if (tokens[name-1]?.value===':') {
        const end=afterTypeArguments(tokens,i);
        if (end!==null) {i=end-1;continue;}
      }
      const next=callOpen(tokens,i-1);
      if (next!==null) i=tokens[next].pair;
    }
  }
  return parts;
}

function functionDeclarations(tokens) {
  const functions=[];
  for (let i=0;i<tokens.length;i++) {
    if (tokens[i].value!=='func' || tokens[i+2]?.value!=='(') continue;
    const open=i+2, close=tokens[open].pair;
    let body=close+1;
    while (body<tokens.length && !['{',';','func','}'].includes(tokens[body].value)) body++;
    if (tokens[body]?.value!=='{') continue;
    functions.push({name:tokens[i+1].value,open,body,end:tokens[body].pair,
      result:tokens[close+1]?.value===':' ? typeName(tokens[close+2]?.value ?? '') : null});
  }
  return functions;
}

function expressionType(tokens, i, source, bindings, functions, owners) {
  const v=tokens[i]?.value;
  if (!v) return null;
  if (v==='<literal>') return source[tokens[i].start]==='"'?'String':'Rune';
  if (v==='[') return 'Array';
  if (v==='{') return 'Function';
  if (/^\d$/.test(v)) {
    const numeric=/^\d[\d_]*(?:\.\d[\d_]*)?([iu](?:8|16|32|64)|f(?:16|32|64))?/i.exec(source.slice(tokens[i].start));
    if (numeric?.[1]) {
      const suffix=numeric[1].toLowerCase();
      return ({i:'Int',u:'UInt',f:'Float'})[suffix[0]]+suffix.slice(1);
    }
    return numeric?.[0].includes('.')?'Float64':'Int64';
  }
  if (v==='-' && /^\d$/.test(tokens[i+1]?.value ?? '')) return 'Int64';
  if (v==='true' || v==='false') return 'Bool';
  if (v==='Some' || v==='None') return 'Option';
  // A bound receiver's type is not the type of the member expression.
  if (bindings.has(v)) return ['.','['].includes(tokens[i+1]?.value) ? null : bindings.get(v);
  if (owners.has(v) || /^(U?Int|Float)\d+$|^(Byte|Rune|Bool)$/.test(v)) return v;
  const declared=functions.filter(f=>f.name===v);
  if (declared.length===1) return callOpen(tokens,i)===null ? 'Function' : declared[0].result;
  return null;
}

// Use only declarations visible at the error site. Unknown local declarations
// shadow previous ones instead of inheriting their inferred receiver type.
function localBindings(tokens, use, source, functions, owners) {
  const result=new Map();
  const fn=functions.find(f=>f.body<use && use<f.end);
  if (fn) {
    for (const [first,end] of argumentsAt(tokens,fn.open)) {
      const colon=tokens.findIndex((t,i)=>i>=first && i<end && t.value===':');
      if (colon>first) result.set(tokens[first].value,typeName(tokens[colon+1]?.value ?? ''));
    }
  }
  const visible=new Set();
  for (let b=tokens[use].block;b>=0;b=tokens[b].block) visible.add(b);
  for (let i=fn?.body ?? 0;i<use;i++) {
    const t=tokens[i];
    if (!visible.has(t.block) || !['let','var'].includes(t.value)) continue;
    const name=tokens[i+1]?.value;
    if (!identifier.test(name ?? '')) continue;
    const sep=tokens[i+2]?.value;
    const type=sep===':' ? typeName(tokens[i+3]?.value ?? '') :
      sep==='=' ? expressionType(tokens,i+3,source,result,functions,owners) : null;
    result.set(name,type);
  }
  return result;
}

function expressionEnd(token) {
  return token.start+token.value.length;
}

function callSites(tokens, owners) {
  const sites=[];
  for (let i=0;i<tokens.length;i++) {
    const name=tokens[i].value;
    if (!identifier.test(name)) continue;
    const member=tokens[i-1]?.value==='.';
    if (!member && (!owners.has(name) || tokens[i-1]?.value==='func')) continue;
    const open=callOpen(tokens,i);
    if (!member && open===null) continue;
    const receiver=member?i-2:i;
    if (receiver<0) continue;
    let start=receiver;
    if (tokens[receiver].value===')') {
      const beforeOpen=tokens[receiver].pair-1;
      if (identifier.test(tokens[beforeOpen]?.value ?? '')) start=beforeOpen;
    }
    sites.push({i,receiver,member,name:member?name:'init',open,
      kind:member?(open===null?'property':'method'):'constructor',
      start:tokens[start].start,end:expressionEnd(tokens[open===null?i:tokens[open].pair])});
  }
  return sites;
}

function argumentShape(tokens, first, end, source, bindings, functions, owners) {
  const label=tokens[first+1]?.value===':' ? tokens[first].value : null;
  const i=label ? first+2 : first;
  const hasRange=tokens.slice(i,end).some((t,j)=>t.value==='.' && tokens[i+j+1]?.value==='.');
  return {label,type:hasRange?'Range':expressionType(tokens,i,source,bindings,functions,owners)};
}

function overloadFit(entry, args, requiredLabel) {
  let score=-4*Math.abs(entry.params.length-args.length);
  for (const [i,arg] of args.entries()) {
    const param=entry.params[i];
    if (!param) continue;
    if (arg.label) score+=arg.label===param.label?4:-2;
    if (arg.type && param.type===arg.type) score+=3;
    if (arg.type && param.type==='Collection' && ['Array','ArrayList','HashSet','TreeSet'].includes(arg.type)) score+=1;
  }
  if (requiredLabel && entry.params.some(p=>p.label===requiredLabel)) score+=5;
  return score;
}

// Compiler columns are one-based UTF-8 byte positions. Reject malformed
// positions so a comment or unrelated statement cannot nominate a document.
function diagnosticOffset(source, lines, starts, diagnostic) {
  const line=lines[diagnostic.line-1], column=diagnostic.column;
  if (line===undefined || !Number.isInteger(column) || column<1) return null;
  const prefix=Buffer.from(line).subarray(0,column-1).toString('utf8');
  return Buffer.byteLength(prefix)===column-1 && source.startsWith(prefix,starts[diagnostic.line-1])
    ? starts[diagnostic.line-1]+prefix.length : null;
}

function diagnosticSite(d,offset,sites,tokens,lines) {
  const inRange=sites.filter(s=>{
    if (s.start>offset || offset>=s.end) return false;
    const method=tokens[s.i];
    if (d.code==='sema_undeclared_identifier')
      return method.start<=offset && offset<expressionEnd(method);
    if (d.code==='sema_mismatched_types' && offset===s.start && s.open!==null) {
      const next=tokens[tokens[s.open].pair+1]?.value;
      if (['+','-','*','/','%','<','>','&','|','.'].includes(next)) return false;
    }
    return true;
  });
  if (inRange.length) return inRange.sort((a,b)=>(a.end-a.start)-(b.end-b.start))[0];
  // The tuple-pattern diagnostic points to the binding, not to its initializer.
  if (d.code==='sema_tuple_pattern_not_match' && /^\s*let\s+\([^)]*\)\s*=/.test(lines[d.line-1])) {
    const local=sites.filter(s=>tokens[s.i].line===d.line);
    if (local.length===1) return local[0];
  }
  return null;
}

export function rankApiSignatures({corpus,source,diagnostics,baseline,useOwner=true}) {
  const original=baseline.map(x=>typeof x==='string'?x:x.id).slice(0,3);
  const fallback={ids:original,mode:'baseline',evidence:[]};
  const tokens=scanCangjieSource(source);
  if (!tokens) return fallback;
  const owners=new Set(corpus.documents.map(d=>d.title));
  const functions=functionDeclarations(tokens), sites=callSites(tokens,owners);
  const entries=sdkEntries(corpus);
  const lines=source.split('\n'),starts=[0];
  for (const line of lines) starts.push(starts.at(-1)+line.length+1);
  const evidence=[], selected=new Set();
  for (const d of diagnostics) {
    if (d.severity!=='error' || !/^sema_/.test(d.code)) continue;
    const offset=diagnosticOffset(source,lines,starts,d);
    if (offset===null) continue;
    const site=diagnosticSite(d,offset,sites,tokens,lines);
    if (!site || selected.has(site.i)) continue;
    selected.add(site.i);
    const bindings=localBindings(tokens,site.i,source,functions,owners);
    const receiver=tokens[site.receiver].value;
    const isStatic=site.member && owners.has(receiver) && !bindings.has(receiver);
    let owner=bindings.has(receiver) ? bindings.get(receiver) :
      expressionType(tokens,site.receiver,source,bindings,functions,owners);
    if (receiver===')') {
      const called=tokens[site.receiver].pair-1;
      owner=functions.find(f=>f.name===tokens[called]?.value)?.result ?? null;
    }
    // A known, out-of-corpus type or an unknown receiver cannot support an
    // owner-specific intervention. The ablation drops only the owner constraint.
    if (useOwner && !owners.has(owner)) continue;
    const args=site.open===null?[]:argumentsAt(tokens,site.open).map(([a,b])=>
      argumentShape(tokens,a,b,source,bindings,functions,owners));
    const requiredLabel=d.message?.match(/missing argument prefix '(\w+):'/)?.[1];
    const choices=entries.filter(e=>e.name===site.name && e.kind===site.kind &&
      (e.kind==='constructor' || e.isStatic===isStatic) && (!useOwner || e.owner===owner));
    const baselineOrder=id=>{const index=original.indexOf(id);return index<0?original.length:index;};
    choices.sort((a,b)=>overloadFit(b,args,requiredLabel)-overloadFit(a,args,requiredLabel) ||
      baselineOrder(a.id)-baselineOrder(b.id));
    if (choices.length) evidence.push({line:d.line,member:site.name,owner,
      ids:choices.slice(0,3).map(e=>e.id)});
  }
  if (!evidence.length) return fallback;
  // Multiple independently flagged calls share the three slots. Keep the best
  // match per call first, followed by alternate overloads and the native hits.
  const result=new Set();
  for (let i=0;i<3;i++) for (const e of evidence) if (e.ids[i]) result.add(e.ids[i]);
  return {ids:[...new Set([...result,...original])].slice(0,3),mode:'signature',evidence};
}
