import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {paths,close} from '../src/stop-500ms.ts'
import type {Quote} from '../src/types.ts'
const base={cost:2,endMs:20000,win:false}
const rule={tp:10,sl:15,seconds:5}
const tick=(ms:number,received:number,price?:number)=>({ms,received,price})
test('Pozițiile nu se închid la semnal sau la final pe prețuri indisponibile',()=>{
  const r=close(base,[tick(0,3),tick(20000,4)],rule)
  assert.equal(r.settled,true)
  assert.equal(r.net,-2)
  assert.equal(r.late,true)
})
test('Prima trecere decide ieșirea, stopul nu plafonează pierderea',()=>{
  const r=close(base,[tick(100,1.2),tick(200,2.4)],rule)
  assert.equal(r.trigger,'sl')
  assert.equal(r.net,-.8)
  assert.equal(r.ms,100)
})
test('Se folosește prima publicare după expirare, cu întârzierea păstrată',()=>{
  const r=close(base,[tick(4000,2.08),tick(5500,2.7),tick(5600,3)],rule)
  assert.equal(r.ms,5500);assert.equal(r.trigger,'time');assert(r.late)
  assert.equal(r.triggerMs,5000)
  assert(!close(base,[tick(5000,2)],rule).late)
})
test('Un ordin întârziat poate închide în pierdere după declanșarea țintei',()=>{
  const r=close(base,[tick(100,2.2),tick(599,3),tick(600,1.6)],rule,500)
  assert.equal(r.trigger,'tp');assert.equal(r.ms,600);assert(r.net<0)
  const missing=close({...base,win:true},[tick(100,2.3)],rule,500)
  assert(missing.settled);assert.equal(missing.net,8)
})
test('Stop pe preț și stop net, cu costuri la ieșire în ambele variante',()=>{
  const a=[tick(100,1.68,.19),tick(200,1.5,.17)]
  assert.equal(close(base,a,rule).ms,100)
  assert.equal(close(base,a,rule,0,false,.2).ms,200)
})
test('Plafonarea nu schimbă momentul ieșirii',()=>{
  const a=[tick(4500,4)]
  const r=close(base,a,rule,0,true)
  assert.equal(r.ms,4500);assert(Math.abs(r.net-.2)<1e-10)
  assert.equal(close(base,a,rule).net,2)
})
const q=(at:number,outcome:string,price:number,limit=30,active=true):Quote=>({
  at,outcome,book:'kalshi',role:'kalshi',phase:'live',active,odds:1/price,limit
})
test('Cartea se construiește cronologic, iar suspendarea are prioritate la egalitate',()=>{
  const x=[q(0,'H',.3),q(1,'A',.4),q(1,'D',.3),q(2,'H',.3,1),q(3,'H',.3,5),
    q(4,'H',.3,20,false),q(4,'H',.3),q(5,'H',.8),q(6,'H',.3),q(6000,'H',.3)]
  const p=paths(x,0,'kalshi','H')
  assert.deepEqual(p.raw.map(t=>t.ms),[2,3,5,6,6000])
  assert.deepEqual(p.tight.map(t=>t.ms),[3,6])
  assert.deepEqual(p.quarter.map(t=>t.ms),[6])
  assert(Math.abs(p.feesOnly[0].received-p.tight[0].received-.1)<1e-10)
})
test('Fără stop și fără termen, fiecare poziție neînchisă se decontează',()=>{
  const r=close(base,[tick(200,1),tick(10000,1.4)],{tp:10,sl:0,seconds:0})
  assert.equal(r.trigger,'none');assert.equal(r.net,-2);assert(r.settled)
})
