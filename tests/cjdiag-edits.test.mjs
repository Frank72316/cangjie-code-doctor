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

test('a reassignment can only edit its checked let declaration, even on a different line',()=>{
  const src='main() {\n    let count: Int64 = 1\n    count += 2\n    println(count)\n}\n';
  const keyword=range(4,7),reported=range(4,9,2);
  const issue={line:3,code:'sema_cannot_assign_to_immutable',range:reported,
    clues:[{kind:'immutable_binding',name:'let',range:keyword,line:2}],
    suggestion:{kind:'mutable_binding',before:'let',after:'var',range:keyword}};
  const preview=editPreview(src,issue);
  assert.equal(preview.line,2);
  assert.equal(preview.changed,src.replace('let','var'));
  for(const bad of [{clues:[]},{clues:issue.clues.concat(issue.clues)}, {range:null},
    {code:'sema_undeclared_identifier'}, {clues:[{...issue.clues[0],line:1}]},
    {clues:[{...issue.clues[0],range:range(5,8)}]}, {suggestion:{...issue.suggestion,after:'var x = 3'}}])
    assert.equal(editPreview(src,{...issue,...bad}),null);
  assert.equal(editPreview(src.replace('let','letters'),issue),null);
});

test('typed proposal text is constrained before it reaches an editable copy',()=>{
  for(const [kind,before,after] of [['boolean_case','True','true'],['text_literal','-3','"-3"'],
    ['float_literal','-42','-42.0'],['array_length','length()','size'],['boolean_call','isEmpty','isEmpty()'],
    ['compare_equal','=','=='],['array_slice','1..3','1, 2'],['number_word','三','3']]){
    const show=value=>editPreview(before,{line:1,suggestion:{kind,before,after:value,range:range(0,before.length,0)}});
    assert.equal(show(after).changed,after);
    assert.equal(show('another() + 2'),null,kind);
  }
});

test('a closer needs the same insertion point, a real opener and the matching pair',()=>{
  const text='main() {\n    println("你好🐰"\n}';
  const stop=text.split('\n')[1].length;
  const clue={kind:'opening_delimiter',name:'(',line:2,range:range(11,12)};
  const issue={code:'parse_expected_right_delimiter',line:2,clues:[clue],range:range(stop,stop),
    suggestion:{kind:'close_delimiter',before:'',after:')',range:range(stop,stop)}};
  assert.equal(editPreview(text,issue).changed,text.replace('🐰"','🐰")'));
  for(const bad of [{clues:[]},{clues:[clue,clue]},{clues:[{...clue,name:'['}]},
    {clues:[{...clue,range:range(10,11)}]},{line:1},{code:''},{range:null},{range:range(0,0)}])
    assert.equal(editPreview(text,{...issue,...bad}),null);
  for(const bad of [{after:']'},{after:')\n'},{after:') + 1'},{range:range(0,0)},{before:'a'}])
    assert.equal(editPreview(text,{...issue,suggestion:{...issue.suggestion,...bad}}),null);
});

test('the only additional line allowed is a source-confirmed standard collection import',()=>{
  const text='package demo\nmain() {\n    let a = ArrayList<Int64>()\n}';
  const issue={line:3,code:'sema_undeclared_identifier',range:range(12,13,2),
    suggestion:{kind:'collection_import',before:'',after:'import std.collection.ArrayList\r\n',range:range(0,0)}};
  const preview=editPreview(text,issue);
  assert.equal(preview.changed,text.replace('main()', 'import std.collection.ArrayList\nmain()'));
  assert.equal(preview.line,2);
  assert.equal(preview.start,preview.end);
  assert.equal(preview.after,'import std.collection.ArrayList\n');
  assert.ok(editPreview(text,{...issue,code:'sema_undeclared_type_name'}));
  for(const changed of [text.replace('main','Main'),text.replace('package','import'),text.replace('ArrayList','HashMap'),
     text.replace('ArrayList','ArrayList2'),text.replace('ArrayList','ArrayList_外')])
    assert.equal(editPreview(changed,issue),null);
  for(const bad of [{line:1},{code:undefined},{code:'sema_mismatched_types'},{range:null},{range:range(0,0,2)}])
    assert.equal(editPreview(text,{...issue,...bad}),null);
  for(const after of ['import std.collection.HashMap\n','import std.collection.ArrayList',
     'import std.collection.ArrayList\n\n','import std.collection.*\n','import std.collection.ArrayList\nx\n','\r\n'])
    assert.equal(editPreview(text,{...issue,suggestion:{...issue.suggestion,after}}),null);
});

