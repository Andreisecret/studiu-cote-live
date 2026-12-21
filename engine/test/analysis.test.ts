import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from '../src/analysis.ts'
import type {Series,Quote,Role,OutcomeResult} from '../src/types.ts'
import type {Analysis,Decision,Scenario} from '../src/analysis.ts'

let index=0
function q(book:string,role:Role,outcome:string,odds:number,at=0,more:Partial<Quote>={}):Quote{
  return {book,role,outcome,odds,at,limit:10,active:true,phase:'pre',rowId:++index,...more}
}
function feed(book:string,role:Role,home:number,away:number,at=0,extra:Partial<Quote>={}):Quote[]{
  return [q(book,role,'H',home,at,extra),q(book,role,'A',away,at,extra)]
}
function sample(quotes:Quote[],id='game',start=1e6,result:OutcomeResult='WIN'):Series{
  return {match:{sport:'tennis',league:'test',id,start,end:start+100000,home:'A',away:'B'},
    market:{id:'h2h|reg',outcomes:['H','A'],results:{H:result,A:result==='WIN'?'LOSE':'WIN'}},quotes}
}
function snap(at=0) {
  return [...feed('a','fr',2.1,1.8,at),...feed('p','poly',1.45,3,at)]
}
const pick=(ds:Decision[],scenario:Scenario='realistic')=>ds.filter(d=>d.strategy==='value'&&d.book==='a'&&d.outcome==='H'&&d.variant==='FR+POLY'&&d.scenario===scenario)

test('Margin sensitivity uses one power exponent per complete board, leaving raw payouts unchanged',()=>{
  const over=sample(feed('a','fr',1/.8,1/.6))
  const original=analyze([over])
  assert.deepEqual(original,analyze([over],{marginMethod:'proportional'}))
  const prices=(a:Analysis)=>a.decisions.filter(d=>d.book==='a'&&d.scenario==='ideal'&&d.variant==='FR')
  assert.equal(prices(original)[0].probability,.8/(.8+.6))
  const power=prices(analyze([over],{marginMethod:'power'}))
  assert.ok(Math.abs(power[0].probability!-.64)<1e-12)
  assert.ok(Math.abs(power[1].probability!-.36)<1e-12)
  assert.equal(power[0].signalOdds,1/.8)
  const under=prices(analyze([sample(feed('a','fr',1/.81,1/.01))],{marginMethod:'power'}))
  assert.ok(Math.abs(under[0].probability!-.9)<1e-12)
  assert.ok(Math.abs(under[1].probability!-.1)<1e-12)
  const three=sample([...feed('a','fr',1.8,4),q('a','fr','D',3.3)])
  three.market={id:'1x2|reg',outcomes:['H','D','A']}
  const p=prices(analyze([three],{marginMethod:'power'}))
  assert.equal(p.length,3)
  assert.ok(Math.abs(p.reduce((s,d)=>s+d.probability!,0)-1)<1e-12)
  assert.equal(prices(analyze([{...three,quotes:three.quotes.slice(0,2)}],{marginMethod:'power'})).length,0)
  assert.throws(()=>analyze([],{marginMethod:'invalid' as any}),/marginMethod/)
})

test('Only common eligible offers count in paired comparison, including abstentions',()=>{
  const a=analyze([sample(snap()),sample(feed('a','fr',2.1,1.8),'other')])
  const p=a.comparisons.find(d=>d.split==='all'&&d.book==='a'&&d.scenario==='ideal'&&d.variant==='FR+POLY')
  assert.ok(p)
  assert.equal(p.matches,1)
  assert.equal(p.baselineProfit,0)
  assert.equal(p.deltaPerMatch,1.1)
  assert.ok(!a.comparisons.some(c=>c.variant.includes('KALSHI')))
  const ideal=pick(a.decisions,'ideal')[0]
  assert.equal(ideal.entryOdds,2.1)
  assert.equal(ideal.status,'bet')
  assert.ok(ideal.brier!==null&&ideal.brier<.25)
  assert.ok(ideal.rowIds.length>=4)
  assert.equal(pick(a.decisions)[0].status,'unverified')
})

