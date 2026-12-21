import {test} from 'node:test'
import assert from 'node:assert/strict'
import type {Batch,Context} from '../src/types.ts'
import {collectLive} from '../src/theodds.ts'

const start=Date.parse('2026-06-08T16:00:00Z')
const clock=(t:number)=>new Date(t).toISOString()
const league='soccer_france_ligue_one'
const catalog=[{key:league,active:true,has_outrights:false},{key:'basketball_nba',active:true,has_outrights:false}]
const key='LOCAL-FAKE-KEY'
const defaults={sports:[],markets:[],maxCredits:490}
const usage='theodds:usage:2026-06'

function harness(){
  const state=new Map<string,any>(),batches:Batch[]=[],log:string[]=[],calls:URL[]=[]
  const replies:Response[]=[]
  let time=start-60_000
  const controller=new AbortController()
  const ctx:Context={now:()=>time,signal:controller.signal,save:b=>batches.push(b),log:m=>log.push(m),
    get:k=>structuredClone(state.get(k)), set:(k,v)=>state.set(k,structuredClone(v)),
    fetch:async (url,init)=>{
      assert.equal(init?.redirect,'error')
      const u=new URL(url)
      assert.equal(u.origin,'https://api.the-odds-api.com')
      assert.equal(u.searchParams.get('apiKey'),key)
      calls.push(u)
      const reply=replies.shift()
      if(!reply) throw new Error('Request failed for '+url)
      return reply
    }}
  function reply(body:unknown,used:number,last:number,remaining=500-used,status=200) {
    replies.push(Response.json(body,{status,headers:{
      'x-requests-used':String(used),'x-requests-last':String(last),'x-requests-remaining':String(remaining)}}))
  }
  const collect=(opts:Partial<Parameters<typeof collectLive>[2]>={})=>collectLive(ctx,key,{...defaults,...opts})
  return {state,batches,log,calls,reply,collect,replies,controller,at:(t:number)=>{time=t}}
}

const game={id:'ab123',sport_key:league,home_team:'PSG',away_team:'Lyon',commence_time:clock(start)}
const money=[{name:'PSG',price:1.9},{name:'Draw',price:3.1},{name:'Lyon',price:3.5}]
const feed=(at=start-62_000,bookKeys=['winamax_fr','pinnacle','polymarket','kalshi'])=>({...game,
  bookmakers:bookKeys.map(key=>({key,markets:[
    {key:'h2h',last_update:clock(at),outcomes:money},
    {key:'spreads',last_update:clock(at),outcomes:[
      {name:'PSG',price:2,point:-1.5},{name:'Lyon',price:1.91,point:1.5}]},
    {key:'totals',last_update:clock(at),outcomes:[
      {name:'Over',price:1.92,point:2.5,bet_limit:4},{name:'Under',price:1.96,point:2.5}]},
    {key:'h2h_lay',last_update:clock(at),outcomes:money}
  ]}))})

test('one snapshot mixes FR and reference data without crossing ten bookmakers or treating lay as back',async()=>{
  const h=harness()
  h.reply(catalog,2,0);h.reply([feed()],5,3)
  await h.collect()
  const u=h.calls[1]
  assert.equal(u.pathname,'/v4/sports/upcoming/odds')
  assert.equal(u.searchParams.get('bookmakers')!.split(',').length,10)
  assert.equal(h.state.get(usage),5)
  const rows=h.batches[0].series
  assert.deepEqual(rows.map(s=>s.market.id),['1x2|reg','ah|reg|-1.5','total|reg|2.5'])
  assert.deepEqual(rows[1].quotes.slice(0,2).map(q=>q.outcome),['H','A'])
  assert.equal(rows[2].quotes[0].limit,4)
  const samples=rows[0].quotes
  assert.equal(samples.length,12)
  assert.deepEqual([...new Set(samples.map(q=>q.role))],['fr','ref','poly','kalshi'])
  assert.ok(samples.every(q=>q.observed&&q.phase==='pre'&&q.active&&q.at===start-60_000&&q.changed===undefined))
  assert.ok(samples.every(q=>'checkedAt' in q&&q.checkedAt===start-62_000))
  assert.ok(samples.every(q=>!q.ask&&!q.bid&&!q.askSize))
  assert.doesNotMatch(JSON.stringify([[...h.state],h.log,h.batches]),new RegExp(key))
})

test('a later snapshot marks omitted, stale and suspended lines unavailable',async()=>{
  const h=harness()
  h.reply(catalog,0,0);h.reply([feed()],3,3)
  await h.collect()
  h.at(start+120_000)
  const old=feed(start+10_000,['winamax_fr'])
  const fresh=feed(start+110_000,['polymarket'])
  fresh.bookmakers[0].markets[0].outcomes=[{name:'PSG',price:0},...money.slice(1)]
  h.reply(catalog,3,0);h.reply([{...game,bookmakers:[...old.bookmakers,...fresh.bookmakers]}],6,3)
  await h.collect()
  assert.equal(h.calls[3].pathname,'/v4/sports/'+league+'/odds')
  const quotes=h.batches[1].series.find(s=>s.market.id==='1x2|reg')!.quotes
  assert.equal(quotes.length,12)
  assert.ok(quotes.every(q=>q.phase==='live'))
  assert.deepEqual(quotes.filter(q=>q.active).map(q=>q.book),['polymarket','polymarket'])
  assert.ok(quotes.filter(q=>q.book==='kalshi').every(q=>q.odds===0&&!q.active))
})

