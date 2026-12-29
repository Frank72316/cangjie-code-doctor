// Explicit Windows regression. Run only with a trusted local SDK and build.
// Starts its own offline workbench and uses fixed, reviewed programs only.
import {testArrayDemo} from './test-array-demo.mjs';
import assert from 'node:assert/strict';
import {spawn,spawnSync,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {cp,mkdtemp,readFile,writeFile,copyFile,readdir,realpath} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {localEnvironment} from './local-process.mjs';

if (process.platform !== 'win32') throw Error('This manual regression needs a Windows SDK.');
const kit=process.argv.includes('--cli-only');
const chromium=kit?null:createRequire(import.meta.url)(process.env.DOCTOR_PLAYWRIGHT || 'playwright').chromium;
const root = fileURLToPath(new URL('../', import.meta.url));
const sessionRoot = await mkdtemp(join(tmpdir(),'doctor-replay-'));
const demo=kit || process.argv.includes('--offline-demo');
const defenseIndex=process.argv.indexOf('--defense-html');
const handout=defenseIndex<0?null:resolve(process.argv[defenseIndex+1]||'');
if(handout) {
  assert.ok(demo && !kit && /\.html$/i.test(handout),'Use --offline-demo --defense-html path/to/new-file.html');
  assert.ok(!existsSync(handout),'Choose a new file for --defense-html');
  const report=resolve(process.env.DOCTOR_SCREENSHOTS||sessionRoot,'array-demo.html');
  assert.notEqual(handout.toLowerCase(),report.toLowerCase(),'Use a separate name for the presentation');
}
const packageIndex=process.argv.indexOf('--package');
const packed=packageIndex>=0?await realpath(process.argv[packageIndex+1]):null;
async function verifyPackage(folder) {
  const lines=(await readFile(join(folder,'SHA256SUMS.txt'),'utf8')).trimEnd().split('\n');
  const actual=new Set();
  for(const file of await readdir(folder,{recursive:true,withFileTypes:true})) {
    assert.ok(!file.isSymbolicLink(),'No links allowed in the offline package');
    if(file.isFile())actual.add(join(file.parentPath,file.name));
  }
  actual.delete(join(folder,'SHA256SUMS.txt'));
  for (const line of lines){
    const m=line.match(/^([a-f0-9]{64})  ([^\\:]+)$/);
    assert.ok(m && m[2].split('/').every(part=>part && !['.','..'].includes(part)));
    const path=join(folder,m[2]);
    assert.ok(actual.delete(path),'Missing or duplicate package entry '+m[2]);
    assert.equal(createHash('sha256').update(await readFile(path)).digest('hex'),m[1],m[2]);
  }
  assert.equal(actual.size,0,'Unexpected files in offline release');
  console.log('Package checksums verified for '+lines.length+' entries.');
}
if(kit) {
  assert.ok(packed && existsSync(join(packed,'离线查错.cmd')),'Use --cli-only --package path/to/CjdiagKit');
  assert.ok(!existsSync(join(packed,'启动工作台.cmd')) && !existsSync(join(packed,'app/node.exe')));
}
if(packed) await verifyPackage(packed);
const {SystemRoot,TEMP,TMP,USERPROFILE,ComSpec}=process.env;
const packageEnv={SystemRoot,TEMP,TMP,USERPROFILE,ComSpec,LOCALAPPDATA:sessionRoot,DOCTOR_SESSION_PIPE:'1',
  Path:join(SystemRoot,'System32'),PATHEXT:'.COM;.EXE;.BAT;.CMD',WINDIR:SystemRoot};
if (packed && demo && existsSync(join(packed,'离线查错.cmd'))) {
  const {testBatchKit}=await import('./test-batch-kit.mjs');
  await testBatchKit({packed,packageEnv,sessionRoot,ComSpec});
  if(process.argv.includes('--batch-kit-only')){await verifyPackage(packed);process.exit(0);}
  // Check what a new user gets with no SDK on PATH, under a Chinese file name.
  const file=join(sessionRoot,'计数 & 练习 1.cj');
  const source='main() {\r\n    let count: Int64 = three\r\n    println(count)\r\n}\r\n';
  await writeFile(file,source,{flag:'wx'});
  const check=(args,expected,input=file,answer='\r\n')=>{
    const p=spawnSync(ComSpec,['/d','/c','离线查错.cmd'+args],{
      cwd:packed,env:{...packageEnv,DOCTOR_CLI_INPUT:input},windowsHide:true,windowsVerbatimArguments:true,
      input:answer,encoding:'utf8',timeout:110000,stdio:['pipe','pipe','pipe']
    });
    assert.equal(p.status,expected,[p.error,p.stderr,p.stdout].join('\n'));
    assert.equal(p.stderr,'');
    return p.stdout;
  };
  assert.match(check('',1),/内置示例[\s\S]*three → 3[\s\S]*建议副本已重新编译通过/);
  assert.match(check(' "%DOCTOR_CLI_INPUT%"',1),/自己的源码[\s\S]*three → 3[\s\S]*建议副本已重新编译通过/);
  assert.equal(await readFile(file,'utf8'),source);
  const double='main() { let n: Int64 = three; let ok: Bool = False; println(n); println(ok) }\n';
  await writeFile(file,double);
  assert.match(check(' "%DOCTOR_CLI_INPUT%"',1),/试改 2 处[\s\S]*建议副本已重新编译通过/);
  assert.equal(await readFile(file,'utf8'),double);
  const conflict='main() { let a=HashSet<Int64>(); let b=ArrayList<Int64>(); println(a.size+b.size) }\n';
  await writeFile(file,conflict);
  assert.match(check(' "%DOCTOR_CLI_INPUT%"',1),/多个改法会动到同一位置/);
  assert.equal(await readFile(file,'utf8'),conflict);
  await writeFile(file,source.replace('three','3'));
  assert.match(check(' "%DOCTOR_CLI_INPUT%"',0),/编译通过。运行结果仍需单独验证/);
  assert.match(check(' sample.txt',2),/每次请拖入一个/);
  console.log('PASS CLI demo, Chinese drag-and-drop path, combined edits, conflict rejection, unchanged input, successful original, invalid extension.');
  if(kit) {
    const examples=join(packed,'示例');
    const fixtures=[
      [/试改 2 处/,/\+\s+let count: Int64 = 3/,/\+\s+let ok: Bool = true/],
      [/形参名和类型之间缺少冒号/,/\+\s+func twice\(n: Int64\)/],
      [/字符串缺少结束引号/,/\+\s+println\("你好，仓颉！"\)/],
      [/three → 3/,/\+\s+println\(square\(3\)\)/],
      [/three/,/\[1\]\s+输出数字 3/,/输出文字 three/,/已保留原文/],
      [/编译通过。运行结果仍需单独验证/],
      [/第 2 轮/,/试改 6 处/,/\+\s+var count: Int64 = 3/],
      [/第 3 轮/,/println\(add\(3, 2\)\)/],
      [/第 2 轮/,/数量\.toString\(\)/],
      [/有效下标是 0 到 2/,/第 1 行/,/取第 2 项/,/已保留原文/],
      [/只在正数时进入/,/只在非零时进入/,/已保留原文/],
      [/输出布尔值 true/,/输出文字 True/,/已保留原文/],
      [/第 2 个参数 b/,/未填写，已保留原文/]
    ];
    const names=(await readdir(examples)).sort();
    assert.equal(names.length,fixtures.length);
    for(const [index,name] of names.entries()){
      const input=join(examples,name);
      const original=await readFile(input,'utf8');
      const output=check(' "%DOCTOR_CLI_INPUT%"',index===5?0:1,input);
      for(const part of fixtures[index]) assert.match(output,part,output);
      assert.equal(output.includes('建议副本已重新编译通过'),[0,1,2,3,6,7,8].includes(index),output);
      assert.equal(await readFile(input,'utf8'),original,name);
    }
    for(const [n,answer,kind,edit] of [[5,2,'print_text','println("three")'],[10,2,'index_1','println(a[1])'],
      [11,2,'if_nonzero','if (n != 0)'],[12,1,'print_bool','println(true)'],
      [13,3,'supply_argument','println(add(2, 3))'],[13,0,'supply_argument','println(add(2, 0))']]){
      const file=join(examples,names[n-1]);
      const original=await readFile(file);
      const output=check(' "%DOCTOR_CLI_INPUT%"',1,file,answer+'\r\n');
      const title=kind==='supply_argument'?'已按你填写的参数复编。':'已按你的选择复编  '+kind;
      assert.ok(output.includes(title),output);
      assert.ok(output.includes(edit) && output.includes('建议副本已重新编译通过'),output);
      assert.deepEqual(await readFile(file),original);
    }
    assert.match(check(' "%DOCTOR_CLI_INPUT%"',2,join(examples,names[4]),'9\r\n'),/请输入列表里的一个编号/);
    assert.match(check(' "%DOCTOR_CLI_INPUT%"',2,join(examples,names[12]),'3+5\r\n'),/填写的值不符合参数类型/);
    // Build only the kit's reviewed starter projects using a full developer SDK.
    const starter=join(sessionRoot,'starter');
    await cp(join(packed,'starter'),starter,{recursive:true});
    for(const [name,pattern] of [['demo',/three → 3[\s\S]*compile_passed/],['review',/verified 2\/3[\s\S]*stale=true/],
      ['decisions',/print_number[\s\S]*println\("three"\)[\s\S]*stale=true/],
      ['arguments',/第 2 个参数 b[\s\S]*add\(2, 3\)[\s\S]*invalid=true stale=true/],
      ['together',/文件 1 第 2 行[\s\S]*文件 2 第 1 行[\s\S]*compile_passed/],
      ['batch',/cjdiag-batch --demo/]]) {
      const cwd=join(starter,name);
      assert.match(await readFile(join(cwd,'cjpm.toml'),'utf8'),/cjdiag = \{ path = "\.\.\/cjdiag" \}/);
      const opts={env:localEnvironment(),cwd,windowsHide:true,timeout:150000,encoding:'utf8'};
      const build=spawnSync('cjpm',['build','--skip-script'],opts);
      assert.equal(build.status,0,[build.error,build.stdout,build.stderr].join('\n'));
      const trial=spawnSync(join(cwd,'target/release/bin/main.exe'),[],opts);
      assert.equal(trial.status,0,[trial.error,trial.stdout,trial.stderr].join('\n'));
      assert.match(trial.stdout,pattern);
    }
    await verifyPackage(packed);
    console.log('PASS standalone kit, all 13 examples, four explicit choices, two typed arguments, cancellation, unchanged files and six CJPM consumers.');
  }
}
if(kit) process.exit(0);
const preview = packed ? spawn(ComSpec,['/d','/c',demo?'启动工作台.cmd':'启动学生试用.cmd','-NoBrowser'],{
  cwd:packed,env:packageEnv,windowsHide:true,stdio:['pipe','pipe','pipe']
}) : spawn(process.execPath,[join(root,'scripts/preview.mjs'),demo?'--offline-demo':'--student-trial','--no-browser'],{
  cwd:root,env:{...localEnvironment(),LOCALAPPDATA:sessionRoot,DOCTOR_SESSION_PIPE:'1'},windowsHide:true,stdio:['pipe','pipe','pipe']
});
let browser;
try {
  const url=await new Promise((ok,fail)=>{
    const timer=setTimeout(()=>fail(Error('No offline workbench after 40 seconds')),40000);
    let output='';
    preview.stdout.on('data',b=>{
      output+=b.toString();
      const ready=output.match(/http:\/\/127\.0\.0\.1:\d+\/diagnostics/);
      if(ready){clearTimeout(timer);ok(ready[0]);}
    });
    preview.stderr.on('data',b=>process.stderr.write(b));
    preview.once('error',e=>{clearTimeout(timer);fail(e);});
    preview.once('exit',code=>{clearTimeout(timer);fail(Error('Offline workbench exited '+code));});
  });
  const health=await (await fetch(new URL('/api/health',url))).json();
  assert.ok(health.localCheck?.available,health.localCheck?.detail);
  assert.equal(health.signatureHints,demo);
  if(!demo || process.env.DOCTOR_TEST_CJDIAG==='1')assert.equal(health.cjdiag.available,demo);
  const headers={'X-Doctor-Token':health.token};
  const get=async path=>(await fetch(new URL(path,url),{headers})).json();
  assert.equal((await get('/api/ai/status')).configured,false);
  assert.deepEqual((await get('/api/local-checks')).checks,[]);
  assert.deepEqual((await get('/api/revisions')).revisions,[]);
  assert.equal((await fetch(new URL('/research',url))).status,404);
  browser=await chromium.launch({headless:true,executablePath:process.env.DOCTOR_CHROME || undefined});
  if(demo && process.argv.includes('--library-only')) {
    const {testLibrary}=await import('./test-cjdiag-library-browser.mjs');
    await testLibrary(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
  } else if(demo && process.argv.includes('--together-only')) {
    const {testTogether}=await import('./test-together.mjs');
    await testTogether(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
  } else if(demo && process.argv.includes('--batch-only')) {
    const {testBatchBrowser}=await import('./test-source-batch.mjs');
    await testBatchBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
  } else if(demo && process.argv.includes('--argument-only')) {
    const {testArgumentBrowser}=await import('./test-cjdiag-argument-browser.mjs');
    await testArgumentBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
  } else if(demo && process.argv.includes('--choices-only')) {
    const {testChoicesBrowser}=await import('./test-cjdiag-choices-browser.mjs');
    await testChoicesBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
  } else if(demo && process.argv.includes('--review-only')) {
    const {testRepairBrowser}=await import('./test-cjdiag-rounds-browser.mjs');
    await testRepairBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
  } else if(demo && process.argv.includes('--source-entry-only')) {
    const {testSourceEntry}=await import('./test-source-entry.mjs');
    await testSourceEntry(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
  } else if(demo) {
    const capture=await testArrayDemo(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot,!!handout);
    if(handout){
      const {exportVerifiedPage}=await import('./defense/verify.mjs');
      await exportVerifiedPage(browser,sessionRoot,handout,capture);
    }
    if(process.env.DOCTOR_TEST_CJDIAG==='1'){
      const {testCjdiagBrowser}=await import('./test-cjdiag-browser.mjs');
      await testCjdiagBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
      const {testRepairBrowser}=await import('./test-cjdiag-rounds-browser.mjs');
      await testRepairBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
      const {testChoicesBrowser}=await import('./test-cjdiag-choices-browser.mjs');
      await testChoicesBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
      const {testArgumentBrowser}=await import('./test-cjdiag-argument-browser.mjs');
      await testArgumentBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
      const {testBatchBrowser}=await import('./test-source-batch.mjs');
      await testBatchBrowser(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
      const {testTogether}=await import('./test-together.mjs');
      await testTogether(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
      const {testSourceEntry}=await import('./test-source-entry.mjs');
      await testSourceEntry(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
      const {testLibrary}=await import('./test-cjdiag-library-browser.mjs');
      await testLibrary(browser,url,process.env.DOCTOR_SCREENSHOTS||sessionRoot);
      if(process.env.DOCTOR_SCREENSHOTS){
        const {recordReview}=await import('./defense/cjdiag/data.mjs');
        await recordReview(process.env.DOCTOR_SCREENSHOTS,health.cjdiag.version);
      }
    }
  } else await testRecovery(browser,url);
} finally {
  await browser?.close();
  if(preview.exitCode===null && preview.signalCode===null) {
    const exited=once(preview,'exit');
    preview.stdin.end();
    const timeout=setTimeout(()=>{
      // Only this test's child, for older archives without session-pipe support.
      if(preview.exitCode!==null || preview.signalCode!==null)return;
      if(!packed)preview.kill();
      else {
        try { execFileSync(join(SystemRoot,'System32','taskkill.exe'),['/T','/F','/PID',String(preview.pid)],{
          stdio:'ignore',windowsHide:true,timeout:5000
        }); }
        catch(e){ if(e.status!==128)throw e; }
      }
    },8000);
    try {
      const [code,signal]=await exited;
      assert.equal(code,0,'Offline service should exit on pipe close, received '+(signal??code));
      console.log('PASS offline session exited on stdin close.');
    } finally { clearTimeout(timeout); }
  }
}

async function testRecovery(browser,url) {
  const context=await browser.newContext({viewport:{width:1440,height:960}});
  const page=await context.newPage();
  const errors=[],writes=[];
  const q=s=>page.locator(s),click=s=>q(s).click(),value=()=>q('#source').inputValue();
  const nav=path=>click('.sidebar .nav-item[href="/'+path+'"]');
  const shot=async(name,selector)=>{
    if (process.env.DOCTOR_SCREENSHOTS)
      await q(selector).screenshot({path:resolve(process.env.DOCTOR_SCREENSHOTS,name+'.png'),animations:'disabled'});
  };
  const waitFor=path=>page.waitForResponse(r=>r.url().endsWith('/api/'+path)&&r.request().method()==='POST');
  const writesOnly=()=>writes.filter(path=>!path.endsWith('/retrieval-history'));
  page.on('request',r=>{if(r.method()==='POST')writes.push(new URL(r.url()).pathname);});
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(18000);
  const original='main() {\n    let count: Int64 = "three"\n    println(count)\n}\n';
  const broken=original.replace('"three"','three'),fixed=original.replace('"three"','3');
  const run=async(text,status)=>{
    assert.ok([broken,fixed].includes(text));
    await q('#source').fill(text);
    const request=waitFor('local-checks');
    await click('#local-check-run');
    const r=await (await request).json();
    assert.equal(r.status,status);
    await q('#local-result[data-status="'+status+'"] .verdict-summary').waitFor();
    await q('#local-check-run:enabled').waitFor();
    return r;
  };
  const find=check=>q('.local-history-row').filter({hasText:check.checkId.slice(0,8)}).locator('.history-resume');
  const openHistory=async()=>{
    await nav('records');
    if(!await q('#local-history').evaluate(e=>e.open)) await click('#local-history > summary');
    await q('.history-resume').first().waitFor();
  };
  const resume=async check=>{
    await find(check).click();
    await q('.replay-notice').waitFor();
    assert.match(await q('.replay-notice').innerText(),new RegExp(check.checkId.slice(0,8)));
    assert.equal(await value(),check.revision.source.text);
    assert.match(await q('#local-run-state').innerText(),/历史记录/);
  };

  await page.goto(url);
  await page.waitForFunction(()=>document.querySelector('#source').value);
  assert.equal(await value(),original);
  const a=await run(broken,'compile_failed');
  const lookup=waitFor('retrieve');
  await click('#check-lookup');
  const evidence=await (await lookup).json();
  assert.ok(evidence.results.length);
  await q('.document-guide-action').first().click();
  const b=await run(broken,'compile_failed');
  assert.notEqual(a.checkId,b.checkId);
  assert.equal(a.revision.revisionId,b.revision.revisionId);
  assert.equal(b.previous.checkId,a.checkId);
  assert.equal(b.previous.retrievalId,evidence.retrievalId);
  const before=writesOnly();
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#source').value);
  await openHistory();
  await resume(b);
  await click('#check-past-documents');
  await q('#document-history-status').filter({hasText:'未找到'}).waitFor();
  assert.equal(await q('#document-history-list button').count(),0);
  await openHistory();
  await shot('history-rows','#local-check-history');
  await resume(a);
  await shot('resume','#local-result .check-diagnosis');
  await shot('notice','#local-result .replay-notice');
  await click('#check-past-documents');
  await q('#document-history-list button:enabled').waitFor();
  const recovery=waitFor('retrieval-history');
  await click('#document-history-list button');
  assert.deepEqual(await (await recovery).json(),evidence);
  await q('#document-restored').waitFor();
  assert.match(await q('#document-restored').innerText(),new RegExp(a.checkId.slice(0,8)));
  assert.match(await q('.document-guide').first().innerText(),/three/);
  assert.match(await q('.document-guide').first().innerText(),/已恢复的历史检索/);
  await shot('restored','#document-results .document-guide:first-of-type');
  assert.deepEqual(writesOnly(),before);
  await q('.document-guide-action').first().click();
  await q('#source').fill(fixed);
  assert.equal(await q('#local-result').isVisible(),false);
  assert.equal(await q('#document-results .document-guide').count(),0);
  const c=await run(fixed,'passed');
  assert.equal(c.previous.checkId,a.checkId,'resuming A must fork, not attach B');
  assert.equal(c.previous.retrievalId,evidence.retrievalId);
  assert.ok(!c.revision.documentEvidence,'a later error must never become the original citation');
  await click('#local-custom');
  await q('#local-stdin').fill('一\n二\n');
  await q('#local-expected').fill('3\n');
  const d=await run(fixed,'output_mismatch');
  const finished=writesOnly();
  assert.equal(d.previous.checkId,c.checkId);
  const download=async selector=>{
    const waiting=page.waitForEvent('download');
    await click(selector);
    const item=await waiting;
    const path=join(sessionRoot,item.suggestedFilename());
    await item.saveAs(path);
    return path;
  };
  const single=await download('#local-result .verdict-downloads button:last-child');
  await click('#local-result .review-check');
  await q('#evidence-review-result .track-step').first().waitFor();
  assert.equal(await q('.track-step').count(),3);
  assert.match(await q('.track-cover').innerText(),/输出与自定义期望不符/);
  assert.match(await q('.track-step .track-tip').first().innerText(),/当作名字/);
  assert.match(await q('.track-step').nth(1).innerText(),/符合预期/);
  assert.match(await q('.track-step').nth(2).innerText(),/源码未改动.*输入已改变.*期望输出已改变/);
  const bundle=await download('#evidence-review-trail-download');
  const trail=JSON.parse(await readFile(bundle,'utf8'));
  assert.deepEqual(trail.steps.map(x=>x.check.checkId),[a.checkId,c.checkId,d.checkId]);
  assert.deepEqual(trail.steps[0].documentEvidence,evidence);
  const html=await download('#evidence-review-download');
  const imported=q('#evidence-review-file');
  await page.context().setOffline(true);
  try {
    await imported.setInputFiles(single);
    await q('#evidence-review-status').filter({hasText:'已核对 1 次'}).waitFor();
    assert.equal(await q('.track-step').count(),1);
    assert.match(await q('.check-track').innerText(),/这是单次记录/);
    await imported.setInputFiles(bundle);
    await q('#evidence-review-status').filter({hasText:'已核对 3 次'}).waitFor();
    assert.equal(await q('.track-step').count(),3);
    await shot('trail-first','.track-step:nth-child(4)');
    await shot('trail-end','.track-step:nth-child(6)');
    for(const width of [390,320,1440]){
      await page.setViewportSize({width,height:960});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    assert.equal(await value(),fixed);
    const offline=await page.context().newPage();
    await offline.goto(pathToFileURL(html).href);
    assert.equal(await offline.locator('.track-step').count(),3);
    assert.match(await offline.locator('article').textContent(),/本次编译报错后查阅的文档/);
    for(const width of [1200,390,320]){
      await offline.setViewportSize({width,height:920});
      assert.ok(await offline.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    }
    if(process.env.DOCTOR_SCREENSHOTS){
      await offline.setViewportSize({width:1120,height:980});
      await offline.screenshot({path:resolve(process.env.DOCTOR_SCREENSHOTS,'report.png')});
    }
    await offline.close();
    if (process.env.DOCTOR_SCREENSHOTS) {
      for (const [from,name] of [[html,'replay.html'],[bundle,'replay.json']])
        await copyFile(from,resolve(process.env.DOCTOR_SCREENSHOTS,name));
    }
  } finally { await page.context().setOffline(false); }
  await page.reload({waitUntil:'networkidle'});
  // While the new list is in transit, a prior hidden row must not be actionable.
  await nav('records');
  let listRead,continueList;
  const reading=new Promise(done=>{listRead=done;});
  const releaseList=new Promise(done=>{continueList=done;});
  await page.route('**/api/local-checks',async route=>{
    listRead();await releaseList;await route.continue();
  },{times:1});
  try{
    if(await q('#local-history').evaluate(e=>e.open))await click('#local-history > summary');
    await click('#local-history > summary');
    await Promise.race([reading,new Promise((_,reject)=>setTimeout(()=>reject(Error('history fetch missing')),6000).unref())]);
    assert.equal(await q('.history-resume:enabled').count(),0,'Old history visible while the new list is pending');
  }finally{continueList();}
  await resume(d);
  assert.equal(await q('#local-custom').isChecked(),true);
  assert.equal(await q('#local-stdin').inputValue(),'一\n二\n');
  assert.equal(await q('#local-expected').inputValue(),'3\n');
  assert.equal(await q('#local-newline').isChecked(),true);
  await q('#local-expected').fill('3');
  assert.equal(await q('#local-result').isVisible(),false);
  await q('#source').fill(broken);
  await openHistory();
  page.once('dialog',dialog=>dialog.dismiss());
  await find(a).click();
  assert.equal(await value(),broken);
  assert.equal(new URL(page.url()).pathname,'/records');
  // Delay one read, then edit away and back. A source equality check alone is insufficient.
  let release,seen;
  const gate=new Promise(done=>{release=done;});
  const clicked=new Promise(done=>{seen=done;});
  await page.route('**/api/local-checks/'+c.checkId,async route=>{
    seen();await gate;await route.continue();
  },{times:1});
  page.once('dialog',dialog=>dialog.accept());
  await find(c).click();
  await Promise.race([clicked,new Promise((_,reject)=>setTimeout(()=>reject(Error('read not issued')),8000).unref())]);
  await nav('diagnostics');
  await q('#source').fill(fixed);
  await q('#source').fill(broken);
  await nav('records');
  release();
  await q('.local-history-row .history-warning:visible').waitFor();
  assert.equal(await value(),broken);
  assert.deepEqual(writesOnly(),finished);
  await nav('diagnostics');
  await click('#check-continuation > summary');
  await click('#check-new-trail');
  assert.match(await q('#check-continuation-tip').innerText(),/单独/);
  await click('#local-custom');
  const separate=await run(fixed,'passed');
  assert.ok(!separate.previous);
  assert.ok(!await q('#check-new-trail').isChecked());
  assert.ok(!writes.some(w=>w.includes('/ai/')));
  assert.deepEqual(errors,[]);
  console.log('PASS: recovery after refresh, same-source isolation, exact custom settings, unsaved work, pending-read cancellation');
  console.log('Check outcomes:',[a,b,c,d,separate].map(x=>x.status).join(', '));
  console.log('Developer test session:',sessionRoot);
}
