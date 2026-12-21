import test from 'node:test'
import assert from 'node:assert/strict'
import { collectPapi } from '../src/oddspapi.ts'
import { papiMatch, papiSeries } from '../src/papiModel.ts'
import { Store } from '../src/store.ts'
import type { Batch, Context } from '../src/types.ts'
import type { PapiDefinition } from '../src/papiModel.ts'

// Synthetic envelopes. The fetch stub advances the clock between responses.
const at='2026-03-15T17:00:00Z'
const fixture={
  fixtureId:'id332255440066778899',participant1Name:'Gazde',participant2Name:'Oaspeți',
  sportId:10,sportName:'Soccer',tournamentName:'Ligue 1',statusId:2,hasOdds:false,
  startTime:at,trueStartTime:at,trueEndTime:'2026-03-15T19:00:00Z'
}
const definition:PapiDefinition={sportId:10,marketId:101,marketName:'Full Time Result',marketLength:3,
  period:'fulltime',handicap:0,marketType:'1x2',playerProp:false,
  outcomes:['1','X','2'].map((outcomeName,i)=>({outcomeId:101+i,outcomeName}))}
const defs=new Map([['101',definition]])
const settings={days:1,maxEvents:1,live:false,reserve:5}
const markets=(value:any)=>({'101':{marketActive:true,outcomes:{'101':{players:{'0':value}}}}})
const quote={active:true,price:2,createdAt:'2026-03-15T16:00:00Z'}
const history={bookmakers:{'winamax.fr':{markets:markets([
  {...quote,createdAt:'2026-03-15T18:00:00Z',active:false},
  quote
])}}}
const exchange={bookmakers:{kalshi:{markets:markets([
  {...quote,exchangeMeta:{back:[{cents:.41,size:100}],lay:[{cents:.62,size:10}]}}
])}}}
function fake(requestCount=0,live=false){
  let clock=Date.parse('2026-03-16T00:01:00Z')
  const requests:URL[]=[],state=new Map<string,any>(),batches:Batch[]=[]
  const controller=new AbortController()
  const ctx:Context={now:()=>clock+=5000, signal:controller.signal, log:()=>{},
    get:(k)=>structuredClone(state.get(k)), set:(k,v)=>{state.set(k,structuredClone(v))},
    save:(batch)=>batches.push(batch),
    fetch:async url=>{
      const u=new URL(url)
      requests.push(u)
      switch(u.pathname){
        case '/v4/account':return Response.json({api_key:'do-not-log',subscriptions:[{
          is_active:true,request_count:requestCount,request_limit:250,price:null,
          bookmakers:{kalshi:{},'winamax.fr':{},'pinnacle':{}}
        }]})
        case '/v4/fixtures':return Response.json([live?{...fixture,statusId:0,hasOdds:true,
          trueStartTime:null,trueEndTime:null,startTime:'2026-03-16T09:00:00Z'}:fixture])
        case '/v4/markets':return Response.json([definition])
        case '/v4/settlements':return Response.json({fixtureId:fixture.fixtureId,markets:markets({result:'HALFWIN'})})
        case '/v4/historical-odds':return Response.json(u.searchParams.get('bookmakers')==='kalshi'?exchange:history)
        case '/v4/odds':return Response.json({fixtureId:fixture.fixtureId,statusId:0,bookmakerOdds:{
          'winamax.fr':{suspended:true,bookmakerIsActive:true,markets:markets(quote)}}})
        default:throw Error('unexpected URL '+url)
      }
    }}
  return {ctx,state,batches,requests,controller}
}

