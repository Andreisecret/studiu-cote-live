import test from 'node:test'
import assert from 'node:assert/strict'
import {scenarios,type Trial} from '../src/fr-trials.ts'
import {reversionStats} from '../src/reversion-stats.ts'

const plan={nominal:10,bootstrap:1200,seed:45610}
const approx=(x:number|null,target:number)=>assert.ok(x!=null&&Math.abs(x-target)<1e-8,String(x)+' ≠ '+target)
function trial(id:string,start:number,first=4,second=0,win:boolean|null=true):Trial{
  const principal=first+second,fee=.02,charges=fee*principal
  const hold=first&&win!=null?(win?10:0)-first*(1+fee):null
  return {
    id,league:'test',match:id,start,end:start+10000,lot:'control',phase:'live',rule:'R',scenario:'baza',
    fee,slip:0,delay:1,signal:first?start:null,side:'H',refs:'a+b',move:-.06,book:'a',shown:2.5,
    buy:first?start+1000:null,entryOdds:first?10/first:null,first,hedgeSignal:first?start+2000:null,
    hedgeBook:second?'b':'',exit:second?start+3000:null,exitOdds:second?10/second:null,second,
    limits:first?'publicate':'',charges,stake:principal+charges,result:win==null?'UNDECIDED':win?'WIN':'LOSE',
    hold,net:second&&win!=null?10-principal-charges:hold,reason:'test'
  }
}
const all=(rows:Trial[])=>scenarios.flatMap(scenario=>rows.map(r=>({...r,scenario})))
const summarize=(...rows:Trial[])=>reversionStats(all(rows),plan)

test('R live · deținerea folosește exclusiv primul cost și acoperirea păstrează expunerea neînchisă',()=>{
  const a=trial('a',0,4,3),b=trial('b',20000,5,0,false)
  b.limits='necunoscute'
  const c=trial('c',40000,0),d=trial('d',60000,0)
  d.signal=60000
  const rows=summarize(a,b,c,d)
  assert.equal(rows.length,10)
  const [hold,hedge]=rows
  assert.deepEqual([hold.games,hold.signals,hold.entries,hold.unfilled],[4,3,2,1])
  assert.deepEqual([hold.mode,hold.hedged,hold.exposed,hold.unknown],['hold',0,2,0])
  assert.deepEqual([hedge.mode,hedge.hedged,hedge.exposed],['hedge',1,1])
  assert.deepEqual([hold.wins,hold.losses,hold.ties,hold.winRate],[1,1,0,.5])
  approx(hold.fees,.18)
  approx(hold.turnover,9.18)
  approx(hold.payout,10)
  approx(hold.gross,1)
  approx(hold.gains,5.92)
  approx(hold.lossAmount,5.1)
  approx(hold.net,.82)
  approx(hold.roi,.82/9.18)
  approx(hedge.fees,.24)
  approx(hedge.turnover,12.24)
  approx(hedge.net,-2.24)
  approx(hedge.roi,-2.24/12.24)
  assert.equal(hold.bestId,'a')
  approx(hold.withoutBestNet,-5.1)
  approx(hold.withoutBestRoi,-1)
  approx(hold.maxDrawdown,5.1)
  assert.equal(hold.ciLow,null)
  assert.equal(hedge.confirmedFills,0)
  assert.deepEqual([hold.limitsKnown,hold.limitsUnknown],[1,1])
  approx(hold.confirmedOnly.net,5.92)
  approx(hedge.confirmedOnly.turnover,7.14)
})

test('R live · decontările lipsă păstrează capitalul și blochează estimările finale',()=>{
  const [hold,hedge]=summarize(trial('a',0),trial('b',1,5,4,null))
  for(const s of [hold,hedge]){
    assert.deepEqual([s.entries,s.settled,s.unknown],[2,1,1])
    assert.equal(s.net,null)
    assert.equal(s.roi,null)
    assert.equal(s.bestNet,null)
    assert.equal(s.maxDrawdown,null)
    assert.equal(s.confirmedOnly.roi,null)
    assert.equal(s.ciLow,null)
    assert.equal(s.dayHigh,null)
    approx(s.knownNet,5.92)
    approx(s.netMax!-s.netMin!,10)
  }
  approx(hold.turnover,9.18)
  approx(hold.roiMin,.82/9.18)
  approx(hedge.turnover,13.26)
  approx(hedge.roiMax,6.74/13.26)
})

