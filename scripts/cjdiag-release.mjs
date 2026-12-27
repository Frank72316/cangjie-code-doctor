// Doctor consumes a pinned release of the independent MIT library. No automatic
// checkout, no path or version selection through the HTTP interface.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

export const release = Object.freeze({
  version:'0.10.0',
  commit:'71503759454eed68f0e2190726aa12a86b251621',
  sourceDigest:'d55d61d36c27815afb11dfc9dd0eb055e21c783e28547abbe015d0a965c49613',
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
