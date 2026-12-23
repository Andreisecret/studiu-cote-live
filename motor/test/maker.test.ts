import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {askFor,buy,makerFee,post,sell,timeline,type Point} from '../src/maker.ts'
import type {Signal} from '../src/maker-semnale.ts'
import type {Quote} from '../src/types.ts'
const signal={reason:'ok',price:.51,initial:.51,ref:.72,venue:'polymarket',limit:80,
  limit0:80,pp:10,placed:500,fresh:true} as Signal
const ord=post(signal,'base')!
const point=(t:number,p:number,capacity=30,depth=25,sum=1.02):Point=>({t,p,capacity,depth,sum,active:true})
const rule={tp:10,sl:20,sec:10}
test('An order is passive and stays in the requested price band after rounding',()=>{
  assert.equal(ord.p,.5)
  assert.equal(post({...signal,price:.4},'base'),undefined)
  assert.equal(post({...signal,price:.41},'base')?.p,.4)
  assert.equal(post({...signal,fresh:false},'base'),undefined)
  assert.equal(post({...signal,fresh:false},'carry')?.p,.5)
})
test('No purchase at submission, on a touch, after expiration, or without coverage',()=>{
  const ticks=[point(500,.1),point(510,.50),point(600,.49,9),point(30501,.47)]
  assert.equal(buy(ord,ticks).i,-1)
  assert.equal(buy({...ord,mode:'touch'},ticks).i,1)
  assert.equal(buy(ord,[...ticks.slice(0,3),point(30500,.49)]).i,3)
})
test('Insufficient volume and simultaneous suspensions invalidate the tick',()=>{
  const q=(outcome:string,active=true):Quote=>({at:700,book:'polymarket',role:'poly',odds:outcome==='H'?2:4,
    phase:'live',outcome,active,limit:10})
  const ticks=timeline([q('H',false),q('A'),q('D'),q('H')],'H')
  assert.equal(buy(ord,ticks).status,'suspended')
  assert.equal(buy({...ord,mode:'quarter',fraction:.25},[point(700,.48)]).i,-1)
})
test('Limit profit is capped at the sell price and needs a corroborating 1X2 book',()=>{
  const t=[point(600,.49),point(700,.56,40,40,1.05),point(800,.80)]
  const r=sell(ord,t,0,rule,false,80000)
  assert.equal(r.ask,.55);assert.equal(r.reason,'tp');assert.equal(r.net,.5);assert.equal(r.held,.2)
})
test('Maker charge applies to both legs if enabled and rounds the target upward',()=>{
  assert.equal(makerFee('kalshi',.5,true),.05)
  assert.equal(makerFee('polymarket',.5,true),0)
  assert.equal(askFor(5.05,10,'kalshi',true),57)
  const r=sell({...ord,venue:'kalshi',mode:'feeK'},[point(600,.49),point(800,.7)],0,rule,false,9000)
  assert(r.net>=.1*r.cost)
})
test('A stop is irreversible, delayed and may have negative slippage',()=>{
  const r=sell(ord,[point(600,.49),point(700,.35),point(1100,.75),point(1200,.2)],0,rule,true,3000)
  assert.equal(r.reason,'sl');assert(r.net< -3);assert.equal(r.held,.6)
})
test('A late exit cannot take profit from a jump after the deadline',()=>{
  const r=sell(ord,[point(600,.49),point(10600,.6),point(11099,.65),point(11100,.46)],0,rule,true,90000)
  assert.equal(r.reason,'time');assert(r.late);assert(r.net<0);assert.equal(r.held,10.5)
})
test('Unclosed positions settle at the final result, even if a stop was triggered',()=>{
  const t=[point(600,.49),point(700,.35),point(1200,.65,40,0),point(9000,.8)]
  assert.equal(sell(ord,t,0,rule,false,9000).net,-5)
  assert.equal(sell(ord,t,0,rule,true,9000).net,5)
})
