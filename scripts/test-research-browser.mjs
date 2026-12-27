// Browser smoke test over the actual, read-only local research API.
// No personal workspace, model service, writable revision store, or native execution.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {makeServer} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)(process.env.DOCTOR_PLAYWRIGHT || 'playwright');
const server=makeServer({bridge:{token:randomUUID(),health:{available:false}},workbenchTheme:'voxel'});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const shots=process.env.DOCTOR_SCREENSHOTS;
let browser;
try {
  if(shots)await mkdir(shots,{recursive:true});
  browser=await chromium.launch({headless:true,executablePath:process.env.DOCTOR_CHROME||undefined});
  const page=await browser.newPage({viewport:{width:1440,height:1020}});
  const errors=[];
  let viewingStudy=true;
  page.setDefaultTimeout(18000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const r=route.request();
    if(new URL(r.url()).origin!==origin || (r.method()!=='GET' && (viewingStudy || new URL(r.url()).pathname!=='/api/signatures'))){
      errors.push('Unexpected '+r.method()+' '+new URL(r.url()).pathname+' from study viewer');
      return route.abort();
    }
    return route.continue();
  });
  const q=s=>page.locator(s);
  const response=page.waitForResponse(r=>r.url()===origin+'/api/research');
  await page.goto(origin+'/research');
  assert.equal((await response).status(),200);
  const overview=q('#study-overview .study-summary-grid:not(.study-lower)');
  await overview.waitFor();
  const bars=overview.locator('.study-bar');
  assert.deepEqual(await bars.locator('b').allTextContents(),
    [21,41,47,35,34,45,44].map(value=>value+' / 48'));
  assert.deepEqual(await bars.evaluateAll(rows=>rows.map(r=>r.querySelectorAll('.filled').length)),
    [21,41,47,35,34,45,44]);
  assert.match(await overview.innerText(),/仅匹配签名/);
  assert.match(await overview.innerText(),/签名＋对象类型/);
  assert.match(await overview.innerText(),/没有额外请求模型/);
  await page.evaluate(()=>document.fonts.ready);
  for(const width of [1440,1024,768,390,320]){
    await page.setViewportSize({width,height:1020});
    const layout=await bars.evaluateAll(rows=>({
      pageOverflow:document.documentElement.scrollWidth>innerWidth+1,
      labelOverlaps:rows.filter(row=>row.querySelector('span').getBoundingClientRect().right>
        row.querySelector('.study-track').getBoundingClientRect().left+1).map(row=>row.textContent),
      hiddenText:rows.filter(row=>[...row.querySelectorAll('span,b')].some(n=>n.scrollWidth>n.clientWidth+1))
        .map(row=>row.textContent)
    }));
    assert.deepEqual(layout,{pageOverflow:false,labelOverlaps:[],hiddenText:[]},'layout at '+width+': '+JSON.stringify(layout));
    if(shots && [1440,390].includes(width))await overview.screenshot({
      path:join(shots,'research-'+width+'.png'),animations:'disabled'});
  }
  await page.setViewportSize({width:1440,height:1020});
  await q('#study-method-tab').click();
  assert.match(await q('#study-method').innerText(),/只重放排序/);
  await q('#study-overview-tab').click();
  await q('#study-overview .study-go').first().click();
  assert.equal(await q('#study-cases-tab').getAttribute('aria-pressed'),'true');
  assert.equal(await q('#source').inputValue(),'');
  viewingStudy=false;
  await q('.sidebar a[data-route][href="/diagnostics"]').click();
  await page.waitForFunction(()=>document.querySelector('#source').value.includes('"three"'));
  assert.deepEqual(errors,[]);
  console.log('PASS research: 3 rankings, 4 repair groups, 5 widths, methods and paired cases, GET only.');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
}
