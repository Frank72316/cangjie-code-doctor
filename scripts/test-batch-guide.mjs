// Open only the locally generated offline walkthrough and compare its downloads.
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const [html,captures,...extra]=process.argv.slice(2);
assert.ok(html && captures && !extra.length,'Usage: node scripts/test-batch-guide.mjs <guide.html> <capture-directory>');
const {chromium}=createRequire(import.meta.url)(process.env.DOCTOR_PLAYWRIGHT || 'playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.DOCTOR_CHROME});
try{
  const page=await browser.newPage({viewport:{width:1440,height:950}});
  page.setDefaultTimeout(7500);
  const failures=[];
  page.on('pageerror',e=>failures.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))failures.push(r.url());});
  page.on('console',m=>{if(m.type()==='error')failures.push(m.text().slice(0,145));});
  await page.goto(pathToFileURL(resolve(html)).href);
  for(let n=1;n<=7;n++){
    const item=page.locator('#step-'+n);
    await item.waitFor();
    assert.equal(await page.locator('section:visible').count(),1);
    assert.equal(await page.locator('nav a[aria-current=step]').getAttribute('href'),'#step-'+n);
    assert.ok(await item.locator('img').evaluate(e=>e.complete && e.naturalWidth>=900));
    const saving=page.waitForEvent('download');
    await item.locator('[download]').click();
    const dl=await saving;
    assert.match(dl.suggestedFilename(),/^7[1-9]-batch-[a-z]+(?:-[a-z]+)?\.png$/);
    assert.ok((await readFile(await dl.path())).equals(await readFile(join(captures,dl.suggestedFilename()))));
    await item.locator('.zoom').click();await page.locator('dialog[open]').waitFor();
    await page.keyboard.press('Escape');await page.locator('dialog[open]').waitFor({state:'hidden'});
    for(const w of [320,390,600,810,1000,1280,1440]){
      await page.setViewportSize({width:w,height:940});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'width '+w+' step '+n);
    }
    if(n%2)await item.locator('.next').click();
    else await page.keyboard.press('ArrowRight');
  }
  await page.locator('#step-1').waitFor();
  await page.emulateMedia({media:'print'});
  assert.equal(await page.locator('section:visible').count(),7);
  assert.deepEqual(failures,[]);
  console.log('PASS 7-step offline guide, 49 layouts, exact 7 PNG downloads and zoom, keyboard, print mode, no external calls.');
}finally{await browser.close()}
