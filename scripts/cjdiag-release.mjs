// Doctor consumes a pinned release of the independent MIT library. No automatic
// checkout, no path or version selection through the HTTP interface.
import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';

export const release = Object.freeze({
  version:'0.12.0',
  commit:'cf9aa74df027cd07b65aacb889198c2e60c9286c',
  sourceDigest:'bad08132600553764e2fb24f6bba33f2190e9b8f98d7df59681bb0a5abdda557',
  origin:'https://gitcode.com/A72316/cjdiag.git'
});
// The extension is released independently. Doctor links to the guide but does not load the VSIX.
export const editorRelease = Object.freeze({tag:'vscode-v0.1.0',commit:'8ad3e1a9a1473cd60a282c5680de7857725319b4'});
export const exeName = 'cjdiag-bridge' + (process.platform === 'win32' ? '.exe' : '');
export const hashFile = async path => createHash('sha256').update(await readFile(path)).digest('hex');

export async function installedBridge(root) {
  const dir = join(root,'target','debug');
  const executable = join(dir,exeName);
  const info = JSON.parse(await readFile(join(dir,'cjdiag-bridge.json'),'utf8'));
  if (!Object.entries(release).every(([k,v])=>info[k] === v) ||
      info.executableDigest !== await hashFile(executable)) throw Error('cjdiag 版本或文件校验不一致，请重新构建。');
  return {dir, executable, info};
}

// This is the exact, deterministic source-only archive built from v0.12.0.
// The HTTP route never accepts a path or version from a request.
export const starterName='cjdiag-starter-0.12.0.zip';
export const starterHash='7f15501b305d8023a06b5638446f62cd1db9fc00189157a8703cebf54eaf42ab';
export async function readStarter(file=join(process.cwd(),'target','debug',starterName)){
  const info=await lstat(file);
  if(!info.isFile() || info.size!==239165)throw Error('cjdiag 示例工程缺失或不完整。');
  const data=await readFile(file);
  if(createHash('sha256').update(data).digest('hex')!==starterHash)throw Error('cjdiag 示例工程版本不一致。');
  return data;
}
