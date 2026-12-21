import { identifyBook } from './books.ts'
import type { Match, Market, OutcomeResult, Quote, Series } from './types.ts'

export interface PapiDefinition {
  sportId:number; marketId:number; marketName:string; marketType:string
  marketLength:number; handicap?:number; period:string; playerProp:boolean
  outcomes:{ outcomeId:number;outcomeName:string }[]
}
type Row=Record<string,any>
const entries=(o:Row|undefined):[string,any][]=>Object.entries(o??{})
const stamp=(v:unknown)=>typeof v==='string' ? Date.parse(v) : NaN
const positive=(v:unknown)=>typeof v==='number' && Number.isFinite(v) && v>0
const resultSet=new Set(['WIN','LOSE','HALFWIN','HALFLOSS','PUSH','CANCELLED','UNDECIDED'])
const key=(s:string)=>String(s??'').toLowerCase().replace(/[^a-z0-9]/g,'')

export function papiMatch(f:Row):Match|undefined {
  const start=stamp(f.startTime), actual=stamp(f.trueStartTime), end=stamp(f.trueEndTime)
  const sport=key(f.sportName)
  if(!f.fixtureId || !start || !sport || !f.participant1Name || !f.participant2Name) return
  const m:Match={
    id:'papi:'+String(f.fixtureId), start, finished:Number(f.statusId)===2,
    sport:Number(f.sportId)===10?'soccer':sport,
    league:f.tournamentName || f.tournamentSlug || String(f.tournamentId),
    home:f.participant1Name, away:f.participant2Name
  }
  if(actual) m.actualStart=actual
  if(end && end>(actual||start)) m.end=end
  return m
}

function phase(m:Match, at:number):Quote['phase'] {
  if(!m.finished && at<m.start) return 'pre'
  // Arhiva fără start efectiv nu poate dovedi că meciul începuse.
  if(!m.actualStart) return at<m.start-3600000?'pre':'unknown'
  if(at<Math.min(m.start,m.actualStart)) return 'pre'
  if(at<m.actualStart || !m.end || at>=m.end) return 'unknown'
  return 'live'
}

// Conservăm identitatea furnizorului pentru tipurile de piață fără echivalent
// sigur. La handicap, pragul se referă la gazde. Numele perioadei este esențial.
function describe(d:PapiDefinition, sport:string, player:string) {
  const sel=d.outcomes.map(o=>String(o.outcomeId))
  const names=d.outcomes.map(o=>key(o.outcomeName))
  const type=key(d.marketType), label=key(d.marketName), period=String(d.period).toLowerCase()
  const map:Record<string,string>={'1':'H','2':'A',x:'D',home:'H',away:'A',draw:'D',team1:'H',team2:'A',
    over:'O',under:'U',yes:'Y',no:'N'}
  const codes=names.map(n=>Object.hasOwn(map,n)?map[n]:undefined)
  const shape=codes.slice().sort().join('')
  let id='papi|'+d.marketId+'|'+period+'|'+(d.handicap??'')+'|'+player
  let outcomes=sel
  const ft=period==='fulltime'
  const unit=ft?'reg':period==='result' && ['icehockey','basketball','americanfootball'].includes(sport)?'incl_ot':''
  const main=!d.playerProp && player==='0' && unit && codes.every(Boolean)
  const plain=label.replace(/inclovertime(andpenalties)?$/,'')
  if(main && ft && type==='1x2' && shape==='ADH' && /^(fulltimeresult|regulartimeresult|matchresult|1x2)$/.test(label)){
    id='1x2|reg'; outcomes=codes as string[]
  }else if(main && shape==='AH' && /^(winner|matchwinner|moneyline|matchresult)$/.test(plain) &&
       (unit==='incl_ot'||sport==='tennis')){
    id='h2h|'+(sport==='tennis'?'match':unit); outcomes=codes as string[]
  }else if(main && shape==='NY' && plain==='bothteamstoscore'){
    id='btts|'+unit; outcomes=codes as string[]
  }else if(main && shape==='OU' && /^(overunderfulltime|overunder|total|totalgoals|totalpoints)$/.test(plain)
        && Number.isFinite(d.handicap)){
    id='total|'+unit+'|'+d.handicap; outcomes=codes as string[]
  }else if(main && shape==='AH' && /^(asianhandicap|handicap|asianhandicapfulltime)$/.test(plain)
        && Number.isFinite(d.handicap)){
    id='ah|'+unit+'|'+d.handicap; outcomes=codes as string[]
  }
  // An outcome list by itself is insufficient to identify mutually exclusive selections.
  const comparable=Boolean(!id.startsWith('papi|') && d.period && d.marketName && (!d.playerProp || player!=='0')
      && sel.length===Number(d.marketLength) && sel.length>1 && new Set(sel).size===sel.length
      && !/(doublechance|multichance)/.test(label))
  return {id,outcomes,sel,comparable}
}

