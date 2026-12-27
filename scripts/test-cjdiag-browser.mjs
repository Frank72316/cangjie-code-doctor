// Windows acceptance of the optional bridge, with the same fixed count exercise
// already reviewed by test-check-replay. No arbitrary program or model candidate.
import assert from 'node:assert/strict';
import {join} from 'node:path';

export async function testCjdiagBrowser(browser,url,output) {
  const context=await browser.newContext({viewport:{width:1366,height:850}});
  const page=await context.newPage(),errors=[],posts=[];
  const q=s=>page.locator(s);
  const edit=q('#source');
  const selection=()=>edit.evaluate(node=>node.value.slice(node.selectionStart,node.selectionEnd));
  const ready=(name)=>page.waitForResponse(r=>r.url().endsWith('/api/'+name) && r.request().method()==='POST');
  const click=s=>q(s).click();
  const shot=async(name,selector)=>{
    if(!process.env.DOCTOR_SCREENSHOTS)return;
    await (selector?q(selector):page).screenshot({path:join(output,name+'.png'),animations:'disabled'});
  };
  page.setDefaultTimeout(14000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  try {
    await page.goto(url);
    await q('#diagnostics .cjdiag-copy').waitFor();
    await q('#signature-spot a').waitFor();
    assert.doesNotMatch(await q('#signature-spot').innerText(),/编译器需要 2 个参数/);
    const load=async(name,needle)=>{
      const req=ready('cjdiag');
      await q('#sample-select').selectOption(name);
      const response=await req;
      assert.equal(response.status(),200);
      await q('#diagnostics .cjdiag-reason').filter({hasText:needle}).waitFor();
    };
    await load('undefined_name','total');
    await click('#diagnostics [data-location]');
    assert.equal(await selection(),'total');
    await load('type_mismatch','Int64');
    const original='main() {\n    let count: Int64 = "three"\n    println(count)\n}\n';
    assert.equal(await edit.inputValue(),original);
    await click('#diagnostics [data-location]');
    assert.equal(await selection(),'"three"');
    await click('#diagnostics .cjdiag-raw summary');
    assert.match(await q('#diagnostics .cjdiag-raw').innerText(),/sema_mismatched_types/);
    await shot('07-types','#prior-diagnosis');
    for(const width of [1024,390,320]){
      await page.setViewportSize({width,height:900});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'layout '+width);
      if(width===390)await shot('08-narrow','#prior-diagnosis');
    }
    await page.setViewportSize({width:1366,height:850});
    const broken=original.replace('"three"','three');
    await edit.fill(broken);
    assert.equal(await q('.cjdiag-copy').count(),0);
    const checkResponse=ready('local-checks'),guideResponse=ready('cjdiag');
    await click('#local-check-run');
    const result=await (await checkResponse).json();
    assert.equal(result.status,'compile_failed');
    const checked=await guideResponse;
    assert.deepEqual(checked.request().postDataJSON(),{checkId:result.checkId});
    assert.equal(checked.status(),200);
    await q('#local-result .cjdiag-reason').filter({hasText:'three'}).waitFor();
    await click('#local-result .check-diagnosis .local-check-actions button:first-child');
    assert.equal(await selection(),'three');
    await shot('09-new-error','#local-result .check-diagnosis');
    await edit.fill(original.replace('"three"','3'));
    assert.equal(await q('.cjdiag-copy').count(),0);
    const pass=ready('local-checks');
    await click('#local-check-run');
    assert.equal((await (await pass).json()).status,'passed');
    await q('#local-result[data-status="passed"]').waitFor();
    assert.equal(await q('.cjdiag-copy').count(),0);
    assert.equal(posts.filter(p=>p==='/api/local-checks').length,2);
    assert.ok(!posts.some(p=>p.includes('/ai/')));
    assert.deepEqual(errors,[]);
    console.log('PASS cjdiag: precise selections, compiler original, mobile, failed re-check by ID, then clean pass.');
  } finally {await context.close();}
}