test('Ordering by availability, no future odds in signal, deterministic holdout',()=>{
  const rows=snap(), original=analyze([sample(rows)])
  const more=analyze([sample([...snap(7000),...rows,snap(12000)[0]])])
  assert.deepEqual(pick(more.decisions,'ideal')[0],pick(original.decisions,'ideal')[0])
  assert.equal(pick(more.decisions).length,1)
  assert.equal(pick(more.decisions)[0].entryAt,7000)
  assert.equal(pick(more.decisions)[0].status,'bet')
  assert.equal(pick(more.decisions,'pessimistic')[0].status,'unverified')
  const gone=analyze([sample([...rows,q('a','fr','H',1.2,5000)])])
  assert.equal(pick(gone.decisions)[0].status,'abstain')
  const cancelled=analyze([sample([...rows,q('a','fr','H',0,2000,{active:false}),...snap(5000)])])
  assert.equal(pick(cancelled.decisions)[0].status,'unverified')
  assert.equal(pick(cancelled.decisions,'ideal').length,2)
  const missing=analyze([sample([...rows,q('a','fr','H',2.1,5000,{limit:undefined})])])
  assert.equal(pick(missing.decisions)[0].status,'unverified')
})
test('Incomplete, stale, withdrawn, incompatible or mixed archives never form a synthetic opportunity',()=>{
  const s=sample(snap())
  assert.equal(analyze([{...s,market:{...s.market,comparable:false}}]).decisions.length,0)
  for(const rows of [
    [...snap().slice(0,2),snap()[2]],
    [...snap().slice(0,2),...snap(301000).slice(2)],
    [...snap().slice(0,2),...snap().slice(2).map(q=>({...q,phase:'unknown' as const}))],
    [...snap().slice(0,2),...snap().slice(2).map(q=>({...q,observed:true}))],
    [...snap().slice(0,2),...snap().slice(2).map(q=>({...q,coarse:'open' as const}))],
    [...snap().slice(0,2),...snap().slice(2).map(q=>({...q,changed:q.at+1000}))]
  ])assert.equal(pick(analyze([sample(rows)]).decisions,'ideal').length,0)
  assert.equal(analyze([]).summary.length,0)
})
test('A cached response cannot reconfirm a price or refresh it at a later signal',()=>{
  const cached=q('a','fr','H',2.1,5000,{checkedAt:0})
  const stillCached=q('a','fr','H',2.1,8000,{checkedAt:4000})
  const seen=analyze([sample([...snap(),cached,stillCached])])
  assert.equal(pick(seen.decisions)[0].status,'unverified')
  const refresh=q('a','fr','H',2.1,11000,{checkedAt:5000,changed:0})
  const updated=analyze([sample([...snap(),cached,stillCached,refresh,{...refresh,at:12000}])])
  const signals=pick(updated.decisions)
  assert.equal(signals.length,1)
  assert.equal(signals[0].status,'bet')
  assert.equal(signals[0].entryAt,11000)
  assert.ok(!signals[0].rowIds.includes(cached.rowId!))
  const old=feed('a','fr',2.1,1.8,10000,{checkedAt:1000})
  const other=feed('p','poly',1.45,3,15000)
  const stale=analyze([sample([...old,...other])],{preFreshMs:10000})
  assert.equal(pick(stale.decisions,'ideal').length,0)
  const before=analyze([sample([...old,...other,q('a','fr','H',2.1,20000,{checkedAt:17000})])])
  assert.equal(pick(before.decisions)[0].status,'unverified')
  const suspended=analyze([sample([...old,...other,q('a','fr','H',0,16000,{active:false}),
    q('a','fr','H',2.1,22000,{checkedAt:21000})])])
  assert.equal(pick(suspended.decisions)[0].status,'unverified')
})
test('Equal payout across books, true simultaneous checks, partial returns and missing settlements',()=>{
  const arb=(at:number)=>[...feed('a','fr',2.1,1.8,at),...feed('b','fr',1.8,2.1,at)]
  const a=analyze([sample([...arb(0),...arb(6000)])])
  const d=a.decisions.find(d=>d.strategy==='arbitrage'&&d.scenario==='realistic')
  assert.ok(d)
  assert.equal(d.status,'bet')
  assert.ok(Math.abs(d.profit!-.05)<1e-10)
  const b=analyze([sample([...arb(0),...arb(6000).slice(0,2),...arb(6100).slice(2)])])
  assert.equal(b.decisions.find(d=>d.strategy==='arbitrage'&&d.scenario==='realistic')?.status,'unverified')
  for(const [result,profit] of [['HALFWIN',.55],['HALFLOSS',-.5],['CANCELLED',0],['PUSH',0],['UNDECIDED',null]] as const){
    const value=pick(analyze([sample(snap(),'m',1e6,result)]).decisions,'ideal')[0]
    assert.equal(value.profit,profit)
  }
})
test('No trade P&L without actual bid, ask and depth; stress only on hypothetical exchanges',()=>{
  const trade=(at:number,ask=.4,bid=.39,bidSize=10)=>[
    ...feed('a','fr',1.5,2.9,at),
    q('p','poly','H',1/ask,at,{ask,bid,askSize:10,bidSize}),
    q('p','poly','A',1/(1-bid),at,{ask:1-bid,bid:1-ask,askSize:10,bidSize:10})
  ]
  const sel=(a:Analysis)=>a.decisions.find(d=>d.strategy==='trading'&&d.book==='p'&&d.outcome==='H'&&d.variant==='FR'&&d.scenario==='realistic')!
  const ok=sel(analyze([sample([...trade(0),...trade(5000),...trade(65000,.51,.5)])]))
  assert.equal(ok.scope,'hypothetical')
  assert.equal(ok.status,'bet')
  assert.ok(Math.abs(ok.profit!-(.5*.98/(.4*1.02)-1))<1e-10)
  const empty=sel(analyze([sample([...trade(0),...trade(5000),...trade(65000,.51,.5,1)])]))
  assert.equal(empty.status,'unverified')
  assert.equal(empty.profit,null)
  const missing=sel(analyze([sample([...trade(0),...trade(5000)])]))
  assert.equal(missing.profit,null)
})
test('Price changes with overlapping sampling windows get no lead credit',()=>{
  const a=analyze([sample([...snap(),q('a','fr','H',2.2,5000),q('p','poly','H',1.6,10000)])])
  assert.equal(a.leads.length,1)
  assert.equal(a.leads[0].uncertain,1)
  assert.equal(a.leads[0].aFirst,0)
})

