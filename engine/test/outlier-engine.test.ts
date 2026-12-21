import {test} from 'node:test'
import assert from 'node:assert/strict'
import {detect} from '../src/outlier.ts'
import {Monitor,observations,resultFrom} from '../src/outlier-engine.ts'
import type {Score} from '../src/outlier-engine.ts'
import type {Board,Capture} from '../src/outlier-feed.ts'
import type {OutlierInput} from '../src/outlier-types.ts'
import type {Match} from '../src/types.ts'

// Date și prețuri sintetice. Fiecare citire are obiecte noi și un ceas explicit.
const t=Date.parse('2026-03-15T12:00:00Z')
const nba:Match={id:'theodds:mock',league:'basketball_nba',sport:'basketball',
  home:'Home',away:'Away',start:t-600_000}
const pre={...nba,start:t+600_000}
const soccer={...nba,sport:'soccer',league:'soccer_france_ligue_one'}
function board(at=t,match:Match=nba):Board{
  const threeWay=match.sport==='soccer'
  return {match:{...match},threeWay,phase:match.start<=at?'live':'pre',offers:[],
    refs:[{book:'unibet.fr',at,...(threeWay?{H:2,D:3,A:4}:{H:1.9,A:1.9})}],
    indications:[{venue:'polymarket',side:threeWay?'D':'H',updated:at,price:threeWay?.23:.40,limit:10}]}
}
function book(at=t):Board{
  const g=board(at)
  g.offers=[{matchId:g.match.id,venue:'polymarket',contract:'mock-H',side:'H',at,sourceTime:at,
    ask:.42,bid:.38,askSize:10,bidSize:15,feeRate:.05,verifiedTerms:true}]
  return g
}
function capture(at:number,games:Board[],scope=nba.league):Capture{
  return {at,scope,games,notes:[],available:0,duration:0,config:'unibet-1'}
}
function signal(g=board()){
  const m=new Monitor()
  m.update(capture(t,[g],g.match.league))
  assert.equal(m.tickets.size,1)
  const [ticket]=m.tickets.values()
  assert.equal(ticket.status,'pending')
  return {m,ticket}
}
function score(match:Match=nba):Score{
  return {id:'mock',sport_key:match.league,home_team:match.home,away_team:match.away,completed:true,
    commence_time:new Date(match.start).toISOString(),
    scores:[{name:match.away,score:'1'},{name:match.home,score:'2'}]}
}
const close=(actual:number|undefined,expected:number)=>{
  assert.ok(actual!==undefined&&Math.abs(actual-expected)<1e-10,String(actual)+' ≠ '+expected)
}

test('Unibet.fr este singura referință, fără media cu alte case sau filiale',()=>{
  const g=board()
  const fr=g.refs[0]
  const others=['unibet','unibet_uk','unibet.de','bwin.fr','pinnacle','kalshi'].map(book=>({...fr,book,H:4,A:1.25}))
  assert.deepEqual(observations({...g,refs:others},t),[])
  assert.deepEqual(observations({...g,refs:[fr,{...fr}]},t),[])
  const [row]=observations({...g,refs:[...others,fr]},t)
  assert.equal(row.decimal,1.9)
  close(row.prob,.5)
  close(row.edge,.1)
  close(row.net,.1-.05*.4*.6-.01)
  assert.ok(row.candidate)
})

test('normalizarea, pragul de 5 pp și minimul net după costuri sunt porți distincte',()=>{
  const x:OutlierInput={phase:'live',venue:'polymarket',side:'H',at:t,ask:.45,reference:board().refs}
  assert.equal(detect(x),undefined)
  assert.equal(detect(x,'unibet')?.outlier,true)
  for(const book of ['unibet','unibet.de','unibet_uk','unibet_us','bwin.fr']){
    assert.equal(detect({...x,reference:[{...x.reference[0],book}]},'unibet'),undefined)
  }
  assert.equal(detect({...x,reference:[{...x.reference[0],book:'unibet_fr'}]},'unibet')?.outlier,true)
  assert.equal(detect({...x,ask:.450001},'unibet')?.outlier,false)
  assert.equal(detect({...x,feeRate:.1},'unibet')?.outlier,false)
  assert.equal(detect({...x,side:'D'},'unibet'),undefined)
  for(const delta of [-90_001,1]){
    assert.equal(detect({...x,reference:[{...x.reference[0],at:t+delta}]},'unibet'),undefined)
  }
  for(const prices of [{H:1,A:3},{H:1.2,A:1.2},{H:3,A:3},{D:4}]){
    assert.equal(detect({...x,reference:[{...x.reference[0],...prices}]},'unibet'),undefined)
  }
})

