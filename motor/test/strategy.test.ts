import test from 'node:test'
import assert from 'node:assert/strict'
import {replay, type Rules, type Target} from '../src/strategy.ts'
import type {Quote, Series} from '../src/types.ts'

// No external data or mutable local configuration. The scenario and clock
// below deliberately describe a fictitious match with exactly two outcomes.
const policy:Rules={
  version:'synthetic',lookback:60,move:.03,agreement:.03,edge:.02,grid:5,
  freshPre:120,freshLive:15,delay:5,stressDelay:30,exit:60,windowPre:60,windowLive:10,
  nominal:10,costExchange:.02,costFrance:0,stressPenalty:.01,preWindow:3600
}
const t=(seconds:number)=>10_000_000+1000*seconds
type Book=Exclude<Target,'FR'>|'bwin.fr'|'pmu.fr'
const books:Book[]=['unibet.fr','polymarket','kalshi']
function quote(book:Book,outcome:'H'|'A',sec:number,price:number,extra:Partial<Quote>={}):Quote{
  return {book,role:book==='polymarket'?'poly':book==='kalshi'?'kalshi':'fr',
    at:t(sec),outcome,odds:1/price,active:true,phase:'live',limit:100,...extra}
}
const board=(b:Book,sec:number,p:number)=>[quote(b,'H',sec,p),quote(b,'A',sec,1-p)]
function signal(target:Book='unibet.fr',from=0){
  return books.flatMap(b=>[...board(b,from,.45),...board(b,from+60,b===target ? .50 : .60)])
}
function match(quotes:Quote[],winner:'H'|'A'|null='H'):Series{
  return {
    match:{id:'demo',home:'Alpha',away:'Bravo',sport:'basketball',league:'test',
      start:t(0),actualStart:t(0),end:t(1000),finished:true},
    market:{id:'h2h|incl_ot',outcomes:['H','A'],comparable:true,
      results:winner?{H:winner==='H'?'WIN':'LOSE',A:winner==='A'?'WIN':'LOSE'}:undefined},
    quotes
  }
}
function select(s:Series,target:Target='FR',scenario='bază',r:Rules=policy){
  const rows=replay(s,r,'test').rows.filter(x=>x.target===target&&x.scenario===scenario&&x.phase==='live')
  assert.equal(rows.length,1)
  return rows[0]
}
const near=(actual:number|null,expected:number)=>{
  assert.ok(actual!=null&&Math.abs(actual-expected)<1e-10,`Expected ${expected}, got ${actual}`)
}

test('First signal is fixed even if it cannot be entered and a better opportunity follows',()=>{
  const initial=signal()
  const past=select(match(initial))
  assert.equal(past.signal,t(60))
  assert.equal(past.side,'H')
  assert.equal(past.state,'neconfirmat')
  near(past.edge,.10)
  const later=[...signal('unibet.fr',300),...board('bwin.fr',300,.45),
    ...board('bwin.fr',360,.30),quote('bwin.fr','H',365,.30),quote('bwin.fr','A',425,.40)]
  const changed=select(match([...initial,...later].reverse(),'A'))
  for(const k of ['signal','book','side','prob','edge','ref1','ref2','state','entry','net'] as const){
    assert.equal(changed[k],past[k])
  }
  const laterOnly=select(match(later))
  assert.equal(laterOnly.book,'bwin.fr')
  assert.equal(laterOnly.signal,t(360))
  assert.equal(laterOnly.state,'acoperit')
})

test('An intervention after the signal can reject entry, never change the chosen bookmaker',()=>{
  const other=[...board('bwin.fr',0,.45),...board('bwin.fr',60,.53),quote('bwin.fr','H',65,.30)]
  const moved=select(match([...signal(),...other,quote('unibet.fr','H',65,.59),quote('unibet.fr','H',66,.40)]))
  assert.equal(moved.book,'unibet.fr')
  assert.equal(moved.state,'abținere')
  assert.equal(moved.entry,null)
  assert.equal(moved.stake,0)
  assert.equal(moved.net,null)
})

test('A withdrawal during the delay or simultaneous with a recheck takes precedence',()=>{
  for(const sec of [62,65]){
    const row=select(match([...signal(),quote('unibet.fr','H',sec,.5,{active:false}),
      quote('unibet.fr','H',65,.5),quote('unibet.fr','H',67,.5)]))
    assert.equal(row.state,'neconfirmat')
    assert.match(row.reason,/retrasă/)
    assert.equal(row.entry,null)
    assert.equal(row.net,null)
  }
})

test('A cached check and a late quote cannot confirm entry; a fresh check in the window can',()=>{
  const cached=quote('unibet.fr','H',65,.5,{checkedAt:t(64)})
  const no=select(match([...signal(),cached,quote('unibet.fr','H',76,.5)]))
  assert.equal(no.state,'neconfirmat')
  assert.equal(no.entry,null)
  const yes=select(match([...signal(),cached,quote('unibet.fr','H',75,.5,{checkedAt:t(65)})]))
  assert.equal(yes.entry,t(75))
  assert.equal(yes.state,'deschis')
})