function exchange(q:Quote,meta:Row|undefined) {
  // „lay” este oferta de cumpărare a rezultatului opus.
  const buy=meta?.back?.[0], opposite=meta?.lay?.[0]
  if(positive(buy?.cents) && buy.cents<1 && positive(buy?.size)){
    q.ask=buy.cents; q.askSize=buy.size
  }
  if(positive(opposite?.cents) && opposite.cents<1 && positive(opposite?.size)){
    q.bid=1-opposite.cents; q.bidSize=opposite.size
  }
  if(q.ask && q.bid && q.bid>q.ask+1e-8) q.active=false
}

export type PapiSelection={mid:string;pid:string;oid:string;code:string;market:Market}
export function papiResult(grades:Row|null,mid:string,oid:string,pid:string):OutcomeResult{
  const r=grades?.markets?.[mid]?.outcomes?.[oid]?.players?.[pid]?.result
  return resultSet.has(r)?r as OutcomeResult:'UNDECIDED'
}

export function papiSeries(match:Match, defs:Map<string,PapiDefinition>, payload:Row, grades:Row|null, observedAt?:number){
  const observed=observedAt!==undefined
  const books=observed?payload?.bookmakerOdds:payload?.bookmakers
  const series=new Map<string,Series>()
  const selections=new Map<string,PapiSelection>()
  const targets=new Set<string>()
  let unmapped=0
  for(const [slug,book] of entries(books)){
    const ident=identifyBook(slug)
    if(ident.role==='other') continue
    for(const [mid,raw] of entries(book?.markets)){
      const d=defs.get(mid)
      if(!d?.outcomes?.length){ unmapped++; continue }
      for(const [oid,o] of entries(raw?.outcomes)){
        const index=d.outcomes.findIndex(v=>String(v.outcomeId)===oid)
        if(index<0){unmapped++;continue}
        for(const [pid,history] of entries(o?.players)){
          const {id,outcomes,sel,comparable}=describe(d,match.sport,pid)
          let s=series.get(id)
          if(!s){
            const market:Market={id,outcomes,comparable}
            if(grades){
              market.results={}
              sel.forEach((v,i)=>{
                market.results![outcomes[i]]=papiResult(grades,mid,v,pid)
              })
            }
            s={match,market,quotes:[]}
            series.set(id,s)
          }
          const before=s.quotes.length
          for(const row of (observed?[history]:Array.isArray(history)?history:[])){
            if(!row) continue
            const at=observedAt??stamp(row.createdAt)
            if(!at) continue
            const odds=Number.isFinite(row.price)&&row.price>1?row.price:0
            const active=odds>1 && row.active===true &&
              (!observed || (book.bookmakerIsActive===true && book.suspended===false && raw.marketActive===true))
            const q:Quote={...ident,at,phase:phase(match,at),observed,active,odds,outcome:outcomes[index]}
            const changed=stamp(row.bookmakerChangedAt)||stamp(row.changedAt)
            if(changed && changed<=at) q.changed=changed
            if(Number.isFinite(row.limit) && row.limit>=0) q.limit=row.limit
            if(ident.role==='poly'||ident.role==='kalshi') exchange(q,row.exchangeMeta)
            s.quotes.push(q)
            if(ident.role==='fr' && comparable && active) sel.forEach(v=>targets.add(v))
          }
          if(s.quotes.length>before) selections.set(JSON.stringify([mid,oid,pid]),{mid,oid,pid,code:outcomes[index],market:s.market})
        }
      }
    }
  }
  // Sursa păstrează microsecunde, iar baza locală milisecunde. Nu trata o
  // cotație drept disponibilă dacă în aceeași milisecundă a fost suspendată.
  for(const s of series.values()) s.quotes.sort((a,b)=>a.at-b.at||Number(b.active)-Number(a.active))
  return {series:[...series.values()].filter(s=>s.quotes.length),targets:[...targets],unmapped,selections}
}
