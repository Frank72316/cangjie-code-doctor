// Read-only. Input is a saved cjc diagnostic or a verified local check ID.
// The bridge receives two byte strings on stdin, never user-supplied paths.
import {isDeepStrictEqual} from 'node:util';
import {readRecord, compileView} from '../web/report.mjs';
import {localDiagnosticRecord} from '../web/local-check.mjs';
import {argumentPrompt} from '../web/cjdiag-argument.mjs';
import {runLocalProcess} from './local-process.mjs';
import {installedBridge, release} from './cjdiag-release.mjs';
import {partName} from '../web/together.mjs';

const reject = (message,status=422)=>Object.assign(new Error(message),{status});
const unavailable = ()=>reject('本地诊断说明暂不可用，请查看编译器原文。',503);
const hex = text=>Buffer.from(text,'utf8').toString('hex');
const sdk = /^Cangjie Compiler: 1\.0\.5(?:\s|$)/;
const rawOutput = p=>{
  if (!p || p.reason || p.signal || p.exitCode !== 0 || p.stderr) throw unavailable();
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(p.stdout,'base64')).trim();
};

async function readInput(input, checks) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).length!==1)
    throw reject('请提交一份诊断记录或一个本机验证编号。',400);
  let record;
  if (Object.hasOwn(input,'checkId')) {
    if (typeof input.checkId !== 'string' || !/^[a-f0-9]{32}$/.test(input.checkId)) throw reject('验证编号无效。',400);
    try {
      const check = await checks.get(input.checkId);
      if (check.checkId !== input.checkId) throw Error();
      record = localDiagnosticRecord(check);
    } catch { throw reject('无法核对本机验证记录，请重新验证。'); }
    if (!record) throw reject('这次验证没有完整的编译错误。');
  } else {
    record = input.record;
    if (!record || record.producer === 'trusted-local-check' || Object.hasOwn(record,'checkId'))
      throw reject('请使用本机验证编号核对修改后的报错。',400);
  }
  try { record = await readRecord(JSON.stringify(record)); }
  catch { throw reject('无法核对诊断记录与源码。'); }
  const view = compileView(record);
  const c = record.compiler;
  if (!sdk.test(c.version) || !['compile_failed','compile_passed'].includes(view.status) ||
      view.parseState!=='complete' || c.timedOut || !view.diagnostics.length || view.diagnostics.length>32 ||
      !view.diagnostics.every(d=>d.canLocate && d.column>0) ||
      ![record.source.text,c.stderr,c.stdout].every(s=>s.isWellFormed()))
    throw reject('只支持仓颉 1.0.5 当前文件的完整诊断，最多 32 条。');
  if (record.producer === 'cangjie-core') {
    // Check the raw stream independently of the supplied normalized fields.
    const raw = compileView({...record,producer:undefined});
    if (raw.status!==view.status || raw.parseState!==view.parseState || !isDeepStrictEqual(view.diagnostics,raw.diagnostics))
      throw reject('原始报错与记录中的诊断不一致。');
  }
  return {record,view};
}

function validate(data,record,view) {
  const sameIssue = (issue,i)=>{
    const d=view.diagnostics[i];
    if(issue && Object.hasOwn(issue,'choices')){
      const keys=new Set();
      if(data.issues.length!==1 || data.status!=='compile_failed' || data.parseState!=='complete' ||
         data.repairPlan?.state!=='none' || issue.suggestion!==null || issue.severity!=='error' ||
         !issue.matched || !Array.isArray(issue.choices) || !issue.choices.length || issue.choices.length>6)return false;
      for(const item of issue.choices){
        if(!item || !['kind','title','reason','before','after'].every(k=>typeof item[k]==='string' &&
            item[k].length>0 && item[k].length<=150) || keys.has(item.kind) ||
            !/^(?:print_(?:number|text|bool)|if_(?:positive|nonzero|zero|negative)|index_[0-5])$/.test(item.kind) ||
            !['start','end'].every(k=>item.range?.[k]?.line===d.line-1 &&
              Number.isSafeInteger(item.range[k].character) && item.range[k].character>=0) ||
            item.range.end.character<=item.range.start.character)return false;
        keys.add(item.kind);
      }
    }
    return issue && ['code','severity','line','column'].every(k=>d[k]===issue[k]) &&
      ['identifier','title','reason','action'].every(k=>typeof issue[k]==='string') && typeof issue.matched==='boolean';
  };
  if (data?.schemaVersion!==1 || data.libraryVersion!==release.version || data.status!==view.status ||
      data.parseState!==view.parseState || data.exitCode!==record.compiler.exitCode ||
      data.diagnosticCount!==view.diagnostics.length || !Array.isArray(data.issues) ||
      data.issues.length!==view.diagnostics.length || !data.issues.every(sameIssue) || !Array.isArray(data.evidence))
    throw unavailable();
  const plan=data.repairPlan;
  const suggested=data.issues.filter(x=>x.severity==='error' && x.suggestion).length;
  if (!plan || !['none','ready','overlap','stale','limit_exceeded','incomplete','too_large'].includes(plan.state) ||
      !Number.isSafeInteger(plan.count) || !Number.isSafeInteger(plan.covered) ||
      (plan.state==='ready'
        ? data.status!=='compile_failed' || plan.count<1 || plan.count>8 ||
          plan.count>plan.covered || plan.covered!==suggested
        : plan.count!==0 || plan.covered!==0 || (plan.state==='none' && suggested!==0)))
    throw unavailable();
  // Keep the diagnostic if the editor cannot validate an optional input prompt.
  // Only a single unambiguous request may open a value field.
  if(data.issues.some(issue=>Object.hasOwn(issue,'argument'))){
    const text=record.source.text.replace(/\r\n?/g,'\n');
    if(plan.state!=='none' || !data.issues[0].matched || !argumentPrompt(text,text,data)){
      for(const issue of data.issues)delete issue.argument;
    }
  }
  return {...data,sourceSha256:record.source.sha256,...(record.checkId ? {checkId:record.checkId} : {})};
}

