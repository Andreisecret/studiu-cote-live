import test from 'node:test'
import assert from 'node:assert/strict'
import {simulateNiche} from '../src/niche-replay.ts'
import {auditLatency} from '../src/niche500-validate.ts'
import type {Series,Quote} from '../src/types.ts'

const t=Date.parse('2026-12-10T18:00:00Z')
const sides=['H','D','A'] as const
const winner=()=>({id:'s',winner:'H' as const})
const fixture=(quotes:Quote[]):Series=>({
  match:{id:'local',league:'Championship',sport:'soccer',finished:true,start:t,actualStart:t,
    end:t+45000,home:'Acasă',away:'Deplasare'},
  market:{id:'1x2|reg',comparable:true,outcomes:['H','D','A']},quotes
})
const reference=(ms=0):Quote[]=>sides.map((outcome,i)=>({
  book:'unibet.fr',role:'fr',phase:'live',outcome,active:true,odds:[2,4,4][i],at:t+ms
}))
const exchange=(ms=0,book='kalshi',price=.4,limit=20):Quote[]=>sides.map((outcome,i)=>({
  book,role:book==='kalshi'?'kalshi':'poly',phase:'live',outcome,active:true,
  odds:i===0?1/price:3.3,limit,at:t+ms
}))
const normal=()=>fixture([...reference(),...exchange(),...exchange(5000),...reference(10000),...exchange(10000)])
const pick=(rows:ReturnType<typeof simulateNiche>)=>rows.find(r=>r.phase==='live'&&r.venue==='kalshi')!

test('Audit 1X2 · costuri distincte, plată nominală și o singură verificare pe întârziere',()=>{
  const s=normal()
  s.quotes.push(...exchange(0,'polymarket'),...exchange(1000,'polymarket'))
  s.quotes.reverse()
  const rows=simulateNiche(s,winner)
  assert.equal(auditLatency(s,rows),6)
  const k=pick(rows)
  assert.equal(k.latencies[0].updatedReference,false)
  assert.equal(k.latencies[1].updatedReference,true)
  assert.ok(Math.abs(k.latencies[0].cost!-4.27)<1e-8)
  const poly=rows.find(r=>r.venue==='polymarket'&&r.signal)!
  assert.ok(Math.abs(poly.latencies[0].net!-5.78)<1e-8)
  const lost=simulateNiche(s,()=>({id:'s',winner:'D'}))
  assert.equal(auditLatency(s,lost),6)
  assert.ok(Math.abs(pick(lost).latencies[1].net!+4.27)<1e-8)
  const unresolved=simulateNiche(s,()=>undefined)
  assert.equal(auditLatency(s,unresolved),6)
  assert.equal(pick(unresolved).latencies[0].net,null)
})

test('Audit 1X2 · fără anticipare, după 5 s și după final nu se folosesc date viitoare',()=>{
  const s=fixture([...reference(),...exchange(),...exchange(5001),...exchange(20000)])
  s.match.end=t+20000
  const rows=simulateNiche(s,winner)
  assert.equal(auditLatency(s,rows),1)
  assert.deepEqual(pick(rows).latencies.map(x=>!!x.cost),[false,true,false,false])
  const forged=structuredClone(rows)
  pick(forged).latencies[0]={...pick(rows).latencies[1],delay:5000}
  assert.throws(()=>auditLatency(s,forged),/nejustificată/)
  s.quotes.push(...exchange(10001,'kalshi',.6))
  assert.equal(auditLatency(s,rows),1)
})

test('Audit 1X2 · limite monetare la semnal și la intrare, inclusiv limita exactă',()=>{
  const s=normal()
  const rows=simulateNiche(s,winner)
  const first=s.quotes.find(q=>q.book==='kalshi'&&q.at===t&&q.outcome==='H')!
  first.limit=4.09
  assert.throws(()=>auditLatency(s,rows),/inițială/)
  assert.equal(auditLatency(s,simulateNiche(s,winner)),0)
  first.limit=4.10
  assert.equal(auditLatency(s,rows),3)
  const later=s.quotes.find(q=>q.book==='kalshi'&&q.at===t+5000&&q.outcome==='H')!
  delete later.limit
  assert.throws(()=>auditLatency(s,rows),/nejustificată/)
  assert.equal(auditLatency(s,simulateNiche(s,winner)),2)
})

test('Audit 1X2 · retragere la același moment, cotă veche în cache și reper pierdut',()=>{
  const s=normal()
  const original=simulateNiche(s,winner)
  s.quotes.unshift({...exchange(5000)[2],active:false})
  assert.throws(()=>auditLatency(s,original),/nejustificată/)
  assert.equal(auditLatency(s,simulateNiche(s,winner)),2)
  const cached=normal()
  const q=cached.quotes.find(q=>q.book==='kalshi'&&q.at===t+5000&&q.outcome==='H')!
  q.checkedAt=t
  assert.throws(()=>auditLatency(cached,original),/nejustificată/)
  assert.equal(auditLatency(cached,simulateNiche(cached,winner)),2)
  const stale=normal()
  stale.quotes.push({...reference(19000)[1],active:false})
  assert.equal(auditLatency(stale,simulateNiche(stale,winner)),2)
})

test('Audit 1X2 · contradicții de cost, net, actualizare, semnal și întârzieri omise',()=>{
  const s=normal()
  const rows=simulateNiche(s,winner)
  for(const field of ['cost','net'] as const){
    const altered=structuredClone(rows)
    pick(altered).latencies[1][field]!+=.01
    assert.throws(()=>auditLatency(s,altered),/10000 ms/)
  }
  const changed=structuredClone(rows)
  pick(changed).latencies[1].updatedReference=false
  assert.throws(()=>auditLatency(s,changed),/actualizarea/)
  const broken=structuredClone(rows)
  pick(broken).latencies.shift()
  assert.throws(()=>auditLatency(s,broken),/lipsă/)
  assert.throws(()=>auditLatency(s,[...rows,pick(rows)]),/duplicat/)
  pick(rows).signal=new Date(t+1).toISOString()
  assert.throws(()=>auditLatency(s,rows),/grilei/)
})

test('Audit 1X2 · egal la pre-meci și rezultate absente nu produc câștiguri artificiale',()=>{
  const s=normal()
  for(const q of s.quotes){
    q.at-=40000
    q.phase='pre'
    if(q.outcome==='D')q.outcome='H'
    else if(q.outcome==='H')q.outcome='D'
  }
  const rows=simulateNiche(s,()=>({id:'s',winner:'D'}))
  const row=rows.find(r=>r.signal)!
  assert.equal(row.side,'D')
  assert.equal(auditLatency(s,rows),3)
  assert.ok(row.latencies[0].net!>0)
  const unknown=simulateNiche(s,()=>undefined)
  unknown.find(r=>r.signal)!.latencies[0].net=0
  assert.throws(()=>auditLatency(s,unknown),/profit net/)
})
