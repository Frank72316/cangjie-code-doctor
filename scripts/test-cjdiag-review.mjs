// Explicit, offline test for the locally built, reviewed HTML only.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {hash} from './defense/cjdiag/data.mjs';
import {starterHash,starterName} from './cjdiag-release.mjs';
import {togetherDemo} from '../web/together.mjs';
import {programs} from '../web/library-programs.mjs';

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
  const {current,before,samples,matrix,reviews,choices,answers,receipt}=JSON.parse(await q('#data').textContent());
  assert.equal(await q('#topics button').count(),10);
  for(const [i,key] of ['entryFile','mathFile'].entries()){
    const {name,bytes}=await capture(q('#'+key));
    assert.deepEqual([name,bytes.toString('utf8')],togetherDemo[i]);
  }
  await q('#seeTogether').click();
  assert.equal(await q('#useTogether').getAttribute('aria-pressed'),'true');
  assert.match(await q('#code').textContent(),/checkTogether\(\[entry, math\]\)/);
  await q('#useChoice').click();
  await tab('demo');
  const shotKeys=['81-shared-preview','82-call-error','83-candidate','85-revised','86-shared-pass',
    '02-locate','03-review','07-counter-output','09-new-error','12-verified','07-types','24-parameter','36-ambiguous',
    '42-options-output','43-chosen','44-print_text','44-print_number','42-options-condition','44-if_positive','44-if_nonzero','42-options-index','44-index_1',
    '30-param-colon','22-own-diagnostic','23-own-output',
    '61-argument','62-zero','64-output-2','62-fill','63-preview','65-output-5'];
  const labels=[5,3,3,1,5,3,2,1,2,6].flatMap(n=>Array.from({length:n},(_,i)=>
    String(i+1).padStart(2,'0')+' / '+String(n).padStart(2,'0')));
  assert.equal(labels.length,shotKeys.length);
  for(const [idx,key] of shotKeys.entries()){
    if(idx)await page.keyboard.press('ArrowRight');
    assert.equal(await q('#sharedLinks').isVisible(),idx<5);
    assert.ok((await q('#step').innerText()).startsWith(labels[idx]));
    if(idx===4)assert.match(await q('#next').innerText(),/多轮修复/);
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
  const selectText=async name=>{
    await q('[data-select-code="'+name+'"]').click();
    assert.equal(await page.evaluate(()=>window.getSelection().toString()),await q('#'+name).textContent());
  };
  const kit=await capture(q('#starter'));
  assert.equal(kit.name,starterName);
  assert.equal(hash(kit.bytes),starterHash);
  for(const [button,key] of [['useTogether','together'],['useSingle','singlefile'],['useReview','review'],['useArgument','arguments'],['useChoice','decisions']]){
    await q('#'+button).click();
    assert.equal(await q('#folder').textContent(),'cjdiag-starter/'+key);
    assert.equal(await q('#code').textContent(),programs[key].source.replace(/^package [a-z]+\n\n/,''));
    assert.equal(await q('#expected').textContent(),programs[key].expected);
  }
  await selectText('dep');
  assert.ok((await q('#dep').innerText()).includes('tag = "v'+current.library+'"'));
  assert.match(await q('#code').textContent(),/report\.choose\(source, "print_text"\)/);
  await selectText('code');
  assert.match(await q('#expected').textContent(),/main\(\) \{ println\("three"\) \}/);
  await q('#useReview').click();
  assert.match(await q('#code').textContent(),/report\.toText\(diff: true\)/);
  await selectText('code');
  await q('#useChoice').click();
  assert.equal(await q('#useChoice').getAttribute('aria-pressed'),'true');
  const expected=[{samples,current,before},matrix,reviews,choices,answers,receipt];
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
  console.log('PASS offline review: 35 original PNGs, two input files, 30 records, 5 filters, 6 data downloads, 1 source ZIP, 5 exact examples, 6 screen widths, 0 external requests.');
}finally{await browser.close();}
