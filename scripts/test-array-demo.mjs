// Manual browser test for the fixed array exercise only, launched through
// test-check-replay.mjs --offline-demo. Each change uses the same UI as a user.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validateCheckTrail} from '../web/check-trail.mjs';
import {outputText} from '../web/local-check.mjs';

export async function testArrayDemo(browser,url,output,forDefense=false) {
  const shots=new Map();
  const context=await browser.newContext({viewport:{width:1480,height:1060},deviceScaleFactor:process.env.DOCTOR_SCREENSHOTS?2:1.5});
  const page=await context.newPage(),writes=[],errors=[];
  const q=selector=>page.locator(selector),click=selector=>q(selector).click();
  const shot=async(name,selector)=>{
    if (!process.env.DOCTOR_SCREENSHOTS && !forDefense)return;
    const path=process.env.DOCTOR_SCREENSHOTS?join(output,name+'.png'):undefined;
    const png=await (selector?q(selector):page).screenshot({path,type:'png',animations:'disabled'});
    if(forDefense)shots.set(name,png);
  };
  page.setDefaultTimeout(20000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')writes.push(new URL(r.url()).pathname);});
  const response=path=>page.waitForResponse(r=>r.url().endsWith('/api/'+path)&&r.request().method()==='POST');
  const source='main() {\n    let scores = [52, 81, 94, 66]\n    let middle = scores.slice(1..3)\n    for (score in middle) { println(score) }\n}\n';
  await page.goto(url);
  await q('#signature-spot a').waitFor();
  assert.equal(await q('#sample-select').inputValue(),'api_slice');
  assert.equal(await q('#source').inputValue(),source);
  assert.equal(await q('#ai-nav-state').innerText(),'离线');
  assert.equal(await q('.nav-item[href="/research"]').count(),0);
  const fresh=response('compile-example');
  await click('#compile-example');
  const base=await (await fresh).json();
  assert.equal(base.source.text,source);
  assert.equal(base.compiler.exitCode,1);
  await q('#feedback').filter({hasText:'已完成本次编译'}).waitFor();
  await q('#signature-spot a').waitFor();
  assert.match(await q('#signature-spot').innerText(),/start: Int64, len: Int64/);
  if(process.env.DOCTOR_TEST_CJDIAG==='1'){
    await q('#diagnostics .cjdiag-copy').waitFor();
    assert.match(await q('#diagnostics .cjdiag-reason').innerText(),/需要 2 个参数，实际传入了 1 个/);
    await click('#diagnostics [data-location]');
    assert.equal(await q('#source').evaluate(n=>n.value.slice(n.selectionStart,n.selectionEnd)),'(1..3)');
    await shot('01-workspace');
  }
  await shot('01-diagnostic','#prior-diagnosis');
  await click('#signature-spot a');
  await q('#signature-panel .signature-entry').first().waitFor();
  assert.match(await q('#signature-panel').innerText(),/切片的长度/);
  await shot('02-parameters','#signature-panel');
  await click('#signature-panel .signature-locate');
  const run=async(length,status,expected)=>{
    const text=source.replace('1..3','1, '+length);
    assert.ok([2,3].includes(length));
    await q('#source').fill(text);
    assert.equal(await q('#diagnostics .cjdiag-copy').count(),0);
    assert.equal(await q('.slice-figure:visible').count(),0);
    const finished=response('local-checks');
    await click('#local-check-run');
    const r=await (await finished).json();
    assert.equal(r.status,status);
    assert.equal(outputText(r.run.stdout).replace(/\r\n/g,'\n'),expected);
    await q('#local-result .slice-figure').waitFor();
    assert.deepEqual(await q('#local-result .slice-right strong').allTextContents(),['81','94']);
    assert.equal(await q('#local-result .slice-extra').count(),length===3?1:0);
    if(length===3)assert.match(await q('#local-result .slice-figure').innerText(),/多取了 66/);
    await shot(length===3?'03-extra':'04-correct','#local-result .slice-figure');
    await shot(length===3?'03-workspace':'04-workspace');
    return r;
  };
  const a=await run(3,'output_mismatch','81\n94\n66\n');
  const b=await run(2,'passed','81\n94\n');
  assert.equal(b.previous.checkId,a.checkId);
  await click('#local-result .review-check');
  await q('.check-track .track-api').waitFor();
  assert.match(await q('.track-api').innerText(),/slice\(start: Int64, len: Int64\)/);
  assert.equal(await q('.track-step').count(),2);
  await shot('05-first','.check-track .track-step:nth-child(4)');
  await shot('06-second','.check-track .track-step:nth-child(5)');
  const download=async(selector,name)=>{
    const downloading=page.waitForEvent('download');
    await click(selector);
    const dest=join(output,name);
    await (await downloading).saveAs(dest);
    return dest;
  };
  const file=await download('#evidence-review-trail-download','array-demo.json');
  const report=await download('#evidence-review-download','array-demo.html');
  const trail=await validateCheckTrail(JSON.parse(await readFile(file,'utf8')));
  assert.equal(trail.apiReference.matches[0].line,3);
  assert.deepEqual(trail.steps.map(s=>s.check.checkId),[a.checkId,b.checkId]);
  assert.ok(trail.steps.every(s=>!s.check.revision.documentEvidence && !s.documentEvidence));
  await context.setOffline(true);
  await click('#evidence-review-clear');
  await q('#evidence-review-file').setInputFiles(file);
  await q('.check-track .track-api').waitFor();
  const reportPage=await context.newPage();
  await reportPage.goto(pathToFileURL(report).href);
  assert.equal(await reportPage.locator('.slice-extra').count(),1);
  assert.match(await reportPage.locator('.track-cover').innerText(),/输出符合预期/);
  for(const width of [1440,1024,390,320]){
    for(const surface of [page,reportPage]){
      await surface.setViewportSize({width,height:940});
      assert.ok(await surface.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'layout '+width);
    }
  }
  assert.deepEqual(errors,[]);
  assert.equal(writes.filter(p=>p==='/api/local-checks').length,2);
  assert.ok(!writes.some(p=>p.includes('/ai/')));
  console.log('PASS array.slice: original fails, first outputs 81/94/66, second 81/94. Matched official signature and verified both offline exports.');
  await context.close();
  if(forDefense)return {shots,json:await readFile(file,'utf8'),report:await readFile(report,'utf8')};
}
