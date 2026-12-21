import test from 'node:test'
import assert from 'node:assert/strict'
import {replayBoards,simulateNiche,summary} from '../src/niche-replay.ts'
import type {Quote,Series} from '../src/types.ts'
import {nichePlan,Queue} from '../src/niche.ts'
import {observations,baskets,Monitor} from '../src/outlier-engine.ts'
import {feePerContract} from '../src/outlier.ts'

const t=Date.parse('2026-12-10T12:00Z')
const event=():Series=>({
  match:{id:'mock',league:'Championship',sport:'soccer',start:t,actualStart:t,end:t+90000,finished:true,home:'Home',away:'Away'},
  market:{id:'1x2|reg',comparable:true,outcomes:['H','D','A']},quotes:[]
})
function update(ms:number,u=true,exchange=true):Quote[]{
  const rows:Quote[]=[]
  for(const [i,outcome] of ['H','D','A'].entries()){
    const common={outcome,active:true,phase:'live' as const,at:t+ms}
    if(u)rows.push({...common,book:'unibet.fr',role:'fr',odds:[2,4,4][i]})
    if(exchange)rows.push({...common,book:'kalshi',role:'kalshi',odds:[2.5,3.3,3.3][i],limit:20})
  }
  return rows
}
const win=()=>({id:'score1',winner:'H' as const})

test('replay 1X2 pe grilă ordonată și revalidare după 40 s, decontare separată',()=>{
  const s=event()
  s.quotes=[...update(40000),...update(0)]
  const rows=simulateNiche(s,win)
  const ticket=rows.find(r=>r.entry)!
  assert.equal(ticket.venue,'kalshi')
  assert.equal(ticket.entry,new Date(t+40000).toISOString())
  assert.ok(Math.abs(ticket.net!-5.73)<1e-8)
  const lose=simulateNiche(s,()=>({id:'score2',winner:'D'})).find(r=>r.entry)!
  assert.equal(lose.entry,ticket.entry)
  assert.equal(lose.initial,ticket.initial)
  assert.equal(lose.net!-ticket.net!,-10)
  const unknown=summary(simulateNiche(s,()=>undefined))
  assert.equal(unknown.unknown,1)
  assert.equal(unknown.net,null)
  assert.equal(unknown.roi,null)
})
test('prețurile viitoare și nesigure sunt ignorate, lipsa unui rezultat suspendă seria',()=>{
  const s=event()
  s.quotes=[...update(1),...update(0).map(q=>({...q,phase:'unknown' as const}))]
  assert.equal([...replayBoards(s,'live')][0].games[0].refs.length,0)
  s.quotes=[...update(0),{...update(0)[2],active:false}]
  assert.equal([...replayBoards(s,'live')][0].games[0].refs.length,0)
  s.quotes=update(0).filter(q=>!(q.book==='kalshi'&&q.outcome==='A'))
  assert.equal([...replayBoards(s,'live')][0].games[0].indications.length,0)
  assert.throws(()=>[...replayBoards(s,'live',40000,0,[t+10,t])])
})
test('o actualizare la 10 s nu apare înaintea ei, nu ține loc de confirmare Unibet',()=>{
  const s=event()
  s.quotes=[...update(0),...update(10000,false),...update(40000,false)]
  const row=simulateNiche(s,win).find(r=>r.signal)!
  assert.ok(row)
  assert.equal(row.entry,null)
  assert.equal(row.latencies[0].cost,null)
  assert.equal(row.latencies[1].reason,'Eligibil')
  assert.equal(row.latencies[1].updatedReference,false)
  assert.ok(row.latencies[3].cost)
  assert.equal(summary([row]).net,null)
})
test('replay refuză faza după finalul efectiv și selecțiile fără confirmarea startului',()=>{
  const s=event()
  s.match.end=t+40000
  s.quotes=[...update(0),...update(40000)]
  const rows=simulateNiche(s,win)
  assert.equal(rows.filter(r=>r.entry).length,0)
  assert.equal(rows.find(r=>r.signal)?.latencies.at(-1)?.cost,null)
  delete s.match.actualStart
  assert.throws(()=>[...replayBoards(s,'live')])
})
test('prioritate doar ligilor active și a doua citire după reîmprospătare',()=>{
  const s=event()
  s.quotes=update(0)
  const c=[...replayBoards(s,'live')][0]
  assert.deepEqual(nichePlan(new Set(['soccer_epl',c.scope])),[c.scope])
  const q=new Queue([c.scope,'other'])
  assert.equal(q.next(t,2)?.scope,c.scope)
  q.revisit(c,observations(c.games[0],t),40)
  assert.deepEqual(q.next(t+1000,1),{scope:c.scope,due:t+40000,priority:3,repeat:true})
  assert.equal(q.next(t+50000,1)?.scope,'other')
  assert.equal(q.next(t+50001,1),undefined)
})
function comboEvent(){
  const s=event()
  s.quotes=[...update(0),...update(40000)]
  for(const q of s.quotes)if(q.book==='kalshi')q.odds=q.outcome==='H'?1.5:5
  return s
}
test('în pereche se cumpără 2 × 10 contracte, cu două comisioane și o singură plată',()=>{
  const s=comboEvent()
  const pays=simulateNiche(s,()=>({id:'s',winner:'A'}),40000,0,true)
  const ticket=pays.find(r=>r.entry)!
  const paid=20*(.2+.01+feePerContract('kalshi',.2))
  assert.equal(ticket.side,'H')
  assert.ok(Math.abs(ticket.cost!-paid)<1e-8)
  assert.ok(Math.abs(ticket.net!-(10-paid))<1e-8)
  const lost=simulateNiche(s,win,40000,0,true)
  assert.equal(lost.find(r=>r.entry)!.net!,-ticket.cost!)
  assert.equal(summary(pays).enteredGames,1)
  assert.equal(summary(pays).exBest,null)
})
test('un preț scump nu justifică o pereche lipsă, fără limită sau cu altă bursă',()=>{
  const s=comboEvent()
  const c=[...replayBoards(s,'live')][0]
  const rows=observations(c.games[0],t)
  assert.equal(baskets(rows.slice(0,2)).length,0)
  assert.equal(baskets([rows[0],rows[1],{...rows[2],venue:'polymarket'}]).length,0)
  for(const q of s.quotes)if(q.book==='kalshi'&&q.outcome==='D')q.limit=0
  assert.equal(simulateNiche(s,win,40000,0,true).filter(r=>r.entry).length,0)
})
test('perechea nu se confirmă dacă una dintre cotații este dinaintea semnalului',()=>{
  const s=comboEvent(),c=[...replayBoards(s,'live')],m=new Monitor(true)
  m.update(c[0])
  const first=c[1].games[0].indications.find(r=>r.side==='D')!
  first.updated=t
  m.update(c[1])
  assert.equal([...m.tickets.values()][0].status,'cancelled')
})
