// cjdiag argument prompt adapter, MIT. Uses only the checked report and
// the caller's exact, trusted text snapshot. No compilation or file access.
const isText=value=>typeof value==='string' && !/[\0\uD800-\uDFFF]/u.test(value) &&
  value.length<=65536 && new TextEncoder().encode(value).length<=65536;
const name=s=>isText(s) && s!=='_' && s.length<=96 && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(s);
const integer=/^(U?)Int(8|16|32|64)$/;
const type=t=>typeof t==='string' && (['Bool','String'].includes(t) || integer.test(t));

function position(text,p){
  if(!p || !Number.isSafeInteger(p.line) || p.line<0 || !Number.isSafeInteger(p.character) || p.character<0)return -1;
  let at=text.startsWith('\uFEFF')?1:0;
  for(let i=0;i<p.line;i++){
    at=text.indexOf('\n',at)+1;
    if(!at)return -1;
  }
  const end=at+p.character;
  return end<text.length && !/[\r\n]/.test(text.slice(at,end)) && !/[\uDC00-\uDFFF]/.test(text[end])?end:-1;
}

/** Validate a compiler-supplied prompt, never infer one from text alone. */
export function argumentPrompt(snapshot,current,report){
  if(snapshot!==current || !isText(snapshot) || report?.schemaVersion!==1 || report.status!=='compile_failed' ||
     report.exitCode!==1 || report.parseState!=='complete' || report.diagnosticCount!==1 ||
     !Array.isArray(report.issues) || report.issues.length!==1)return null;
  const issue=report.issues[0],q=issue?.argument,clue=issue?.clues?.[0];
  if(!q || issue.code!=='sema_wrong_number_of_arguments' || issue.severity!=='error' ||
     issue.range?.fromHint!==true || issue.suggestion!==null || Object.hasOwn(issue,'choices') ||
     !Array.isArray(issue.clues) || issue.clues.length!==1 || clue?.kind!=='local_parameters' ||
     !name(q.functionName) || clue.name!==q.functionName || !name(q.parameter) || !type(q.typeName) ||
     !Number.isSafeInteger(q.ordinal) || q.ordinal<1 || q.ordinal>8)return null;
  const at=position(snapshot,q.insertion),decl=position(snapshot,q.declaration);
  const start=position(snapshot,issue.range.start),end=position(snapshot,issue.range.end);
  const fn=position(snapshot,clue.range?.start),fnEnd=position(snapshot,clue.range?.end);
  const callEnd=snapshot.slice(0,start).trimEnd().length;
  const call=callEnd-q.functionName.length;
  if(at<1 || decl<1 || fn<1 || fnEnd!==fn+q.functionName.length || call<0 ||
     at<=start || end!==at+1 || q.insertion.line!==issue.range.start?.line ||
     snapshot[start]!=='(' || snapshot[at]!==')' || snapshot.slice(fn,fnEnd)!==q.functionName ||
     snapshot.slice(call,callEnd)!==q.functionName || /[\p{L}\p{N}_.]$/u.test(snapshot.slice(0,call)) ||
     !/\bfunc\s+$/u.test(snapshot.slice(0,fn)))return null;
  const head=snapshot.slice(fnEnd,decl);
  const currentParam=snapshot.slice(decl);
  if(!/^\s*\([^()]*$/u.test(head) || head.split(',').length!==q.ordinal || !/[(,]\s*$/u.test(head) ||
     !currentParam.startsWith(q.parameter))return null;
  const suffix=currentParam.slice(q.parameter.length).match(/^\s*:\s*([A-Za-z0-9]+)\s*\)/);
  if(!suffix || suffix[1]!==q.typeName || (q.ordinal===1)!==(at===start+1))return null;
  const {functionName,parameter,typeName,ordinal}=q;
  const question=(ordinal>1?'若前面的实参顺序正确，':'')+functionName+' 的第 '+ordinal+' 个参数 '+parameter+'（'+typeName+'）要填什么？';
  const hint=typeName==='Bool'?'填 true 或 false。':typeName==='String'?
    '直接填文字，最多 96 字节，不带双引号、反斜杠或美元符号。':'填 '+typeName+' 范围内的十进制整数，0 也可以。';
  function edit(text,value){
    if(text!==snapshot)return null;
    const literal=argumentLiteral(typeName,value);
    if(literal===null)return null;
    const after=(ordinal===1?'':', ')+literal;
    if(!isText(snapshot.slice(0,at)+after+snapshot.slice(at)))return null;
    return {kind:'supply_argument',title:'补上参数 '+parameter,reason:'按你的输入补上第 '+ordinal+
      ' 个参数，类型为 '+typeName+'。',start:at,end:at,before:'',after};
  }
  return Object.freeze({functionName,parameter,typeName,ordinal,question,hint,edit,
    callLine:q.insertion.line+1,declarationLine:q.declaration.line+1});
}

function argumentLiteral(typeName,value){
  if(typeof value!=='string' || !value.length || value.length>96 || !isText(value) ||
     new TextEncoder().encode(value).length>96 || value.startsWith(' ') || value.endsWith(' '))return null;
  if(typeName==='String'){
    if(/[\u0000-\u001F\u007F-\u009F\u2028-\u202E\u2066-\u2069\uFEFF\u200B"\\$]/u.test(value))return null;
    return '"'+value+'"';
  }
  if(typeName==='Bool')return ['true','false'].includes(value)?value:null;
  if(value.length>20 || !/^(?:0|-?[1-9][0-9]*)$/.test(value))return null;
  const [,unsigned,width]=typeName.match(integer);
  const limit=1n<<BigInt(Number(width)-(unsigned?0:1));
  const n=BigInt(value);
  return n<(unsigned?0n:-limit) || n>=limit?null:value;
}
