// Exercise the actual offline bridge against fixed developer-authored sources.
// The two runs below require a byte-for-byte match to a reviewed literal.
import assert from 'node:assert/strict';
import {join} from 'node:path';

const source='func add(a: Int64, b: Int64): Int64 { a + b }\nmain() {\n    // 目标是算出 2 + 3\n    println(add(2))\n}';

export async function testArgumentBrowser(browser,url,folder){
  const context=await browser.newContext({viewport:{width:1400,height:940},deviceScaleFactor:process.env.DOCTOR_SCREENSHOTS?2:1});
  const page=await context.newPage(),posts=[],errors=[];
  page.setDefaultTimeout(18000);
  const q=s=>page.locator(s),click=s=>q(s).click();
  const panel=q('#repair-panel'),editor=q('#source'),field=q('#repair-value'),submit=q('#repair-supply');
  const count=path=>posts.filter(p=>p===path).length;
  const compiles=()=>count('/api/local-sources');
  const runs=()=>count('/api/local-checks');
  const saves=()=>count('/api/revisions');
  const shot=async(name,selector='#repair-strip')=>{
    if(process.env.DOCTOR_SCREENSHOTS)await q(selector).screenshot({path:join(folder,name+'.png'),animations:'disabled'});
  };
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
  async function open(){
    const before=compiles();
    await click('#diagnostics .cjdiag-pick');
    await field.waitFor();
    assert.ok(await field.evaluate(e=>document.activeElement===e));
    assert.equal(await field.inputValue(),'');
    assert.ok(await submit.isDisabled());
    assert.equal(await q('#repair-apply').count(),0);
    assert.match(await panel.innerText(),/第 1 行声明，第 4 行调用/);
    assert.match(await panel.innerText(),/b（Int64）/);
    assert.equal(compiles(),before);
  }
  async function preview(value){
    const before=[compiles(),runs(),saves()];
    await field.fill(value);
    assert.equal(await submit.isEnabled(),true);
    assert.equal(await q('.repair-sample').textContent(),'    println(add(2, '+value+'))');
    await shot(value==='3'?'62-fill':'62-zero');
    if(value==='0')await field.press('Enter');
    else await submit.click();
    await q('#repair-panel[data-state=verified]').waitFor();
    assert.equal(await editor.inputValue(),source);
    assert.deepEqual([compiles(),runs(),saves()],[before[0]+1,before[1],before[2]]);
    assert.equal(await q('.repair-after mark').textContent(),', '+value);
    assert.equal(await q('#repair-apply').isEnabled(),true);
    if(value==='3')await shot('63-preview');
  }
  async function run(value,expected,status){
    const candidate=source.replace('add(2)','add(2, '+value+')');
    assert.ok(['0','3'].includes(value));
    await click('#repair-apply');
    assert.equal(await editor.inputValue(),candidate);
    await q('#local-custom').check();
    await q('#local-compare').check();
    await q('#local-newline').check();
    await q('#local-expected').fill('5');
    assert.equal(await editor.inputValue(),candidate);
    assert.equal(saves(),runs());
    const response=page.waitForResponse(r=>r.url().endsWith('/api/local-checks') && r.request().method()==='POST');
    await click('#local-check-run');
    const receipt=await (await response).json();
    assert.equal(receipt.revision.source.text,candidate);
    assert.equal(receipt.status,status,receipt.error);
    assert.equal(Buffer.from(receipt.run.stdout,'base64').toString().replaceAll('\r\n','\n'),expected+'\n');
    await q('#local-result[data-status="'+status+'"]').waitFor();
    await shot(value==='0'?'64-output-2':'65-output-5','#local-result');
  }
  try{
    await page.goto(url);
    await click('#open-source-entry');
    await q('#entry-demo').selectOption('argument');
    assert.equal(await q('#entry-text').inputValue(),source);
    assert.equal(compiles(),0);
    await click('#entry-compile');
    await q('#diagnostics .cjdiag-pick').waitFor();
    assert.equal(await editor.inputValue(),source);
    await shot('61-argument','#diagnostics .cjdiag-copy');
    await open();
    for(const invalid of ['x','03','3+2','9223372036854775808','1)']){
      await field.fill(invalid);
      assert.ok(await submit.isDisabled());
      assert.equal(await field.getAttribute('aria-invalid'),'true');
      await field.press('Enter');
    }
    await field.press('Escape');
    assert.equal(await panel.isVisible(),false);
    assert.equal(await editor.inputValue(),source);
    assert.ok(await editor.evaluate(e=>e===document.activeElement));
    await open();
    for(const width of [320,390,768,1400]){
      await page.setViewportSize({width,height:940});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width);
    }
    assert.equal(compiles(),1);
    await preview('0');
    await click('.repair-other');
    assert.equal(await field.inputValue(),'');
    await preview('3');
    await click('#repair-apply');
    assert.equal(await editor.inputValue(),source.replace('add(2)','add(2, 3)'));
    await click('.cjdiag-undo');
    assert.equal(await editor.inputValue(),source);
    assert.deepEqual([runs(),saves()],[0,0]);
    await open();
    await field.fill('3');
    await editor.fill(source+' ');
    assert.equal(await panel.isVisible(),false);
    await editor.fill(source);
    await open();
    await preview('0');
    await run('0','2','output_mismatch');
    const retry=q('#retry-repair');
    await retry.waitFor();
    await q('#local-expected').fill('7');
    assert.ok(await retry.isHidden());
    await q('#local-expected').fill('5');
    await retry.click();
    await field.waitFor();
    assert.equal(await editor.inputValue(),source);
    assert.equal(await field.inputValue(),'');
    assert.equal(await q('#local-expected').inputValue(),'5');
    assert.deepEqual([runs(),saves()],[1,1]);
    await preview('3');
    await run('3','5','passed');
    assert.equal(await retry.count(),0);
    assert.deepEqual([runs(),saves()],[2,2]);
    // The same fixed fixtures are compiled independently by the library checks.
    // Verify each input widget and a preceding punctuation round, no execution.
    const variants=[
      ["boolean","func selectValue(name: String, last: Bool): Bool { println(name); last }\nmain() { println(selectValue(\"a,b\")) }\n","false","func selectValue(name: String, last: Bool): Bool { println(name); last }\nmain() { println(selectValue(\"a,b\", false)) }\n"],
      ["text_leaf","func selectValue(last: String): String { last }\nmain() { println(selectValue()) }\n","Room 26, north","func selectValue(last: String): String { last }\nmain() { println(selectValue(\"Room 26, north\")) }\n"],
      ["typed_name","func selectValue(base: Int16, last: UInt8): UInt8 { println(base); last }\nmain() { let x: Int16 = -1; println(selectValue(x)) }\n","255","func selectValue(base: Int16, last: UInt8): UInt8 { println(base); last }\nmain() { let x: Int16 = -1; println(selectValue(x, 255)) }\n"],
      ["first_fix_punctuation","func selectValue(base: Int64, last: Int64): Int64 { println(base); last }\nmain() { println(selectValue（2）) }\n","17","func selectValue(base: Int64, last: Int64): Int64 { println(base); last }\nmain() { println(selectValue(2, 17)) }\n"]
    ];
    for(const [id,input,value,expected] of variants){
      await editor.fill(input);
      await click('#repair-start');
      await field.waitFor();
      assert.ok(await submit.isDisabled(),id);
      const before=compiles();
      if(id==='boolean'){
        assert.equal(await field.evaluate(e=>e.tagName),'SELECT');
        assert.equal(await field.inputValue(),'');
        await field.selectOption(value);
      }else{
        if(id==='typed_name'){
          await field.fill('256');
          assert.ok(await submit.isDisabled());
          assert.match(await q('#repair-value-error').textContent(),/0 到 255/);
        }
        if(id==='text_leaf'){
          await field.fill('"文字"');
          assert.match(await q('#repair-value-error').textContent(),/双引号/);
          await field.fill('中'.repeat(33));
          assert.match(await q('#repair-value-error').textContent(),/99 个 UTF-8 字节/);
          assert.ok(await submit.isDisabled());
        }
        await field.fill(value);
      }
      assert.ok(await submit.isEnabled(),id);
      assert.equal(compiles(),before);
      await submit.click();
      await q('#repair-panel[data-state=verified]').waitFor();
      assert.equal(await q('#repair-panel .repair-step').count(),id==='first_fix_punctuation'?2:1,id);
      assert.equal(await editor.inputValue(),input);
      await click('#repair-apply');
      assert.equal(await editor.inputValue(),expected,id);
      await click('.cjdiag-undo');
      assert.equal(await editor.inputValue(),input);
    }
    assert.deepEqual([runs(),saves()],[2,2]);
    console.log('PASS Bool select, String quote / UTF-8 limits, UInt8 bounds, after punctuation, undo. No extra run or save.');
    assert.ok(!posts.some(p=>p.includes('/ai/') || p==='/api/verifications'));
    assert.deepEqual(errors,[]);
    console.log('PASS missing argument: invalid/overflow, Esc, 0, change, undo, stale, two explicit runs. Expected 5, observed 2 then 5.');
  }catch(error){
    console.error('argument browser failure',errors,posts.slice(-9),await panel.textContent({timeout:800}).catch(()=>''),
      await q('#diagnostics').textContent({timeout:800}).catch(()=>''));
    if(process.env.DOCTOR_SCREENSHOTS)await page.screenshot({path:join(folder,'failed-arg.png')}).catch(()=>{});
    throw error;
  }finally{await context.close();}
}
