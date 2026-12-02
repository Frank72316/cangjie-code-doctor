// Local reading aid for a single, precisely located Cangjie name error. The
// compiler remains the authority. Only emit line references for recognized bindings.
const identifier = /^[\p{ID_Start}_][\p{ID_Continue}]*$/u;
const encoder = new TextEncoder();
export const scopeRule = 'source-context-v2';
export const isScopeRule = origin => origin === 'source-context-v1' || origin === scopeRule;
const cues = {
  closed: '内层作用域 外层作用域 嵌套 可见性',
  later: '局部变量 声明顺序 使用位置 函数体',
  general: '定义变量 初始值 变量声明'
};

// Pair delimiters and retain source positions. Abstain on constructs that this
// small scanner cannot read unambiguously (e.g. interpolation or raw strings).
export {scan as scanCangjieSource};
function scan(source) {
  const pattern = /\/\*|\/\/[^\n]*|\s+|["']|[\p{ID_Start}_][\p{ID_Continue}]*|=>|./gsu;
  const tokens = [], stack = [];
  const closing = {')':'(', ']':'[', '}':'{'};
  let line = 1, lineStart = 0, block = -1;
  for (let m; (m = pattern.exec(source));) {
    let value = m[0];
    const start = m.index, tokenLine = line, tokenLineStart = lineStart;
    let skip = /^\s|^\/\//u.test(value);
    if (value === '/*') {
      const markers = /\/\*|\*\//g;
      markers.lastIndex = pattern.lastIndex;
      let depth = 1;
      for (let p; depth && (p = markers.exec(source));) depth += p[0] === '/*' ? 1 : -1;
      if (depth) return null;
      pattern.lastIndex = markers.lastIndex;
      skip = true;
    } else if (value === '"' || value === "'") {
      if (source[start - 1] === '#' || source.startsWith(value.repeat(3), start)) return null;
      let end = start + 1;
      while (end < source.length && source[end] !== value) {
        if (source[end] === '\n' || source.startsWith('$' + '{', end)) return null;
        end += source[end] === '\\' ? 2 : 1;
      }
      if (source[end] !== value) return null;
      pattern.lastIndex = end + 1;
      value = '<literal>';
    } else if (value.charCodeAt(0) === 96 || value === '@') return null;
    for (let i = start; i < pattern.lastIndex; i++) {
      if (source[i] === '\n') { line++; lineStart = i + 1; }
    }
    if (skip) continue;
    const index = tokens.length;
    const token = {value, start, line:tokenLine, lineStart:tokenLineStart, block, parent:stack.at(-1), pair:-1};
    tokens.push(token);
    if (['(', '[', '{'].includes(value)) {
      stack.push(index);
      if (stack.length > 128) return null;
      if (value === '{') block = index;
    } else if (Object.hasOwn(closing, value)) {
      const open = stack.pop();
      if (tokens[open]?.value !== closing[value]) return null;
      tokens[open].pair = index;
      token.pair = open;
      if (value === '}') block = tokens[open].block;
    }
  }
  return stack.length ? null : tokens;
}

// Accept a name or an entire tuple of such patterns; never collect identifiers
// from expressions or type annotations. Return the actual name token's line.
function patternLine(tokens, start, end, name) {
  let found = null;
  function visit(first,last) {
    if (first === last) {
      if (!identifier.test(tokens[first].value)) return false;
      if (tokens[first].value === name) found = tokens[first].line;
      return true;
    }
    if (tokens[first].value !== '(' || tokens[first].pair !== last) return false;
    for (let i = first + 1; i < last;) {
      const tail = tokens[i].value === '(' ? tokens[i].pair : i;
      if (!visit(i,tail)) return false;
      i = tail + 1;
      if (i < last && tokens[i++].value !== ',') return false;
    }
    return true;
  }
  return visit(start,end) ? found : null;
}

function functionBody(tokens, use) {
  // Restrict guidance to the body of a top-level named function or main.
  let body = tokens[use].block;
  if (body < 0) return null;
  while (tokens[body].block >= 0) body = tokens[body].block;
  let i = body - 1;
  while (i >= 0 && (identifier.test(tokens[i].value) || tokens[i].value === ':')) i--;
  if (tokens[i]?.value !== ')') return null;
  const fn = tokens[i].pair - 1;
  if (tokens[fn]?.value !== 'main' &&
      !(identifier.test(tokens[fn]?.value ?? '') && tokens[fn-1]?.value === 'func')) return null;
  return body;
}

function inspect(tokens, use, name, rule) {
  const body = functionBody(tokens, use);
  if (body === null) return null;
  const end = tokens[body].pair;
  const at = i => tokens[i]?.value;
  let closed = null, later = null;
  function lambdaParameterLine(open) {
    let line = null;
    for (let i = open + 1; i < tokens[open].pair; i += 4) {
      if (!identifier.test(at(i)) || at(i+1) !== ':' || !identifier.test(at(i+2) ?? '')) return null;
      if (at(i) === name) line = tokens[i].line;
      if (at(i+3) === '=>') return line;
      if (at(i+3) !== ',') return null;
    }
    return null;
  }
  // Only recognize unqualified constructors from a plain enum declared in this
  // file. A function call with the same spelling does not introduce a binding.
  function localPayloadVariants() {
    const names = new Set();
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].block !== -1 || at(i) !== 'enum' || at(i+2) !== '{') continue;
      const close = tokens[i+2].pair;
      let j = i+3;
      while (j < close) {
        if (at(j) === '|') j++;
        if (!identifier.test(at(j) ?? '')) break;
        const variant = at(j++);
        if (at(j) === '(') {
          const tail = tokens[j].pair;
          if (tail === j+2 && identifier.test(at(j+1)) && (tail+1 === close || at(tail+1) === '|')) {
            names.add(variant);
          }
          j = tail+1;
        }
        if (at(j) !== '|') break;
      }
      i = close;
    }
    return names;
  }
  let payloadVariants;
  // A match arm also has an end when its braces enclose several arms.
  const armEnds = new Map(), nextCase = new Map();
  for (let i = end - 1; i > body; i--) {
    if (at(i) === 'func') return null;
    if (at(i) === 'case') {
      const block = tokens[i].block;
      armEnds.set(i, nextCase.get(block) ?? tokens[block].pair);
      nextCase.set(block, i);
    }
  }
  const activeArm = new Map();
  function observe(line, position, first, last) {
    if (!line) return;
    // Local declarations inside a match arm cannot escape it.
    for (let b = tokens[position].block; b >= body; b = tokens[b].block) {
      const arm = activeArm.get(b);
      if (arm !== undefined) {
        first = Math.max(first, arm);
        last = Math.min(last, armEnds.get(arm));
      }
    }
    if (position < use && last <= use) closed = line;
    if (position > use && first < use && use < last) later ??= line;
  }
  for (let i = body + 1; i < end; i++) {
    const t = tokens[i], blockEnd = tokens[t.block].pair;
    if (t.value === 'case') {
      activeArm.set(t.block, i);
      if (at(i+2) === '(' && at(i+3) === name && at(i+4) === ')' && at(i+5) === '=>') {
        const beforeBrace = tokens[t.block-1];
        const matchSubject = beforeBrace?.value === ')' && at(beforeBrace.pair-1) === 'match';
        if (at(i+1) === 'Some' ||
            (rule === scopeRule && matchSubject && (payloadVariants ??= localPayloadVariants()).has(at(i+1)))) {
          observe(tokens[i+3].line,i,i,armEnds.get(i));
        }
      }
    } else if (rule === scopeRule && t.value === 'if' && at(i+1) === '(' &&
        at(i+2) === 'let' && at(i+3) === 'Some' && at(i+4) === '(' && at(i+5) === name &&
        at(i+6) === ')' && at(i+7) === '<' && at(i+8) === '-') {
      const thenBlock = tokens[i+1].pair + 1;
      if (at(thenBlock) === '{') observe(tokens[i+5].line,i,thenBlock,tokens[thenBlock].pair);
    } else if (t.value === 'let' || t.value === 'var') {
      // Skip conditional and expression bindings whose extent is different.
      if (t.parent !== t.block) continue;
      if (!['{',';','=>'].includes(at(i-1)) && tokens[i-1].line === t.line) continue;
      if (['(','if','while','&&','|','&'].includes(at(i-1))) continue;
      const last = at(i+1) === '(' ? tokens[i+1].pair : i+1;
      if ([':', '='].includes(at(last+1))) {
        observe(patternLine(tokens,i+1,last,name),i,t.block,blockEnd);
      }
    } else if (t.value === 'for' && at(i+1) === '(') {
      const last = at(i+2) === '(' ? tokens[i+2].pair : i+2;
      const loop = tokens[i+1].pair + 1;
      if (at(last+1) === 'in' && at(loop) === '{') {
        observe(patternLine(tokens,i+2,last,name),i,loop,tokens[loop].pair);
      }
    } else if (rule === scopeRule && t.value === '{') {
      observe(lambdaParameterLine(i),i,i,t.pair);
    } else if (t.value === '{' && at(i+1) === name && at(i+2) === ':' &&
        identifier.test(at(i+3) ?? '') && at(i+4) === '=>') {
      observe(tokens[i+1].line,i,i,t.pair);
    }
  }
  return {closed,later};
}