test('new local rules only replace the token identified by the compiler',()=>{
  for(const [kind,code,before,after] of [
    ['builtin_type','sema_undeclared_type_name','int64','Int64'],
    ['builtin_type','sema_undeclared_type_name','boolean','Bool'],
    ['output_name','sema_undeclared_identifier','Println','println'],
    ['similar_member','sema_not_member_of','szie()','size'],
    ['condition_parentheses','parse_expected_left_paren_after','ok','(ok)'],
    ['escaped_keyword','parse_expected_one_of_identifier_or_pattern','prop','\x60prop\x60'],
    ['named_argument','sema_need_named_argument','"Amy"','name: "Amy"']]){
    const prefix=kind==='similar_member'?'a.':'  ',src=prefix+before;
    const issue={line:1,code,range:range(2,3,0),suggestion:{kind,before,after,range:range(2,src.length,0)}};
    assert.equal(editPreview(src,issue).changed,prefix+after,kind);
    assert.equal(editPreview(src,{...issue,range:range(1,1,0)}),null);
    assert.equal(editPreview(src,{...issue,suggestion:{...issue.suggestion,after:after+'()'}}),null);
    if(kind==='similar_member')assert.equal(editPreview('  '+before,issue),null);
  }
});

test('separator insertion stays at the compiler point after the exact left token',()=>{
  for(const [kind,code,before,suffix,after] of [
    ['parameter_colon','parse_expected_right_delimiter','用户',' String',':'],
    ['local_colon','parse_expected_one_of_type_or_initializer','n',' Int64 = 3',':'],
    ['return_colon','parse_missing_body',')',' Int64 {3}',':'],
    ['argument_comma','parse_expected_right_delimiter','"🐇"',' "文"',','],
    ['array_comma','parse_expected_right_delimiter','45',' 78',',']
  ]){
    const source=before+suffix,at=before.length;
    const fact={line:1,name:before,kind:'separator_after',range:range(0,at,0)};
    const issue={line:1,code,range:range(at,at+1,0),clues:[fact],
      suggestion:{kind,before:'',after,range:range(at,at,0)}};
    assert.equal(editPreview(source,issue).changed,before+after+suffix,kind);
    for(const override of [{code:'unrelated'},{clues:[]},{clues:[{...fact,name:'not-it'}]},
      {range:range(at-1,at,0)},{suggestion:{...issue.suggestion,after:after+' '}}])
      assert.equal(editPreview(source,{...issue,...override}),null,kind);
    assert.equal(editPreview(before+suffix.trimStart(),issue),null);
  }
});

test('a closing quote requires the same opening mark on the original line',()=>{
  const text='  println("你好🐇)';
  const start=text.indexOf('"'),end=text.indexOf(')');
  const clue={kind:'opening_quote',name:'"',range:range(start,start+1,0),line:1};
  const issue={code:'lex_unterminated_single_line_string',line:1,range:range(start,start,0),clues:[clue],
    suggestion:{kind:'close_quote',before:'',after:'"',range:range(end,end,0)}};
  assert.equal(editPreview(text,issue).changed,text.replace(')','")'));
  for(const c of [[],[clue,clue],[{...clue,name:"'"}],[{...clue,kind:'other'}]])
    assert.equal(editPreview(text,{...issue,clues:c}),null);
  assert.equal(editPreview(text,{...issue,suggestion:{...issue.suggestion,after:"'"}}),null);
  for(const unsafe of [text.replace('你好','//'),text.replace('你好','{}'),text+' trailing'])
    assert.equal(editPreview(unsafe,issue),null);
});
