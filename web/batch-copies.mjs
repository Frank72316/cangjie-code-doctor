// Source export is opt-in and separate from the anonymous status report.
// No filename, folder, display label, message or user-provided path is used
// for ZIP structure. Only the latest explicitly rechecked, passing text is sent.
import {batchLimit,revisedText} from './source-batch.mjs';
import {readSourceResult,sourceSnapshot} from './source-capture.mjs';
import {partName,togetherSources,readTogether} from './together.mjs';

export function eligibleCopies(rows,state){
  return rows.filter((row,i)=>i<batchLimit && row.index===i+1 && row.rechecked===true &&
    row.status==='compile_passed' && row.record?.compiler?.exitCode===0 &&
    row.record?.source?.name===row.name && row.record.source.text===row.text &&
    revisedText(row,state)===null);
}

// Small ZIP32 archive, stored entries. No compression service or third-party
// scripts. At most eight 64 KiB files. The timestamp is the local export time.
const encode=s=>new TextEncoder().encode(s);
const crc32=bytes=>{
  let value=0xffffffff;
  for(const byte of bytes){
    value^=byte;
    for(let bit=0;bit<8;bit++)value=(value>>>1)^((value&1)?0xedb88320:0);
  }
  return (value^0xffffffff)>>>0;
};
function header(size){
  const bytes=new Uint8Array(size),view=new DataView(bytes.buffer);
  return {bytes,u16:(pos,n)=>view.setUint16(pos,n,true),u32:(pos,n)=>view.setUint32(pos,n,true)};
}

export async function sourceArchive(rows,state){
  const selected=eligibleCopies(rows,state);
  if(!selected.length)throw Error('当前没有已复查通过的副本。');
  const files=[];
  for(const {name,text,record,index} of selected){
    await readSourceResult(record,await sourceSnapshot(name,text));
    files.push({key:'exercise_'+String(index).padStart(2,'0')+'.cj',text});
  }
  return pack(files);
}

// A passing shared program must stay together, including unchanged files.
export async function programArchive(texts,report,version){
  const inputs=await togetherSources(texts);
  if(readTogether(report,inputs,version).status!=='compile_passed')throw Error('请先一起编译通过。');
  return pack(inputs.map(({text},i)=>({key:partName(i),text})));
}

function pack(selected){
  const sections=[],directory=[],now=new Date();
  const time=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1);
  const date=(Math.max(0,Math.min(127,now.getFullYear()-1980))<<9)|((now.getMonth()+1)<<5)|now.getDate();
  let offset=0,dirSize=0;
  for(const {key,text} of selected){
    const filename=encode(key);
    const data=encode(text);
    const local=header(30),central=header(46);
    local.u32(0,0x04034b50);local.u16(4,20);local.u16(6,0x800);
    local.u16(10,time);local.u16(12,date);
    local.u32(14,crc32(data));local.u32(18,data.length);local.u32(22,data.length);
    local.u16(26,filename.length);
    central.u32(0,0x02014b50);central.u16(4,20);
    central.bytes.set(local.bytes.subarray(4),6);
    central.u32(42,offset);
    sections.push(local.bytes,filename,data);directory.push(central.bytes,filename);
    offset+=30+filename.length+data.length;
    dirSize+=46+filename.length;
  }
  const tail=header(22);
  tail.u32(0,0x06054b50);tail.u16(8,selected.length);tail.u16(10,selected.length);
  tail.u32(12,dirSize);tail.u32(16,offset);
  return new Blob([...sections,...directory,tail.bytes],{type:'application/zip'});
}
