// Doctor consumes a pinned release of the independent MIT library. No automatic
// checkout, no path or version selection through the HTTP interface.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

export const release = Object.freeze({
  version:'0.9.0',
  commit:'e51877a0e2d807300a8779bd063aa0806be3583b',
  sourceDigest:'6acc32dd61325f5a9e9e652e74aeb254d4eeb3be478046bf29dec892efcbee5a',
  origin:'https://gitcode.com/A72316/cjdiag.git'
});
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
