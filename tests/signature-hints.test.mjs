import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createSignatureHints} from '../scripts/signature-hints.mjs';
import {signatureSnapshot,signatureDigest} from '../scripts/signature-snapshot.mjs';
import {corpusSnapshot} from '../scripts/type-api-corpus.mjs';
import {makeServer} from '../scripts/preview.mjs';
const fixture=async id=>JSON.parse(await readFile(new URL('fixtures/'+id+'.json',import.meta.url)));
test('live signatures have the study snapshot identity and cite a declaration from the flagged line',async()=>{
  assert.equal((await signatureSnapshot()).text,(await corpusSnapshot()).text);
  const rec=await fixture('api_slice');
  const hints=createSignatureHints();
  const result=await hints({record:rec});
  assert.equal(result.corpusSha256,signatureDigest);
  assert.equal(result.sourceSha256,rec.source.sha256);
  const [match]=result.matches;
  assert.equal(match.owner,'Array');
  assert.equal(match.member,'slice');
  assert.equal(match.line,3);
  const [doc]=match.candidates;
  assert.match(doc.declaration,/slice\(start: Int64, len: Int64\)/);
  assert.deepEqual(doc.parameters.map(p=>p.name),['start','len']);
  assert.match(doc.note,/引用/);
  assert.ok(!JSON.stringify(result).includes('let scores'));
  for (const id of ['type_mismatch','hello','argument_count','undefined_name','scope_example','call_example']){
    assert.deepEqual((await hints({record:await fixture(id)})).matches,[]);
  }
});
test('unknown versions, changed source or unsupported corpus fail closed and do not run a compiler',async()=>{
  const rec=await fixture('api_slice'), hints=createSignatureHints();
  const wrong=structuredClone(rec);wrong.compiler.version=wrong.compiler.version.replace('1.0.5','2.0.0');
  await assert.rejects(hints({record:wrong}),{status:422});
  const changed=structuredClone(rec);changed.source.text+=' ';
  await assert.rejects(hints({record:changed}),{status:400});
  await assert.rejects(hints({record:rec,filename:'x'}),{status:400});
  await assert.rejects(createSignatureHints(async()=>{throw Error('private detail');})({record:rec}),e=>e.status===503&&!e.message.includes('private detail'));
});
test('signature endpoint is local, token-protected, read-only and absent from student sessions',async t=>{
  const record=await fixture('api_slice');
  for(const studentTrial of [false,true]){
    const bridge={token:'dummy-session',health:{available:false}};
    const server=makeServer({bridge,studentTrial});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    t.after(()=>new Promise(r=>server.close(r)));
    const url='http://127.0.0.1:'+server.address().port;
    const send=(token,origin=url)=>fetch(url+'/api/signatures',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Doctor-Token':token},body:JSON.stringify({record})});
    assert.equal((await send('incorrect')).status,403);
    assert.equal((await send(bridge.token,'https://example.invalid')).status,403);
    const resp=await send(bridge.token);
    assert.equal(resp.status,studentTrial?404:200);
    if(!studentTrial)assert.equal((await resp.json()).matches[0].line,3);
    assert.equal((await (await fetch(url+'/diagnostics')).text()).includes('value="api_slice"'),!studentTrial);
  }
});