// A single insertion, deletion, replacement or adjacent transposition. Limit
// candidates to legible names; short names commonly coincide by chance.
function nearSpelling(left,right) {
  const a = Array.from(left), b = Array.from(right);
  if (Math.min(a.length,b.length) < 4 || Math.abs(a.length-b.length) > 1 || left === right) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    const [short,long] = a.length < b.length ? [a,b] : [b,a];
    return short.slice(i).every((c,k)=>c === long[i+k+1]);
  }
  if (a.slice(i+1).every((c,k)=>c === b[i+1+k])) return true;
  return a[i] === b[i+1] && a[i+1] === b[i] && a.slice(i+2).every((c,k)=>c === b[i+2+k]);
}

function similarFunction(tokens,name) {
  let match = null;
  for (let i = 0; i < tokens.length-2; i++) {
    if (tokens[i].block !== -1 || tokens[i].value !== 'func' || !['(','<'].includes(tokens[i+2].value)) continue;
    const candidate = tokens[i+1];
    if (!identifier.test(candidate.value) || !nearSpelling(name,candidate.value)) continue;
    if (match) return null;
    match = {name:candidate.value,line:candidate.line};
  }
  return match;
}

export function scopeGuidance(source, diagnostics, rule = scopeRule) {
  if (!isScopeRule(rule)) return null;
  if (diagnostics.length !== 1 || source.length > 65536) return null;
  const [d] = diagnostics;
  if (d.severity !== 'error' || d.code !== 'sema_undeclared_identifier' || !d.canLocate) return null;
  const name = /^undeclared identifier '([^']+)'$/.exec(d.message)?.[1];
  if (!name || !identifier.test(name)) return null;
  const tokens = scan(source);
  if (!tokens) return null;
  const lineStart = tokens.find(t => t.line === d.line)?.lineStart;
  if (lineStart === undefined || !Number.isInteger(d.column) || d.column < 1) return null;
  // cjc reports a one-based UTF-8 byte column, including non-ASCII prefixes.
  const nextLine = source.indexOf('\n',lineStart);
  const lineBytes = encoder.encode(source.slice(lineStart,nextLine < 0 ? source.length : nextLine));
  if (d.column > lineBytes.length || (lineBytes[d.column-1] & 0xc0) === 0x80) return null;
  const prefix = new TextDecoder('utf-8',{ignoreBOM:true}).decode(lineBytes.subarray(0,d.column-1));
  const use = tokens.findIndex(t => t.start === lineStart + prefix.length && t.value === name);
  if (use < 0) return null;
  const observation = inspect(tokens,use,name,rule);
  if (!observation) return null;
  const {closed,later} = observation;
  const diagnostic = (d.code + ' undeclared identifier ' + d.hint).trim();
  if (rule === scopeRule && tokens[use+1]?.value === '(' && tokens[use-1]?.value !== '.') {
    const cue = '调用函数 函数名 实参 参数列表 函数定义 f(arg1, arg2, ..., argn)';
    return {name,role:'call',similar:closed || later ? null : similarFunction(tokens,name),closed,later,
      query:(diagnostic + '\n' + cue).slice(0,2000).trim()};
  }
  const cue = [closed && cues.closed,later && cues.later].filter(Boolean).join(' ') || cues.general;
  return {name,closed,later,query:(diagnostic + '\n' + cue).slice(0,2000).trim()};
}
