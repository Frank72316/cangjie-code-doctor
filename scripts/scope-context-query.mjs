// Restricted to the single-file functions and local bindings of this diagnostic study.
const phrases = {
  absent: '定义变量 初始值 变量声明',
  closed: '内层作用域 外层作用域 嵌套 可见性',
  later: '局部变量 声明顺序 使用位置 函数体'
};

// Keep source offsets while ignoring quoted text, line comments and nested block comments.
function tokens(source) {
  const pattern = /\/\*|\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_]\w*|[{}(),:;=]/g;
  const cleaned = [];
  // Scan block comments separately: quotes or // inside a comment must not hide its end.
  for (let m; (m=pattern.exec(source));) {
    if (m[0]==='/*') {
      let depth=1;
      const boundaries=/\/\*|\*\//g;
      boundaries.lastIndex=pattern.lastIndex;
      while (depth && (m=boundaries.exec(source))) depth+=m[0]==='/*' ? 1 : -1;
      pattern.lastIndex=depth ? source.length : boundaries.lastIndex;
    } else if (!/^(?:\/\/|["'])/.test(m[0])) {
      cleaned.push({word:m[0],offset:m.index});
    }
  }
  return cleaned;
}

export function scopeObservation(source,diagnostic) {
  const name = /^undeclared identifier '([A-Za-z_]\w*)'$/.exec(diagnostic.message)?.[1];
  if (diagnostic.code!=='sema_undeclared_identifier' || !name) return {kind:'unknown',cue:''};
  const lines=source.split('\n');
  const offset=lines.slice(0,diagnostic.line-1).reduce((n,line)=>n+line.length+1,0)
    + Buffer.from(lines[diagnostic.line-1]??'').subarray(0,diagnostic.column-1).toString('utf8').length;
  const words=tokens(source);
  const stack=[];
  for (const token of words) {
    token.path=stack.slice();
    if (token.word==='{') stack.push(token.offset);
    if (token.word==='}') stack.pop();
  }
  const use=words.find(t=>t.offset===offset && t.word===name);
  if (!use?.path.length) return {kind:'unknown',cue:''};
  const declarations=[];
  for (const [i,t] of words.entries()) {
    if (t.path[0]!==use.path[0]) continue;
    if (t.word==='let' || t.word==='var') {
      const next=words[i+1];
      if (next?.word===name) declarations.push({pos:next.offset,path:t.path});
      if (next?.word==='(') {
        for(let j=i+2;j<words.length && /^[A-Za-z_,]\w*$/.test(words[j].word);j++){
          if (words[j].word===name) declarations.push({pos:words[j].offset,path:t.path});
        }
      }
    }
    if (t.word==='for' && words[i+1]?.word==='(' && words[i+2]?.word===name && words[i+3]?.word==='in') {
      const body=words.slice(i+4).find(x=>x.word==='{');
      if (body) declarations.push({pos:t.offset,path:[...t.path,body.offset]});
    }
  }
  const enclosing=path=>path.every((value,i)=>use.path[i]===value);
  const closed=declarations.some(d=>d.pos<use.offset && !enclosing(d.path));
  const later=declarations.some(d=>d.pos>use.offset && enclosing(d.path));
  if (closed && later) return {kind:'closed+later',cue:phrases.closed+' '+phrases.later};
  const kind=closed?'closed':later?'later':'absent';
  return {kind,cue:phrases[kind]};
}
