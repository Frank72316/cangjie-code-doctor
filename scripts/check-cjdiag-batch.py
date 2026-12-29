"""Build the fixed source download with the SDK, without running submitted programs."""
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
if len(sys.argv) > 2:
    raise SystemExit('Usage: python3 scripts/check-cjdiag-batch.py [downloaded.zip]')


def run(command, cwd, code=0):
    result = subprocess.run(command, cwd=cwd, capture_output=True, stdin=subprocess.DEVNULL,
                            encoding='utf-8', errors='strict', timeout=150)
    if result.returncode != code:
        raise SystemExit(f'Exit {result.returncode}, expected {code}\n{result.stdout}\n{result.stderr}')
    return result.stdout


# Refuse an arbitrary archive or different sources, even if the name matches.
js = """import {batchName,batchHash,readBatchProject,release} from './scripts/cjdiag-release.mjs';
await readBatchProject(process.argv[1]);
console.log(JSON.stringify([batchName,batchHash,release.version]));"""
info = run(['node', '--input-type=module', '-e', js, *[str(Path(p).resolve()) for p in sys.argv[1:]]], ROOT)
name, expected, version = json.loads(info)
archive = Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else ROOT / 'target/debug' / name
with TemporaryDirectory(prefix='doctor-batch-consumer-') as raw:
    base = Path(raw)
    with ZipFile(archive) as z:
        names = z.namelist()
        if sha256(archive.read_bytes()).hexdigest() != expected or len(names) != 43 or len(set(names)) != len(names):
            raise SystemExit('Unexpected release package')
        if any(not n.startswith('cjdiag-batch/') or '\\' in n or ':' in n or
               any(part in ('', '.', '..') for part in n.split('/')) for n in names) or z.testzip():
            raise SystemExit('Unexpected archive layout')
        z.extractall(base)
    project = base / 'cjdiag-batch'
    if 'cjdiag = { path = "./vendor/cjdiag" }' not in (project / 'cjpm.toml').read_text(encoding='utf-8'):
        raise SystemExit('Expected local dependency')
    run(['cjpm', 'build', '--skip-script'], project)
    program = project / 'target/release/bin' / ('main.exe' if os.name == 'nt' else 'main')
    if os.name == 'nt':
        shutil.copyfile(project / 'cjdiag-batch.exe.manifest', program.with_suffix('.exe.manifest'))
    samples = [project / 'samples' / (s + '.cj') for s in ('ok', 'count', 'add')]
    originals = [s.read_bytes() for s in samples]
    message = run([program, *samples], project, 1)
    if 'three → 3' not in message or '第 2 个参数 b（Int64）' not in message:
        raise SystemExit('Missing contextual next steps')
    summary = json.loads(run([program, '--json', *samples], project, 1))
    rows = [dict(index=i, status='compile_failed' if n else 'compile_passed', firstErrorLine=n)
            for i, n in enumerate([0, 2, 3], 1)]
    if summary != dict(schemaVersion=1, libraryVersion=version, executed=False, total=3,
                       passed=1, failed=2, unchecked=0, items=rows):
        raise SystemExit('Unexpected batch summary')
    if originals != [s.read_bytes() for s in samples]:
        raise SystemExit('Originals changed')
    related = [project / 'samples' / (s + '.cj') for s in ('entry','math')]
    human = run([program, '--together', *related], project, 1)
    problem = json.loads(run([program,'--json','--together', *related], project, 1))
    first = problem['issues'][0]
    if ('候选声明' not in human or problem['executed'] or first['location']['part']!=1 or
            first['references'][0]['part']!=2 or first['references'][0]['role']!='candidate'):
        raise SystemExit('Missing cross-file explanation')
    copy = project / 'fixed.cj'
    copy.write_text('main() { println(add(2, 3)) }',encoding='utf8')
    fixed = json.loads(run([program,'--json','--together',copy,related[1]], project, 0))
    if fixed['status']!='compile_passed' or fixed['issues'] or fixed['executed']:
        raise SystemExit('Wrong combined build result')
    print('PASS related program: candidate in second file, confirmed compile-only copy')
    print('PASS downloaded batch project: 43 fixed files, clean SDK build, human hints and anonymous JSON.')