test('R live · fără intrări, fără câștig ori interval inventat',()=>{
  for(const s of summarize(trial('fără',0,0))){
    assert.equal(s.turnover,0)
    assert.equal(s.net,null)
    assert.equal(s.roiMin,null)
    assert.equal(s.ciLow,null)
    assert.equal(s.maxDrawdown,null)
  }
  const [single]=summarize(trial('unicul',0))
  assert.equal(single.withoutBestNet,null)
  assert.equal(single.dayLow,null)
  assert.equal(single.ciHigh,null)
})

test('R live · decontările simultane sunt grupate și folosesc orele de final',()=>{
  const a=trial('a',0,4,0,false)
  const b=trial('b',1000,4,0,true)
  const c=trial('c',2000,2,0,false)
  a.end=18000
  b.end=18000
  c.end=15000
  const [s]=summarize(b,c,a)
  approx(s.maxDrawdown,2.04)
  assert.deepEqual(s,summarize(a,b,c)[0])
})

test('R live · bootstrap determinist pe meciuri și zile cu protecție pentru puține date',()=>{
  const series=Array.from({length:20},(_,i)=>trial('m'+i,86400000*Math.floor(i/2),5,0,i%4<2))
  const rows=summarize(...series)
  const [s]=rows
  assert.deepEqual(rows,summarize(...series.slice().reverse()))
  assert.equal(s.entryDates,10)
  assert.ok(s.ciLow!<s.roi!&&s.ciHigh!>s.roi!)
  assert.ok(s.dayLow!<s.dayHigh!)
  assert.equal(s.ciValid,plan.bootstrap)
  assert.equal(s.dayValid,plan.bootstrap)
  const [oneDay]=summarize(...series.map((t,i)=>trial(t.id,i,5,0,i%2===0)))
  assert.equal(oneDay.dayLow,null)
  assert.ok(oneDay.ciLow!=null)
  const [few]=summarize(...series.slice(0,9))
  assert.equal(few.ciLow,null)
  const [fixed]=summarize(...series.map(t=>trial(t.id,t.start)))
  assert.equal(fixed.ciHigh,null)
  assert.equal(fixed.dayHigh,null)
  series[0].hold=null
  assert.equal(summarize(...series)[0].ciLow,null)
})

test('R live · respinge duplicarea, selecția schimbată, meciurile omise și alte reguli',()=>{
  const rows=all([trial('a',0)])
  assert.throws(()=>reversionStats([...rows,rows[0]],plan),/repetat/)
  assert.throws(()=>reversionStats(rows.slice(1),plan),/Lipsesc/)
  assert.throws(()=>reversionStats([{...rows[0],phase:'pre'}],plan),/live/)
  rows[1].book='schimbat'
  assert.throws(()=>reversionStats(rows,plan),/diferit/)
})

test('R live · fiecare scenariu păstrează propriul cost, preț și disponibilitate',()=>{
  const rows=all([trial('a',10000)])
  for(const t of rows){
    if(t.scenario==='intarziere'){
      Object.assign(t,{buy:null,first:0,charges:0,stake:0,net:null,hold:null})
      continue
    }
    if(t.scenario==='fara_cost')t.fee=0
    if(t.scenario==='cost_4')t.fee=.04
    if(t.scenario==='alunecare')t.first+=.10
    t.charges=t.first*t.fee
    t.stake=t.first+t.charges
    t.hold=t.net=10-t.stake
  }
  const s=reversionStats(rows,plan).filter(t=>t.mode==='hold')
  assert.deepEqual(s.map(t=>t.entries),[1,1,1,1,0])
  approx(s[0].turnover,4.08)
  approx(s[1].turnover,4)
  approx(s[2].turnover,4.16)
  approx(s[3].turnover,4.182)
  assert.equal(s[4].roi,null)
})
