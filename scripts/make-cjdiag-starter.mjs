// Build a small, offline, source-only CJPM kit. No working directory, git
// history, compiler input or runtime data are traversed by the download route.
import assert from 'node:assert/strict';
import {lstat,readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {crc32} from 'node:zlib';
import {release} from './cjdiag-release.mjs';
import {programs} from '../web/library-programs.mjs';

const instructions=`开始使用 cjdiag 0.14.0

本目录有五个相互独立的 CJPM 工程和随附的开源库。使用完整的仓颉 SDK 1.0.5。
先解压整个目录。Windows 请使用英文路径，例如 D:\\cj\\cjdiag-starter。
不需要 Doctor 服务、网络、API Key 或额外的第三方依赖。

一、运行第一个例子
在 singlefile 目录打开已加载 SDK 环境的终端，执行
  cjpm build --skip-script
  Windows PowerShell    .\\target\\release\\bin\\main.exe
  Linux                 ./target/release/bin/main
这个例子会显示 three → 3 和 compile_passed。
“编译未通过”说的是送检的错误程序。最后的 compile_passed 是建议副本通过复编。
运行的是检查工具，不会执行被检查的程序。

二、换一个例子
在 review 目录执行相同的命令，看两轮修复，末尾会有 verified 2/3 和 stale=true。
在 decisions 目录执行相同的命令，先看两个候选，再看选择输出文字后得到的 println("three")。
在 arguments 目录执行相同的命令，查看如何提问、填入 3 和复编 add(2, 3)。
invalid=true 表示程序拒绝了一项不符合类型的输入。
stale=true 表示原文被改过以后，旧结果不再可用。
在 together 目录执行相同的命令，查看如何用 checkTogether([entry, math]) 一起检查两份文件。
先定位到文件 1 第 2 行和文件 2 第 1 行，补足第二个参数后再次编译，看到 compile_passed。
每个工程的主要代码在 src/main.cj。更换可信的示例输入时，请保留字符串转义。

三、在自己的仓颉工程中使用
把新工程放到与 singlefile 同级的位置。在 cjpm.toml 已有的 [dependencies] 下添加一行
  cjdiag = { path = "../cjdiag" }
保留 src/main.cj 的 package 行，在其下导入 import cjdiag.compiler.*，参考 singlefile/src/main.cj。
只检查可信代码，每份最多 64 KiB。同一包共用一个入口时可一起编译 2 至 8 份。
单文件的建议复编最多 3 轮、合计 8 处。
编译通过不代表运行结果正确，请单独核对输出。

主仓  https://gitcode.com/A72316/cjdiag
版本  v0.14.0
许可  cjdiag/LICENSE
`;

// ZIP32, stored entries, no directories, attributes or optional fields. Use
// the release commit time for every entry so the bytes are reproducible.
function archive(files,batch=false){
  const local=[],central=[];
  let position=0;
  for(const [key,value] of files){
    // The batch project also contains a Windows UTF-8 manifest (XML).
    if(!batch || key!=='cjdiag-batch.exe.manifest')
      assert.match(key,/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-z0-9]+)?$/);
    const name=Buffer.from((batch?'cjdiag-batch/':'cjdiag-starter/')+key),data=Buffer.from(value);
    const a=Buffer.alloc(30),b=Buffer.alloc(46);
    a.writeUInt32LE(0x04034b50,0);a.writeUInt16LE(20,4);a.writeUInt16LE(0x800,6);
    // Both source archives use the release commit time in Beijing (ZIP precision is 2s).
    a.writeUInt16LE((22<<11)|(55<<5)|13,10);a.writeUInt16LE((46<<9)|(12<<5)|29,12);
    a.writeUInt32LE(crc32(data),14);a.writeUInt32LE(data.length,18);a.writeUInt32LE(data.length,22);
    a.writeUInt16LE(name.length,26);
    b.writeUInt32LE(0x02014b50,0);b.writeUInt16LE(20,4);
    a.copy(b,6,4,30);b.writeUInt32LE(position,42);
    local.push(a,name,data);central.push(b,name);
    position+=a.length+name.length+data.length;
    assert.ok(position<2*1024*1024);
  }
  const toc=Buffer.concat(central),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10);
  end.writeUInt32LE(toc.length,12);end.writeUInt32LE(position,16);
  return Buffer.concat([...local,toc,end]);
}

