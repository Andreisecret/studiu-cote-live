import test from 'node:test'
import assert from 'node:assert/strict'
import type {Quote,Series} from '../src/types.ts'
import {replayOutlier,summarizeHistory} from '../src/outlier-history.ts'

const t=1_000_000
function quote(book:string,outcome:string,ms:number,price:number,extra:Partial<Quote>={}):Quote{
  return {book,role:book==='polymarket'?'poly':book==='kalshi'?'kalshi':'fr',
    outcome,odds:1/price,active:true,at:t+ms,phase:'live',observed:false,...extra}
}
const books=['unibet.fr','bwin.fr']
const refs=(ms=0,p=.6)=>books.flatMap(b=>[quote(b,'H',ms,p),quote(b,'A',ms,1-p)])
const offer=(ms:number,p=.4,extra:Partial<Quote>={})=>quote('polymarket','H',ms,p,extra)
function series(quotes:Quote[]):Series{
  return {match:{id:'s',sport:'basketball',league:'test',start:t,actualStart:t,end:t+900000,
    home:'X',away:'Y',finished:true},market:{id:'h2h|incl_ot',comparable:true,
    outcomes:['H','A'],results:{H:'WIN',A:'LOSE'}},quotes}
}
const run=(q:Quote[])=>replayOutlier(series(q),'extins').find(r=>r.phase==='live'&&r.venue==='polymarket')!
const close=(a:number|null,b:number)=>assert.ok(a!=null&&Math.abs(a-b)<1e-8)

test('Abatere · preț indicativ, costurile la prețul reverificat, burse și faze separate',()=>{
  const s=series([...refs(),offer(0,.35),offer(5000),offer(6000,.1),
    quote('kalshi','H',0,.4),quote('kalshi','H',5000,.4)])
  const rows=replayOutlier(s,'extins')
  assert.equal(rows.length,4)
  assert.ok(rows.every(r=>['polymarket','kalshi'].includes(r.venue)))
  const [a,b]=rows.filter(r=>r.phase==='live')
  assert.equal(a.signal,t)
  assert.equal(a.entry,t+5000)
  assert.equal(a.source,'1/odds')
  assert.equal(a.ask,null)
  assert.equal(a.askSize,null)
  assert.equal(a.hypothetical,true)
  close(a.net,5.78)
  close(a.fees,.12)
  close(b.fees,.17)
  close(b.net,5.73)
  assert.equal(rows.filter(r=>r.phase==='pre').every(r=>r.signal==null),true)
})

test('Abatere · primul semnal e definitiv inclusiv la retragere și corecții simultane',()=>{
  const before=[...refs(),offer(0),offer(2000,.4,{active:false}),offer(2000),offer(5000)]
  assert.equal(run(before).status,'withdrawn')
  assert.deepEqual(run(before),run([...before,offer(20000),offer(25000)]))
  assert.equal(run([...refs(),offer(0),offer(3000,.6),offer(5000)]).status,'disappeared')
  assert.equal(run([...refs(),offer(0),...refs(2000,.4),...refs(3000,.6),offer(5000)]).status,'disappeared')
  assert.equal(run([...refs(),offer(0),offer(5000,.6),offer(6000)]).status,'disappeared')
})

test('Abatere · fereastra live și timpul real al verificării, fără revalidare prin cache',()=>{
  const now=[...refs(),offer(0)]
  assert.equal(run([...now,offer(4999)]).status,'unconfirmed')
  assert.equal(run([...now,offer(5000,.4,{checkedAt:t+100})]).entry,null)
  assert.equal(run([...now,offer(15000)]).entry,t+15000)
  assert.equal(run([...now,offer(15001)]).entry,null)
  assert.equal(run([...now,offer(5000,.4,{checkedAt:t+100}),offer(9000)]).entry,t+9000)
})

test('Abatere · pre-meci și live nu se suprapun',()=>{
  function pre(ms:number){
    const s=series([...refs(),offer(0),offer(ms)].map(q=>({...q,phase:'pre'})))
    s.match.actualStart=t+90000
    s.match.start=t+80000
    return replayOutlier(s,'studiu')[0]
  }
  assert.equal(pre(65000).entry,t+65000)
  assert.equal(pre(65001).status,'unconfirmed')
  const s=series([...refs(),offer(0),offer(5000)])
  s.match.end=t+5000
  assert.ok(replayOutlier(s,'studiu').every(r=>r.entry==null))
})

