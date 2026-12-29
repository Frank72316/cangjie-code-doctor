// Real offline browser flow. The only runs use fixed, developer-authored,
// byte-for-byte expected examples. No user files or external model calls.
import assert from 'node:assert/strict';
import {join} from 'node:path';

const samples = {
  output:{
    source:'main() {\n    println(three)\n}',
    options:['print_number','print_text'],
    tests:[['print_number','main() {\n    println(3)\n}','3'],
           ['print_text','main() {\n    println("three")\n}','three']]
  },
  condition:{
    source:'main() {\n    let n = -2\n    if (n) {\n        println("进入分支")\n    } else {\n        println("跳过分支")\n    }\n}',
    options:['if_positive','if_nonzero','if_zero','if_negative'],
    tests:[['if_positive','main() {\n    let n = -2\n    if (n > 0) {\n        println("进入分支")\n    } else {\n        println("跳过分支")\n    }\n}','跳过分支'],
           ['if_nonzero','main() {\n    let n = -2\n    if (n != 0) {\n        println("进入分支")\n    } else {\n        println("跳过分支")\n    }\n}','进入分支']]
  },
  index:{
    source:'main() {\n    let scores = [52, 81, 94, 66]\n    println(scores[4])\n}',
    options:['index_0','index_1','index_2','index_3'],
    tests:[['index_1','main() {\n    let scores = [52, 81, 94, 66]\n    println(scores[1])\n}','81']]
  }
};

export async function testChoicesBrowser(browser,url,folder){
  const runs=[];
  for(const [id,exercise] of Object.entries(samples)){
    const ctx=await browser.newContext({viewport:{width:1400,height:940},deviceScaleFactor:process.env.DOCTOR_SCREENSHOTS?2:1});
    const page=await ctx.newPage(),errors=[],posts=[];
    const q=s=>page.locator(s), click=s=>q(s).click();
    const editor=q('#source');
    const panel=q('#repair-panel'),menu=q('#repair-panel .repair-choices');
    const runCount=()=>posts.filter(p=>p==='/api/local-checks').length;
    const saves=()=>posts.filter(p=>p==='/api/revisions').length;
    const compileCount=()=>posts.filter(p=>p==='/api/local-sources').length;
    const pick=kind=>click('#repair-panel [data-option="'+kind+'"]');
    const shot=async(name,selector='#repair-strip')=>{
      if(process.env.DOCTOR_SCREENSHOTS)
        await q(selector).screenshot({path:join(folder,name+'.png'),animations:'disabled'});
    };
    const open=async()=>{
      await click('#diagnostics .cjdiag-pick');
      await menu.waitFor();
      assert.equal(await q('#repair-apply').count(),0);
      assert.deepEqual(await q('[data-option]').evaluateAll(nodes=>nodes.map(n=>n.dataset.option)),exercise.options);
    };
    const preview=async kind=>{
      const before=compileCount(),checks=runCount(),saved=saves();
      await pick(kind);
      await q('#repair-panel[data-state=verified]').waitFor();
      assert.equal(await q('#repair-apply').isEnabled(),true);
      assert.equal(await editor.inputValue(),exercise.source);
      assert.equal(compileCount(),before+1);
      assert.equal(runCount(),checks);
      assert.equal(saves(),saved);
    };
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname);});
    try{
      await page.goto(url);
      await click('#open-source-entry');
      await q('#entry-demo').selectOption(id);
      assert.equal(await q('#entry-text').inputValue(),exercise.source);
      assert.equal(compileCount(),0);
      await click('#entry-compile');
      await q('#diagnostics .cjdiag-pick').waitFor();
      assert.equal(await editor.inputValue(),exercise.source);
      if(id==='output')await shot('41-why','#diagnostics .cjdiag-copy');
      await open();
      assert.equal(compileCount(),1);
      await shot('42-options-'+id);
      for(const width of [320,390,768,1400]){
        await page.setViewportSize({width,height:940});
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+id+' '+width);
      }
      await click('#repair-manual');
      assert.equal(await editor.inputValue(),exercise.source);
      assert.equal(await editor.evaluate(e=>document.activeElement===e),true);
      assert.equal(await panel.isVisible(),false);
      await open();
      if(id==='output'){
        await preview('print_number');
        await click('.repair-other');
        await menu.waitFor();
        await preview('print_text');
        await shot('43-chosen');
        await click('#repair-apply');
        assert.equal(await editor.inputValue(),exercise.tests[1][1]);
        await click('.cjdiag-undo');
        assert.equal(await editor.inputValue(),exercise.source);
        assert.equal(runCount(),0);
        await open();
      }
      for(const [index,[kind,candidate,expected]] of exercise.tests.entries()){
        if(index){
          await editor.fill(exercise.source);
          await open();
        }
        await preview(kind);
        await click('#repair-apply');
        assert.equal(await editor.inputValue(),candidate);
        await q('#local-custom').check();
        await q('#local-compare').check();
        await q('#local-newline').check();
        await q('#local-expected').fill(expected);
        assert.equal(await editor.inputValue(),candidate);
        assert.equal(saves(),index,'No save before explicit Run');
        const response=page.waitForResponse(r=>r.url().endsWith('/api/local-checks') && r.request().method()==='POST');
        await click('#local-check-run');
        const receipt=await (await response).json();
        assert.equal(receipt.revision.source.text,candidate);
        assert.equal(receipt.status,'passed',receipt.error);
        const output=Buffer.from(receipt.run.stdout,'base64').toString().replaceAll('\r\n','\n');
        assert.equal(output,expected+'\n');
        await q('#local-result[data-status="passed"]').waitFor();
        runs.push([kind,output.trim()]);
        await shot('44-'+kind,'#local-result');
      }
      assert.equal(runCount(),exercise.tests.length);
      assert.equal(saves(),exercise.tests.length);
      assert.ok(!posts.some(p=>p.includes('/ai/') || p==='/api/verifications'));
      assert.deepEqual(errors,[]);
    }catch(error){
      console.error(id,'choice flow failed',errors,posts.slice(-5),await panel.innerText({timeout:1100}).catch(()=>''));
      if(process.env.DOCTOR_SCREENSHOTS)await page.screenshot({path:join(folder,'failed-'+id+'.png')}).catch(()=>{});
      throw error;
    }finally{await ctx.close();}
  }
  console.log('PASS user-confirmed choices, manual edit, switch, undo, 4 screen widths. Explicit trusted example outputs',runs);
}