test('Papi: achiziție pe meci decontat, buget persistat, cote suspendate, 1 apel per selecție pe bursă', async()=>{
  const {ctx,state,batches,requests}=fake()
  await collectPapi(ctx,'do-not-log',settings)
  assert.equal(requests.filter(x=>x.pathname.endsWith('historical-odds')).length,4)
  assert.ok(requests.every(x=>x.searchParams.get('apiKey')==='do-not-log' && x.origin==='https://api.oddspapi.io'))
  assert.ok(requests.filter(x=>x.searchParams.get('bookmakers')==='kalshi').every(x=>x.searchParams.has('outcomeId')))
  assert.ok(!requests.find(x=>x.pathname.endsWith('fixtures'))!.searchParams.has('hasOdds'))
  const row=batches[0].series[0]
  assert.equal(row.match.id,'papi:'+fixture.fixtureId)
  assert.equal(row.market.id,'1x2|reg')
  assert.deepEqual(row.market.results,{H:'HALFWIN',A:'UNDECIDED',D:'UNDECIDED'})
  assert.deepEqual(row.quotes.map(q=>[q.active,q.phase,q.observed]),[[true,'pre',false],[false,'live',false]])
  assert.equal(row.quotes[0].role,'fr')
  assert.equal(batches[1].series[0].quotes[0].ask,.41)
  assert.equal(batches[1].series[0].quotes[0].bid,.38)
  assert.equal(batches[1].series[0].quotes[0].bidSize,10)
  assert.equal(state.get('papi:budget').remaining,247)
  assert.equal(JSON.stringify([...state.entries()]).includes('do-not-log'),false)
  const n=requests.length
  await collectPapi(ctx,'do-not-log',settings)
  assert.equal(requests.length,n+1)
})
test('Papi: se oprește înainte de a epuiza cota, fără a pierde istoricul deja accesibil',async()=>{
  const {ctx,requests,state}=fake(243)
  await collectPapi(ctx,'a',settings)
  assert.equal(state.get('papi:budget').remaining,5)
  assert.deepEqual(requests.slice(0,3).map(x=>x.pathname),['/v4/account','/v4/markets','/v4/fixtures'])
  assert.ok(requests.length>3 && requests.slice(3).every(x=>x.pathname==='/v4/historical-odds'))
})
test('Papi: nicio cerere fără cheie, cont epuizat verificat o dată',async()=>{
  const {ctx,requests}=fake(250)
  await collectPapi(ctx,'',settings)
  assert.equal(requests.length,0)
  await collectPapi(ctx,'a',settings)
  assert.equal(requests.length,1)
})
test('Papi: erorile de rețea nu propagă adrese sau chei',async()=>{
  const {ctx}=fake()
  ctx.fetch=async url=>{throw Error(url)}
  await assert.rejects(collectPapi(ctx,'do-not-log',settings),e=>!String(e).includes('do-not-log'))
})
test('Papi: o singură verificare pre-meci per sesiune și suspendare globală',async()=>{
  const {ctx,batches,requests}=fake(0,true)
  await collectPapi(ctx,'a',{...settings,live:true})
  await collectPapi(ctx,'a',{...settings,live:true})
  assert.equal(requests.filter(x=>x.pathname.endsWith('/odds')).length,1)
  const q=batches[0].series[0].quotes[0]
  assert.equal(q.phase,'pre')
  assert.equal(q.observed,true)
  assert.equal(q.active,false)
})
test('Papi: fără presupuneri despre startul efectiv; regulile și perioadele se păstrează',()=>{
  const m=papiMatch({...fixture,trueStartTime:null})!
  assert.equal(papiSeries(m,defs,history,null).series[0].quotes.at(-1)?.phase,'unknown')
  const halftime=new Map([['101',{...definition,period:'p1'}]])
  assert.notEqual(papiSeries(m,halftime,history,null).series[0].market.id,'1x2|reg')
})
test('Papi: întreruperea nu forțează repetarea importurilor terminate',async()=>{
  const {ctx,state,requests}=fake()
  const send=ctx.fetch
  ctx.fetch=async (url,init)=>{
    if(new URL(url).searchParams.has('outcomeId')) throw Error('timeout')
    return send(url,init)
  }
  await assert.rejects(collectPapi(ctx,'a',settings))
  assert.equal(state.get('papi:progress:'+fixture.fixtureId).bookSets.length,1)
  ctx.fetch=send
  await collectPapi(ctx,'a',settings)
  assert.equal(requests.filter(x=>x.pathname.endsWith('/historical-odds')).length,4)
  assert.equal(requests.filter(x=>x.pathname.endsWith('/settlements')).length,1)
})
test('Papi: istoricul indisponibil nu consumă credite pentru decontări',async()=>{
  const {ctx,state,batches}=fake()
  const send=ctx.fetch
  ctx.fetch=async (url,init)=>new URL(url).pathname.endsWith('historical-odds')
    ? new Response(null,{status:404}) : send(url,init)
  await collectPapi(ctx,'a',settings)
  assert.equal(state.get('papi:budget').remaining,248)
  assert.equal(batches.length,0)
})
test('Papi: epuizarea cotei nu declanșează reîncercări',async()=>{
  const {ctx,state}=fake()
  const send=ctx.fetch
  let capped=0
  ctx.fetch=async (url,init)=>{
    if(new URL(url).pathname.endsWith('markets')){
      capped++
      return Response.json({error:{code:'REQUEST_LIMIT_EXCEEDED'}},{status:429})
    }
    return send(url,init)
  }
  await assert.rejects(collectPapi(ctx,'a',settings),/epuizată/)
  assert.equal(capped,1)
  assert.equal(state.get('papi:budget').remaining,0)
})

