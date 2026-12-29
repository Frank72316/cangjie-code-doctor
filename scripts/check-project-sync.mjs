// Read-only verification. No credentials, repository files or source text enter the report.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {resolve, join} from 'node:path';
import {release,editorRelease,batchRelease} from './cjdiag-release.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const lib = resolve(process.argv[2] ?? join(root, '..', 'cjdiag'));
const projects = [['cangjie-code-doctor', root], ['cjdiag', lib]];
const platforms = [['GitCode', 'https://gitcode.com/A72316/'], ['GitHub', 'https://github.com/Frank72316/']];
const exec = promisify(execFile);
async function git(cwd, ...args) {
  const {stdout} = await exec('git', args, {cwd, windowsHide: true, timeout: 45000,
    env: {...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never'}});
  return stdout.trim();
}

async function project(name, path) {
  const [commit, committedAt] = (await git(path, 'show', '-s', '--format=%H %cI', 'HEAD')).split(' ');
  const logBlob = await git(path, 'rev-parse', 'HEAD:docs/cjdiag-progress.md');
  // A docs or adapter commit on main must not silently skip the tag Doctor uses.
  const tags=[];
  if(name==='cjdiag') {
    const pinned='v'+release.version;
    assert.match(pinned,/^v\d+\.\d+\.\d+$/);
    assert.match(release.commit,/^[a-f0-9]{40}$/);
    assert.equal(await git(path,'rev-parse','refs/tags/'+pinned+'^{commit}'),release.commit,'Pinned tag');
    await git(path,'merge-base','--is-ancestor',release.commit,commit);
    const local=(await git(path,'tag','--points-at',commit)).split('\n').filter(t=>/^v\d+\.\d+\.\d+$/.test(t));
    assert.match(editorRelease.tag,/^vscode-v\d+\.\d+\.\d+$/);
    assert.match(editorRelease.commit,/^[a-f0-9]{40}$/);
    assert.equal(await git(path,'rev-parse','refs/tags/'+editorRelease.tag+'^{commit}'),editorRelease.commit,'Editor tag');
    await git(path,'merge-base','--is-ancestor',editorRelease.commit,commit);
    assert.match(batchRelease.tag,/^batch-v\d+\.\d+\.\d+$/);
    assert.match(batchRelease.commit,/^[a-f0-9]{40}$/);
    assert.equal(await git(path,'rev-parse','refs/tags/'+batchRelease.tag+'^{commit}'),batchRelease.commit,'Batch consumer tag');
    await git(path,'merge-base','--is-ancestor',batchRelease.commit,commit);
    for(const part of ['src','cjpm.toml','LICENSE']){
      assert.equal(await git(path,'rev-parse',batchRelease.commit+':'+part),await git(path,'rev-parse',release.commit+':'+part));
    }
    tags.push(...new Set([pinned,editorRelease.tag,batchRelease.tag,...local]));
  }
  const endpoints = await Promise.all(platforms.map(async ([platform, base]) => {
    const url = base + name;
    const refs = await git(path, 'ls-remote', '--symref', url + '.git', 'HEAD', 'refs/heads/main',
      ...tags.map(t => 'refs/tags/' + t + '*'));
    const remote = Object.fromEntries(refs.split(/\r?\n/).map(line => line.split('\t')).map(([id, ref]) => [ref,id]));
    assert.ok(refs.includes('ref: refs/heads/main\tHEAD'), platform + ' ' + name + ' default branch');
    assert.equal(remote['refs/heads/main'], commit, platform + ' ' + name + ' main');
    assert.equal(remote.HEAD, commit, platform + ' ' + name + ' HEAD');
    for (const tag of tags) {
      const ref = 'refs/tags/' + tag;
      assert.equal(remote[ref], await git(path, 'rev-parse', ref), platform + ' ' + tag);
      const target=tag===batchRelease.tag?batchRelease.commit:tag===editorRelease.tag?editorRelease.commit:
        tag==='v'+release.version?release.commit:commit;
      assert.equal(remote[ref + '^{}'] ?? remote[ref], target, platform + ' ' + tag + ' commit');
    }
    return {platform, url, main: remote.HEAD, tags};
  }));
  const pinned=name==='cjdiag'?{dependency:{version:release.version,commit:release.commit},editor:editorRelease,batch:batchRelease}:{};
  return {name, commit, committedAt, logBlob, ...pinned, endpoints};
}

const results = await Promise.all(projects.map(([name,path]) => project(name,path)));
assert.equal(results[0].logBlob, results[1].logBlob, 'Cross-project progress log differs');
console.log(JSON.stringify({verifiedAt: new Date().toISOString(), projects: results}, null, 2));
