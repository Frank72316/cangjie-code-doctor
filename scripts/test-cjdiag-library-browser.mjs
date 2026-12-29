// Exercises the same download link and copy controls used by a new library consumer.
// Clipboard interaction stays inside this disposable browser context.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {programs} from '../web/library-programs.mjs';
import {starterName,starterHash} from './cjdiag-release.mjs';

export async function testLibrary(browser,url,folder){
  const context=await browser.newContext({viewport:{width:1420,height:980},deviceScaleFactor:1});
  try{
    await context.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{async writeText(text){
        if(window.copyDenied)throw Error('clipboard unavailable');
        window.testCopy=text;
      }}});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    const q=s=>page.locator(s);
    const shot=async name=>{
      if(process.env.DOCTOR_SCREENSHOTS)await page.screenshot({path:join(folder,name+'.png'),fullPage:true});
    };
    const errors=[],writes=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(!['HEAD','GET'].includes(r.method()))writes.push(r.url());});
    await page.goto(new URL('/tutorial',url).href,{waitUntil:'networkidle'});
    writes.length=0;
    await q('a.nav-item[href="/library"]').click();
    await q('#lib-download').waitFor();
    assert.equal(new URL(page.url()).pathname,'/library');
    assert.equal(await q('[data-page-view]:visible').count(),1);
    const select=kind=>q('[data-lib-mode="'+kind+'"]').click();
    const copy=async id=>{
      await q('[data-lib-copy="'+id+'"]').click();
      await page.waitForFunction(id=>window.testCopy===document.getElementById(id).textContent,id);
    };
    await page.evaluate(()=>document.fonts.ready);
    await shot('51-starter');
    const pending=page.waitForEvent('download');
    await q('#lib-download').click();
    const file=await pending;
    assert.equal(file.suggestedFilename(),starterName);
    const bytes=await readFile(await file.path());
    assert.equal(createHash('sha256').update(bytes).digest('hex'),starterHash);
    if(process.env.DOCTOR_SCREENSHOTS)await writeFile(join(folder,starterName),bytes);
    for(const [key,p] of Object.entries(programs)){
      await q('#lib-sample').selectOption(key);
      assert.equal(await q('#lib-code').textContent(),p.source);
      assert.equal(await q('#lib-results').textContent(),p.expected);
      assert.equal(await q('#lib-folder').textContent(),'cjdiag-starter/'+key);
      await copy('lib-code');
      if(key==='arguments')await shot('55-arguments');
      if(key==='together')await shot('87-check-together');
    }
    assert.equal(await q('#lib-commands').textContent(),'cjpm build --skip-script\n.\\target\\release\\bin\\main.exe');
    await q('#lib-os').selectOption('linux');
    assert.equal(await q('#lib-commands').textContent(),'cjpm build --skip-script\n./target/release/bin/main');
    await copy('lib-commands');
    await select('project');
    assert.equal(await q('#lib-dep').textContent(),'cjdiag = { git = "https://gitcode.com/A72316/cjdiag.git", tag = "v0.14.0" }');
    await copy('lib-dep');
    await q('#lib-origin').selectOption('path');
    assert.equal(await q('#lib-dep').textContent(),'cjdiag = { path = "../cjdiag" }');
    await shot('52-project');
    for(const [key,p] of Object.entries(programs)){
      await q('#lib-sample').selectOption(key);
      assert.equal(await q('#lib-code').textContent(),p.source.slice(p.source.indexOf('import ')));
    }
    await page.evaluate(()=>{window.copyDenied=true;});
    await q('[data-lib-copy="lib-dep"]').click();
    assert.equal(await page.evaluate(()=>window.getSelection().toString()),await q('#lib-dep').textContent());
    await select('editor');
    assert.ok(await q('#lib-exercise').isHidden() && await q('#lib-terminal').isHidden());
    assert.ok((await q('#lib-results').textContent()).includes('println("three")'));
    await shot('53-editor');
    for(const width of [1366,1024,900,860,768,590,390,320]){
      await page.setViewportSize({width,height:820});
      for(const mode of ['editor','project','starter']){
        await select(mode);
        const widths=await page.evaluate(()=>[document.documentElement.scrollWidth,...Array.from(
          document.querySelectorAll('#library pre'),n=>n.clientWidth?n.scrollWidth-n.clientWidth:0)]);
        assert.equal(widths[0],width,mode+' '+width+' page overflow');
        assert.ok(widths.slice(1).every(n=>n<2),mode+' '+width+' code clipped');
        if(width===390 && mode==='starter')await shot('54-mobile');
      }
    }
    const api=[];
    const track=r=>{if(new URL(r.url()).pathname.startsWith('/api/'))api.push(r.url());};
    page.on('request',track);
    await page.reload({waitUntil:'networkidle'});
    await q('#lib-download').waitFor();
    assert.deepEqual(writes,[]);
    assert.deepEqual(api,[]);
    page.off('request',track);
    await q('#nav-toggle').click();
    await q('a.nav-item[href="/tutorial"]').click();
    assert.ok(await q('#library').isHidden());
    await page.goBack();
    await q('#lib-download').waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS library page: 5 consumers, clipboard and fallback, 8 widths, SHA-256 matched, no writes.');
  }finally{await context.close();}
}