test('Papi și SQLite: reunim sursele, păstrăm prețurile retrase și reluăm fără dubluri',async()=>{
  const {ctx}=fake()
  const store=new Store(':memory:')
  try{
    const connection={...ctx,get:store.get,set:store.set,save:store.save}
    await collectPapi(connection,'a',settings)
    await collectPapi(connection,'a',settings)
    const all=[...store.series()]
    assert.equal(all.length,1)
    const {market,quotes}=all[0]
    assert.equal(market.results?.H,'HALFWIN')
    assert.equal(quotes.length,3)
    assert.deepEqual(quotes.map(q=>q.book),['winamax.fr','kalshi','winamax.fr'])
    assert.equal(quotes[2].active,false)
    assert.equal(quotes[1].bid,.38)
  }finally{store.close()}
})

test('Papi: selecțiile și perioadele nu se confundă la totaluri, meciuri sau jucători',()=>{
  const m=papiMatch(fixture)!
  const d={...definition,marketName:'Over Under Full Time',marketType:'totals',marketLength:2,handicap:2.5,
    outcomes:[{outcomeId:101,outcomeName:'Over'},{outcomeId:102,outcomeName:'Under'}]}
  const total=papiSeries(m,new Map([['101',d]]), history,null).series[0]
  assert.equal(total.market.id,'total|reg|2.5')
  assert.deepEqual(total.market.outcomes,['O','U'])
  const playerBook={bookmakers:{'pmu':{markets:{'101':{outcomes:{'101':{players:{'25':[quote],'64':[quote]}}}}}}}}
  const stats=papiSeries(m,new Map([['101',{...d,playerProp:true}]]),playerBook,null).series
  assert.equal(stats.length,2)
  assert.ok(stats.every(s=>s.market.comparable===false))
  assert.notEqual(stats[0].market.id,stats[1].market.id)
  assert.notEqual(stats[0].market.id,total.market.id)
})

