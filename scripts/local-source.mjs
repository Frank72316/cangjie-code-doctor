// Only compile manually confirmed, trusted source snapshots. This module never invokes the
// build artifact, package manager, model or a command supplied by the client.
import {lstat,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {dirname,basename,join} from 'node:path';
import {tmpdir} from 'node:os';
import {sourceSnapshot,readSourceResult} from '../web/source-capture.mjs';
import {MAX_SOURCE_BYTES} from '../web/report.mjs';
import {togetherSources,readTogether,partName} from '../web/together.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const exact=(x,keys)=>x!==null && typeof x==='object' && !Array.isArray(x) &&
  keys.length===Object.keys(x).length && keys.every(key=>Object.hasOwn(x,key));
const decode=s=>new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(s,'base64'));
const prefix='doctor-source-';
async function checkedScratch(root,cwd){
  const stat=await lstat(cwd);
  if(dirname(cwd)!==root || !/^doctor-source-[A-Za-z0-9]{6}$/.test(basename(cwd)) ||
      !stat.isDirectory() || stat.isSymbolicLink() || await realpath(cwd)!==cwd)
    throw fail(500,'无法确认本次临时目录，已停止操作。');
}

export const captureLimit=6*MAX_SOURCE_BYTES+2048;
export function canCapture(service){
  return Boolean(service?.health?.available && service.bridge?.compiler && service.runner &&
    /^Cangjie Compiler: 1\.0\.5(?:\s|$)/.test(service.bridge.health.compilerVersion));
}

export async function captureSource(service,input,signal){
  if(!exact(input,['source','confirmed']) || input.confirmed!==true ||
     !exact(input.source,['name','text','sha256']) || typeof input.source.sha256!=='string')
    throw fail(400,'只接受已确认的单文件内容、显示名称和摘要。');
  if(!canCapture(service))throw fail(503,'请检查本机仓颉 1.0.5 编译环境。');
  const {name,text,sha256}=input.source;
  let source;
  try{source=await sourceSnapshot(name,text);}catch(e){throw fail(400,e.message);}
  if(source.sha256!==sha256)throw fail(422,'文件已经改变，请重新确认编译。');
  return compileSnapshots(service,[source],signal,async compiler=>{
    const record={schemaVersion:1,kind:'trusted-development-capture',producer:'trusted-local-source',
      capturedAt:new Date().toISOString(),source,compiler:{...compiler,inputName:'input.cj'},
      execution:{attempted:false,testStatus:'not_run'}};
    try{return await readSourceResult(record,source);}
    catch{throw fail(422,'未取得可核对的编译结果。请确认文件可作为独立的仓颉单文件编译。');}
  });
}

export async function captureTogether(service,cjdiag,input,signal){
  if(!exact(input,['sources','confirmed']) || input.confirmed!==true ||
      !Array.isArray(input.sources) || !input.sources.every(s=>exact(s,['text','sha256'])))
    throw fail(400,'请只提交已确认的整组代码和摘要。');
  if(!canCapture(service)||!cjdiag?.health?.available || typeof cjdiag.explainTogether!=='function')
    throw fail(503,'本机仓颉环境或多文件诊断未就绪。');
  let sources;
  try{sources=await togetherSources(input.sources.map(s=>s.text));}catch(e){throw fail(400,e.message);}
  if(!sources.every((s,i)=>s.sha256===input.sources[i].sha256))
    throw fail(422,'部分文件已经改变，请重新确认。');
  return compileSnapshots(service,sources,signal,async compiler=>{
    if(compiler.artifactCreated!==(compiler.exitCode===0) || (compiler.stderr.trim() && compiler.stdout.trim()))
      throw fail(422,'编译状态与产物不一致，未显示整组结果。');
    const response=await cjdiag.explainTogether(sources,compiler,signal);
    if(signal?.aborted)throw fail(409,'已经取消本次编译。');
    try{
      if(response.exitCode!==compiler.exitCode)throw Error();
      return readTogether({...response,executed:false,hashes:sources.map(s=>s.sha256)},sources,cjdiag.health.version);
    }catch{throw fail(422,'诊断与这组代码不一致，请重新编译。');}
  });
}

async function compileSnapshots(service,sources,signal,consume){
  const {bridge,runner}=service;
  if(bridge.busy)throw fail(409,'本机已有任务，请等待完成。');
  if(signal?.aborted)throw fail(409,'已经取消本次编译。');
  bridge.busy=true;
  try{
    const root=await realpath(tmpdir());
    const cwd=await mkdtemp(join(root,prefix));
    try{
      await checkedScratch(root,cwd);
      const single=sources.length===1;
      const names=single?['input.cj']:sources.map((_,i)=>partName(i));
      for(const [i,name] of names.entries())
        await writeFile(join(cwd,name),sources[i].text,{flag:'wx',mode:0o600});
      if(signal?.aborted)throw fail(409,'已经取消本次编译。');
      const result=await runner(bridge.compiler,
        ['--diagnostic-format=json','--error-count-limit',single?'8':'16',...names,'-o','program.exe'],
        {cwd,timeout:60000,maxOutput:1048576,signal});
      if(signal?.aborted || result.reason==='cancelled')throw fail(409,'已经取消本次编译。');
      if(result.reason==='timeout')throw fail(504,'编译超过 60 秒，请检查源码或编译环境。');
      if(result.reason==='output_limit')throw fail(422,'编译器输出过长，请缩小程序后重试。');
      if(result.reason || result.signal || ![0,1].includes(result.exitCode))
        throw fail(503,'编译器异常退出。本次无法判断源码是否正确。');
      const artifact=await lstat(join(cwd,'program.exe')).catch(e=>{
        if(e.code!=='ENOENT')throw e;
        return null;
      });
      if(artifact && (!artifact.isFile() || artifact.isSymbolicLink()))
        throw fail(503,'编译产物无效，无法确认本次编译。');
      for(const [i,name] of names.entries()){
        const path=join(cwd,name),info=await lstat(path);
        if(!info.isFile() || info.isSymbolicLink() || info.size>MAX_SOURCE_BYTES ||
           !Buffer.from(sources[i].text).equals(await readFile(path)))
          throw fail(422,'临时副本已变化，请重新编译。');
      }
      if(!single && artifact && !artifact.size)throw fail(422,'整组编译未生成有效产物。');
      return await consume({version:bridge.health.compilerVersion,exitCode:result.exitCode,timedOut:false,
        artifactCreated:Boolean(artifact),stdout:decode(result.stdout),stderr:decode(result.stderr)});
    }finally{
      await checkedScratch(root,cwd);
      await rm(cwd,{recursive:true,force:false,maxRetries:3,retryDelay:120});
    }
  }catch(e){
    if(e.status)throw e;
    throw fail(500,'本次编译或临时文件清理未能完成，未载入新结果。');
  }finally{bridge.busy=false;}
}
