import test from 'node:test'
import assert from 'node:assert/strict'
import {readPoly} from '../src/outlier-poly.ts'
import type {ReadMarket} from '../src/outlier-types.ts'
import type {Match} from '../src/types.ts'

const start=Date.parse('2026-12-20T01:00:00Z')
const condition='0x'+'b'.repeat(64)
function mock(){
  const game:Match={id:'match',sport:'basketball',league:'basketball_nba',start,
    home:'Los Angeles Lakers',away:'Portland Trail Blazers'}
  const market:Record<string,any>={active:true,closed:false,enableOrderBook:true,acceptingOrders:true,
    gameStartTime:'2026-12-19T20:00:00-05:00',sportsMarketType:'moneyline',conditionId:condition,
    outcomes:'["Trail Blazers","Lakers"]',clobTokenIds:'["111","222"]',
    description:'This game is settled on the final score including any overtime periods.',
    feeSchedule:{rate:.05,exponent:1},feesEnabled:true,takerBaseFee:1000}
  const event={slug:'nba-por-lal-2026-12-20',active:true,closed:false,startTime:'2026-12-20 01:00:00+00',
    markets:[market],series:[{id:'123'}]}
  const events=[event]
  const home={market:condition,asset_id:'222',timestamp:String(start),
    bids:[{price:'.22',size:'99'},{price:'.55',size:'12'}],
    asks:[{price:'.79',size:'25'},{price:'.57',size:'13'},{price:'.52',size:'0'}]}
  const away={market:condition,asset_id:'111',timestamp:String(start/1000),
    bids:[{price:'.43',size:'13'}],asks:[{price:'.45',size:'12'}]}
  const books=[home,away],calls:string[]=[]
  const controller=new AbortController()
  const ctx:ReadMarket={signal:controller.signal,now:()=>start+2000,fetch:async(url,init)=>{
    const u=new URL(url)
    calls.push(u.pathname)
    assert.equal(init?.redirect,'error')
    assert.equal(init?.credentials,'omit')
    assert.equal(new Headers(init?.headers).has('Authorization'),false)
    assert.equal(init?.method??'GET',u.pathname==='/books'?'POST':'GET')
    if(u.hostname==='gamma-api.polymarket.com'){
      if(u.pathname==='/sports')return Response.json(['nba','nhl','mlb','nfl'].map(sport=>({sport,series:'123'})))
      assert.equal(u.pathname,'/events/keyset')
      assert.equal(u.searchParams.get('series_id'),'123')
      assert.equal(u.searchParams.get('closed'),'false')
      return Response.json({events})
    }
    assert.equal(u.hostname,'clob.polymarket.com')
    if(u.pathname==='/clob-markets/'+condition)return Response.json({
      t:[{t:'111'},{t:'222'}],tbf:1000,fd:{e:1,r:.044,to:true}})
    assert.equal(u.pathname,'/books')
    assert.deepEqual(JSON.parse(String(init?.body)),[{token_id:'111'},{token_id:'222'}])
    return Response.json(books)
  }}
  return {game,market,event,events,home,away,books,calls,ctx,controller}
}

