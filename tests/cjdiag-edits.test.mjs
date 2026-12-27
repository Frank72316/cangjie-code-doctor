import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {openCjdiag} from '../scripts/cjdiag-service.mjs';
import {editPreview,sourceSpan} from '../web/cjdiag-edits.mjs';
import {confirmedCountExample,localPassHint} from '../web/local-check.mjs';

const fixture=async id=>JSON.parse(await readFile(new URL('fixtures/'+id+'.json',import.meta.url)));
const root=fileURLToPath(new URL('../',import.meta.url));
const declaration='    let count: Int64 = ';
const source='main() {\n'+declaration+'three\n}\n';
const range=(start,end,line=1)=>({start:{line,character:start},end:{line,character:end}});
const edit={kind:'number_word',before:'three',after:'3',range:range(declaration.length,declaration.length+5)};

test('only exact one-line changes against the same compiler token reach the editor',()=>{
  const show=e=>editPreview(source,{line:2,suggestion:{...edit,...e}});
  const preview=show({});
  assert.equal(preview.changed,source.replace('three','3'));
  assert.equal(preview.prefix,'let count: Int64 = ');
  assert.equal(preview.suffix,'');
  for(const patch of [{kind:'unknown'},{before:'two'},{after:'3\nx'},{after:'\uD800'},
    {after:'\u202e3'},{after:''},{after:'three'},{range:range(0,1)}, {range:null},{range:range(-1,2)},
    {range:range(2,1)},{range:range(0,5,0)}])assert.equal(show(patch),null);
  assert.equal(editPreview(source,{line:2}),null);
  assert.equal(sourceSpan('🐰ab',range(1,3,0),1),null);
  const text='\ufeff🐰 ab';
  const span=sourceSpan(text,range(3,5,0),1);
  assert.equal(text.slice(span.start,span.end),'ab');
});

test('the count reminder can confirm the exact unchanged assignment, never a lookalike output',async()=>{
  const baseRecord=await fixture('type_mismatch');
  const source={...baseRecord.source,text:baseRecord.source.text.replace('"three"','3')};
  const check={status:'passed',testMode:'default',test:{stdin:'',expectedStdout:'3\n'},
    compile:{exitCode:0},run:{exitCode:0},revision:{baseRecord,source}};
  assert.ok(confirmedCountExample(check));
  assert.match(localPassHint(check),/Int64.*整数 3/);
  assert.ok(!confirmedCountExample({...check,testMode:'custom'}));
  assert.ok(!confirmedCountExample({...check,run:null}));
  assert.ok(!confirmedCountExample({...check,status:'output_mismatch'}));
  assert.ok(!confirmedCountExample({...check,test:{stdin:'',expectedStdout:'4\n'}}));
  for(const text of ['main() { println(3) }',source.text.replace('println(count)','println(3)'),
     source.text.replace('Int64 = 3','String = "3"')]){
    const altered={...check,revision:{baseRecord,source:{text}}};
    assert.ok(!confirmedCountExample(altered));
    assert.doesNotMatch(localPassHint(altered),/初始值是整数 3/);
  }
});

test('real library edits match original records while two competing declarations are preserved',
  {skip:process.env.DOCTOR_TEST_CJDIAG!=='1'},async()=>{
    const service=await openCjdiag(root);
    for(const [id,before,after] of [['type_mismatch','"three"','3'],['call_example','subtotl','subtotal'],
      ['api_slice','1..3','1, 2'],['scope_example'],['undefined_name'],['argument_count']]){
      const record=await fixture(id);
      const {issues}=await service.explain({record});
      const text=record.source.text.replaceAll('\r\n','\n'),issue=issues[0],preview=editPreview(text,issue);
      if(!before)assert.equal(preview,null,id);
      else assert.equal(preview.changed,text.replace(before,after),id);
      if(id==='scope_example')assert.deepEqual(issue.clues.map(c=>c.line),[3,7]);
      if(id==='argument_count')assert.match(issue.clues[0].detail,/a、b/);
      for(const clue of issue.clues){
        const span=sourceSpan(text,clue.range,clue.line);
        assert.equal(text.slice(span.start,span.end),clue.name);
      }
    }
  });
