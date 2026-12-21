import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseKalshiSnapshot,readKalshi} from '../src/outlier-kalshi.ts'
import type {Match} from '../src/types.ts'

// Exclusiv exemple sintetice, fără date de piață reale.
const sports=[
  ['basketball_nba','KXNBAGAME','Phoenix Suns','PHX','Golden State Warriors','GSW'],
  ['icehockey_nhl','KXNHLGAME','Montréal Canadiens','MTL','Minnesota Wild','MIN'],
  ['americanfootball_nfl','KXNFLGAME','Houston Texans','HOU','Pittsburgh Steelers','PIT'],
  ['baseball_mlb','KXMLBGAME','San Francisco Giants','SF','Atlanta Braves','ATL']
]
function example(i=0){
  const [league,series_ticker,away,a,home,h]=sports[i]
  const start_date='2026-06-17T01:15:00Z' // 16 iunie, 21:15 la New York
  const game:Match={id:'mock',sport:league.split('_')[0],league,away,home,start:Date.parse(start_date)}
  const at=game.start+60_000
  const event_ticker=series_ticker+'-26JUN16'+(i===3?'2115':'')+a+h
  const market=(yes_sub_title:string,code:string,bid:string,ask:string)=>({
    yes_sub_title,ticker:event_ticker+'-'+code,event_ticker,market_type:'binary',status:'active',
    notional_value_dollars:'1.0000',open_time:'2026-06-15T00:00:00Z',close_time:'2026-06-18T00:00:00Z',
    rules_primary:'Winner of the full game.',rules_secondary:'',yes_bid_dollars:bid,yes_ask_dollars:ask,
    yes_ask_size_fp:'12.75',yes_bid_size_fp:'8.00',volume_24h_fp:'8200.00'
  })
  const event={event_ticker,series_ticker,title:away+' at '+home+' Winner?',mutually_exclusive:true,
    markets:[market(away,a,'0.37','0.39'),market(home,h,'0.60','0.64')]}
  const milestone={category:'Sports',primary_event_tickers:[event_ticker],start_date}
  const data={events:[event],milestones:[milestone],cursor:''}
  return {game,at,event,milestone,data,parse:()=>parseKalshiSnapshot(data,[game],at).offers}
}

test('Kalshi este oprit chiar și cu meciuri eligibile, fără a apela rețeaua',async()=>{
  const {game,at}=example()
  let calls=0
  const result=await readKalshi({now:()=>at,signal:new AbortController().signal,
    fetch:async()=>{calls++;throw Error('rețea interzisă')}},[game])
  assert.equal(calls,0)
  assert.deepEqual(result.offers,[])
  assert.match(result.notes.join(' '),/dezactivat/)
})
test('cele patru ligi, dată Eastern, preț și volum YES separate pe fiecare parte',()=>{
  for(let i=0;i<4;i++){
    const {at,parse}=example(i)
    const offers=parse()
    assert.deepEqual(offers.map(q=>[q.side,q.bid,q.ask,q.bidSize,q.askSize]),[
      ['H',.60,.64,8,12.75],['A',.37,.39,8,12.75]
    ])
    assert.ok(offers.every(q=>q.at===at&&q.sourceTime===undefined&&!q.verifiedTerms&&q.feeRate===undefined))
    if(i===2)assert.match(offers[0].note!,/egalitatea/)
  }
})
test('nu atribuie o taxă specială fără o suprascriere explicită validă',()=>{
  const {parse,event}=example()
  Object.assign(event,{fee_type_override:'quadratic',fee_multiplier_override:2})
  assert.equal(parse()[0].feeRate,.14)
  Object.assign(event,{fee_type_override:'flat'})
  assert.equal(parse()[0].feeRate,undefined)
})
test('fără potrivire la inversare, oră nesigură, duplicate, program incomplet sau reguli incompatibile',()=>{
  for(const change of [
    ({game}:E)=>{[game.home,game.away]=[game.away,game.home]},
    ({game}:E)=>{game.start+=901_000},
    ({milestone}:E)=>{milestone.start_date='2026-06-17T01:15:00'},
    ({data}:E)=>{data.milestones=[]},
    ({data}:E)=>{data.events.push(data.events[0])},
    ({data}:E)=>{data.cursor='next'},
    ({event}:E)=>{event.markets[0].status='closed'},
    ({event}:E)=>{event.markets[1].rules_secondary='Regulation time only'},
    ({event}:E)=>{event.markets[1].yes_sub_title='Atlanta'},
    ({game}:E)=>{game.league='icehockey_nhl'},
    ({game}:E)=>{game.finished=true}
  ]){
    const e=example(3)
    change(e)
    assert.deepEqual(e.parse(),[],String(change))
  }
  const {game,at,data,milestone,parse}=example(3)
  assert.deepEqual(parseKalshiSnapshot(data,[game,{...game,id:'same'}],at).offers,[])
  game.start+=600_000
  assert.equal(parse().length,2)
  milestone.start_date=new Date(game.start).toISOString()
  assert.deepEqual(parse(),[]) // ora MLB din ticker nu mai corespunde
})
type E=ReturnType<typeof example>
test('nu substituie volume istorice, prețuri lipsă sau prețuri încrucișate',()=>{
  for(const bad of [{yes_bid_size_fp:'0'},{yes_ask_size_fp:undefined},{yes_bid_dollars:'0.39'},
    {yes_ask_dollars:'1.00'},{yes_ask_dollars:'9e-1'},{yes_bid_dollars:'-1'}]){
    const {event,parse}=example()
    Object.assign(event.markets[0],bad)
    assert.deepEqual(parse().map(q=>q.side),['H'])
  }
})
