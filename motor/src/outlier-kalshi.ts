import type {Match} from './types.ts'
import type {DirectData,ExchangeReader} from './outlier-types.ts'

// Kalshi Developer Agreement §§1, 3 și 3.1 se aplică inclusiv accesului anonim.
// https://assets.kalshi.com/Kalshi-Developer-Agreement.pdf
export const readKalshi:ExchangeReader=async()=>({
  offers:[], notes:['Kalshi direct este dezactivat. Acordul API nu permite colectarea pentru acest studiu.']
})

const series=new Map([
  ['basketball_nba','KXNBAGAME'],['icehockey_nhl','KXNHLGAME'],
  ['americanfootball_nfl','KXNFLGAME'],['baseball_mlb','KXMLBGAME']
])
type Row=Record<string,unknown>
const row=(x:unknown):x is Row=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const name=(x:unknown)=>typeof x==='string'?x.normalize('NFD').replace(/\p{M}/gu,'')
  .toLowerCase().trim().replace(/\s+/gu,' '):''
const stamp=(x:unknown)=>typeof x==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN
const decimal=(x:unknown)=>typeof x==='string'&&/^\d+(?:\.\d+)?$/.test(x)&&Number.isFinite(+x)?+x:NaN
const eastern=new Intl.DateTimeFormat('en-US',{
  timeZone:'America/New_York',year:'2-digit',month:'short',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
})

function identify(event:Row,game:Match,start:number,at:number){
  const key=series.get(game.league), home=name(game.home), away=name(game.away)
  if(!key||event.series_ticker!==key||!home||!away||home===away||game.finished||
     (game.end!=null&&at>=game.end)||!Number.isSafeInteger(game.start)||Math.abs(start-game.start)>900_000)return
  // Ora închiderii, ziua UTC sau orașul singur nu identifică partida.
  const title=name(event.title).replace(/(?: winner)?\??$/,'')
  if(title!==away+' at '+home)return
  const parts=Object.fromEntries(eastern.formatToParts(start).map(p=>[p.type,p.value]))
  const date=parts.year+parts.month.toUpperCase()+parts.day
  const clock=key==='KXMLBGAME'?parts.hour+parts.minute:''
  if(!Array.isArray(event.markets)||event.markets.length!==2||!event.markets.every(row))return
  const markets=event.markets
  const h=markets.find(m=>name(m.yes_sub_title)===home), a=markets.find(m=>name(m.yes_sub_title)===away)
  if(!h||!a)return
  const suffix=(m:Row)=>typeof m.ticker==='string'&&m.ticker.match(/-([A-Z]{2,4})$/)?.[1]
  const hc=suffix(h),ac=suffix(a)
  if(!hc||!ac||hc===ac||event.event_ticker!==key+'-'+date+clock+ac+hc)return
  for(const [m,code] of [[a,ac],[h,hc]] as const){
    if(m.ticker!==event.event_ticker+'-'+code||m.event_ticker!==event.event_ticker||
       m.market_type!=='binary'||m.is_provisional||m.status!=='active'||m.result||
       !(stamp(m.open_time)<=at&&at<stamp(m.close_time))||decimal(m.notional_value_dollars)!==1)return
    const rules=name(m.rules_primary)+' '+name(m.rules_secondary)
    if(!name(m.rules_primary)||/regulation (time )?only|exclud(?:es|ing) overtime|first (half|period|quarter|five innings)/.test(rules))return
  }
  return {game,H:h,A:a}
}

/**
 * Parser offline pentru exemple simulate de /events cu piețe și repere temporale.
 * https://docs.kalshi.com/api-reference/events/get-events
 * Fără rețea sau cache. Numele complete trebuie să coincidă în ordine. Contractele
 * nu sunt validate juridic prin titlu, deci rămân exclusiv indicative.
 */
export function parseKalshiSnapshot(payload:unknown,games:Match[],at:number):DirectData{
  const result:DirectData={offers:[],notes:[]}
  if(!row(payload)||!Array.isArray(payload.events)||!Array.isArray(payload.milestones)||
     !Number.isSafeInteger(at)||payload.cursor){
    result.notes.push('Exemplu Kalshi incomplet sau nevalid.')
    return result
  }
  const milestones=payload.milestones.filter(row)
  const matches=payload.events.filter(row).flatMap(event=>{
    if(event.mutually_exclusive!==true||typeof event.event_ticker!=='string')return []
    const links=milestones.filter(m=>m.category==='Sports'&&Array.isArray(m.primary_event_tickers)&&
      m.primary_event_tickers.includes(event.event_ticker))
    if(links.length!==1)return []
    const start=stamp(links[0].start_date)
    if(!Number.isFinite(start))return []
    const candidates=games.map(g=>identify(event,g,start,at)).filter(c=>c!==undefined)
    return candidates.length===1?[{event,pair:candidates[0]}]:[]
  })
  for(const {event,pair} of matches){
    if(matches.filter(m=>m.pair.game.id===pair.game.id).length!==1)continue
    const mult=event.fee_multiplier_override
    const feeRate=event.fee_type_override==='quadratic'&&typeof mult==='number'&&mult>0&&mult*.07<=1
      ?mult*.07:undefined
    for(const side of ['H','A'] as const){
      const m=pair[side]
      const ask=decimal(m.yes_ask_dollars), bid=decimal(m.yes_bid_dollars)
      const askSize=decimal(m.yes_ask_size_fp), bidSize=decimal(m.yes_bid_size_fp)
      if(!(bid>0&&bid<ask&&ask<1&&askSize>0&&bidSize>0))continue
      // updated_time este metadată de piață, nu timpul ultimei cotații.
      result.offers.push({matchId:pair.game.id,venue:'kalshi',side,contract:String(m.ticker),at,
        ask,bid,askSize,bidSize,feeRate,verifiedTerms:false,
        note:pair.game.league==='americanfootball_nfl'
          ?'NFL poate deconta egalitatea la 0,50 USD. Regula trebuie verificată.'
          :'Nu s-a verificat decontarea în caz de prelungiri, departajare sau întrerupere.'})
    }
  }
  if(!result.offers.length)result.notes.push('Nu există o potrivire unică cu bid, ask și volume pozitive.')
  return result
}
