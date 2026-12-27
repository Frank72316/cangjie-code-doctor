// Offline downstream check. Only the bridge and the local library are built.
// Usage: node scripts/check-cjdiag.mjs [--explain] [--cjdiag] [path/to/cjdiag]
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileView, readRecord} from '../web/report.mjs';
import {rankApiSignatures} from './api-signature-ranking.mjs';
import {loadResearch} from './signature-line-results.mjs';
import {workbenchSignatures} from './workbench-signatures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const explain = args[0] === '--explain';
if (explain) args.shift();
if (args[0] === '--cjdiag') {
  args.shift();
  assert.ok(args[0], '--cjdiag needs a local checkout path');
}
assert.ok(args.length <= 1 && !args[0]?.startsWith('-'), 'Usage: node scripts/check-cjdiag.mjs [--explain] [path/to/cjdiag]');
const library = resolve(args[0] ?? join(root, '..', 'cjdiag'));
const captureNames = ['api_slice', 'argument_count', 'call_example', 'hello',
  'scope_example', 'type_mismatch', 'undefined_name'];

// Both directions use <byte length>:<UTF-8 bytes>, including empty fields and
// CRLFs. No source text is interpolated into a command, program or manifest.
function encode(captures, documents, rows) {
  const parts = [];
  function put(...fields) {
    for (const field of fields) {
      assert.ok(typeof field === 'string' || Number.isSafeInteger(field), 'Bad bridge field');
      const value = String(field);
      parts.push(String(Buffer.byteLength(value)), ':', value);
    }
  }
  put(captures.length);
  for (const {source, compiler: c} of captures)
    put(source.text, c.inputName, c.exitCode, c.stderr + c.stdout);
  put(documents.length);
  for (const doc of documents)
    put(doc.id, doc.title, doc.text.match(/\x60{3}cangjie\s*\n([^\n]+)/)?.[1] ?? '');
  // Deliberately omit the target ID, expected rankings, answers and model output.
  put(rows.length);
  for (const r of rows) {
    put(r.source, r.diagnostics.length);
    for (const d of r.diagnostics) put(d.code, d.severity, d.message, d.hint ?? '', d.line, d.column);
    put(r.documents.B.length, ...r.documents.B.map(d => d.id));
  }
  return parts.join('');
}

function frames(buffer) {
  let at = 0;
  const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
  function read() {
    const end = buffer.indexOf(58, at);
    assert.ok(end > at, 'Missing bridge frame');
    const header = buffer.toString('utf8', at, end);
    assert.match(header, /^\d+$/);
    const length = Number(header);
    at = end + 1;
    assert.ok(length <= buffer.length - at, 'Truncated bridge frame');
    const field = decoder.decode(buffer.subarray(at, at + length));
    at += length;
    return field;
  }
  return {read, finish: () => assert.equal(at, buffer.length, 'Unexpected bridge output')};
}

async function stage(project, destination) {
  const manifest = await readFile(join(project, 'cjpm.toml'), 'utf8');
  if (project === library) {
    assert.match(manifest, /^\s*name\s*=\s*"cjdiag"\s*$/m, 'Expected the cjdiag library');
    assert.match(manifest, /\[dependencies\]\s*$/, 'Offline check requires the dependency-free cjdiag package');
  }
  await mkdir(join(destination, 'src'), {recursive: true});
  await writeFile(join(destination, 'cjpm.toml'), manifest);
  for (const entry of await readdir(join(project, 'src'), {withFileTypes: true})) {
    if (entry.isFile() && entry.name.endsWith('.cj') && !entry.name.endsWith('_test.cj'))
      await copyFile(join(project, 'src', entry.name), join(destination, 'src', entry.name));
  }
}

async function invoke(input) {
  const base = resolve(/^[\x20-\x7e]+$/.test(tmpdir()) ? tmpdir() :
    process.platform === 'win32' ? join(process.env.SystemRoot, 'Temp') : '/tmp');
  assert.match(base, /^[\x20-\x7e]+$/, 'Use an ASCII temp directory for cjc');
  const scratch = await mkdtemp(join(base, 'doctor-cjdiag-'));
  try {
    const cwd = join(scratch, 'consumer');
    await stage(library, join(scratch, 'cjdiag'));
    await stage(join(root, 'scripts', 'cjdiag-bridge'), cwd);
    await writeFile(join(cwd, 'bridge.in'), input);
    execFileSync('cjpm', ['run', '--skip-script'], {cwd, windowsHide: true, timeout: 180000, stdio: ['ignore', 'pipe', 'inherit']});
    return frames(await readFile(join(cwd, 'bridge.out')));
  } finally {
    assert.ok(dirname(scratch) === base && /^doctor-cjdiag-[A-Za-z0-9]{6}$/.test(basename(scratch)));
    await rm(scratch, {recursive: true, force: true, maxRetries: 3});
  }
}

