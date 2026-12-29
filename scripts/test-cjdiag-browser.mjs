// Windows acceptance uses only fixed, reviewed exercises and broken copies.
// New malformed inputs stop at compilation. No model candidates.
import assert from 'node:assert/strict';
import {join} from 'node:path';

export async function testCjdiagBrowser(browser,url,output) {
  const context=await browser.newContext({viewport:{width:1366,height:850},deviceScaleFactor:process.env.DOCTOR_SCREENSHOTS?2:1});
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
    assert.equal(await q('#diagnostics .cjdiag-after mark').innerText(),'1, 2');
    await click('#diagnostics .cjdiag-apply');
    assert.match(await edit.inputValue(),/scores\.slice\(1, 2\)/);
    assert.ok(await q('#cjdiag-notice').isVisible());
    assert.equal(posts.filter(p=>p==='/api/local-checks').length,0);
    await click('.cjdiag-undo');
    await q('#diagnostics .cjdiag-apply').waitFor();
    assert.match(await edit.inputValue(),/scores\.slice\(1\.\.3\)/);
    await load('scope_example','tickets');
    const clues=q('#diagnostics .cjdiag-clue button');
    assert.equal(await clues.count(),2);
    assert.equal(await q('#diagnostics .cjdiag-apply').count(),0);
    await clues.nth(0).click();
    assert.equal(await selection(),'tickets');
    const earlier=await edit.evaluate(node=>node.selectionStart);
    await clues.nth(1).click();
    assert.equal(await selection(),'tickets');
    assert.ok(await edit.evaluate(node=>node.selectionStart)>earlier);
    await shot('10-scope','#prior-diagnosis');
    await load('call_example','subtotl');
    assert.equal(await q('#diagnostics .cjdiag-after mark').innerText(),'subtotal');
    await click('#diagnostics .cjdiag-apply');
    assert.match(await edit.inputValue(),/println\(subtotal\(6, 3\)\)/);
    await click('.cjdiag-undo');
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
    await click('#diagnostics .cjdiag-apply');
    assert.equal(await edit.inputValue(),original.replace('"three"','3'));
    await click('.cjdiag-undo');
    assert.equal(await edit.inputValue(),original);
    await q('#diagnostics .cjdiag-apply').waitFor();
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
    assert.match(await q('#local-result .cjdiag-reason').innerText(),/变量名/);
    assert.equal(await q('#local-result .cjdiag-before mark').innerText(),'three');
    assert.equal(await q('#local-result .cjdiag-after mark').innerText(),'3');
    await click('#local-result .cjdiag-apply');
    assert.equal(await edit.inputValue(),original.replace('"three"','3'));
    assert.equal(posts.filter(p=>p==='/api/local-checks').length,1);
    await shot('11-applied','#cjdiag-notice');
    assert.equal(await q('.cjdiag-copy').count(),0);
    const pass=ready('local-checks');
    await click('#local-check-run');
    const verified=await (await pass).json();
    assert.equal(verified.status,'passed');
    assert.equal(Buffer.from(verified.run.stdout,'base64').toString().trim(),'3');
    await q('#local-result[data-status="passed"]').waitFor();
    assert.equal(await q('.cjdiag-copy').count(),0);
    assert.equal(await q('#cjdiag-notice').isVisible(),false);
    assert.match(await q('#local-result .pass-reminder').innerText(),/整数声明与输出已核对/);
    await shot('12-verified','#local-result');
    assert.equal(posts.filter(p=>p==='/api/local-checks').length,2);
    // Same trusted count exercise, with an immutable declaration on a
    // different line than the compiler error. Only the broken copy is compiled.
    const immutable='main() {\n    let count: Int64 = 1\n    count += 2\n    println(count)\n}\n';
    await edit.fill(immutable);
    const checkLet=ready('local-checks'),reportLet=ready('cjdiag');
    await click('#local-check-run');
    const failed=await (await checkLet).json();
    assert.equal(failed.status,'compile_failed');
    const diagnostics=await (await reportLet).json();
    assert.equal(diagnostics.issues[0].line,3);
    const message=q('#local-result .cjdiag-change-line');
    await message.waitFor();
    assert.match(await message.innerText(),/第 3 行.*第 2 行/);
    await shot('13-declaration','#local-result .check-diagnosis');
    await click('#local-result .cjdiag-apply');
    assert.equal(await edit.inputValue(),immutable.replace('let','var'));
    assert.match(await q('#cjdiag-notice').innerText(),/第 2 行/);
    assert.equal(await selection(),'var');
    await click('.cjdiag-undo');
    assert.equal(await edit.inputValue(),immutable);
    assert.equal(posts.filter(p=>p==='/api/local-checks').length,3);
    const cases=[
      ['14-delimiter','close_delimiter','main() {\n    println("你好🐰"\n}\n','🐰"','🐰")'],
      ['15-collection','collection_import','main() {\n    let a = ArrayList<Int64>()\n    println(a.size)\n}\n','main()', 'import std.collection.ArrayList\nmain()'],
      ['16-member','similar_member','main() { let a = [9,8]; println(a.szie) }\n','szie','size'],
      ['17-condition','condition_parentheses','main() { let ok=true; if ok {println(4)} }\n','if ok','if (ok)'],
      ['18-named','named_argument','func shipping(weight!: Int64): Int64 { weight * 2 }\nmain() { println(shipping(3)) }\n','shipping(3)','shipping(weight: 3)'],
      ['24-parameter','number_word','func square(n:Int64):Int64 {n*n}\nmain(){println(square(three))}\n','three','3','parameter_type','Int64'],
      ['25-result','integer_text','func answer():UInt8 {\n    return "35"\n}\nmain(){println(answer())}\n','"35"','35','return_type','UInt8'],
      ['26-variable','boolean_case','main(){\n    var on:Bool = false\n    on = True\n    println(on)\n}\n','True','true','assignment_type','Bool'],
      ['27-built-in','builtin_type','main(){let n:int64=30;println(n)}\n','int64','Int64'],
      ['28-print','output_name','main(){Println(4)}\n','Println','println'],
      ['29-quote','close_quote','main(){\n    println("吴同学🐰)\n}\n','🐰)','🐰")'],
      ['30-param-colon','parameter_colon','func twice(n Int64):Int64 {n*2}\nmain(){println(twice(3))}\n','n Int64','n: Int64'],
      ['31-arg-comma','argument_comma','func add(x:Int64,y:Int64):Int64{x+y}\nmain(){println(add(12 3))}\n','12 3','12, 3'],
      ['32-type-colon','local_colon','main(){\n  let 总数 Int64 = 4\n  println(总数)\n}\n','总数 Int64','总数: Int64'],
      ['33-result-colon','return_colon','func label() String {"ok"}\nmain(){println(label())}\n','() String','(): String'],
      ['34-list-comma','array_comma','main(){let a = [1, 2 3];println(a)}\n','2 3','2, 3'],
      ['35-element','integer_text','main(){let ns:Array<Int64> = [1, "2", 3];println(ns)}\n','"2"','2','array_element_type','Int64'],
      ['19-keyword','escaped_keyword','main(){ let prop = 1; println("done") }\n','prop','\x60prop\x60']
    ];
    for(const [name,kind,src,from,to,clue,type] of cases) {
      await edit.fill(src);
      const send=ready('local-checks'),response=ready('cjdiag');
      await click('#local-check-run');
      const outcome=await (await send).json();
      assert.equal(outcome.status,'compile_failed',kind);
      assert.ok(!outcome.run,kind);
      const answer=await (await response).json();
      const first=answer.issues.find(i=>i.severity==='error');
      assert.equal(first?.suggestion?.kind,kind,JSON.stringify(first));
      const card=q('#local-result .cjdiag-proposal[data-kind="'+kind+'"]');
      await card.waitFor();
      if(clue){
        assert.equal(first.clues?.[0]?.kind,clue);
        const link=q('#local-result .cjdiag-copy > .cjdiag-clue button');
        await link.waitFor();
        await link.click();
        assert.equal(await selection(),type);
        assert.equal(await edit.inputValue(),src);
        assert.equal(await q('#local-result .cjdiag-raw .cjdiag-clue').count(),0);
      }
      await shot(name,'#local-result .check-diagnosis:has(.cjdiag-proposal)');
      const before=posts.length;
      await card.locator('button').click();
      assert.equal(await edit.inputValue(),src.replace(from,to),kind);
      await click('.cjdiag-undo');
      assert.equal(await edit.inputValue(),src,kind);
      // Undo restores the original snapshot. It may request the same read-only
      // explanation again, never a new save, compile, run or model request.
      await card.waitFor();
      assert.ok(posts.slice(before).every(path=>path==='/api/cjdiag'),
        'preview/undo unexpectedly submitted '+posts.slice(before).join(', '));
    }
    // Same spelling as the count exercise, but no expected type or unique intent.
    const ambiguous='main() {\n    println(three)\n}\n';
    await edit.fill(ambiguous);
    const untyped=ready('local-checks'),explain=ready('cjdiag');
    await click('#local-check-run');
    const unclear=await (await untyped).json();
    assert.equal(unclear.status,'compile_failed');
    assert.ok(!unclear.run);
    const reply=await (await explain).json();
    const primary=reply.issues.find(i=>i.severity==='error');
    assert.ok(primary && !primary.suggestion);
    const empty=q('#local-result .check-diagnosis');
    await empty.filter({hasText:'要输出数字、文字，还是变量'}).waitFor();
    assert.match(await empty.innerText(),/println\(3\)[\s\S]*println\("three"\)[\s\S]*声明/);
    assert.equal(await empty.locator('.cjdiag-apply').count(),0);
    assert.equal(await edit.inputValue(),ambiguous);
    await shot('36-ambiguous','#local-result .check-diagnosis');
    const previous=posts.length;
    await empty.locator('.cjdiag-pick').click();
    await q('#repair-panel [data-option="print_text"]').click();
    await q('#repair-apply').waitFor();
    assert.deepEqual(posts.slice(previous),['/api/local-sources']);
    assert.equal(await edit.inputValue(),ambiguous);
    await click('#repair-apply');
    assert.equal(await edit.inputValue(),ambiguous.replace('three','"three"'));
    await click('.cjdiag-undo');
    assert.equal(await edit.inputValue(),ambiguous);
    assert.equal(posts.filter(p=>p==='/api/local-checks').length,4+cases.length);
    assert.ok(!posts.some(p=>p.includes('/ai/')));
    assert.deepEqual(errors,[]);
    console.log('PASS cjdiag: range preview, undo, scope, typo, compiler original, mobile, checked three -> 3, explicit run printed 3, assignment linked to the correct declaration, '+cases.length+' additional proposals applied and undone. User picked the word following a failed check, then undid it.');
  } finally {await context.close();}
}