async function addLibrary(library,files,prefix){
  async function text(file){
    const full=join(library,file),info=await lstat(full);
    assert.ok(info.isFile() && info.size>0 && info.size<=262144,file);
    return (await readFile(full,'utf8')).replaceAll('\r\n','\n');
  }
  const src=['cjpm.toml','LICENSE'];
  for(const dir of ['src','src/compiler']){
    assert.ok((await lstat(join(library,dir))).isDirectory());
    for(const name of (await readdir(join(library,dir))).sort()){
      if(/^[a-z0-9_]+\.cj$/.test(name) && !name.endsWith('_test.cj'))src.push(dir+'/'+name);
    }
  }
  for(const name of src)files.set(prefix+name,await text(name));
  assert.ok(files.get(prefix+'cjpm.toml').includes('version = "'+release.version+'"'));
  assert.ok((await lstat(join(library,'examples'))).isDirectory());
  return text;
}

export async function assembleStarter(library){
  const files=new Map([['README.txt','\uFEFF'+instructions]]);
  const text=await addLibrary(library,files,'cjdiag/');
  for(const [name,program] of Object.entries(programs)){
    if(name==='together'){
      // The upstream tutorial contains a tiny consumer. Keep it independent
      // of the batch CLI and pin both the code and the expected console text.
      assert.ok((await lstat(join(library,'docs'))).isDirectory());
      const guide=await text('docs/together.md');
      const code=guide.split('```cangjie\n')[1]?.split('```')[0].trim();
      const output=guide.split('```text\n')[1]?.split('```')[0].trim();
      assert.equal('package together\n\n'+code,program.source,'Together tutorial changed');
      assert.equal(output,program.expected,'Together output changed');
      const toml=files.get('arguments/cjpm.toml');
      assert.ok(toml.includes('name = "arguments"'));
      files.set('together/cjpm.toml',toml.replace('name = "arguments"','name = "together"'));
      files.set('together/src/main.cj',program.source+'\n');
      continue;
    }
    assert.match(name,/^(singlefile|review|decisions|arguments)$/);
    assert.ok((await lstat(join(library,'examples',name))).isDirectory());
    assert.ok((await lstat(join(library,'examples',name,'src'))).isDirectory());
    const toml=await text('examples/'+name+'/cjpm.toml');
    assert.ok(toml.includes('path = "../.."'));
    files.set(name+'/cjpm.toml',toml.replace('path = "../.."','path = "../cjdiag"'));
    const code=await text('examples/'+name+'/src/main.cj');
    assert.equal(code.trim(),program.source,'Example drift: '+name);
    files.set(name+'/src/main.cj',code);
  }
  const bytes=archive(files);
  return {bytes,sha256:createHash('sha256').update(bytes).digest('hex'),count:files.size};
}

// The same source tree as cjdiag/scripts/make-batch.py. Stable path order,
// LF and stored entries let both Windows and Linux verify identical bytes.
export async function assembleBatch(library){
  const files=new Map();
  const text=await addLibrary(library,files,'vendor/cjdiag/');
  for(const dir of ['batch','batch/src','batch/samples']){
    assert.ok((await lstat(join(library,'examples',dir))).isDirectory());
  }
  for(const key of ['cjpm.toml','README.md','src/main.cj','src/next_step.cj','src/together.cj','cjdiag-batch.exe.manifest',
    'samples/ok.cj','samples/count.cj','samples/add.cj','samples/entry.cj','samples/math.cj']){
    let content=await text('examples/batch/'+key);
    if(key==='cjpm.toml'){
      assert.equal(content.split('cjdiag = { path = "../.." }').length,2);
      content=content.replace('path = "../.."','path = "./vendor/cjdiag"');
    }
    files.set(key,content);
  }
  assert.equal(files.size,43);
  const bytes=archive(files,true);
  return {bytes,sha256:createHash('sha256').update(bytes).digest('hex'),count:files.size};
}