test('Hedge at entry + 60 s prices both stakes and fees, irrespective of the winner',()=>{
  for(const b of ['polymarket','kalshi'] as const){
    const quotes=[...signal(b),quote(b,'H',65,.50,{limit:5}),
      quote(b,'A',124,.20),quote(b,'A',125,.40,{limit:4}),quote(b,'A',126,.30)]
    for(const winner of ['H','A'] as const){
      const d=select(match(quotes,winner),b)
      assert.equal(d.state,'acoperit')
      assert.equal(d.entry,t(65))
      assert.equal(d.exit,t(125))
      assert.equal(d.volume,'publicat')
      near(d.first,5)
      near(d.second,4)
      near(d.costs,.18)
      near(d.stake,9.18)
      near(d.net,.82)
      near(d.hold,winner==='H'?4.90:-5.10)
    }
  }
})

test('Stress applies the longer delay and one price penalty to each leg',()=>{
  const quotes=[...signal(),quote('unibet.fr','H',65,.43),quote('unibet.fr','H',90,.5),
    quote('unibet.fr','A',125,.37),quote('unibet.fr','A',150,.4)]
  const d=select(match(quotes),'unibet.fr','stres',{...policy,costFrance:.01})
  assert.equal(d.delay,30)
  assert.equal(d.entry,t(90))
  assert.equal(d.exit,t(150))
  near(d.first,5.1)
  near(d.second,4.1)
  near(d.costs,.092)
  near(d.net,.708)
  near(d.hold,4.849)
})

test('A missing, withdrawn, late or insufficient hedge leaves the original position exposed',()=>{
  const b='kalshi'
  const upfront=[...signal(b),quote(b,'H',65,.50)]
  for(const hedge of [[],[quote(b,'A',136,.40)],[quote(b,'A',125,.40,{limit:3.99})],
    [quote(b,'A',125,.40,{limit:undefined})],
    [quote(b,'A',125,.40,{active:false}),quote(b,'A',126,.40)]]){
    for(const winner of ['H','A'] as const){
      const d=select(match([...upfront,...hedge],winner),b)
      assert.equal(d.state,'deschis')
      assert.equal(d.exit,null)
      assert.equal(d.second,0)
      near(d.costs,.10)
      near(d.stake,5.10)
      near(d.net,winner==='H'?4.90:-5.10)
      assert.equal(d.net,d.hold)
    }
  }
})

test('Unknown or insufficient exchange size cannot confirm an entry',()=>{
  for(const limit of [undefined,4.99]){
    const d=select(match([...signal('kalshi'),quote('kalshi','H',65,.5,{limit})]),'kalshi')
    assert.equal(d.state,'neconfirmat')
    assert.equal(d.first,0)
    assert.equal(d.net,null)
    assert.equal(d.hold,null)
  }
  const fr=select(match([...signal(),quote('unibet.fr','H',65,.50,{limit:undefined}),
    quote('unibet.fr','A',125,.40,{limit:undefined})]))
  assert.equal(fr.volume,'necunoscut')
})

test('Missing settlement keeps both amounts unknown even when a hedge was observed',()=>{
  const quotes=[...signal(),quote('unibet.fr','H',65,.5)]
  for(const [state,extra] of [['acoperit',[quote('unibet.fr','A',125,.40)]],['deschis',[]]] as const){
    const d=select(match([...quotes,...extra],null))
    assert.equal(d.state,state)
    assert.equal(d.result,'UNDECIDED')
    assert.equal(d.hold,null)
    assert.equal(d.net,null)
  }
})

test('No signal with stable prices, stale information, or incomplete reference boards',()=>{
  const steady=books.flatMap(b=>[...board(b,0,.5),...board(b,60,.5)])
  const stale=signal().map(q=>q.at===t(60)?{...q,checkedAt:t(44)}:q)
  const partial=signal().filter(q=>q.book!=='kalshi'||q.outcome!=='A')
  for(const quotes of [steady,stale,partial]){
    const {rows}=replay(match(quotes),policy,'test')
    assert.equal(rows.length,16)
    assert.ok(rows.every(d=>d.state==='absent'&&d.signal===null&&d.net===null))
  }
})

test('Away selection can be covered pre-match, and a live quote cannot complete it',()=>{
  const rows=[...signal(),quote('unibet.fr','H',65,.50),quote('unibet.fr','A',125,.40)]
  const pre:Quote[]=rows.map(q=>({...q,outcome:q.outcome==='H'?'A':'H',phase:'pre',at:q.at-300000}))
  const run=(qs:Quote[])=>replay(match(qs,'A'),policy,'test').rows.find(
    d=>d.target==='unibet.fr'&&d.phase==='pre'&&d.scenario==='bază')!
  const d=run(pre)
  assert.equal(d.signal,t(-240))
  assert.equal(d.side,'A')
  assert.equal(d.exit,t(-175))
  near(d.net,1)
  const split=run([...pre.slice(0,-1),{...pre.at(-1)!,phase:'live'}])
  assert.equal(split.state,'deschis')
  near(split.hold,5)
})