test('Papi: decontarea parțială se completează fără a repeta istoricul sau a pierde rezultatele',async()=>{
  const {ctx,requests,state}=fake()
  const db=new Store(':memory:')
  const send=ctx.fetch, now=ctx.now
  let step=0
  ctx.now=()=>now()+step*86400000
  ctx.save=db.save
  ctx.fetch=async(url,init)=>{
    const r=await send(url,init)
    if(url.includes('/historical-odds')){
      const body=await r.json()
      Object.values<any>(body.bookmakers)[0].markets['101'].outcomes['102']={players:{'0':[quote]}}
      return Response.json(body)
    }
    if(!url.includes('/settlements')) return r
    const outcomes=step===0?{'101':{players:{'0':{result:'WIN'}}},'102':{players:{'0':{result:'UNDECIDED'}}}}:
      {'102':{players:{'0':{result:'LOSE'}}}}
    return Response.json({fixtureId:fixture.fixtureId,markets:step===1?{}:{'101':{outcomes}}})
  }
  try{
    await collectPapi(ctx,'a',settings)
    const stateKey='papi:progress:'+fixture.fixtureId
    assert.ok(state.get(stateKey).retryAfter)
    await collectPapi(ctx,'a',settings)
    assert.equal(requests.filter(u=>u.pathname.endsWith('/settlements')).length,1)
    step++
    await collectPapi(ctx,'a',settings)
    assert.ok(state.get(stateKey).retryAfter)
    step++
    await collectPapi(ctx,'a',settings)
    assert.equal(state.get(stateKey).done,true)
    assert.equal(requests.filter(u=>u.pathname.endsWith('/historical-odds')).length,4)
    assert.equal(requests.filter(u=>u.pathname.endsWith('/settlements')).length,3)
    const results=[...db.series()][0].market.results
    assert.equal(results?.H,'WIN')
    assert.equal(results?.D,'LOSE')
  }finally{db.close()}
})

test('Papi: pre-meciul este reverificat chiar în afara ferestrei de arhivă',async()=>{
  const {ctx,requests,state,batches}=fake(0,true)
  const now=ctx.now
  await collectPapi(ctx,'a',{...settings,live:true})
  assert.equal(state.get('papi:queue').length,1)
  ctx.now=()=>now()+2*86400000
  await collectPapi(ctx,'a',settings)
  assert.equal(state.get('papi:queue').length,0)
  assert.equal(requests.filter(u=>u.pathname.endsWith('/settlements')).length,1)
  assert.equal(batches.at(-1)?.series[0].market.results?.H,'HALFWIN')
  assert.equal(batches.at(-1)?.series[0].quotes.length,0)
})

test('Papi: data de descoperire avansează la ziua nouă',async()=>{
  const {ctx,requests}=fake()
  const now=ctx.now
  await collectPapi(ctx,'a',{...settings,days:7})
  ctx.now=()=>now()+86400000
  await collectPapi(ctx,'a',{...settings,days:7})
  assert.deepEqual(requests.filter(u=>u.pathname.endsWith('/fixtures')).map(u=>u.searchParams.get('from')?.slice(0,10)),
    ['2026-03-15','2026-03-16'])
})

test('Papi: pre-meciul filtrează local aliasurile unei surse',async()=>{
  const {ctx,requests,batches}=fake(0,true)
  const send=ctx.fetch
  const names=['winamax.fr','bet365.fr','unibet.fr','betclic.fr','pmu','pmu.fr','netbet.fr',
    'bwin.fr','pinnacle','pinnacle+30','pinnacle+0','kalshi','kalshi.com','polymarket','polymarket.com']
  ctx.fetch=async(url,init)=>{
    const r=await send(url,init)
    if(url.includes('/account')){
      const body=await r.json()
      body.subscriptions[0].bookmakers=Object.fromEntries(names.map(name=>[name,{}]))
      return Response.json(body)
    }
    if(!url.includes('/odds?'))return r
    const body=await r.json()
    body.bookmakerOdds=Object.fromEntries(names.map(name=>[name,body.bookmakerOdds['winamax.fr']]))
    return Response.json(body)
  }
  await collectPapi(ctx,'a',{...settings,live:true})
  const calls=requests.filter(u=>u.pathname.endsWith('/odds'))
  assert.equal(calls.length,1)
  assert.equal(calls[0].searchParams.has('bookmakers'),false)
  const books=batches[0].series[0].quotes.map(q=>q.book)
  assert.equal(books.length,10)
  assert.equal(new Set(books).size,books.length)
})
