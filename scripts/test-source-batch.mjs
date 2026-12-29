// Offline Windows smoke tests. Use only these trusted, hand-written programs.
// Every program stays compile-only, including all changed copies.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {batchName,batchHash} from './cjdiag-release.mjs';

export async function testBatchBrowser(browser,url,folder){
  const context=await browser.newContext({viewport:{width:1400,height:940},deviceScaleFactor:process.env.DOCTOR_SCREENSHOTS?2:1});
  const page=await context.newPage(),posts=[],errors=[],inputs=[],outside=[];
  const q=s=>page.locator(s),click=s=>q(s).click(),text=s=>q(s).innerText();
  const count=()=>inputs.length;
  const file=(name,s)=>({name,mimeType:'text/plain',buffer:Buffer.from(s)});
  const choose=files=>q('#source-file').setInputFiles(files);
  const row=n=>'#batch-list button:nth-child('+n+')';
  const ready=async()=>{await q('#batch-export:visible').waitFor();};
  const download=async()=>{
    const download=page.waitForEvent('download');
    await click('#batch-export');
    const result=await download;
    assert.equal(result.suggestedFilename(),'cjdiag-batch.json');
    return JSON.parse(await readFile(await result.path(),'utf8'));
  };
  const shot=async(name,selector='#source-entry')=>{
    if(process.env.DOCTOR_SCREENSHOTS)await q(selector).screenshot({path:join(folder,name+'.png'),animations:'disabled'});
  };
  const fit=async width=>{
    await page.setViewportSize({width,height:940});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'viewport '+width);
  };
  page.setDefaultTimeout(20500);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const u=new URL(r.url());
    if(u.protocol.startsWith('http') && u.origin!==new URL(url).origin)outside.push(u.hostname);
    if(r.method()!=='POST')return;
    const path=new URL(r.url()).pathname;
    posts.push(path);
    if(path==='/api/local-sources')inputs.push(r.postDataJSON());
  });
  const sample='func add(a: Int64, b: Int64): Int64 { a + b }\nmain() {\n    println(add(2))\n}';
  try{
    await page.goto(url);
    await q('#open-source-entry').waitFor();
    const previous=await q('#source').inputValue();
    await click('#open-source-entry');
    assert.equal(await q('#source-file').evaluate(el=>el.multiple),true);
    await q('#entry-demo').selectOption('batch');
    await q('#batch-check').waitFor();
    assert.equal(await q('#batch-list button').count(),3);
    assert.equal(await q('#entry-text').isVisible(),false);
    assert.equal(await q('#workspace .scope-note').isVisible(),false);
    assert.equal(await q('.journey-nav').isVisible(),false);
    await click(row(2));
    assert.ok((await text('#batch-code')).includes('three'));
    assert.equal(count(),0);
    assert.equal(await q('#source').inputValue(),previous);
    await shot('71-batch-pick');
    await click('#batch-check');
    await ready();
    assert.equal(count(),3);
    assert.deepEqual(inputs.map(i=>i.source.name),['ok.cj','count.cj','add.cj']);
    assert.ok(inputs.every(i=>i.confirmed===true));
    assert.equal(inputs[2].source.text,sample);
    assert.match(await text('#batch-summary'),/通过 1 份.*报错 2 份.*未完成 0 份/);
    assert.equal(await q(row(2)).getAttribute('aria-pressed'),'true');
    assert.match(await text('#batch-heading'),/第 2 行.*[\u4e00-\u9fa5]/);
    assert.match(await text('#batch-guidance'),/three → 3/);
    assert.ok(await q('#batch-next').isHidden());
    assert.equal(await q('#source').inputValue(),previous);
    await shot('72-batch-results');
    await click(row(3));
    assert.match(await text('#batch-heading'),/第 3 行.*参数/);
    assert.match(await text('#batch-guidance'),/第 1 行声明.*add 的第 2 个参数 b（Int64）/);
    assert.equal(await q('#batch-code .batch-error-line').getAttribute('data-line'),'3');
    for(const width of [320,390,768,1010,1280,1400]){
      await fit(width);
      if(width===390)await shot('72-batch-mobile');
    }
    await shot('73-batch-add');
    assert.equal(await q('#batch-copies').isVisible(),false);
    const report=await download();
    if(process.env.DOCTOR_SCREENSHOTS)await writeFile(join(folder,'batch-original.json'),JSON.stringify(report,null,2)+'\n');
    assert.match(report.libraryVersion,/^\d+\.\d+\.\d+$/);
    assert.deepEqual(report,{schemaVersion:1,libraryVersion:report.libraryVersion,executed:false,total:3,
      passed:1,failed:2,unchecked:0,items:[{index:1,status:'compile_passed',firstErrorLine:0},
        {index:2,status:'compile_failed',firstErrorLine:2},{index:3,status:'compile_failed',firstErrorLine:3}]});
    await click('#batch-open');
    await q('#diagnostics .cjdiag-pick').waitFor();
    assert.equal(await q('#source').inputValue(),sample);
    assert.match(await text('#beginner-title'),/算出 2 \+ 3/);
    assert.equal(await q('#scope-example').isVisible(),false);
    assert.equal(await q('#workspace .scope-note').isVisible(),true);
    assert.equal(await q('.journey-nav').isVisible(),true);
    assert.equal(count(),3,'Opening a checked file must not recompile it');
    await click('#diagnostics .cjdiag-pick');
    await q('#repair-value').fill('3');
    await click('#repair-supply');
    await q('#repair-panel[data-state=verified]').waitFor();
    await shot('74-batch-preview','#repair-strip');
    await click('#repair-apply');
    assert.equal(count(),4);
    const revised=sample.replace('add(2)','add(2, 3)');
    assert.equal(await q('#source').inputValue(),revised);
    assert.match(await text('#open-source-entry'),/返回批量检查/);
    await click('#open-source-entry');
    await q('#batch-recheck').waitFor();
    assert.ok(await q('#batch-guidance').isHidden());
    assert.deepEqual(await download(),report,'Unverified editor change must not alter the export');
    await shot('75-batch-recheck');
    await click('#batch-recheck');
    await ready();
    await q(row(3)).filter({hasText:'已复查'}).waitFor();
    assert.equal(count(),5,'Only the changed item should have been recompiled');
    assert.equal(inputs[4].source.text,revised);
    assert.match(await text('#batch-summary'),/通过 2 份.*报错 1 份.*未完成 0 份/);
    const revisedReport=await download();
    assert.deepEqual(revisedReport,{...report,passed:2,failed:1,items:report.items.slice(0,2)
      .concat({index:3,status:'compile_passed',firstErrorLine:0})});
    if(process.env.DOCTOR_SCREENSHOTS)await writeFile(join(folder,'batch-updated.json'),JSON.stringify(revisedReport,null,2)+'\n');
    const reportDownload=page.waitForEvent('download');
    await click('#batch-report');
    const htmlFile=await reportDownload;
    assert.equal(htmlFile.suggestedFilename(),'cjdiag-report.html');
    const html=await readFile(await htmlFile.path(),'utf8');
    assert.doesNotMatch(html,/\.cj|add\(|three|<script|https?:/);
    if(process.env.DOCTOR_SCREENSHOTS)await htmlFile.saveAs(join(folder,'batch-report.html'));
    const print=await context.newPage();
    await print.setContent(html);
    assert.match(await print.locator('section').innerText(),/首次检查\s+通过 1 份.*报错 2 份[\s\S]*当前结果\s+通过 2 份.*报错 1 份/);
    assert.match(await print.locator('tbody tr').last().innerText(),/第 3 行[\s\S]*编译通过[\s\S]*已复查/);
    for(const width of [320,390,980]){
      await print.setViewportSize({width,height:880});
      assert.ok(await print.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    if(process.env.DOCTOR_SCREENSHOTS)await print.locator('main').screenshot({path:join(folder,'77-batch-report.png')});
    await print.close();
    await shot('76-batch-updated');
    await q('#batch-copies:visible').waitFor();
    assert.match(await text('#batch-copy-hint'),/仅收录复查通过的第 3 份/);
    await click('#batch-end');
    await q('#batch-warning').filter({hasText:'第 3 份改动'}).waitFor();
    await click('#batch-keep');
    assert.equal(await q('#batch-list button').count(),3);
    assert.ok(await q('#batch-exit').isHidden());
    const zipDownload=page.waitForEvent('download');
    await click('#batch-copies');
    const zipFile=await zipDownload;
    assert.equal(zipFile.suggestedFilename(),'cjdiag-copies.zip');
    const contents=await readFile(await zipFile.path());
    assert.equal(contents.readUInt32LE(0),0x04034b50);
    assert.equal(contents.readUInt16LE(contents.length-12),1);
    assert.equal(contents.subarray(30,30+contents.readUInt16LE(26)).toString(),'exercise_03.cj');
    assert.equal(contents.subarray(30+contents.readUInt16LE(26),30+contents.readUInt16LE(26)+contents.readUInt32LE(18)).toString(),revised);
    if(process.env.DOCTOR_SCREENSHOTS)await zipFile.saveAs(join(folder,'batch-copies.zip'));
    assert.match(await text('#batch-next'),/第 2 份报错/);
    await click('#batch-next');
    assert.equal(await q(row(2)).getAttribute('aria-pressed'),'true');
    assert.equal(count(),5,'Jumping must not recompile');
    assert.equal(await q('#source').inputValue(),revised);
    let switchMessage;
    page.once('dialog',d=>{switchMessage=d.message();return d.dismiss();});
    await click('#batch-open');
    assert.equal(await q('#source').inputValue(),revised,'Switching files respects unsaved changes');
    assert.match(switchMessage,/第 3 份的复查副本仍在本批列表中.*第 2 份/);
    assert.ok(await q('#source-batch').isVisible());
    // Switch on purpose. The third file is already in the in-memory batch
    // and was explicitly exported. Confirm replacing only the editor copy.
    page.once('dialog',d=>d.accept());
    await click('#batch-open');
    await q('#diagnostics .cjdiag-title').first().waitFor();
    assert.equal(await q('#source').inputValue(),inputs[1].source.text);
    await click('#repair-start');
    await q('#repair-panel[data-state=verified]').waitFor();
    await click('#repair-apply');
    const changedCount=inputs[1].source.text.replace('three','3');
    assert.equal(await q('#source').inputValue(),changedCount);
    await click('#open-source-entry');
    await click('#batch-recheck');
    await ready();
    const complete=await download();
    assert.equal(complete.passed,3);
    assert.equal(complete.failed,0);
    assert.equal(complete.executed,false);
    assert.equal(count(),7);
    assert.deepEqual(inputs.slice(5,7).map(i=>i.source.text),[changedCount,changedCount]);
    assert.match(await text('#batch-copy-hint'),/第 2、3 份/);
    const completeZip=page.waitForEvent('download');
    await click('#batch-copies');
    const copies=await completeZip;
    const completeBytes=await readFile(await copies.path());
    assert.equal(completeBytes.readUInt16LE(completeBytes.length-12),2);
    const completeHTML=page.waitForEvent('download');
    await click('#batch-report');
    const finalHTML=await completeHTML;
    const finalText=await readFile(await finalHTML.path(),'utf8');
    assert.match(finalText,/首次检查　通过 1 份.*报错 2 份.*当前结果　通过 3 份.*报错 0 份/);
    assert.doesNotMatch(finalText,/count\.cj|add\.cj|three|Int64|对照第 1 行声明/);
    assert.match(finalText,/核对参数<\/b>　首次 第 03 份　当前 无/);
    assert.match(finalText,/核对改法<\/b>　首次 第 02 份　当前 无/);
    assert.ok(await q('#batch-next').isHidden());
    if(process.env.DOCTOR_SCREENSHOTS){
      await writeFile(join(folder,'batch-complete.json'),JSON.stringify(complete,null,2)+'\n');
      await copies.saveAs(join(folder,'batch-complete.zip'));
      await finalHTML.saveAs(join(folder,'batch-complete.html'));
    }
    await shot('78-batch-all');
    const completePage=await context.newPage();
    await completePage.setViewportSize({width:980,height:880});
    await completePage.setContent(finalText);
    if(process.env.DOCTOR_SCREENSHOTS)await completePage.locator('main').screenshot({path:join(folder,'79-batch-all-report.png')});
    await completePage.close();
    const afterExample=count();
    await click('#batch-end');
    assert.equal(await q('#batch-list button').count(),0);
    assert.equal(await text('#batch-code'),'');
    await q('#entry-text').fill('main() { println(7) }');
    const a='main() {\n    println(three)\n}',b='main() { println(12) }';
    const good=file('同名.cj',b);
    await choose(Array(9).fill(good));
    await q('#entry-status[data-error]').filter({hasText:'8 份'}).waitFor();
    assert.equal(count(),afterExample);
    assert.equal(await q('#entry-text').inputValue(),'main() { println(7) }');
    await choose([file('同名.cj',a.replaceAll('\n','\r\n')),file('坏编码.cj',[0xff]),good,file('过长.cj','a'.repeat(65537))]);
    await q('#batch-check').waitFor();
    assert.match(await text('#batch-summary'),/跳过 2 份/);
    assert.equal(count(),afterExample);
    await click(row(2));
    assert.ok(await q('#batch-code').isHidden());
    assert.match(await text('#batch-heading'),/UTF-8/);
    await click('#batch-check');
    await ready();
    assert.equal(count(),afterExample+2);
    assert.match(await text('#batch-guidance'),/输出数字 3 用 3.*输出文字 three 用 "three".*核对声明/);
    assert.deepEqual(inputs.slice(-2).map(i=>i.source.text),[a,b]);
    assert.deepEqual((await download()).items.map(i=>i.status),['compile_failed','input_error','compile_passed','input_error']);
    await click('#batch-end');
    assert.equal(await q('#entry-text').inputValue(),'main() { println(7) }');
    await choose([good,file('练习.cj',a),good]);
    await q('#batch-check').waitFor();
    let release,intercepted;
    const block=new Promise(r=>{release=r;});
    const reached=new Promise(r=>{intercepted=r;});
    const pattern='**/api/local-sources';
    await page.route(pattern,async route=>{
      if(route.request().postDataJSON().source.name==='练习.cj'){
        intercepted();await block;await route.abort().catch(()=>{});
      }else await route.continue();
    });
    await click('#batch-check');
    await Promise.race([reached, q('#batch-stop').waitFor({state:'hidden',timeout:18000}).then(()=>{throw Error('Stopped before expected request');})]);
    await click('#batch-stop');
    release();
    await page.unrouteAll({behavior:'wait'});
    await q('#batch-check').filter({hasText:'继续编译'}).waitFor();
    assert.equal(count(),afterExample+4);
    assert.equal(await q('#batch-export').isVisible(),false);
    await click('#batch-check');
    await ready();
    assert.equal(count(),afterExample+6,'Continue must skip completed items');
    assert.deepEqual((await download()).items.map(i=>i.status),['compile_passed','compile_failed','compile_passed']);
    await click('#batch-end');
    // If one local compilation is unavailable, siblings still finish.
    // Retry only that entry. An identical name/content is never an example.
    const collision=file('add.cj',sample);
    await choose([collision,good]);
    await q('#batch-check').waitFor();
    await page.route(pattern,route=>route.fulfill({status:503,contentType:'application/json',
      body:JSON.stringify({error:'临时无法编译'})}),{times:1});
    const retryStart=count();
    await click('#batch-check');
    await ready();
    assert.deepEqual((await download()).items.map(i=>i.status),['tool_error','compile_passed']);
    assert.equal(count(),retryStart+2);
    await q('#batch-check').filter({hasText:'重试'}).click();
    await ready();
    await q(row(1)).filter({hasText:'第 3 行'}).waitFor();
    assert.equal(count(),retryStart+3);
    assert.doesNotMatch(await text('#batch-tip'),/目标是算出|填 3/);
    assert.match(await text('#batch-guidance'),/第 2 个参数 b（Int64）/);
    assert.doesNotMatch(await text('#batch-guidance'),/目标是算出|填 3/);
    await click('#batch-end');

    // Same eight hand-written programs as cjdiag/scripts/check_batch.py.
    // They go through the file input rather than the tutorial demo.
    const exercises=[
      ["word.cj","main() { println(three) }\n"],
      ["name.cj","main() {\n    println(currentPoints)\n}\n"],
      ["bounds.cj","main() {\n    let scores = [81, 94, 66]\n    println(scores[3])\n}\n"],
      ["rule.cj","main() {\n    let balance: Int64 = -1\n    if (balance) { println(1) }\n}\n"],
      ["missing.cj","func greet(friend: String): String { friend }\nmain() { println(greet()) }\n"],
      ["plural.cj","func add(a: Int64, b: Int64): Int64 { a + b }\nmain() { println(add()) }\n"],
      ["punct.cj","main() { println（\"hello\"） }\n"],
      ["latin.cj","main() {\n    let ss = 5\n    println(SS)\n}\n"]
    ];
    const hints=[/输出数字 3 用 3.*"three"/,/currentPoints.*读取变量/,/下标为 0 到 2/,
      /balance > 0.*balance != 0.*balance == 0.*balance < 0/,/friend（String）/,
      /第 1 行.*参数个数/,/（ → \(/,/SS → ss/];
    const manual=count();
    await choose(exercises.map(([name,source])=>file(name,source)));
    await click('#batch-check');
    await ready();
    assert.equal(count(),manual+8);
    const machine=await download();
    assert.equal(machine.failed,8);
    assert.equal(machine.executed,false);
    const guidance=[];
    for(const [i,expected] of hints.entries()){
      await click(row(i+1));
      const guide=await text('#batch-guidance');
      assert.match(guide,expected);
      if(i===5)assert.doesNotMatch(guide,/要填什么/);
      guidance.push(guide);
      if([0,2,3].includes(i))await shot('manual-batch-'+(i+1));
    }
    const guided=page.waitForEvent('download');
    await click('#batch-report');
    const guidedReport=await guided;
    const share=await readFile(await guidedReport.path(),'utf8');
    for(const group of ['核对参数','确认输出','检查下标','确认条件','核对改法','对照诊断'])assert.ok(share.includes(group),group);
    assert.match(share,/确认输出<\/b>　首次 第 01、02 份　当前 第 01、02 份/);
    assert.match(share,/核对改法<\/b>　首次 第 07、08 份　当前 第 07、08 份/);
    assert.doesNotMatch(share+JSON.stringify(machine),/\.cj|three|balance|currentPoints|friend|Int64|secret|SS → ss|hello|<script|https?:/);
    if(process.env.DOCTOR_SCREENSHOTS){
      await guidedReport.saveAs(join(folder,'manual-batch.html'));
      await writeFile(join(folder,'manual-batch.json'),JSON.stringify({exercises,guidance,machine},null,2)+'\n');
    }
    const grouped=await context.newPage();
    await grouped.setContent(share);
    for(const width of [320,390,840,1310]){
      await grouped.setViewportSize({width,height:910});
      assert.ok(await grouped.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    await grouped.emulateMedia({media:'print'});
    assert.equal(await grouped.locator('aside div:visible').count(),6);
    await grouped.close();
    await click('#batch-end');
    assert.equal(await text('#batch-guidance'),'');
    assert.equal(count(),manual+8,'Reading guidance must not start a build');

    // Leaving an in-flight batch cancels its queue. A late response must
    // not overwrite the editor or schedule further files in the background.
    await choose([good,good,good]);
    await q('#batch-check').waitFor();
    const navStart=count();
    let unlock,seen;
    const paused=new Promise(r=>{unlock=r;});
    const requested=new Promise(r=>{seen=r;});
    await page.route(pattern,async route=>{seen();await paused;await route.abort().catch(()=>{});});
    await click('#batch-check');
    await Promise.race([requested,q('#batch-stop').waitFor({state:'hidden',timeout:15000}).then(()=>{throw Error('Did not intercept navigation');})]);
    await click('a.nav-item[href="/tutorial"]');
    unlock();
    await page.unrouteAll({behavior:'wait'});
    assert.ok(await q('#source-entry').isHidden());
    assert.equal(count(),navStart+1);
    await click('a.nav-item[href="/diagnostics"]');
    await click('#open-source-entry');
    await q('#batch-status').filter({hasText:'已停止'}).waitFor();
    assert.equal(await q('#batch-list button[data-state=pending]').count(),3);
    assert.equal(await q('#source').inputValue(),changedCount);
    await click('#batch-end');
    await click('#entry-back');
    assert.equal(await q('#source').inputValue(),changedCount);
    // Entry points work on a fresh visit. The guide itself must not initialize
    // the workbench until a user explicitly leaves the guide.
    for(const path of ['/library','/tutorial']){
      const visitor=await context.newPage(),api=[];
      visitor.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))api.push(new URL(r.url()).pathname);});
      await visitor.goto(new URL(path,url).href,{waitUntil:'networkidle'});
      if(path==='/library'){
        await visitor.locator('.lib-batch > summary').click();
        assert.deepEqual(api,[]);
        const offer=visitor.locator('#lib-batch-download');
        await offer.waitFor();
        const file=visitor.waitForEvent('download');
        await offer.click();
        const saved=await file;
        assert.equal(saved.suggestedFilename(),batchName);
        const bytes=await readFile(await saved.path());
        assert.equal(createHash('sha256').update(bytes).digest('hex'),batchHash);
        if(process.env.DOCTOR_SCREENSHOTS){
          await saved.saveAs(join(folder,batchName));
          await visitor.locator('.lib-batch').screenshot({path:join(folder,'80-batch-project.png')});
        }
        for(const width of [320,390,700,920,1380]){
          await visitor.setViewportSize({width,height:900});
          assert.ok(await visitor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        }
        await visitor.locator('.lib-batch > summary').click();
        await visitor.route('**/downloads/cjdiag-batch.zip',r=>r.fulfill({status:404,body:'not installed'}),{times:1});
        await visitor.locator('.lib-batch > summary').click();
        await visitor.locator('#lib-batch-state').filter({hasText:'没有通过校验'}).waitFor();
        assert.ok(await offer.isHidden());
        assert.equal(await offer.getAttribute('href'),null);
        await visitor.locator('.lib-batch > summary').click();
        await visitor.locator('.lib-batch > summary').click();
        await offer.waitFor();
        assert.deepEqual(api,[]);
        await visitor.locator('#lib-batch-try').click();
      }else{
        await visitor.locator('#tutorial-batch').evaluate(el=>el.closest('details').open=true);
        await visitor.locator('#tutorial-batch').click();
      }
      await visitor.locator('#batch-check').waitFor();
      assert.equal(new URL(visitor.url()).pathname,'/diagnostics');
      assert.equal(await visitor.locator('#batch-list button').count(),3);
      assert.equal(api.includes('/api/local-sources'),false);
      await visitor.close();
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(outside,[]);
    // Opening a single diagnosis also requests read-only local signature hints.
    assert.ok(posts.every(p=>['/api/local-sources','/api/cjdiag','/api/probe','/api/signatures'].includes(p)),posts.join(','));
    assert.deepEqual(posts.filter(p=>p.startsWith('/api/ai') || ['/api/local-checks','/api/verifications','/api/revisions'].includes(p)),[]);
    console.log('PASS batch: 3 tutorial and 8 independent fixtures, contextual help, anonymous groups, repair and single recheck, JSON and HTML, reviewed source ZIP, 6 widths, mixed invalid files, unsaved changes, stop/resume. No execution.');
  }finally{await context.close();}
}