test('monthly cap, provider balance and disabled collection stop credit use',async()=>{
  const h=harness()
  await h.collect({maxCredits:0})
  assert.equal(h.calls.length,0)
  h.reply(catalog,480,0,1);h.reply([],481,1,0)
  await h.collect()
  assert.equal(h.calls[1].searchParams.get('markets'),'h2h')
  assert.match(h.log.join(' '),/Nicio cotă/)
  h.reply(catalog,481,0)
  await h.collect({maxCredits:481})
  assert.equal(h.calls.length,3)
  h.replies.push(Response.json(catalog))
  await assert.rejects(h.collect(),/soldul/)
  assert.equal(h.calls.length,4)
  h.controller.abort()
  await h.collect()
  assert.equal(h.calls.length,4)
})

test('interruption reserves maximum cost, simultaneous tick skipped, no URL or key in error',async()=>{
  const h=harness()
  h.reply(catalog,20,0)
  const first=h.collect()
  await h.collect()
  await assert.rejects(first,(err:Error)=>!err.message.includes(key)&&err.message.includes('rezervat'))
  assert.equal(h.calls.length,2)
  assert.equal(h.state.get(usage),23)
  h.reply(catalog,20,0)
  await h.collect({maxCredits:23})
  assert.equal(h.calls.length,3)
})

test('automatic discovery selects only shared FR/external markets and charges one extra credit',async()=>{
  const h=harness()
  h.reply(catalog,0,0);h.reply([feed()],3,3)
  await h.collect()
  h.state.get('theodds:schedule').tick=5
  h.reply(catalog,3,0)
  h.reply({...game,bookmakers:[{key:'winamax_fr',markets:[{key:'btts'},{key:'player_unknown'}]},
    {key:'pinnacle',markets:[{key:'btts'}]}]},4,1)
  const m={key:'btts',last_update:clock(start-65_000),outcomes:[{name:'Yes',price:1.8},{name:'No',price:2.2}]}
  h.reply({...game,bookmakers:['winamax_fr','pinnacle'].map(key=>({key,markets:[m]}))},5,1)
  await h.collect()
  assert.ok(h.calls[3].pathname.endsWith('/events/ab123/markets'))
  assert.equal(h.calls[4].searchParams.get('markets'),'btts')
  assert.equal(h.batches[1].series[0].market.id,'btts|reg')
  assert.equal(h.state.get(usage),5)
})

test('only observed eligible events receive conservative final score updates',async()=>{
  const h=harness()
  h.reply(catalog,0,0);h.reply([feed()],3,3)
  await h.collect()
  h.at(start+4*3_600_000)
  h.reply(catalog,3,0);h.reply([],3,0)
  h.reply([{...game,completed:true,scores:[{name:'Lyon',score:'1'},{name:'PSG',score:'2'}]}],5,2)
  await h.collect()
  assert.equal(h.calls[4].searchParams.get('daysFrom'),'3')
  const rows=h.batches.at(-1)!.series
  assert.deepEqual(rows.map(s=>s.market.results),[
    {H:'WIN',D:'LOSE',A:'LOSE'},{H:'LOSE',A:'WIN'},{O:'WIN',U:'LOSE'}])
  assert.ok(rows.every(s=>s.match.finished&&!s.quotes.length))
  assert.equal(h.state.get(usage),5)
})

test('requested half and player markets keep the period or subject and cannot inherit full-time scores',async()=>{
  const h=harness()
  h.reply(catalog,0,0)
  h.reply([game],0,0)
  const scores=(key:string,outcomes:unknown[])=>({...game,
    bookmakers:[{key:'winamax_fr',markets:[{key,last_update:clock(start-62_000),outcomes}]}]})
  const filters={sports:['soccer'],markets:['totals_h1','player_points']}
  h.reply(scores('totals_h1',[{name:'Over',point:0.5,price:2},{name:'Under',point:0.5,price:2}]),1,1)
  await h.collect(filters)
  assert.equal(h.calls[1].pathname,'/v4/sports/'+league+'/events')
  assert.equal(h.batches[0].series[0].market.id,'total|theodds:h1|0.5')
  h.reply(catalog,1,0)
  h.reply(scores('player_points',['A','B'].map(description=>({name:'Over',point:1,description,price:2}))),2,1)
  await h.collect(filters)
  const rows=h.batches[1].series
  assert.equal(rows.length,2)
  assert.ok(rows.every(s=>s.market.comparable===false))
  assert.notEqual(rows[0].market.id,rows[1].market.id)
  assert.equal(h.state.get(usage),2)
})

test('quota error does not retry and paid calls stop until the next UTC month',async()=>{
  const h=harness()
  h.reply(catalog,489,0)
  h.reply({message:'sensitive '+key},490,1,10,429)
  await assert.rejects(h.collect(),(err:Error)=>/429/.test(err.message)&&!err.message.includes(key))
  assert.equal(h.calls.length,2)
  assert.equal(h.state.get(usage),490)
  h.reply(catalog,490,0)
  await h.collect()
  assert.equal(h.calls.length,3)
  h.at(Date.parse('2026-07-01T10:00:00Z'))
  h.reply(catalog,0,0);h.reply([],0,0)
  await h.collect()
  assert.equal(h.calls.length,5)
  assert.equal(h.state.get('theodds:usage:2026-07'),0)
})
