import test from 'node:test'
import assert from 'node:assert/strict'
import {hourlyBoard,pick,settle,splitRows,summarize,synchronized} from '../src/long-history.ts'
import type {Board,Row} from '../src/long-history.ts'

const prices=():Board=>new Map([
  ['seller',[2.4,2.1,2.2]],['a',[2,4,4]],['b',[1.9,3.8,3.8]],['c',[2,4,4]],
  ['pinnacle',[10,10,10]],['partial',[99,1,3]]
])
test('Istoric · consensul exclude vânzătorul, cotele incomplete și Pinnacle',()=>{
  const books=prices()
  const e=pick(books)!
  assert.equal(e.book,'seller')
  assert.equal(e.side,0)
  assert.equal(e.others,3)
  assert.equal(e.consensus,.5)
  assert.ok(Math.abs(e.edge-.2)<1e-10)
  assert.deepEqual(pick(new Map([...books].reverse())),e)
  books.delete('seller')
  assert.equal(pick(books),undefined)
  assert.equal(pick(books,true)?.book,'pinnacle')
  books.set('d',[2,4,4])
  assert.equal(pick(books),undefined)
})
test('Istoric · acoperirea egalizează încasările și păstrează la rezultat pariurile neacoperite',()=>{
  const e=pick(prices())!
  const close:Board=new Map([['a',[0,4,0]],['b',[0,0,6]],['pinnacle',[5,8,12]]])
  for(const winner of [0,1,2]){
    const t=settle(e,close,winner)
    assert.ok(t.covered)
    assert.equal(t.stake,2)
    assert.equal(t.paid,2.4)
    assert.equal(t.held,winner===0?2.4:0)
  }
  close.delete('a')
  const t=settle(e,close,1)
  assert.equal(t.covered,false)
  assert.equal(t.stake,1)
  assert.equal(t.paid,0)
  assert.equal(settle(e,close,0).paid,2.4)
})
test('Istoric · momentul comun folosește doar actualizări deja apărute și se oprește înainte de meci',()=>{
  const updates=['pinnacle','bet365','singbet','sbobet'].map((book,i)=>({book,time:i+1,prices:[2,3,4]}))
  updates.push({book:'pinnacle',time:3,prices:[2.2,3,4]},{book:'singbet',time:4,prices:[2,3,3.1]},
    {book:'singbet',time:5,prices:[1.7,3,4.2]},{book:'singbet',time:6,prices:[1.1,3,15]})
  const {first,open,close}=synchronized(updates,6)
  assert.equal(first,4)
  assert.equal(open.get('pinnacle')?.[0],2.2)
  assert.equal(open.get('singbet')?.[2],3.1)
  assert.equal(close.get('singbet')?.[2],4.2)
  assert.equal(synchronized(updates,4).open.size,0)
})
test('Istoric · seriile orare separă casele, rezultatele și orizonturile',()=>{
  const fields=Array(6917).fill('nan')
  fields[5]='2'
  fields[5+72]='3'
  fields[5+144]='4'
  fields[6916]='6'
  assert.deepEqual(hourlyBoard(fields,0).get('b01'),[2,3,4])
  assert.equal(hourlyBoard(fields,48).size,0)
  assert.equal(hourlyBoard(fields,71).get('b32')?.[2],6)
})
test('Istoric · împărțirea cronologică include meciurile fără semnal și nu separă orele identice',()=>{
  const input:Row[]=Array.from({length:10},(_,i)=>({id:String(i),start:i===6?7:i,both:false}))
  const [a,b]=splitRows(input.reverse())
  assert.equal(a.length,6)
  assert.equal(b.length,4)
  assert.ok(a.at(-1)!.start<b[0].start)
  const empty=summarize(b,'holdout',50)
  assert.equal(empty.entries,0)
  assert.equal(empty.results[0].roi,null)
  assert.equal(empty.results[0].ci,null)
})
test('Istoric · cost pe fiecare miză, ROI raportat la toate mizele și intervale reproductibile',()=>{
  const t=settle(pick(prices())!,new Map([['x',[0,4,6]]]),2)
  const rows:Row[]=Array.from({length:5},(_,i)=>({id:String(i),start:i,both:true,trade:t}))
  const s=summarize(rows,'holdout',100)
  assert.deepEqual(s,summarize(rows,'holdout',100))
  assert.equal(s.entries,5)
  assert.equal(s.results[0].exposure,10)
  assert.equal(s.results[0].costs,.2)
  assert.equal(s.results[0].pnl,1.8)
  assert.deepEqual(s.results[0].ci,[.18,.18])
  assert.deepEqual(s.results.map(r=>r.roi),[.18,-1.02,.2,-1,.16,-1.04])
})
