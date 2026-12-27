// Opt-in acceptance for the real Windows kit. Only the fixed, hand-written
// Array length example is run, after checking every character of its edit.
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function testSourceEntry(browser,url,folder) {
  const context=await browser.newContext({viewport:{width:1366,height:860},deviceScaleFactor:process.env.DOCTOR_SCREENSHOTS?2:1});
  const page=await context.newPage(),errors=[],posts=[];
  const q=s=>page.locator(s);
  const shot=async(name,selector)=>{
    if(process.env.DOCTOR_SCREENSHOTS)await q(selector).screenshot({path:join(folder,name+'.png'),animations:'disabled'});
  };
  const count=name=>posts.filter(path=>path==='/api/'+name).length;
  const ready=name=>page.waitForResponse(r=>r.url().endsWith('/api/'+name) && r.request().method()==='POST');
  const click=s=>q(s).click();
  const choose=(name,text)=>q('#source-file').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)});
  const fit=async width=>{
    await page.setViewportSize({width,height:860});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'width '+width);
  };
  page.setDefaultTimeout(11000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  try{
    await page.goto(new URL('/tutorial',url).href);
    await click('#tutorial-own');
    assert.ok(await q('#entry-text').isVisible());
    await click('#entry-back');
    await q('#diagnostics .cjdiag-copy').first().waitFor();
    const previous=await q('#source').inputValue();
    await click('#open-source-entry');
    assert.ok(await q('#entry-compile').isDisabled());
    assert.ok(!await q('#source').isVisible());
    await q('#entry-text').fill('main() { println(12) }');
    await click('#entry-back');
    assert.equal(await q('#source').inputValue(),previous);
    assert.equal(count('local-sources'),0);
    await click('#open-source-entry');
    await click('#entry-clear');
    await choose('坏文件.txt','main() {}');
    await q('#entry-status[data-error]').waitFor();
    assert.ok(await q('#entry-compile').isDisabled());
    const filename='我的数组 & 练习.cj';
    const src='main() {\n    let scores = [81, 94]\n    println(scores.szie)\n}\n';
    await choose(filename,src.replaceAll('\n','\r\n'));
    await q('#entry-name').filter({hasText:filename}).waitFor();
    assert.equal(await q('#entry-text').inputValue(),src);
    assert.equal(count('local-sources'),0);
    assert.equal(count('local-checks'),0);
    for(const width of [320,390,768,1024,1366]){
      await fit(width);
      if(width===390)await shot('20-entry-narrow','#source-entry');
    }
    await shot('21-entry','#source-entry');
    const response=ready('local-sources');
    await click('#entry-compile');
    const first=await response;
    const data=await first.json();
    assert.equal(first.status(),200,data.error);
    assert.deepEqual(data.execution,{attempted:false,testStatus:'not_run'});
    assert.equal(data.compiler.exitCode,1);
    assert.equal(data.source.text,src);
    assert.equal(data.source.name,filename);
    const apply=q('#diagnostics [data-kind="similar_member"] button');
    await apply.waitFor();
    assert.equal(await q('#filename').textContent(),filename);
    assert.equal(await q('#source').inputValue(),src);
    assert.equal(await q('#local-preset').isVisible(),false);
    assert.equal(await q('#compile-example').isVisible(),false);
    assert.equal(count('local-checks'),0);
    await shot('22-own-diagnostic','#prior-diagnosis');
    await apply.click();
    const fixed='main() {\n    let scores = [81, 94]\n    println(scores.size)\n}\n';
    assert.equal(await q('#source').inputValue(),fixed);
    assert.equal(count('local-checks'),0);
    const run=ready('local-checks');
    await click('#local-check-run');
    const report=await (await run).json();
    assert.equal(report.status,'ran',report.error);
    assert.equal(report.test.expectedStdout,null);
    assert.equal(report.revision.baseRecord.producer,'trusted-local-source');
    assert.equal(Buffer.from(report.run.stdout,'base64').toString().trim(),'2');
    await q('#local-result[data-status="ran"]').waitFor();
    await shot('23-own-output','#local-result');
    assert.equal(count('local-checks'),1);
    const fixture=JSON.parse(await readFile(new URL('../tests/fixtures/type_mismatch.json',import.meta.url),'utf8'));
    await q('#sample-select').selectOption('type_mismatch');
    await q('#diagnostics .cjdiag-proposal[data-kind="integer_text"]').waitFor();
    assert.ok(await q('#local-preset').isVisible());
    await choose(fixture.source.name,fixture.source.text);
    await q('#entry-name').filter({hasText:fixture.source.name}).waitFor();
    const copy=ready('local-sources');
    await click('#entry-compile');
    assert.equal((await (await copy).json()).source.name,fixture.source.name);
    await q('#entry-compile').waitFor({state:'hidden'});
    await q('#diagnostics .cjdiag-proposal[data-kind="integer_text"]').waitFor();
    assert.equal(await q('#local-preset').isVisible(),false);
    assert.doesNotMatch(await q('#local-task').innerText(),/本样例/);
    await click('#open-source-entry');
    await q('#entry-text').fill('main() { println(42) }');
    const clean=ready('local-sources');
    await click('#entry-compile');
    const success=await (await clean).json();
    assert.ok(success.compiler.artifactCreated);
    assert.equal(success.execution.attempted,false);
    await q('#beginner-title').filter({hasText:'编译通过'}).waitFor();
    assert.equal(count('local-sources'),3);
    assert.equal(count('local-checks'),1);
    assert.equal(count('compile-example'),0);
    // Hold back a request inside this isolated test browser. Cancelling must
    // keep both the draft and previous result. No delayed response may win.
    await click('#open-source-entry');
    const draft='main() { println(1234) }';
    await q('#entry-text').fill(draft);
    let resume;
    const held=new Promise(done=>{resume=done;});
    await page.route('**/api/local-sources',async route=>{
      await held;
      await route.abort().catch(()=>{});
    },{times:1});
    try{
      const started=page.waitForRequest(r=>r.url().endsWith('/api/local-sources'));
      await click('#entry-compile');
      await started;
      await click('#entry-cancel');
      await q('#entry-status').filter({hasText:'已取消'}).waitFor();
    }finally{resume();}
    assert.equal(await q('#entry-text').inputValue(),draft);
    await click('#entry-back');
    assert.equal(await q('#source').inputValue(),'main() { println(42) }');
    assert.equal(count('local-checks'),1);
    assert.ok(!posts.some(path=>path.startsWith('/api/ai/')));
    assert.deepEqual(errors,[]);
    console.log('PASS own file: preview before consent, Unicode name, real szie -> size, explicit output 2 (no preset), exact exercise isolation, compile-only success, cancellation, widths 320–1366.');
  }catch(e){
    console.error('Entry state:',await q('#entry-status').textContent(),await q('#beginner-title').textContent(),errors);
    throw e;
  }finally{await context.close();}
}
