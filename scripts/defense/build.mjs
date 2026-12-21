// Called only by the Windows array regression, with its in-memory screenshots.
// No workspace directory scan, no user history, and no user-supplied HTML.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readEvidenceReview, reviewHTML } from '../../web/evidence-review.mjs';
import { verifiedSlice } from '../../web/check-trail.mjs';
import { compileView } from '../../web/report.mjs';
import { standaloneResearch } from '../export-research-view.mjs';

const files = [
  '01-diagnostic',
  '02-parameters',
  '03-extra',
  '03-workspace',
  '04-correct',
  '04-workspace',
  '05-first',
  '06-second',
];
const b64 = (value) => Buffer.from(value).toString('base64');
const digest = (text) => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const load = async (name) =>
  (await readFile(new URL(name, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');

export function collectPictures(shots) {
  const out = {};
  for (const name of files) {
    const image = shots.get(name);
    assert.ok(
      Buffer.isBuffer(image) &&
        image.length >= 33 &&
        image.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452',
      'Missing PNG ' + name
    );
    out[name] = b64(image);
  }
  const matches = (name, w, h) =>
    shots.get(name).readUInt32BE(16) === w && shots.get(name).readUInt32BE(20) === h;
  out.canFocus = { error: matches('01-diagnostic', 815, 933), params: matches('02-parameters', 1758, 744) };
  return out;
}

// The narration is specific to these exact two changes and this diagnostic.
// A changed exercise must not silently receive the old explanation.
export async function demoRecords(json, report) {
  const [entry] = (await readEvidenceReview(json)).entries;
  assert.ok(
    entry?.trail?.apiReference?.matches.some((m) => m.line === 3),
    'Expected API match at line 3'
  );
  assert.equal(entry.steps.length, 2);
  const initial = entry.revision.baseRecord;
  const diag = compileView(initial).diagnostics.find((x) => x.severity === 'error');
  assert.equal(initial.source.name, 'api_slice.cj');
  assert.equal(diag?.code, 'sema_wrong_number_of_arguments');
  assert.equal(diag.line, 3);
  assert.equal(diag.column, 30);
  for (const [i, { check, documentEvidence }] of entry.steps.entries()) {
    const slice = verifiedSlice(check);
    assert.ok(slice && slice.start === 1 && slice.length === 3 - i, 'Unexpected slice or output');
    assert.equal(check.status, i === 0 ? 'output_mismatch' : 'passed');
    assert.match(check.compilerVersion, /^Cangjie Compiler: 1\.0\.5\b/);
    assert.equal(check.mode, 'trusted-local');
    assert.ok(!documentEvidence && !check.revision.documentEvidence);
  }
  const verified = reviewHTML(entry);
  assert.equal(verified === report, true, 'The downloaded report does not match this JSON');
  const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'long' }).format(
    new Date(entry.check.finishedAt)
  );
  return { date, report: b64(verified), json: b64(json) };
}

export async function defensePage({ shots, json, report }) {
  const { date, ...records } = await demoRecords(json, report);
  const pictures = collectPictures(shots);
  const [layout, script, css, research] = await Promise.all([
    load('layout.html'),
    load('viewer.js'),
    load('style.css'),
    standaloneResearch(),
  ]);
  const module = research.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(module && research.includes('script-src ' + digest(module)));
  assert.doesNotMatch(script, /<\/script|fetch\(|XMLHttpRequest|innerHTML|eval\(/i);
  const payload = JSON.stringify({ ...pictures, ...records, study: b64(research) });
  assert.doesNotMatch(payload, /[<>&]/);
  const html = layout
    .replace(/<style>\s*\/\*__CSS__\*\/\s*<\/style>/, () => '<style>' + css + '</style>')
    .replace(/<script>\s*\/\*__JS__\*\/\s*<\/script>/, () => '<script>' + script + '</script>')
    .replace('@@HASHES@@', () => digest(script) + ' ' + digest(module))
    .replace('@@DATE@@', () => date)
    .replace('@@FILES@@', () => payload);
  assert.doesNotMatch(html, /@@[A-Z]+@@|\/\*__(CSS|JS)__\*\//);
  return html;
}