test('Volume-only ticks retain exact fills and row references without repeated entry',()=>{
  const first=snap()
  const noise=Array.from({length:4000},(_,i)=>q('p','poly','H',1.45,i+1,{askSize:i+2}))
  const tiny=q('a','fr','H',2.1,5000,{limit:.5})
  const refill=q('a','fr','H',2.1,5001,{limit:2})
  const drop=q('a','fr','H',1.1,6000)
  const renew=q('a','fr','H',2.1,7000)
  const ds=analyze([sample([...first,...noise,tiny,refill,drop,renew])]).decisions
  const ideal=pick(ds,'ideal')
  assert.deepEqual(ideal.map(d=>d.at),[0,7000])
  assert.ok(ideal[1].rowIds.includes(noise.at(-1)!.rowId!))
  assert.ok(!ideal[1].rowIds.includes(first[2].rowId!))
  const fill=pick(ds)[0]
  assert.equal(fill.entryAt,5000)
  assert.equal(fill.status,'unverified')
  assert.ok(fill.rowIds.includes(tiny.rowId!))
  assert.ok(!fill.rowIds.includes(refill.rowId!))
})
test('Board changes include orderbook prices, suspensions and source expiry',()=>{
  const exchange=q('p','poly','H',2,0,{ask:.7,bid:.5,askSize:10})
  const target=feed('a','fr',1.7,2.2)
  const moved={...exchange,at:1,ask:.4,bid:.35,rowId:++index}
  const removed={...moved,at:2,active:false,rowId:++index}
  const back={...moved,at:3,rowId:++index}
  const stale={...moved,at:101,rowId:++index}
  const ds=analyze([sample([...target,exchange,moved,removed,back,stale,...feed('a','fr',1.7,2.2,102)])],
    {preFreshMs:100}).decisions
  const trades=ds.filter(d=>d.strategy==='trading'&&d.variant==='FR'&&d.scenario==='ideal'&&d.outcome==='H')
  assert.deepEqual(trades.map(d=>d.at),[0,1,3,102])
  assert.equal(trades[0].status,'abstain')
  assert.ok(trades[3].rowIds.includes(stale.rowId!))
})
test('Observed and archive histories, pre and live observations stay independent',()=>{
  const live=snap(1e6+10).map(q=>({...q,phase:'live' as const,observed:true}))
  const data=sample([...snap(),...live])
  const ds=pick(analyze([data]).decisions,'ideal')
  assert.equal(ds.length,2)
  assert.deepEqual(ds.map(d=>[d.phase,d.origin]),[['pre','archive'],['live','observed']])
  const exact=analyze([sample([...snap(),q('a','fr','H',2.2,5000,{changed:3000}),q('p','poly','H',1.6,10000,{changed:8000})])])
  assert.equal(exact.leads[0].aFirst,1)
  assert.equal(exact.leads[0].uncertain,0)
})
test('International prices cannot fill a French position and duplicate feeds have one vote',()=>{
  const international=feed('ref','ref',4,1.3,0,{group:'repère'})
  const withDup=[...snap(),...international,...feed('other','ref',4,1.3,0,{group:'repère'})]
  const a=analyze([sample(withDup)])
  assert.ok(a.decisions.every(d=>d.book!=='ref'&&d.book!=='other'))
  assert.ok(!a.decisions.some(d=>d.strategy==='arbitrage'&&d.scope==='fr'))
  const prob=(r:Analysis)=>r.decisions.find(d=>d.book==='a'&&d.variant==='FR+REF+POLY'&&d.outcome==='H')?.probability
  assert.equal(prob(a),prob(analyze([sample([...snap(),...international])])))
})
test('Bootstrap by match, split chronologically, distinct feeds, no minimum return',()=>{
  const rows=Array.from({length:80},(_,i)=>sample([...snap(),...feed('ref','ref',1.5,3),...feed('k','kalshi',1.5,3)],String(i),1e6+i*1e6,i%2?'WIN':'LOSE'))
  const a=analyze(rows,{resamples:100})
  const hold=a.summary.find(x=>x.scenario==='ideal'&&x.strategy==='value'&&x.variant==='FR+POLY'&&x.split==='holdout'&&x.book==='a')
  assert.ok(hold)
  assert.equal(hold.matches,24)
  assert.equal(hold.wins,12)
  assert.equal(hold.winRate,.5)
  assert.ok(hold.low!==null&&hold.low<0&&hold.high!>0&&hold.pAdjusted!==null)
  assert.equal(a.cutoff,57e6)
  assert.ok(a.comparisons.some(x=>x.baseline==='FR+REF'&&x.variant==='FR+REF+POLY+KALSHI'))
  assert.ok(a.breakdown.length>0)
  assert.ok(a.decisions.filter(x=>+x.matchId<56).every(x=>x.split==='explore'))
})