test('fără informații viitoare, cote anterioare startului sau decalaj excesiv între surse',()=>{
  for(const [match,age,skew] of [[nba,30_000,40_000],[pre,60_000,90_000]] as const){
    for(const [refAge,quoteAge,expected] of [
      [0,0,1],[age+skew,age,1],[age+skew+1,age,0],[age,age+1,0],[-1,0,0],[0,-1,0]
    ]){
      const g=board(t,match)
      g.refs[0].at=t-refAge
      g.indications[0].updated=t-quoteAge
      assert.equal(observations(g,t).length,expected)
    }
  }
  const g=board(t,{...nba,start:t-1000})
  assert.deepEqual(observations({...g,phase:'pre'},t),[])
  g.refs[0].at=t-1001
  assert.deepEqual(observations(g,t),[])
  g.refs[0].at=t
  g.indications[0].updated=t-1001
  assert.deepEqual(observations(g,t),[])
})

test('confirmarea cere o referință nouă și o cotație la cel puțin cinci secunde de semnal',()=>{
  const {m,ticket}=signal()
  const early=board(t+4999)
  m.update(capture(t+4999,[early]))
  assert.equal(ticket.status,'pending')
  const cached=board(t+5000)
  cached.refs[0].at=t
  m.update(capture(t+5000,[cached]))
  assert.equal(ticket.status,'pending')
  const fresh=board(t+7000)
  fresh.refs[0].at=t+1
  fresh.indications[0].updated=t+5000
  m.update(capture(t+7000,[fresh]))
  assert.equal(ticket.status,'open')
  assert.equal(ticket.entry?.at,t+7000)
  assert.equal(ticket.entry?.referenceAt,t+1)
  assert.equal(ticket.entry?.quoteAt,t+5000)
  assert.throws(()=>m.update(capture(t+7000,[])),/cronologic/)
  assert.throws(()=>m.update(capture(t,[])),/cronologic/)
})

test('recalculează la confirmare și abandonează dacă numai Unibet a eliminat abaterea',()=>{
  const {m,ticket}=signal()
  const updated=board(t+5000)
  Object.assign(updated.refs[0],{H:2.5,A:1.6})
  const [current]=m.update(capture(t+5000,[updated]))
  assert.equal(current.candidate,false)
  assert.equal(ticket.status,'cancelled')
  assert.equal(ticket.entry,undefined)
  assert.equal(ticket.cost,undefined)
  m.update(capture(t+6000,[board(t+6000)]))
  assert.equal(m.tickets.size,1)
  assert.equal(ticket.status,'cancelled')
})

test('o altă ligă nu retrage oferta, dar expirarea este strictă și nu permite reintrarea',()=>{
  for(const [match,expiry] of [[nba,100_000],[pre,180_000]] as const){
    const {m,ticket}=signal(board(t,match))
    m.update(capture(t+expiry-1,[],'icehockey_nhl'))
    assert.equal(ticket.status,'pending')
    m.update(capture(t+expiry,[board(t+expiry,match)]))
    assert.equal(ticket.status,'cancelled')
    assert.equal(ticket.checked,t+expiry)
    assert.equal(m.tickets.size,1)
  }
  const match={...nba,start:t+10_000}
  const {m,ticket}=signal(board(t,match))
  m.expire(match.start)
  assert.equal(ticket.status,'cancelled')
  assert.equal(ticket.checked,match.start)
})

test('retragere, schimbare de meci, selecție, sursă sau contract anulează confirmarea',()=>{
  const at=t+6000
  for(const change of [
    (g:Board)=>{g.offers=[]}, // indicația agregată rămâne, dar nu confirmă registrul
    (g:Board)=>{g.refs=[]},
    (g:Board)=>{g.match.start++},
    (g:Board)=>{g.match.home='Altă echipă'},
    (g:Board)=>{g.offers[0].side='A'},
    (g:Board)=>{g.offers[0].contract='alt-contract'},
    (g:Board)=>{g.offers[0].askSize=9.99},
    (g:Board)=>{g.offers[0].matchId='alt-meci'}
  ]){
    const {m,ticket}=signal(book())
    const g=book(at)
    change(g)
    m.update(capture(at,[g]))
    assert.equal(ticket.status,'cancelled',String(change))
    assert.equal(ticket.entry,undefined)
    m.update(capture(at+1000,[book(at+1000)]))
    assert.equal(m.tickets.size,1)
  }
  const {m,ticket}=signal()
  m.update(capture(at,[]))
  assert.equal(ticket.status,'cancelled')
})

