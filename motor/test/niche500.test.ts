import test from 'node:test'
import assert from 'node:assert/strict'
import {order500,parse500,qualifies} from '../src/niche500.ts'
import {aggregate,capacity,sustained,interval,fee,type Trade} from '../src/niche500-study.ts'
import type {Quote} from '../src/types.ts'
import type {Candidate} from '../src/sampling.ts'
const start=Date.parse('2026-11-18T18:00Z')
function item(k:number):Candidate {
  const fixtureId='id1000001899990'+k
  return {fixtureId,sportId:10,match:{id:'papi:'+fixtureId,league:'Championship',sport:'soccer',finished:true,
    start:start+k*1000,actualStart:start+k*1000+1000,end:start+7000000,home:'ABC',away:'DEF'},
    marketId:'101',outcomeIds:['101','102','103'],market:'1x2|reg',definition:{marketId:101,marketLength:3,marketName:'Full Time Result',
      marketType:'1x2',handicap:0,period:'fulltime',playerProp:false,sportId:10,
      outcomes:['1','X','2'].map((outcomeName,i)=>({outcomeName,outcomeId:101+i}))}}
}
test('noua selecție separă lotul inițial și omonimele și ignoră duplicatele',()=>{
  const a=item(1),b=item(2),c=item(3),d=item(4),e=item(5)
  d.match.league='Super League'
  e.match.actualStart=undefined
  assert.ok(qualifies(a))
  assert.ok(!qualifies(d)&&!qualifies(e))
  assert.deepEqual(order500([b,c,b,a,d,e],new Set([a.fixtureId])).map(x=>x.fixtureId),[c.fixtureId,b.fixtureId])
})
test('istoricul comun citește doar Unibet FR și bursa cerută, inclusiv retragerile',()=>{
  const c=item(1)
  const price={createdAt:new Date(start+5000).toISOString(),active:true,price:3.1,limit:10}
  const book={markets:{101:{outcomes:{101:{players:{0:[price]}},102:{players:{0:[{...price,active:false}]}}}}}}
  const payload={fixtureId:c.fixtureId,bookmakers:{'unibet.fr':book,kalshi:book,polymarket:book,other:book}}
  const got=parse500(c,payload,['unibet.fr','kalshi'])
  assert.equal(got.length,4)
  assert.ok(got.every(q=>q.phase==='live'&&(q.book==='unibet.fr'||q.book==='kalshi')))
  assert.equal(got.filter(q=>!q.active).length,2)
  assert.deepEqual(parse500(c,payload,['polymarket'],'102').map(q=>q.outcome),['D'])
  assert.throws(()=>parse500(item(2),payload,['kalshi']))
})
const q=(at:number,limit:number,odds=2):Quote=>({at,book:'kalshi',role:'kalshi',limit,odds,active:true,phase:'live',outcome:'D'})
test('limita indică o sumă monetară și acoperă inclusiv rezerva la preț',()=>{
  assert.equal(capacity(.5,5.1),10)
  assert.equal(capacity(.5,5.09),9)
  assert.equal(capacity(.01,undefined),0)
  assert.equal(capacity(.5,Infinity),0)
  assert.equal(fee('kalshi',10,.5),.18)
  assert.equal(fee('polymarket',10,.5),.125)
})
test('persistență două secunde fără a citi o limită sau o retragere viitoare',()=>{
  const a=q(0,5.1)
  assert.ok(sustained([a,q(2100,1)],2000,.5))
  assert.ok(!sustained([a,q(1800,1),q(1900,10)],2000,.5))
  assert.ok(!sustained([a,q(1800,100,1.9),q(1850,10)],2000,.5))
  assert.ok(!sustained([a,{...q(900,10),active:false},q(1900,10)],2000,.5))
  assert.ok(!sustained([q(1,10)],2000,.5))
})
const trade=(options:Partial<Trade>={}):Trade=>({
  id:'abc',seconds:5,venue:'kalshi',price0:.5,price:.5,limit0:10,limit:100,maxContracts:19,
  updated:true,stable:true,ref:.62,referenceAge:8,side:'H',winner:'H',entered:true,net:4.72,turnover:5.28,...options
} as Trade)
test('limita este obligatorie la început și la final. Filtrele de lichiditate rămân independente',()=>{
  const a=trade(),b=trade({id:'b',limit0:100,limit:19,stable:false}),c=trade({id:'c',limit0:100,updated:false})
  const base=[a,b,c,trade({id:'x',seconds:10})]
  assert.equal(aggregate(base,5).entries,3)
  assert.equal(aggregate(base,5,'size50').entries,1)
  assert.equal(aggregate(base,5,'size100').entries,1)
  assert.equal(aggregate(base,5,'quarter').entries,1)
  assert.equal(aggregate(base,5,'fresh').entries,2)
  assert.equal(aggregate(base,5,'stable').entries,2)
  assert.equal(aggregate(base,5,'strict').entries,0)
  assert.equal(aggregate(base,5,'strict').net,null)
  assert.equal(aggregate(base,5,'strict').roi,null)
  assert.ok(Math.abs(aggregate([a],5,'slip3').net!-4.52)<1e-8)
})
test('cele două burse rămân în același grup pentru sensibilitate și intervale',()=>{
  const base=[trade(),trade({venue:'polymarket',turnover:5.225,net:4.775}),trade({id:'2'}),trade({id:'3',winner:'D',net:-5.28})]
  const x=aggregate(base,5,'base',true)
  assert.equal(x.games,3)
  assert.equal(x.meanRef,.62)
  assert.equal(x.winRate,.75)
  assert.equal(x.entries,4)
  assert.ok(Math.abs(x.noTwo!+5.28)<1e-8)
  assert.equal(aggregate(base,5,'first').entries,3)
  assert.deepEqual(x.interval,aggregate(base,5,'base',true).interval)
  assert.equal(interval([{net:10,turnover:20}]),null)
})