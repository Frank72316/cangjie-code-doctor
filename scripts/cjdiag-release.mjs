// Doctor consumes a pinned release of the independent MIT library. No automatic
// checkout, no path or version selection through the HTTP interface.
import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';

export const release = Object.freeze({
  version:'0.14.0',
  commit:'2d59ec3a6965a3ffb29633f6c5a3f3dd8d0fd09b',
  sourceDigest:'fd810a75240a48c467d073a001723285c7ed2ad09ff3418a69b2379914bddef2',
  origin:'https://gitcode.com/A72316/cjdiag.git'
});
// The extension is released independently. Doctor links to the guide but does not load the VSIX.
export const editorRelease = Object.freeze({tag:'vscode-v0.2.1',commit:'2d59ec3a6965a3ffb29633f6c5a3f3dd8d0fd09b'});
// Batch and shared-program examples are versioned independently of the library API.
export const batchRelease = Object.freeze({tag:'batch-v0.3.0',commit:'2d59ec3a6965a3ffb29633f6c5a3f3dd8d0fd09b'});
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

// This is the exact, deterministic source-only archive built from v0.14.0.
// The HTTP route never accepts a path or version from a request.
export const starterName='cjdiag-starter-0.14.0.zip';
export const starterHash='b31e69529ad2e8aad28323c630ab90d3a729819490956e0ce5403d31d9f4f574';
export const starterSize=260838;
export const batchName='cjdiag-batch-0.3.0.zip';
export const batchHash='1cc9c6d78528f643fa5b45d3d12330bc3eafd8048473afa0a061d2e11410d1bf';
export const batchSize=274911;
export function readStarter(file=join(process.cwd(),'target','debug',starterName)){
  return readProject(file,starterSize,starterHash);
}
export function readBatchProject(file=join(process.cwd(),'target','debug',batchName)){
  return readProject(file,batchSize,batchHash);
}
async function readProject(file,size,hash){
  const info=await lstat(file);
  if(!info.isFile() || info.size!==size)throw Error('cjdiag 示例工程缺失或不完整。');
  const data=await readFile(file);
  if(createHash('sha256').update(data).digest('hex')!==hash)throw Error('cjdiag 示例工程版本不一致。');
  return data;
}