test('registrul are prioritate, fără substituția volumului cu o limită monetară sau cu o indicație',()=>{
  const [r]=observations(book(),t)
  assert.equal(r.source,'registru')
  assert.equal(r.price,.42)
  assert.equal(r.volume,10)
  assert.equal(r.limit,undefined)
  assert.equal(r.block,undefined)
  for(const bad of [{askSize:9},{askSize:undefined},{bid:undefined},{bid:.379},
    {verifiedTerms:false},{feeRate:undefined},{contract:''}]){
    const g=book()
    Object.assign(g.offers[0],bad)
    const [row]=observations(g,t)
    assert.equal(row.source,'registru')
    assert.ok(row.block)
    const m=new Monitor()
    m.update(capture(t,[g]))
    assert.equal([...m.tickets.values()][0].status,'cancelled')
  }
  for(const bad of [{sourceTime:undefined},{sourceTime:t+1},{sourceTime:t-30_001},{at:t+1},{at:t-1},{bid:.42}]){
    const g=book()
    Object.assign(g.offers[0],bad)
    assert.deepEqual(observations(g,t),[])
  }
  const g=book()
  g.offers.push({...g.offers[0]})
  assert.deepEqual(observations(g,t),[])
})

test('indicațiile agregate cer o limită monetară, regulile necunoscute blochează intrarea',()=>{
  const g=board()
  for(const limit of [undefined,0,4.09,Infinity]){
    g.indications[0].limit=limit
    const [r]=observations(g,t)
    assert.ok(r.block)
    assert.equal(r.source,'agregat')
    assert.equal(r.volume,undefined)
  }
  g.indications[0].limit=4.10
  assert.equal(observations(g,t)[0].block,undefined)
  g.match.league='basketball_unknown'
  assert.ok(observations(g,t)[0].block)
})

test('decontare simulată pe ask-ul confirmat cu costuri, unică și strict după intrare',()=>{
  const {m,ticket}=signal(book())
  const at=t+6000,g=book(at)
  Object.assign(g.offers[0],{ask:.43,bid:.40})
  m.update(capture(at,[g]))
  const cost=10*(.43+.05*.43*.57+.01)
  close(ticket.cost,cost)
  assert.equal(ticket.signal.price,.42)
  assert.equal(ticket.entry?.price,.43)
  const final=resultFrom(nba,score(),at+1)!
  for(const results of [[{...final,at}],[{...final,at:at-1}],[final,final],
    [{...final,winner:'D' as const}],[{...final,match:{...nba,away:'Other'}}]]){
    m.settle(results)
    assert.equal(ticket.status,'open')
    assert.equal(ticket.net,undefined)
  }
  m.settle([final])
  assert.equal(ticket.status,'settled')
  close(ticket.net,10-cost)
  m.settle([{...final,winner:'A',at:at+2}])
  m.update(capture(at+3000,[book(at+3000)]))
  assert.equal(m.tickets.size,1)
  close(ticket.net,10-cost)
})

test('două platforme se urmăresc separat, cu comisioane proprii și pierdere limitată la costul simulat',()=>{
  const m=new Monitor()
  for(const at of [t,t+5000]){
    const g=board(at)
    g.indications.push({...g.indications[0],venue:'kalshi'})
    m.update(capture(at,[g]))
  }
  m.settle([{match:nba,winner:'A',at:t+10_000}])
  const tickets=[...m.tickets.values()]
  assert.equal(tickets.length,2)
  for(const ticket of tickets){
    assert.equal(ticket.entry?.source,'agregat')
    assert.equal(ticket.status,'settled')
    close(ticket.net,ticket.entry!.venue==='kalshi'?-(4+.17+.10):-(4+.12+.10))
  }
})

test('scor final verificat prin ID, echipe, start, ligă și scoruri întregi, fără egalitate NBA',()=>{
  const at=t+10_000
  assert.equal(resultFrom(nba,score(),at)?.winner,'H')
  assert.equal(resultFrom(nba,score(),nba.start),undefined)
  for(const patch of [
    {id:'other'},{sport_key:'basketball_other'},{completed:false},{home_team:'Other'},
    {away_team:'Other'},{commence_time:new Date(nba.start+1).toISOString()},
    {scores:undefined},{scores:[]},{scores:[{name:nba.home,score:'2'},{name:nba.home,score:'1'}]},
    ...['1','-1','2.1',''].map(value=>({scores:[{name:nba.home,score:value},{name:nba.away,score:'1'}]}))
  ])assert.equal(resultFrom(nba,{...score(),...patch},at),undefined)
})

test('1X2 cere toate cele trei cote și decontează egalitatea pe selecția D',()=>{
  const g=board(t,soccer)
  const [row]=observations(g,t)
  assert.equal(row.side,'D')
  close(row.prob,(1/3)/(1/2+1/3+1/4))
  assert.equal(row.candidate,true)
  const {m,ticket}=signal(g)
  m.update(capture(t+5000,[board(t+5000,soccer)],soccer.league))
  const s=score(soccer)
  s.scores![1].score='1'
  const final=resultFrom(soccer,s,t+6000)!
  assert.equal(final.winner,'D')
  m.settle([final])
  close(ticket.net,10-10*(.23+.05*.23*.77+.01))
  delete g.refs[0].D
  assert.deepEqual(observations(g,t),[])
})
