// Doctor consumes a pinned release of the independent MIT library. No automatic
// checkout, no path or version selection through the HTTP interface.
import {createHash} from 'node:crypto';
import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';

export const release = Object.freeze({
  version:'0.13.0',
  commit:'370938a2e34ad98966a5ddb970fc96112645b056',
  sourceDigest:'15537dae4b49b85a731680ebe5bc607505df2ce9a0ce03d8c0c8d6a83d75dc3c',
  origin:'https://gitcode.com/A72316/cjdiag.git'
});
// The extension is released independently. Doctor links to the guide but does not load the VSIX.
export const editorRelease = Object.freeze({tag:'vscode-v0.2.0',commit:'370938a2e34ad98966a5ddb970fc96112645b056'});
// Separate application of the same cjdiag API. No change to the library pin.
export const batchRelease = Object.freeze({tag:'batch-v0.1.0',commit:'6f28ef63ec18865c491961993f9dfdae9668d824'});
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

// This is the exact, deterministic source-only archive built from v0.13.0.
// The HTTP route never accepts a path or version from a request.
export const starterName='cjdiag-starter-0.13.0.zip';
export const starterHash='83430b3783a36b961de144381b65e8da17e0f0d819a59dc19211dd222597bee0';
export async function readStarter(file=join(process.cwd(),'target','debug',starterName)){
  const info=await lstat(file);
  if(!info.isFile() || info.size!==250442)throw Error('cjdiag 示例工程缺失或不完整。');
  const data=await readFile(file);
  if(createHash('sha256').update(data).digest('hex')!==starterHash)throw Error('cjdiag 示例工程版本不一致。');
  return data;
}
