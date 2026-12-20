// Reading aids only: no candidate answers, corpus edits, reranking or AI calls.
// Quotes must occur verbatim in this retrieval's returned documents.
import { isScopeRule, scopeGuidance, scopeRule } from './scope-guidance.mjs';

// Local reading labels only. The signed source text, title and order stay intact.
const readingTopics = new Map([
  ['variables-initialization', '初始值的类型'],
  ['immutable-variable', '给不可变变量再次赋值']
]);
export function documentHeading(hit) {
  const topic = readingTopics.get(hit.id);
  if (topic && hit.section === '变量') return hit.section + ' · ' + topic;
  return hit.section === hit.title ? hit.title : hit.section + ' · ' + hit.title;
}

// Keep diagnostic advice available even when the user is exploring unrelated
// keywords. No manual search hit is treated as an official rule for this error.
export function localDiagnosticTips(diagnostics, source) {
  return documentGuide({queryOrigin:scopeRule,results:[]}, diagnostics, source);
}
export function documentGuide(evidence, diagnostics, source) {
  if (evidence.queryOrigin !== 'diagnostics' && !isScopeRule(evidence.queryOrigin)) return [];
  const context = isScopeRule(evidence.queryOrigin) ? scopeGuidance(source,diagnostics,evidence.queryOrigin) : null;
  const lines = source.split(/\r?\n/);
  return diagnostics.filter(d => d.severity === 'error').map(d => {
    const line = d.canLocate ? d.line : null;
    const code = line ? lines[line - 1] || '' : '';
    const declarations = [];
    let title = '先核对这条报错', meaning = d.message, check = '', rules = [];
    const types = d.hint.match(/^expected '([^']+)', found '([^']+)'$/);
    if (d.code === 'sema_mismatched_types' && types) {
      const display = t => t === 'Struct-String' ? 'String（字符串）' : t;
      title = `这里需要 ${display(types[1])}，实际是 ${display(types[2])}`;
      meaning = '';
      // Only apply the initialization rule to a single-line declaration whose
      // reported column is inside the RHS. Other type errors retain generic advice.
      const declaration = code.match(/^\s*(?:let|var)\s+[\p{L}_][\p{L}\p{N}_]*\s*:\s*[\w<>]+\s*=/u);
      if (declaration && d.column > declaration[0].length && !code.slice(declaration[0].length).includes(';')) {
        check = '核对等号两边：左边声明的类型，要与右边的值一致。按题目要求决定改初始值还是改类型。';
        rules.push(['variables-initialization', '如果标注了变量类型，需要保证初始值类型和变量类型一致。', '变量声明与初始值要一致']);
      } else {
        check = '检查报错位置的值，以及接收它的变量、函数参数或返回值要求的类型。先确认程序需要什么值，再决定改值还是改类型声明。';
      }
      if (types[1] === 'Int64') {
        meaning = 'Int64 表示 64 位有符号整数。64 指存储位数。有符号表示它能存放负数（如 -3）、零和正数。';
      }
      if (types[2] === 'Struct-String') {
        rules.push(['string-literals', '**单行字符串字面量**的内容定义在一对单引号或一对双引号之内', '引号里的内容是字符串']);
      }
      if (types.includes('Struct-String')) {
        check += ' 引号里的文本不会自动变成整数，不能直接套用数值转换示例。';
      }
    } else if (d.code === 'sema_wrong_number_of_arguments') {
      const count = d.hint.match(/^expected (\d+) arguments?, found (\d+)$/);
      title = count ? `这次调用需要 ${count[1]} 个参数，实际传了 ${count[2]} 个` : '函数调用的参数数量不对';
      meaning = '把报错处的调用，与它对应的函数定义放在一起看。';
      check = '逐项核对括号里的参数数量、顺序和含义；缺少的值要按程序要求补齐。有默认值的命名参数需单独核对，不要随意填一个数。';
      rules = [['function-call', '函数调用的形式为 `f(arg1, arg2, ..., argn)`。', '按函数定义核对调用参数'],
        ['function-definition', '参数列表定义在一对圆括号内（多个参数间使用逗号分隔）', '在函数定义的括号里找参数列表']];
    } else if (d.code === 'sema_undeclared_identifier') {
      const name = d.message.match(/^undeclared identifier '([^']+)'$/)?.[1];
      title = name ? `这里找不到「${name}」的声明` : '这里使用了未声明的名字';
      meaning = '编译器在当前位置无法找到这个名字；不一定只是漏写变量。';
      check = '先检查名字是否拼错、是否已经声明，再检查声明是否在当前可见的作用域内。若它应表示计算结果，先定义并计算它，再使用。';
      rules = [['local-variable-scope', '它的作用域从其定义之后开始到函数体结束。', '局部变量必须先定义，再使用'],
        ['lexical-scope', '当前作用域中定义的程序元素与名字的绑定关系，在当前作用域和其内层作用域中是有效的，可以通过此名字直接访问对应的程序元素。', '检查这个名字是否在可见范围内定义']];
      if (context?.role === 'call') {
        title = `这里要调用的「${name}」找不到`;
        meaning = `第 ${line} 行在「${name}」后面写了括号，程序要在这里发起一次调用。`;
        check = '先核对要调用的函数、构造器或函数类型变量的名字，再检查它在这里是否可见，以及括号里的实参是否符合定义。';
        for (const number of new Set([context.closed,context.later].filter(Boolean))) {
          const position = number === context.closed ? '在已经结束的代码块中' : '排在这次调用之后';
          meaning += ` 第 ${number} 行的同名声明${position}。请核对它保存的是函数还是普通值。`;
          declarations.push({line:number,code:lines[number-1].trim()});
        }
        if (context.similar) {
          const candidate = context.similar;
          meaning += ` 本文件第 ${candidate.line} 行有一个拼写接近的函数「${candidate.name}」。`;
          declarations.push({line:candidate.line,code:lines[candidate.line-1].trim()});
          check = '对照这个函数的用途和参数。确认它就是你想调用的函数后，再改调用处的拼写。';
        }
        rules = [['function-call','函数调用的形式为 `f(arg1, arg2, ..., argn)`。','对照调用处的名字和实参'],
          ['function-definition','`func` 之后依次是函数名、参数列表、可选的函数返回值类型、函数体。','在定义处核对函数名和参数']];
      } else if (context) {
        const {closed,later} = context;
        const clues = [];
        rules = [];
        if (closed) {
          clues.push(`第 ${closed} 行定义了同名的「${name}」，到报错处时，那段代码的作用域已经结束。`);
          rules.push(['lexical-scope','内层作用域中定义的程序元素与名字的绑定关系，在外层作用域中无效。','内层定义的名字在外面不可见']);
        }
        if (later) {
          clues.push(`第 ${later} 行${closed ? '也有' : '有'}「${name}」的声明，排在第 ${line} 行的使用之后。`);
          rules.push(['local-variable-scope','它的作用域从其定义之后开始到函数体结束。','局部变量从定义之后才可用']);
        }
        meaning = clues.join(' ');
        for (const number of new Set([closed,later].filter(Boolean))) {
          declarations.push({line:number,code:lines[number-1].trim()});
        }
        if (closed && later) check = '先确定报错行需要哪个值。若要用前一段代码算出的值，检查它在哪里可见；若要用后面定义的值，检查能否先计算再使用。';
        else if (closed) check = '确认这里是否确实需要那段代码里的值。如果需要，检查使用位置，或把结果保存在两处都能访问的变量里。';
        else if (later) check = '比较这两行：如果报错行需要后面算出的值，先确认计算所需的数据已经就绪，再调整声明和使用的顺序。';
        else {
          check = `先核对「${name}」的拼写和大小写，再找它应该在哪里取得值。如果需要新建变量，请在使用前定义并赋值。`;
          rules.push(['variables-initialization','修饰符 变量名: 变量类型 = 初始值','新建变量时核对名字、类型和初始值']);
        }
      }
      // A bare name on the RHS of a simple integer declaration is easy to
      // confuse with a literal. Retain any stronger scope or call evidence.
      const initializer = code.match(/^\s*(?:let|var)\s+[\p{L}_][\p{L}\p{N}_]*\s*:\s*Int64\s*=\s*([\p{L}_][\p{L}\p{N}_]*)\s*$/u);
      if (initializer && initializer[1] === name && !context?.closed && !context?.later) {
        meaning = '等号左边要求一个 Int64 整数。';
        check = '去掉引号后，编译器会把「' + name + '」当作名字来查找。要直接写整数，请用数字。8 只是示例值，实际数值请按题目要求填写。要引用变量，请先确认它已声明并且在这里可见。';
      }
    }
    const quotes = rules.flatMap(([id, quote, label]) => {
      const result = evidence.results.find(r => r.id === id && r.text.includes(quote));
      return result ? [{id, quote, label, url: result.url, section: result.section}] : [];
    });
    return {line, code, title, meaning, declarations, check, quotes, diagnostic: `${d.code}: ${d.message}${d.hint ? '\n' + d.hint : ''}`};
  });
}

// Small text-only Markdown reader. Never interprets HTML, links or images.
// Exact original text remains in the persisted JSON and a separate disclosure.
export function appendDocumentText(parent, text, doc = document) {
  const inline = (target, value) => {
    for (const part of value.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g)) {
      const tag = part.startsWith('`') && part.endsWith('`') ? 'code'
        : part.startsWith('**') && part.endsWith('**') ? 'strong' : null;
      const el = doc.createElement(tag || 'span');
      el.textContent = tag === 'code' ? part.slice(1,-1) : tag === 'strong' ? part.slice(2,-2) : part;
      target.append(el);
    }
  };
  let code = null;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      if (code) code = null;
      else { const pre = doc.createElement('pre'); code = doc.createElement('code'); pre.append(code); parent.append(pre); }
    } else if (code) code.textContent += line + '\n';
    else if (line.trim() && !/^\s*<!--.*-->\s*$/.test(line)) {
      const p = doc.createElement(/^#{1,6} /.test(line) ? 'h4' : 'p');
      inline(p, line.replace(/^#{1,6} /,'').replace(/^>\s?/,'')); parent.append(p);
    }
  }
}