function checkCapture(output, record, label) {
  const expected = compileView(record);
  const actual = JSON.parse(output.read());
  assert.equal(actual.status, expected.status, label);
  assert.equal(actual.parseState, expected.parseState, label);
  assert.equal(actual.exitCode, record.compiler.exitCode, label);
  assert.deepEqual(actual.diagnostics, expected.diagnostics.map(({canLocate, ...d}) => d), label);
  const raw = record.compiler.stderr + record.compiler.stdout;
  const items = raw ? JSON.parse(raw).Diags : [];
  const lines = record.source.text.split(/\r?\n/);
  function position({Line, Column, File}) {
    assert.equal(File, record.compiler.inputName, label);
    const prefix = Buffer.from(lines[Line - 1]).subarray(0, Column - 1).toString('utf8');
    assert.equal(Buffer.byteLength(prefix), Column - 1, label);
    return {line: Line - 1, character: prefix.length};
  }
  const ranges = items.map(d => ({start: position(d.MainHint.Range.Begin), end: position(d.MainHint.Range.End)}));
  assert.deepEqual(JSON.parse(output.read()).map(d => d.range), ranges, label + ' UTF-16 ranges');
  const sarif = JSON.parse(output.read());
  assert.equal(sarif.version, '2.1.0');
  const run = sarif.runs[0];
  assert.equal(run.columnKind, 'utf16CodeUnits');
  assert.equal(run.results.length, items.length);
  for (const [i, finding] of run.results.entries()) {
    assert.equal(finding.ruleId, items[i].DiagKind, label + ' SARIF rule');
    assert.equal(finding.level, items[i].Severity, label + ' SARIF level');
    const {artifactLocation, region} = finding.locations[0].physicalLocation;
    assert.equal(artifactLocation.uri, 'src/' + record.compiler.inputName);
    const {start, end} = ranges[i];
    assert.deepEqual(region, {startLine: start.line + 1, startColumn: start.character + 1,
      endLine: end.line + 1, endColumn: end.character + 1}, label + ' SARIF region');
  }
  assert.equal(output.read(), String(items.length), label + ' issue count');
  const issues = items.map((item, i) => {
    assert.equal(output.read(), item.DiagKind, label);
    assert.equal(output.read(), 'true', label + ' recognized guidance');
    const title = output.read(), action = output.read(), identifier = output.read(), selection = output.read();
    assert.ok(title && action, label + ' guidance');
    const {start, end} = ranges[i];
    assert.equal(start.line, end.line, 'These seven fixtures have single-line ranges');
    assert.equal(selection, lines[start.line].slice(start.character, end.character), label + ' selected text');
    const names = {call_example: 'subtotl', scope_example: 'tickets', undefined_name: 'total'};
    assert.equal(identifier, names[label] ?? '', label + ' source-confirmed identifier');
    return {title, action, compilerSelection: selection, ...(identifier ? {identifier} : {})};
  });
  const count = Number(output.read());
  assert.ok(Number.isSafeInteger(count) && count >= 0 && count <= items.length, label + ' evidence count');
  const evidence = Array.from({length: count}, () => ({
    owner: output.read(), member: output.read(), declaration: output.read()
  }));
  if (label === 'api_slice') {
    assert.equal(issues[0].compilerSelection, '(1..3)');
    assert.deepEqual(evidence, [{owner: 'Array', member: 'slice',
      declaration: 'func slice(start: Int64, len: Int64): Array<T>'}]);
  }
  if (label === 'hello') assert.deepEqual(evidence, []);
  return {label, status: actual.status, issues, evidence};
}

const captures = await Promise.all(captureNames.map(async name =>
  readRecord(await readFile(join(root, 'tests', 'fixtures', name + '.json'), 'utf8'))));
const [{rows}, {corpus}] = await Promise.all([loadResearch(root), workbenchSignatures(root)]);
assert.equal(rows.length, 48);
assert.equal(new Set(rows.map(r => r.id)).size, 48);
assert.equal(corpus.documents.length, 339);
const output = await invoke(encode(captures, corpus.documents, rows));
const verified = captures.map((record, i) => checkCapture(output, record, captureNames[i]));

const top3 = {baseline: 0, noOwner: 0, withOwner: 0};
for (const row of rows) {
  const {source, diagnostics, documents, target, rank, id} = row;
  const baseline = documents.B.map(d => d.id);
  assert.equal(baseline.length, 3, id);
  assert.equal(baseline.indexOf(target.id) + 1, rank.B, id);
  if (baseline.includes(target.id)) top3.baseline++;
  for (const useOwner of [false, true]) {
    const mode = useOwner ? 'withOwner' : 'noOwner';
    const label = id + ' ' + mode;
    const expected = rankApiSignatures({corpus, source, diagnostics, baseline, useOwner}).ids;
    if (useOwner) assert.deepEqual(expected, documents.C.map(d => d.id), label + ' frozen order');
    assert.equal(output.read(), '3', label + ' ID count');
    const actual = [output.read(), output.read(), output.read()];
    assert.deepEqual(actual, expected, label + ' ordered document IDs');
    assert.equal(actual.indexOf(target.id) + 1, useOwner ? rank.C : rank.noOwner, label + ' target rank');
    if (actual.includes(target.id)) top3[mode]++;
  }
}
output.finish();
assert.deepEqual(top3, {baseline: 21, noOwner: 41, withOwner: 47});
console.log(JSON.stringify({library: 'cjdiag', captures: captures.length, documents: corpus.documents.length,
  cases: rows.length, orderedRankings: rows.length * 2, top3,
  ...(explain ? {verified} : {})}, null, 2));
