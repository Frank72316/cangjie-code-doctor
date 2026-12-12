import assert from 'node:assert/strict';

const sum=xs=>xs.reduce((s,x)=>s+x,0);
const avg=xs=>sum(xs)/xs.length;
export const rounded=x=>Math.round(x*1e6)/1e6;

export function exactMcNemar(wins,losses) {
  for(const x of [wins,losses]) assert.ok(Number.isInteger(x) && x>=0);
  const n=wins+losses;
  assert.ok(n<=100,'Small paired designs only');
  if (n===0) return 1;
  let mass=2**-n, cumulative=mass;
  for(let k=1;k<=Math.min(wins,losses);k++){
    mass*= (n-k+1)/k;
    cumulative+=mass;
  }
  return Math.min(1,cumulative*2);
}

export function holm(values) {
  const order=values.map((p,i)=>({p,i})).sort((a,b)=>a.p-b.p);
  const result=[];let previous=0;
  for(const [step,{p,i}] of order.entries()) {
    assert.ok(Number.isFinite(p) && p>=0 && p<=1);
    previous=Math.min(1,Math.max(previous,(order.length-step)*p));
    result[i]=previous;
  }
  return result;
}

export function paired(rows,exposed,control) {
  let both=0,neither=0,wins=0,losses=0;
  assert.ok(rows.length);
  for(const row of rows){
    const u=exposed(row),v=control(row);
    assert.equal(typeof u,'boolean');
    assert.equal(typeof v,'boolean');
    if (u===v) { if(u) both++; else neither++; }
    else if(u) wins++;
    else losses++;
  }
  const n=rows.length;
  return {n,both,wins,losses,neither,exposed:both+wins,control:both+losses,deltaPP:rounded(100*(wins-losses)/n),
    exactP:exactMcNemar(wins,losses)};
}

// Mulberry32, with replacement over equally sized, prespecified owner blocks.
function randomSource(seed) {
  return ()=>{
    seed=(seed+0x6D2B79F5)|0;
    let t=Math.imul(seed^(seed>>>15),1|seed);
    t^=t+Math.imul(t^(t>>>7),61|t);
    return ((t^(t>>>14))>>>0)/4294967296;
  };
}
export function byBlock(rows,exposed,control) {
  const labels=[...new Set(rows.map(r=>r.family))];
  const blocks=labels.map(family=>({family,...paired(rows.filter(r=>r.family===family),exposed,control)}));
  assert.ok(labels.length>1 && labels.length<=16 && new Set(blocks.map(b=>b.n)).size===1);
  const net=blocks.map(b=>b.wins-b.losses),observed=Math.abs(sum(net));
  const totalFlips=2**blocks.length;
  let extreme=0;
  for(let bit=0;bit<totalFlips;bit++) {
    const stat=Math.abs(sum(net.map((d,i)=>bit&(1<<i)?d:-d)));
    if(stat>=observed)extreme++;
  }
  const leaveOut=blocks.map((b,i)=>({removed:b.family,deltaPP:rounded(100*(sum(net)-net[i])/(rows.length-b.n))}));
  const seed=20261212,draws=50000,random=randomSource(seed),values=[];
  for(let r=0;r<draws;r++){
    let d=0;
    for(let i=0;i<net.length;i++) d+=net[Math.floor(random()*net.length)];
    values.push(100*d/rows.length);
  }
  values.sort((a,b)=>a-b);
  const low=rounded(values[Math.ceil(0.025*draws)-1]),high=rounded(values[Math.ceil(0.975*draws)-1]);
  return {blocks,flips:totalFlips,exactSignFlipP:extreme/totalFlips,draws,seed,percentile95PP:[low,high],leaveOut,
    leaveOutRangePP:[Math.min(...leaveOut.map(r=>r.deltaPP)),Math.max(...leaveOut.map(r=>r.deltaPP))]};
}

export function contrasts(rows) {
  const repair=(x,y,rs=rows)=>paired(rs,r=>r.arms[x].passed,r=>r.arms[y].passed);
  const prim=repair('C','A');
  const family=byBlock(rows,r=>r.arms.C.passed,r=>r.arms.A.passed);
  const secondary={BA:repair('B','A'),CB:repair('C','B'),
    first:paired(rows,r=>r.rank.C===1,r=>r.rank.B===1),
    top3:paired(rows,r=>r.rank.C>0,r=>r.rank.B>0)};
  holm(Object.values(secondary).map(x=>x.exactP)).forEach((p,i)=>Object.values(secondary)[i].holmP=p);
  const promptChanges=Object.fromEntries(['same','order','set'].map(label=>{
    const rs=rows.filter(r=>r.change===label);
    return [label,rs.length?repair('C','B',rs):null];
  }));
  const agreement=repair('D','C');
  const validPairs=rows.filter(r=>r.arms.C.codeSha256 && r.arms.D.codeSha256);
  const repeat={DA:repair('D','A'),DB:repair('D','B'),DC:agreement,
    sameCode:validPairs.filter(r=>r.arms.C.codeSha256===r.arms.D.codeSha256).length,codePairs:validPairs.length,
    discordance:agreement.wins+agreement.losses,
    meanReplicatedDeltaVsA:rounded(avg([prim.deltaPP,repair('D','A').deltaPP]))};
  return {primary:prim,family,secondary,promptChanges,repeat};
}
