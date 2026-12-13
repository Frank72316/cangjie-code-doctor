import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {standaloneResearch} from '../scripts/export-research-view.mjs';

test('portable viewer binds inert records to exact, offline-only style and module',async()=>{
  const html=await standaloneResearch();
  assert.match(html,/default-src 'none'/);
  assert.doesNotMatch(html,/fetch\(|XMLHttpRequest|innerHTML|<iframe|<script[^>]+src=|\/api\/health|authToken|DEEPSEEK_API_KEY|stdoutHmacSha256|responseId/i);
  const script=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  const css=html.match(/<style>([\s\S]*?)<\/style>/)[1];
  for (const [kind,text] of [['script',script],['style',css]]){
    const h=createHash('sha256').update(text.replaceAll('\r\n','\n')).digest('base64');
    assert.ok(html.includes(kind+"-src 'sha256-"+h+"'"));
  }
  const text=html.match(/id="records">([\s\S]*?)<\/script>/)[1];
  assert.doesNotMatch(text,/[<>&]/);
  const {rows,summary,supplement,strength,transfer}=JSON.parse(text);
  assert.equal(rows.length,48);
  assert.ok(rows.every(t=>t.line));
  assert.equal(summary.primary.wins,11);
  assert.equal(supplement.contrast.wins,7);
  assert.equal(strength.stages.at(-1).total,130);
  assert.equal(strength.total.compiled.n,138);
  assert.equal(strength.rows,undefined);
  assert.equal(transfer.stats.primary.n,51);
  assert.equal(transfer.stats.familySignFlipP,0.125);
  assert.match(script,/transfer-case/);
  assert.match(script,/strength-stage/);
});