test('Abatere · fiecare pereche folosește timpul cel mai vechi și grupuri distincte',()=>{
  const old=refs().map((q,i)=>i===1?{...q,checkedAt:t-90001}:q)
  assert.equal(run([...old,offer(0),offer(5000)]).signal,null)
  const expiring=refs().map((q,i)=>i===0?{...q,checkedAt:t-89000}:q)
  assert.equal(run([...expiring,offer(0),offer(5000)]).status,'disappeared')
  assert.equal(run([...refs().map(q=>({...q,group:'single'})),offer(0)]).signal,null)
  assert.equal(run([...refs(),offer(0,.4,{checkedAt:t-90001})]).signal,null)
  assert.equal(run([quote('kalshi','H',0,.6),quote('kalshi','A',0,.4),...refs().slice(0,2),offer(0)]).signal,null)
})

test('Abatere · ask explicit are prioritate, limitele și volumele au unități distincte',()=>{
  const now=[...refs(),offer(0)]
  const hit=run([...now,offer(5000,.65,{ask:.4,bid:.38,askSize:10,bidSize:3,limit:4.1})])
  assert.equal(hit.source,'ask')
  assert.equal(hit.askSize,10)
  assert.equal(hit.bidSize,3)
  close(hit.net,5.78)
  assert.equal(run([...now,offer(5000,.4,{limit:4.09})]).status,'insufficient')
  assert.equal(run([...now,offer(5000,.4,{askSize:9})]).status,'insufficient')
  assert.equal(run([...now,offer(5000,.4,{ask:.4,bid:.48})]).entry,null)
})

test('Abatere · selecția nu depinde de rezultat, decontările incerte păstrează limitele',()=>{
  const s=series([...refs(),offer(0),offer(5000)])
  const a=replayOutlier(s,'extins')
  delete s.market.results
  const b=replayOutlier(s,'extins')
  assert.equal(a[2].entry,t+5000)
  assert.equal(a[2].entry,b[2].entry)
  assert.equal(b[2].net,null)
  const r=summarizeHistory(b).find(r=>r.entries===1)!
  assert.equal(r.unknown,1)
  assert.equal(r.net,null)
  assert.equal(r.roi,null)
  close(r.netMin,-4.22)
  close(r.netMax,5.78)
  assert.throws(()=>summarizeHistory([...a,...b]),/repetat/)
})

test('Unibet.fr · simulează exclusiv cota franceză, fără ajutor din consens ori alte teritorii',()=>{
  const fr=refs().filter(q=>q.book==='unibet.fr')
  const only=series([...fr,offer(0),offer(5000)])
  assert.equal(replayOutlier(only,'extins')[2].signal,null)
  const r=replayOutlier(only,'extins','unibet.fr')[2]
  assert.equal(r.entry,t+5000)
  assert.equal(r.signalBooks,'unibet.fr')
  assert.equal(r.entryBooks,'unibet.fr')
  const foreign=fr.map(q=>({...q,book:'unibet.com',role:'ref' as const}))
  const changed=series([...only.quotes,...foreign,...refs(2000,.25).filter(q=>q.book==='bwin.fr')])
  assert.deepEqual(replayOutlier(changed,'extins','unibet.fr')[2],r)
  const missing=series([...foreign,...refs().filter(q=>q.book==='bwin.fr'),offer(0),offer(5000)])
  assert.ok(replayOutlier(missing,'extins','unibet.fr').every(x=>x.signal==null))
  assert.throws(()=>replayOutlier(missing,'extins','unibet.com'),/unibet.fr/)
})

test('Unibet.fr · retragerea reperului interzice înlocuirea sa, iar lotul pilot rămâne separat',()=>{
  const q=[...refs(),offer(0),offer(5000),quote('unibet.fr','H',2500,.6,{active:false})]
  const a=replayOutlier(series(q),'pilot','unibet.fr')
  assert.equal(a[2].status,'disappeared')
  const b=replayOutlier(series(q),'studiu','unibet.fr')
  const s=summarizeHistory([...a,...b])
  assert.equal(s.length,8)
  assert.ok(s.every(r=>r.book==='unibet.fr'))
  assert.deepEqual(s.filter(r=>r.signals).map(r=>r.lot),['pilot','studiu'])
})