test('Polymarket · oră ET asociată în UTC, selecții inversate și volume la cel mai bun preț',async()=>{
  const {ctx,game,calls,home}=mock()
  const result=await readPoly(ctx,[game])
  assert.deepEqual(result.notes,[])
  assert.deepEqual(result.offers.map(q=>[q.side,q.contract,q.ask,q.askSize,q.bid,q.bidSize,q.sourceTime,q.verifiedTerms,q.feeRate]),
    [['A','111',.45,12,.43,13,start,true,.05],['H','222',.57,13,.55,12,start,true,.05]])
  home.asks[1].price='.58'
  assert.equal((await readPoly(ctx,[game])).offers[1].ask,.58)
  assert.deepEqual(calls,['/sports','/events/keyset','/books','/books'])
})
test('Polymarket · fără asociere la altă echipă, oră ambiguă, piață suspendată sau meciuri duble',async()=>{
  for(const change of [{outcomes:['Portland Trail Blazers','Clippers']},{gameStartTime:'2026-12-20 01:00:00'},
    {gameStartTime:'2026-12-20T01:16:00Z'},{sportsMarketType:'spreads'},{closed:true},{acceptingOrders:false},
    {clobTokenIds:'["111","111"]'},{enableOrderBook:false}]){
    const {ctx,game,market,calls}=mock()
    Object.assign(market,change)
    assert.equal((await readPoly(ctx,[game])).offers.length,0)
    assert.ok(!calls.includes('/books'))
  }
  const {ctx,game,events,event}=mock()
  assert.equal((await readPoly(ctx,[game,{...game,id:'other'}])).offers.length,0)
  events.push(event)
  ctx.signal=new AbortController().signal
  assert.equal((await readPoly(ctx,[game])).offers.length,0)
})
test('Polymarket · reguli de decontare explicite pentru NHL, MLB și NFL',async()=>{
  for(const [league,home,away,description,ok] of [
    ['icehockey_nhl','Toronto Maple Leafs','Detroit Red Wings','Including overtime and the shootout.',true],
    ['icehockey_nhl','Toronto Maple Leafs','Detroit Red Wings','Including overtime.',false],
    ['baseball_mlb','Boston Red Sox','Chicago White Sox','Extra innings are included.',true],
    ['americanfootball_nfl','Buffalo Bills','Miami Dolphins','Overtime is included. In case of a tie the result is 50-50.',false],
    ['basketball_nba','Chicago Bulls','New York Knicks','Overtime is not included.',false],
    ['basketball_nba','Chicago Bulls','New York Knicks','First half, including overtime.',false]
  ] as const){
    const {ctx,game,event,market}=mock()
    const [sport,code]=league.split('_')
    event.slug=code+'-teams'
    Object.assign(market,{outcomes:[away,home],description})
    const result=await readPoly(ctx,[{...game,league,sport,home,away}])
    assert.equal(result.offers[0].verifiedTerms,ok)
  }
})
test('Polymarket · comision din fd.r cu verificarea tokenurilor, fără interpretarea tbf',async()=>{
  const {ctx,game,market,calls}=mock()
  delete market.feeSchedule
  assert.equal((await readPoly(ctx,[game])).offers[0].feeRate,.044)
  await readPoly(ctx,[game])
  assert.equal(calls.filter(x=>x.startsWith('/clob-markets')).length,1)
  const send=ctx.fetch
  ctx.signal=new AbortController().signal
  ctx.fetch=(url,init)=>url.includes('/clob-markets/')?Promise.resolve(Response.json({
    t:[{t:'111'},{t:'222'}],tbf:1000,fd:{r:.03,e:2}})):send(url,init)
  const q=(await readPoly(ctx,[game])).offers[0]
  assert.equal(q.feeRate,undefined)
  assert.match(q.note!,/Comision/)
})
test('Polymarket · respinge registrul vechi, încrucișat, incomplet sau cu alt identificator',async()=>{
  const {ctx,game,home,away}=mock()
  home.timestamp=String(start-125000)
  away.bids[0].price='.54'
  assert.equal((await readPoly(ctx,[game])).offers.length,0)
  home.timestamp=String(start)
  home.market='0x'+'1'.repeat(64)
  away.asks=[]
  assert.equal((await readPoly(ctx,[game])).offers.length,0)
})
test('Polymarket · oprire la restricții și fără cereri pentru sporturi neacceptate',async()=>{
  for(const status of [403,429,451]){
    const {ctx,game}=mock()
    let calls=0
    ctx.fetch=async()=>{calls++;return new Response('',{status})}
    await readPoly(ctx,[{...game,league:'soccer_epl'}])
    assert.equal(calls,0)
    const data=await readPoly(ctx,[game])
    assert.deepEqual(await readPoly(ctx,[game]),data)
    assert.equal(calls,1)
    assert.equal(data.offers.length,0)
    assert.match(data.notes[0],new RegExp('HTTP '+status))
  }
})
