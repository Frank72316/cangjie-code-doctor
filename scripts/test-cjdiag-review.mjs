// Explicit, offline test for the locally built, reviewed HTML only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {hash} from './defense/cjdiag/data.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.DOCTOR_PLAYWRIGHT||'playwright');
assert.equal(process.argv.length,3,'Use a freshly built cjdiag review HTML');
const browser=await chromium.launch({headless:true,executablePath:process.env.DOCTOR_CHROME||undefined});
try{
  const ctx=await browser.newContext({offline:true,viewport:{width:1366,height:768}});
  const page=await ctx.newPage();
  const errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,170));});
  page.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url());});
  page.setDefaultTimeout(8000);
  const q=s=>page.locator(s);
  const tab=name=>q('[data-tab="'+name+'"]').click();
  const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),
      'Unexpected horizontal scroll at '+page.viewportSize().width);
  const capture=async button=>{
    const ready=page.waitForEvent('download');
    await button.click();
    const item=await ready;
    return {name:item.suggestedFilename(),bytes:await readFile(await item.path())};
  };
  await page.goto(pathToFileURL(process.argv[2]).href);
  const {current,before,samples,matrix,reviews,receipt}=JSON.parse(await q('#data').textContent());
  assert.equal(await q('#topics button').count(),6);
  const shotKeys=['02-locate','03-review','07-counter-output','09-new-error','12-verified','07-types','24-parameter','36-ambiguous','30-param-colon','22-own-diagnostic','23-own-output'];
  for(const [idx,key] of shotKeys.entries()){
    if(idx)await page.keyboard.press('ArrowRight');
    assert.ok((await q('#step').innerText()).startsWith(String(idx+1).padStart(2,'0')+' / '+String(shotKeys.length).padStart(2,'0')));
    await q('#picture').evaluate(img=>img.decode());
    await fit();
    const shot=await capture(q('#download'));
    assert.equal(shot.name,key+'.png');
    assert.equal(hash(shot.bytes),receipt.checksums[shot.name]);
    await q('#openShot').click();
    await q('dialog[open] #large').evaluate(img=>img.decode());
    await page.keyboard.press('Escape');
    assert.ok(await q('#zoom').isHidden());
  }
  await q('#next').click();
  assert.equal(await q('#first').textContent(),'81　94　66');
  assert.equal(await q('#second').textContent(),'81　94');
  for (const btn of await q('#output [data-img]').all()){
    await btn.click();
    await q('dialog[open] #large').evaluate(img=>img.decode());
    const shot=await capture(q('#save'));
    assert.equal(hash(shot.bytes),receipt.checksums[shot.name]);
    await page.keyboard.press('Escape');
  }
  await tab('course');
  for (const [key,count] of [['new',4],['fixed',10],['explain',9],['compiled',11],['all',30]]){
    await q('#filter').selectOption(key);
    assert.equal(await q('#which option').count(),count);
  }
  for(const [idx,item] of samples.entries()){
    await q('#which').selectOption(String(idx));
    assert.equal(await q('#original').textContent(),item.source.trimEnd());
    assert.equal(await q('#after').isVisible(),Boolean(item.changed));
    if (item.changed) assert.ok((await q('#patched').innerText()).endsWith(item.changed.split('\n')[item.line-1].trim()));
    assert.equal(await q('#raw').isVisible(),Boolean(item.error));
    if(item.error)assert.ok((await q('#messages').textContent()).includes(item.error.raw[0].message));
  }
  await tab('use');
  const expected=[{samples,current,before},matrix,reviews,receipt];
  assert.equal(await q('#exports button').count(),expected.length);
  assert.match(await q('#code').textContent(),/reviewSource\(source\)/);
  assert.ok((await q('#dep').textContent()).includes('v'+current.library));
  for(const [i,btn] of (await q('#exports button').all()).entries()){
    const file=await capture(btn);
    assert.deepEqual(JSON.parse(file.bytes),expected[i]);
  }
  for(const [width,height] of [[1920,1080],[1366,768],[1024,720],[768,900],[390,844],[320,720]]){
    await page.setViewportSize({width,height});
    await tab('demo');
    for(const btn of await q('#topics button').all()){
      await btn.click();
      await q('#picture').evaluate(img=>img.decode());
      await fit();
    }
    await q('#topics button').first().click();
    if (width>=1280)assert.ok(await q('#next').evaluate(n=>n.getBoundingClientRect().bottom<=innerHeight));
    for(const id of ['output','course','use']) {
      await tab(id);
      if(id==='course')await q('#which').selectOption('10');
      await fit();
    }
  }
  assert.deepEqual(external,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS offline review: 15 original PNGs, 30 records, 5 filters, 4 data downloads, 6 screen widths, 0 external requests.');
}finally{await browser.close();}
