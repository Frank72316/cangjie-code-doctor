// End-to-end replay through the same HTTP API and document guide as the workbench.
// The archived templates were used during development; report them as regression data.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {makeServer} from './preview.mjs';
import {retrievalStudyHarness} from './retrieval-study-harness.mjs';
import {compileView} from '../web/report.mjs';
import {documentGuide} from '../web/document-guide.mjs';
import {validateDocumentEvidence} from '../web/document-evidence.mjs';

const {bridge,root,compile} = await retrievalStudyHarness('scope-workbench');
const server = makeServer({bridge,workbenchTheme:'voxel'});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base = 'http://127.0.0.1:'+server.address().port;
const headers = {'Content-Type':'application/json','X-Doctor-Token':bridge.token};
async function post(route,body) {
  const response = await fetch(base+route,{method:'POST',headers,body:JSON.stringify(body)});
  const result = await response.json();
  assert.equal(response.status,200,result.error);
  return result;
}
const outcomes = [];
try {
  for (const path of ['/documents','/app.mjs','/document-evidence.mjs','/document-guide.mjs','/scope-guidance.mjs']) {
    assert.equal((await fetch(base+path)).status,200,path);
  }
  for (const subfolder of ['','transfer/']) {
    const dir = 'docs/experiments/2026-12-01-scope-context/'+subfolder;
    const plan = JSON.parse(await readFile(dir+'cases.json','utf8'));
    const archive = JSON.parse(gunzipSync(await readFile(dir+'receipts.json.gz')));
    for (const {id,record} of archive.receipts) {
      const task = plan.cases.find(t=>t.id === id.split('/')[0]);
      const evidence = await post('/api/retrieve',{record,query:'',sourceContext:true});
      await validateDocumentEvidence(evidence,record);
      assert.equal(evidence.queryOrigin,'source-context-v2',id);
      const [guide] = documentGuide(evidence,compileView(record).diagnostics,record.source.text);
      const ranks = evidence.results.map(r=>r.id);
      assert.ok(task.targets.every(target=>guide.quotes.some(q=>q.id===target)),id);
      if (task.targets.length === 1) assert.equal(ranks[0],task.targets[0],id);
      outcomes.push({id,panel:subfolder || task.panel,ranks,retrievalId:evidence.retrievalId});
    }
  }
  // Freshly compiled examples exercise real columns, user-visible line numbers,
  // unsupported containers and two independent diagnostics.
  const demo = 'main() {\n    if (true) {\n        let tickets = 2\n        println(tickets)\n    }\n    println("余票"); println(tickets)\n    let tickets = 5\n    println(tickets)\n}\n';
  const record = await compile(join(root,'demo'),demo,1);
  const sample = await (await fetch(base+'/fixtures/scope_example.json')).json();
  assert.equal(sample.source.sha256,record.source.sha256);
  assert.deepEqual(compileView(sample).diagnostics,compileView(record).diagnostics);
  const response = await post('/api/retrieve',{record,sourceContext:true});
  const [guide] = documentGuide(response,compileView(record).diagnostics,demo);
  assert.equal(response.queryOrigin,'source-context-v2');
  assert.equal(guide.line,6);
  assert.match(guide.meaning,/第 3 行.*第 7 行/u);
  const recovered = await post('/api/retrieval-history',{record,retrievalId:response.retrievalId});
  assert.deepEqual(recovered,response);
  for (const [options,origin] of [[{},'diagnostics'],[{sourceContext:true,query:'函数参数'},'manual']]) {
    assert.equal((await post('/api/retrieve',{record,...options})).queryOrigin,origin);
  }
  const examples = [
    ['class','class Board {\n    func show() { println(tokens) }\n}\nmain() { Board().show() }\n'],
    ['mixed','main() {\n    println(firstMissing)\n    println(secondMissing)\n}\n']
  ];
  for (const [id,source] of examples) {
    const r = await compile(join(root,id),source,1);
    const ds = compileView(r).diagnostics;
    assert.equal(ds.length,id==='mixed'?2:1);
    assert.ok(ds.every(d=>d.code==='sema_undeclared_identifier'));
    const e = await post('/api/retrieve',{record:r,sourceContext:true});
    assert.equal(e.queryOrigin,'diagnostics',id);
    assert.equal(documentGuide(e,ds,source).length,ds.length,id);
  }
  await writeFile(join(root,'demo-record.json'),JSON.stringify(record,null,2)+'\n');
  await writeFile(join(root,'outcomes.json'),JSON.stringify(outcomes,null,2)+'\n');
  console.log(JSON.stringify({archived:outcomes.length,newCompilerCases:3,folder:root,example:guide.meaning},null,2));
} finally {
  await new Promise(resolve=>server.close(resolve));
}
