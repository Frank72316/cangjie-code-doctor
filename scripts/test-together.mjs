// Real SDK smoke check using our own fixed exercise only. Never runs the program.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {togetherDemo} from '../web/together.mjs';

export async function testTogether(browser,url,folder){
  const context=await browser.newContext({viewport:{width:1440,height:960},deviceScaleFactor:process.env.DOCTOR_SCREENSHOTS?2:1});
  const page=await context.newPage(),requests=[],posts=[],errors=[],outside=[],otherBodies=[];
  const q=s=>page.locator(s),click=s=>q(s).click(),text=s=>q(s).innerText();
  const editor=q('#program-text'),file=(name,text)=>({name,mimeType:'text/plain',buffer:Buffer.from(text)});
  const shot=async(name,selector='#source-entry')=>{
    if(process.env.DOCTOR_SCREENSHOTS)await q(selector).screenshot({path:join(folder,name+'.png'),animations:'disabled'});
  };
  const fit=async width=>{
    await page.setViewportSize({width,height:960});
    const over=await page.evaluate(()=>['html','#program-panel','#program-side','#program-files'].filter(s=>{
      const el=document.querySelector(s);
      return el.scrollWidth>el.clientWidth+2;
    }));
    assert.deepEqual(over,[],'layout at '+width+' on '+over);
  };
  const checked=async()=>q('#program-status[data-state="error"],#program-status[data-state="pass"]').waitFor();
  const run=async()=>{await click('#program-check');await checked();};
  const demo=async()=>{await q('#entry-demo').selectOption('together');await editor.waitFor();};
  const getFile=async selector=>{
    const action=page.waitForEvent('download');
    await click(selector);
    const received=await action;
    return [received.suggestedFilename(),await readFile(await received.path())];
  };
  const first=togetherDemo[0][1],second=togetherDemo[1][1],fixed=first.replace('add(2)','add(2, 3)');
  page.setDefaultTimeout(14500);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const address=new URL(r.url());
    if(address.protocol.startsWith('http') && address.origin!==new URL(url).origin)outside.push(address.hostname);
    if(r.method()==='POST'){
      posts.push(address.pathname);
      if(address.pathname!=='/api/local-program')otherBodies.push(r.postData());
    }
    if(address.pathname==='/api/local-program')requests.push({path:address.pathname,body:r.postDataJSON()});
  });
  try{
    await page.goto(url);
    await q('#open-source-entry').waitFor();
    const previous=await q('#source').inputValue();
    await click('#open-source-entry');
    await demo();
    assert.equal(await editor.inputValue(),first);
    assert.equal(await q('#batch-check').isVisible(),false);
    assert.equal(await q('#program-zip').isVisible(),false);
    assert.equal(await q('#program-files button').count(),2);
    await click('#program-files button:last-child');
    assert.equal(await editor.inputValue(),second);
    await click('#program-files button:first-child');
    assert.equal(requests.length,0);
    await shot('81-shared-preview');
    await run();
    assert.equal(requests.length,1);
    assert.equal(requests[0].path,'/api/local-program');
    const {sources,confirmed}=requests[0].body;
    assert.equal(confirmed,true);
    assert.deepEqual(sources.map(s=>s.text),[first,second]);
    assert.ok(sources.every(s=>Object.keys(s).sort().join(',')==='sha256,text'));
    assert.match(await text('#program-issues'),/需要 2 个参数，实际传入了 1 个/);
    const buttons=q('#program-issues .program-link');
    assert.equal(await buttons.count(),2);
    assert.match(await buttons.last().innerText(),/math\.cj · 第 1 行/);
    await shot('82-call-error');
    await buttons.last().click();
    assert.equal(await editor.inputValue(),second);
    assert.equal(await editor.evaluate(el=>el.selectionStart),5);
    await shot('83-candidate');
    for(const width of [1440,1120,1024,860,768,590,390,320])await fit(width);
    await fit(390);
    await shot('84-phone');
    await fit(1440);
    await buttons.first().click();
    assert.equal(await editor.evaluate(el=>el.selectionStart),first.indexOf('(2)'));
    await editor.fill(fixed);
    assert.equal(await buttons.count(),0);
    assert.equal(await q('#mode-separate').isDisabled(),true);
    assert.equal(await q('#program-zip').isVisible(),false);
    await click('#batch-end');
    await q('#batch-warning').waitFor();
    await click('#batch-keep');
    await click('#program-undo');
    assert.equal(await editor.inputValue(),first);
    await click('#program-undo');
    assert.equal(await editor.inputValue(),fixed);
    await shot('85-revised');
    await run();
    await q('#program-zip').waitFor();
    assert.equal(requests[1].body.sources[1].sha256,sources[1].sha256);
    assert.notEqual(requests[1].body.sources[0].sha256,sources[0].sha256);
    assert.match(await text('#program-status'),/整组编译通过，尚未运行/);
    await shot('86-shared-pass');
    const [name,archive]=await getFile('#program-zip');
    assert.equal(name,'cjdiag-program.zip');
    assert.ok(archive.includes(Buffer.from(fixed)) && archive.includes(Buffer.from(second)) &&
      !archive.includes(Buffer.from(first)) && !archive.includes(Buffer.from('entry.cj')));
    if(process.env.DOCTOR_SCREENSHOTS)await writeFile(join(folder,name),archive);
    await click('#program-files button:last-child');
    await editor.fill(second.replace('a + b','a + missing'));
    assert.equal(await q('#program-zip').isVisible(),false);
    await run();
    await q('#program-issues h3').waitFor();
    assert.match(await buttons.first().innerText(),/math\.cj · 第 2 行/);
    const [draftName,draft]=await getFile('#program-save');
    assert.equal(draftName,'part2.cj');assert.match(draft.toString(),/missing/);
    await click('#batch-end');
    await q('#entry-text').waitFor();
    assert.equal(await q('#source').inputValue(),previous);

    // Switching modes never compiles before confirmation, even when two
    // display names coincide. The user's single-file draft is preserved.
    const count=requests.length;
    await q('#entry-text').fill('main() { println(7) }');
    await q('#source-file').setInputFiles([file('练习.cj',second),file('练习.cj',first)]);
    await click('#mode-together');
    await click('#mode-separate');
    assert.equal(requests.length,count);
    await click('#mode-together');
    await run();
    await buttons.last().waitFor();
    assert.match(await buttons.first().innerText(),/02 练习\.cj/);
    await buttons.last().click();
    assert.equal(await editor.inputValue(),second);
    await click('#batch-end');
    assert.equal(await q('#entry-text').inputValue(),'main() { println(7) }');
    await click('#entry-clear');
    await q('#source-file').setInputFiles([file('one.cj',first),file('other.cj','')]);
    assert.equal(await q('#mode-together').isVisible(),false);
    await click('#batch-end');
    await demo();
    // Wait until an old request is in flight, then stop it before it can
    // replace a different file group.
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    await page.route('**/api/local-program',async route=>{await gate;await route.abort().catch(()=>{});},{times:1});
    const pending=page.waitForRequest('**/api/local-program');
    await click('#program-check');
    await pending;
    assert.ok(await editor.evaluate(el=>el.readOnly));
    await click('#program-stop');
    release();
    assert.match(await text('#program-status'),/已经停止/);
    await run();
    assert.equal(await buttons.count(),2);
    await click('#batch-end');
    await click('#entry-back');
    for(const [path,id] of [['/library','#lib-together-try'],['/tutorial','#tutorial-together']]){
      await page.goto(new URL(path,url).href);
      if(path==='/library')await click('.lib-batch > summary');
      if(path==='/tutorial')await q(id).evaluate(el=>el.closest('details').open=true);
      await click(id);
      await editor.waitFor();
      assert.equal(await editor.inputValue(),first);
      assert.equal(await q('#program-zip').isVisible(),false);
    }
    assert.ok(posts.every(path=>['/api/local-program','/api/probe','/api/signatures','/api/cjdiag'].includes(path)),posts.join(','));
    assert.ok(otherBodies.every(body=>!body || (!body.includes('entry.cj') && !body.includes('math.cj') &&
      !body.includes('add(2)') && !body.includes('a + missing'))),'shared drafts sent to an unrelated route');
    assert.deepEqual(errors,[]);
    assert.deepEqual(outside,[]);
    console.log('PASS  together: preview, real cross-file links, edit, undo, compile, source ZIP, change helper, draft save, stop, mode switching, 8 widths. No execution.');
  }catch(e){
    console.error('Together test failed',errors,await text('#program-status').catch(()=>''));
    await page.screenshot({path:join(folder,'together-problem.png'),fullPage:true}).catch(()=>{});
    throw e;
  }finally{await context.close();}
}
