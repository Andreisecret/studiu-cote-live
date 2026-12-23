import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import type {Quote} from '../src/types.ts'
import {exits} from '../src/iesire-500ms.ts'
const ticket={id:'m',venue:'polymarket' as const,side:'H',at:1000,cost:2}
function quote(at:number,p:number,outcome='H',active=true,limit=20):Quote{
  return {at,book:ticket.venue,role:'poly',phase:'live',outcome,active,limit,odds:1/p}
}
test('Only after entry and not after a suspension at the same timestamp',()=>{
  const q=[quote(1000,.99),quote(1100,.9),quote(1100,.9,'H',false),quote(1200,.26)]
  const h=exits(ticket,q,.10)
  assert.equal(h.last?.ms,200)
  assert.equal(h.sellNow,undefined)
  assert.equal(h.limit?.received,2.2)
  assert(h.last!.received>h.limit!.received)
})
test('Sell fee and slippage change which threshold triggers',()=>{
  const q=[quote(1100,.232)]
  const h=exits(ticket,q,.05)
  assert.equal(h.last?.ms,100)
  assert.equal(h.spread1,undefined)
  assert.equal(exits(ticket,q,.10).last,undefined)
  assert.equal(exits(ticket,[quote(1100,.22)],.05).last,undefined)
})
test('A pending sale resets when the price falls back',()=>{
  const h=exits(ticket,[quote(1100,.27),quote(1400,.19),quote(1600,.3),quote(2100,.4)],.10)
  assert.equal(h.persistent?.ms,1100)
})
test('The hedge requires fresh, funded quotes and counts additional capital separately',()=>{
  const q=[quote(1110,.4,'A'),quote(1200,.32,'D',true,1),quote(1300,.32,'D')]
  const h=exits(ticket,q,.10)
  assert.equal(h.last,undefined)
  assert.equal(h.hedge?.ms,300)
  assert(h.hedge!.extra>7.2)
  assert.equal(h.hedgeAll,undefined)
  assert.equal(exits(ticket,[q[0],quote(1700,.32,'D')],.10).hedge,undefined)
})
test('Large indicative price spikes do not pass the full-market screen',()=>{
  const h=exits(ticket,[quote(1100,.4,'A'),quote(1200,.32,'D'),quote(1250,.95),quote(1350,.29)],.10)
  assert.equal(h.last?.ms,250)
  assert.equal(h.tight?.ms,350)
})