// Require each link to be present in this exact cjc capture. Never infer
// one from a matching function name in another file.
function verifyProgram(raw,report){
  const original=raw.trim()?JSON.parse(raw).Diags:[];
  if(!Array.isArray(original) || report.issues.length!==Math.min(64,original.length) ||
     report.truncated!==(original.length>64))throw unavailable();
  const matches=(point,p)=>p && p.File===partName(point.part-1) &&
    p.Line===point.line && p.Column===point.column;
  for(const [i,issue] of report.issues.entries()){
    const d=original[i];
    if(d.DiagKind!==issue.code || d.Severity!==issue.severity ||
       (issue.location && !matches(issue.location,d.Location)))throw unavailable();
    for(const ref of issue.references){
      const secondary=[...(d.Notes??[]).map(n=>[n.MainHint?.Range,n.Message]),
        ...(d.OtherHints??[]).map(h=>[h.Range,''])];
      if(!secondary.some(([range,text])=>{
        if(!matches(ref,range?.Begin) || range.End?.File!==range.Begin.File)return false;
        if(ref.role==='candidate')return text==='found candidate';
        if(ref.role==='conflict')return text==='conflict with the declaration';
        if(ref.role==='package')return d.DiagKind==='package_multiple_package_declarations' &&
          text?.startsWith('another different package declaration ');
        return ref.role==='related';
      }))throw unavailable();
    }
  }
  return report;
}

export async function openCjdiag(root,{run=runLocalProcess,locate=installedBridge}={}) {
  let file;
  try {
    file=await locate(root);
    const result=await run(file.executable,['--version'],{cwd:file.dir,timeout:4000,maxOutput:1024,sdkLibraries:true});
    if (rawOutput(result)!==release.version) return null;
  } catch { return null; }
  let running=0;
  return {
    health:{available:true,version:release.version},
    // Only invoked on the local compiler's output for this same request.
    async explainTogether(sources,compiler,signal){
      if(running>=2)throw reject('正在解析其他记录，请稍后重试。',429);
      const raw=compiler.stderr+compiler.stdout;
      const stdin=[compiler.exitCode,hex(raw),...sources.map(s=>hex(s.text)),'end'].join('\n');
      running++;
      try{
        const result=await run(file.executable,['--explain-together'],{
          cwd:file.dir,stdin,timeout:8000,maxOutput:1024*1024,signal,sdkLibraries:true
        });
        return verifyProgram(raw,JSON.parse(rawOutput(result)));
      }catch{
        if(signal?.aborted)throw reject('已经取消本次编译。',409);
        throw reject('未取得可核对的多文件诊断，请检查本机编译环境并重试。',422);
      }finally{running--;}
    },
    async explain(input,{checks,signal}={}) {
      const {record,view}=await readInput(input,checks);
      if (running>=2) throw reject('正在解析其他记录，请稍后重试。',429);
      const {compiler:c,source}=record;
      const stdin=[c.exitCode,hex(source.text),hex(c.stderr+c.stdout),'end'].join('\n');
      running++;
      try {
        const result=await run(file.executable,['--explain'],{
          cwd:file.dir,stdin,timeout:5000,maxOutput:256*1024,signal,sdkLibraries:true
        });
        return validate(JSON.parse(rawOutput(result)),record,view);
      } catch { throw unavailable(); }
      finally { running--; }
    }
  };
}
