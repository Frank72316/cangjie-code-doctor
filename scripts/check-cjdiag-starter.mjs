// Only run our own digest-pinned source examples, never a supplied repair.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {basename,dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {programs} from '../web/library-programs.mjs';
import {readStarter} from './cjdiag-release.mjs';

const windows=process.platform==='win32';
const folder=resolve(tmpdir());
const kit=await readStarter(process.argv[2]?resolve(process.argv[2]):undefined);
const temp=await mkdtemp(join(folder,'doctor-consumer-'));
const call=(program,args,cwd)=>execFileSync(program,args,{cwd,encoding:'utf8',timeout:150000,
  windowsHide:true,stdio:['ignore','pipe','pipe']}).replaceAll('\r\n','\n');
try{
  await writeFile(join(temp,'checked.zip'),kit,{flag:'wx'});
  call(windows?'py':'python3',[...(windows?['-3.10']:[]),'-B','-m','zipfile','-e','checked.zip','app'],temp);
  for(const [name,entry] of Object.entries(programs)){
    const cwd=join(temp,'app','cjdiag-starter',name);
    assert.equal((await readFile(join(cwd,'src/main.cj'),'utf8')).trim(),entry.source);
    call('cjpm',['build','--skip-script'],cwd);
    const actual=call(join(cwd,'target','release','bin',windows?'main.exe':'main'),[],cwd);
    let start=0;
    for(const line of entry.expected.split('\n')){
      const at=actual.indexOf(line,start);
      assert.ok(at>=start,name+' missing '+line+'\n'+actual.slice(-400));
      start=at+line.length;
    }
    console.log('PASS',name,'consumer: source and displayed output matched.');
  }
}finally{
  assert.ok(dirname(temp)===folder && /^doctor-consumer-[a-z0-9]{6}$/i.test(basename(temp)));
  await rm(temp,{recursive:true,force:false,maxRetries:4});
}
