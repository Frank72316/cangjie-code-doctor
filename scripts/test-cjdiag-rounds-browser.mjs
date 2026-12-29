// Real trusted, author-written sources. No submitted program or model call
// is allowed in this preview-only regression.
import assert from 'node:assert/strict';
import {join} from 'node:path';

export async function testRepairBrowser(browser,url,folder){
  const context=await browser.newContext({viewport:{width:1400,height:960},deviceScaleFactor:process.env.DOCTOR_SCREENSHOTS?2:1});
  const page=await context.newPage(),errors=[],posts=[];
  const q=s=>page.locator(s),click=s=>q(s).click();
  const text=q('#source'),start='#repair-start',panel=q('#repair-panel'),accept='#repair-apply';
  const shot=async(name,selector)=>{
    if(process.env.DOCTOR_SCREENSHOTS)await q(selector).screenshot({path:join(folder,name+'.png'),animations:'disabled'});
  };
  const count=key=>posts.filter(s=>s==='/api/'+key).length;
  const fit=async width=>{
    await page.setViewportSize({width,height:920});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow at '+width);
  };
  const preview=async(state,n)=>{
    const before=count('local-sources');
    await click(start);
    await q('#repair-panel[data-state="'+state+'"]').waitFor();
    assert.equal(count('local-sources')-before,n);
    if(state!=='verified')assert.equal(await q(accept).count(),0);
  };
  page.setDefaultTimeout(16000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  try{
    await page.goto(url);
    await q('#open-source-entry').waitFor();
    await click('#open-source-entry');
    await q('#entry-demo').selectOption('counter');
    const original=await q('#entry-text').inputValue();
    assert.match(original,/count： Int64 = three/);
    assert.equal(count('local-sources'),0);
    assert.equal(await q('#entry-demo').isVisible(),false);
    await shot('01-choose','#source-entry');
    await click('#entry-compile');
    await q('.cjdiag-mark-group').waitFor();
    assert.equal(count('local-sources'),1);
    assert.match(await q('.cjdiag-mark-group').innerText(),/7 条提示，合并为 4 处修改/);
    await click('.cjdiag-mark-details > summary');
    assert.equal(await q('.cjdiag-mark-details .diagnostic').count(),7);
    await click('.cjdiag-mark-details > summary');
    await shot('02-locate','.cjdiag-mark-group');
    assert.equal(await text.inputValue(),original);
    await preview('verified',3);
    assert.equal(await text.inputValue(),original);
    assert.match(await panel.innerText(),/2 轮 · 6 处/);
    assert.equal(await q('#repair-panel .repair-step').count(),2);
    assert.equal(await q('#repair-panel .repair-after mark').count(),7);
    assert.equal(await q('#repair-panel .repair-after mark').filter({hasText:'你好'}).count(),0);
    assert.match(await panel.innerText(),/代码标点[\s\S]*整数初值/);
    await shot('03-review','#repair-strip');
    await fit(390);
    await shot('04-mobile','#repair-strip');
    await fit(1400);
    await click(accept);
    assert.equal(await panel.isVisible(),false);
    assert.equal(await text.inputValue(),'main() {\n    var count: Int64 = 3\n    count += 1\n    println("你好，仓颉！")\n    println(count)\n}');
    assert.equal(await q('#local-check-run').isEnabled(),true);
    await shot('05-adopt','.source-panel');
    assert.match(await q('#cjdiag-notice').innerText(),/6 处修改/);
    await click('.cjdiag-undo');
    assert.equal(await text.inputValue(),original);
    await q('.cjdiag-mark-group').waitFor();
    const unsure='main() { println（three） }';
    await text.fill(unsure);
    await preview('needs_input',2);
    assert.equal(await text.inputValue(),unsure);
    assert.match(await panel.innerText(),/println\(3\)[\s\S]*println\("three"\)/);
    await shot('06-stopped','#repair-strip');
    const chooseText='#repair-panel [data-option="print_text"]';
    const initial=count('local-sources');
    await click(chooseText);
    await q(accept).waitFor();
    assert.match(await panel.innerText(),/2 轮 · 3 处/);
    assert.equal(count('local-sources'),initial+1);
    assert.equal(await text.inputValue(),unsure);
    await click('#repair-panel .repair-other');
    await q(chooseText).waitFor();
    assert.equal(await q(accept).count(),0);
    assert.equal(count('local-sources'),initial+1);
    await click(start);
    assert.equal(await panel.isVisible(),false);
    await text.fill('main() { println(3) }');
    await preview('already_passed',1);
    await text.fill('main() { let a = [1,2,3]; println(a[3]) }');
    await preview('needs_input',1);
    assert.match(await panel.innerText(),/有效下标是 0 到 2/);
    await text.fill('func add(x Int64, y: Int64): Int64 { x + y }\nmain() { println（add(three, 2)） }');
    await preview('verified',4);
    assert.match(await panel.innerText(),/3 轮 · 4 处/);
    await text.fill(unsure);
    assert.equal(await panel.isVisible(),false);
    assert.equal(await q(accept).count(),0);
    await text.fill('main() { let n = 3; println("数量：" + n) }');
    await preview('verified',2);
    await click(accept);
    assert.match(await text.inputValue(),/n\.toString\(\)/);
    await text.fill(unsure);
    assert.equal(await q('.cjdiag-undo').count(),0);

    // Delay an actual compiler response. The editor must win every race,
    // including explicit cancellation and leaving the current page.
    const delayOnce=async (kind,action,trigger=start)=>{
      assert.equal(await q(start).isVisible(),true,kind+' start hidden');
      assert.equal(await q(start).isEnabled(),true,kind+' start disabled');
      let notify,release,timer;
      const started=new Promise((ok,fail)=>{
        timer=setTimeout(()=>fail(Error('Compiler did not respond during '+kind)),15000);
        notify=ok;
      }),hold=new Promise(ok=>{release=ok;});
      try{
        await page.route('**/api/local-sources',async route=>{
          const response=await route.fetch();
          notify();
          await hold;
          await route.fulfill({response}).catch(()=>{});
        },{times:1});
        await Promise.all([q(trigger).click({timeout:3500}),started]);
        assert.equal(await q('#repair-stop').isVisible(),true);
        await action();
      }finally{clearTimeout(timer);release();}
      await q('#repair-stop').waitFor({state:'hidden'});
      assert.equal(await q(accept).count(),0);
    };
    await delayOnce('cancel',()=>click('#repair-stop'));
    assert.match(await q('#repair-progress').innerText(),/已取消/);
    assert.equal(await text.inputValue(),unsure);
    await delayOnce('navigate',()=>click('.nav-item[href="/documents"]'));
    await click('.nav-item[href="/diagnostics"]');
    assert.equal(await text.inputValue(),unsure);
    const after='main() { println("新内容") }';
    await preview('needs_input',2);
    await delayOnce('choice edited',()=>text.fill(after),chooseText);
    await preview('already_passed',1);
    assert.equal(await text.inputValue(),after);
    await text.fill(unsure);
    await delayOnce('edit',()=>text.fill(after));
    await preview('already_passed',1);
    assert.equal(await text.inputValue(),after);
    assert.ok(!posts.some(p=>p.startsWith('/api/ai/') || ['/api/local-checks','/api/revisions','/api/verifications'].includes(p)));
    assert.deepEqual(errors,[]);
    console.log('PASS workbench review: grouped IME diagnostics, 2 and 3 rounds, opt-in apply, undo, unresolved and clean states, cancel, navigation, late response rejection, mobile fit, zero run/save/model requests.');

    // Separate opt-in exercise. Verify the ENTIRE literal before executing
    // our own fixed counter in the offline acceptance session.
    await text.fill(original);
    await preview('verified',3);
    await click(accept);
    const reviewed='main() {\n    var count: Int64 = 3\n    count += 1\n    println("你好，仓颉！")\n    println(count)\n}';
    assert.equal(await text.inputValue(),reviewed);
    await q('#local-custom').check();
    await q('#local-compare').check();
    await q('#local-newline').check();
    await q('#local-expected').fill('你好，仓颉！\n4');
    assert.equal(await text.inputValue(),reviewed);
    const finished=page.waitForResponse(r=>r.url().endsWith('/api/local-checks') && r.request().method()==='POST');
    await click('#local-check-run');
    const receipt=await (await finished).json();
    assert.equal(receipt.status,'passed',receipt.error);
    assert.equal(receipt.revision.source.text,reviewed);
    assert.equal(Buffer.from(receipt.run.stdout,'base64').toString().replaceAll('\r\n','\n'),'你好，仓颉！\n4\n');
    await q('#local-result[data-status="passed"]').waitFor();
    await shot('07-counter-output','#local-result');
    assert.equal(count('local-checks'),1);
    assert.deepEqual(errors,[]);
    console.log('PASS separate, explicit counter run after exact source check. Both output lines and trailing newline matched.');
  }catch(error){
    console.error('Review state:',errors,await q('#repair-strip').innerText({timeout:1500}).catch(()=>''),posts.slice(-6));
    if(process.env.DOCTOR_SCREENSHOTS)await page.screenshot({path:join(folder,'review-failure.png')}).catch(()=>{});
    throw error;
  }finally{await context.close();}
}
