import {niche} from './niche.ts'
import {detect,size,slip,minimumGap,minimumNet} from './outlier.ts'
import type {Board,Capture,Selection} from './outlier-feed.ts'
import type {Venue} from './outlier-types.ts'
import type {Match} from './types.ts'

type Phase=Board['phase']
export type Observation={
  at:number;phase:Phase;match:Match;venue:Venue;side:Selection
  quoteAt:number;referenceAt:number;decimal:number;price:number;prob:number;edge:number;net:number;fee:number
  basket?:{side:Selection;price:number;fee:number;limit?:number}[]
  candidate:boolean;source:'registru'|'agregat';contract?:string;limit?:number;volume?:number;bid?:number;block?:string
}
export type Ticket={
  signal:Observation;scope:string;status:'pending'|'cancelled'|'open'|'settled'
  reason:string;checked?:number;entry?:Observation;cost?:number;winner?:Selection;net?:number;closed?:number
}
export type Result={match:Match;winner:Selection;at:number}
export type Score={id:string;sport_key:string;home_team:string;away_team:string;commence_time:string;completed:boolean;scores?:{name:string;score:string}[]}
const expiry={live:100000,pre:180000}
const exchangeAge={live:30000,pre:60000}
const skew={live:40000,pre:90000}
const id=(match:Match,venue:Venue,phase:Phase)=>[match.id,venue,phase].join('|')
const sameMatch=(a:Match,b:Match)=>a.id===b.id&&a.league===b.league&&a.sport===b.sport&&a.start===b.start&&a.home===b.home&&a.away===b.away
const rights=(g:Board)=>g.threeWay
  ? /^soccer_(epl|france_ligue_one|italy_serie_a|spain_la_liga|germany_bundesliga)$/.test(g.match.league)||g.match.sport==='soccer'&&Object.hasOwn(niche,g.match.league)&&g.match.league!=='soccer_england_efl_trophy'
  : /^(basketball_(nba|wnba|ncaab|wncaab|nbl)|americanfootball_(nfl|ncaaf)|baseball_mlb|icehockey_nhl)$/.test(g.match.league)

export function observations(g:Board,at:number):Observation[]{
  const {match,phase,threeWay}=g
  if(phase!==(match.start<=at?'live':'pre'))return []
  const refs=g.refs.filter(r=>r.book==='unibet.fr')
  if(refs.length!==1)return []
  const ref=refs[0],choices:Selection[]=threeWay?['H','D','A']:['H','A']
  if(phase==='live'&&ref.at<match.start)return []
  const rows:Observation[]=[]
  for(const venue of ['polymarket','kalshi'] as Venue[])for(const side of choices){
    const offers=g.offers.filter(o=>o.matchId===match.id&&o.venue===venue&&o.side===side)
    const indications=g.indications.filter(i=>i.venue===venue&&i.side===side)
    if(offers.length>1||(!offers.length&&indications.length!==1))continue
    const o=offers[0],i=indications[0]
    const price=o?o.ask:i.price,quoteAt=o?o.sourceTime:i.updated
    if(quoteAt==null||!Number.isSafeInteger(quoteAt)||quoteAt>at||at-quoteAt>exchangeAge[phase]||
      Math.abs(ref.at-quoteAt)>skew[phase]||phase==='live'&&quoteAt<match.start||o&&(!Number.isSafeInteger(o.at)||o.at>at||quoteAt>o.at))continue
    const s=detect({at,phase,venue,side,threeWay,ask:price,bid:o?.bid,askSize:o?.askSize,
      feeRate:o?.feeRate,reference:refs},'unibet')
    if(!s)continue
    let block:string|undefined
    if(!rights(g))block='Reguli de decontare neverificate'
    else if(o){
      if(!o.contract||!o.verifiedTerms||o.feeRate==null)block='Contract, reguli sau comision neconfirmate'
      else if(o.askSize==null||o.askSize<size)block='Volum insuficient sau necunoscut'
      else if(!o.bid||o.ask-o.bid>.04+1e-10)block='Diferență cumpărare–vânzare prea mare sau necunoscută'
    }else if(i.limit==null||!Number.isFinite(i.limit)||i.limit+1e-10<size*(price+slip))block='Limită monetară insuficientă sau necunoscută'
    rows.push({match,phase,at,venue,side,quoteAt,referenceAt:ref.at,decimal:ref[side]!,price,
      prob:s.prob,edge:s.edge,net:s.net,fee:s.fee,candidate:s.outlier,
      source:o?'registru':'agregat',contract:o?.contract,bid:o?.bid,volume:o?.askSize,limit:o?undefined:i.limit,block})
  }
  return rows
}

// Separate research control. Hold ten contracts on each of the two remaining
// mutually exclusive outcomes. No short sale or invented price for a NO contract.
export function baskets(rows:Observation[]):Observation[]{
  const out:Observation[]=[]
  for(const excluded of rows){
    if(excluded.basket||excluded.match.sport!=='soccer'||excluded.source!=='agregat')continue
    const cohort=rows.filter(r=>!r.basket&&r.venue===excluded.venue&&sameMatch(r.match,excluded.match)&&
      r.phase===excluded.phase&&r.at===excluded.at&&r.referenceAt===excluded.referenceAt&&r.source==='agregat')
    if(cohort.length!==3||new Set(cohort.map(r=>r.side)).size!==3)continue
    const legs=cohort.filter(r=>r.side!==excluded.side)
    const [l,r]=legs
    const price=l.price+r.price,prob=l.prob+r.prob,edge=prob-price,fee=l.fee+r.fee,net=edge-fee-2*slip
    if(Math.abs(prob+excluded.prob-1)>1e-8||price<=0)continue
    const candidate=excluded.edge<=-minimumGap+1e-10&&edge+1e-10>=minimumGap&&net+1e-10>=minimumNet&&price+fee+2*slip<1
    out.push({...excluded,quoteAt:Math.min(...cohort.map(x=>x.quoteAt)),limit:undefined,
      block:l.block??r.block,candidate,price,edge,prob,fee,net,
      basket:legs.map(({side,price,fee,limit})=>({side,price,fee,limit}))})
  }
  return out
}

export function resultFrom(m:Match,s:Score,at:number):Result|undefined{
  if(!s.completed||!Array.isArray(s.scores)||s.scores.length!==2||at<=m.start||'theodds:'+s.id!==m.id||
    s.sport_key!==m.league||s.home_team!==m.home||s.away_team!==m.away||Date.parse(s.commence_time)!==m.start)return
  const get=(name:string)=>s.scores!.find(x=>x.name===name)?.score??''
  const h=get(m.home),a=get(m.away)
  if(!/^\d{1,4}$/.test(h)||!/^\d{1,4}$/.test(a)||+h===+a&&m.sport!=='soccer')return
  return {match:m,at,winner:+h>+a?'H':+a>+h?'A':'D'}
}

const cancel=(t:Ticket,reason:string,at:number)=>Object.assign(t,{status:'cancelled' as const,reason,checked:at})
export class Monitor {
  paired:boolean
  constructor(paired=false){this.paired=paired}
  tickets=new Map<string,Ticket>()
  rows:Observation[]=[]
  seen=new Map<string,Match>()
  coverage=new Map<string,{league:string;games:Set<string>;books:Set<string>;poly:Set<string>;kalshi:Set<string>;both:Set<string>;live:Set<string>;rounds:number}>()
  rounds=0
  last?:Capture
  expire(at:number){
    for(const t of this.tickets.values())if(t.status==='pending'){
      const s=t.signal,until=Math.min(s.at+expiry[s.phase],s.phase==='pre'?s.match.start:Infinity)
      if(at>=until)cancel(t,'Fereastră expirată sau meci început',until)
    }
  }
  stats(league:string){
    if(!this.coverage.has(league))this.coverage.set(league,{league,games:new Set(),books:new Set(),both:new Set(),live:new Set(),poly:new Set(),kalshi:new Set(),rounds:0})
    return this.coverage.get(league)!
  }
  update(c:Capture){
    if(this.last&&c.at<=this.last.at)throw Error('Capturile trebuie ordonate cronologic.')
    this.expire(c.at)
    const current:Observation[]=[]
    for(const league of c.scope==='upcoming'?new Set(c.games.map(g=>g.match.league)):[c.scope])this.stats(league).rounds++
    for(const g of c.games){
      this.seen.set(g.match.id,g.match)
      const base=observations(g,c.at)
      const rows=this.paired?baskets(base):base
      current.push(...rows)
      const info=this.stats(g.match.league)
      info.games.add(g.match.id)
      if(g.refs.some(r=>r.book==='unibet.fr'))info.books.add(g.match.id)
      if(rows.length){
        info.both.add(g.match.id)
        if(g.phase==='live')info.live.add(g.match.id)
        if(rows.some(r=>r.venue==='polymarket'))info.poly.add(g.match.id)
        if(rows.some(r=>r.venue==='kalshi'))info.kalshi.add(g.match.id)
      }
    }
    for(const t of this.tickets.values()){
      if(t.status!=='pending')continue
      const s=t.signal
      if(t.scope!==c.scope&&c.scope!==s.match.league&&!c.games.some(g=>g.match.id===s.match.id))continue
      const row=current.find(r=>sameMatch(r.match,s.match)&&s.phase===r.phase&&s.venue===r.venue&&s.side===r.side&&s.source===r.source&&s.contract===r.contract)
      if(!row||!row.candidate||row.block){
        cancel(t,row?.block??(row?'Abaterea a dispărut':'Piață absentă, schimbată sau expirată'),c.at)
        continue
      }
      // Cached prices cannot validate a signal. Both feeds must have refreshed after detection.
      if(row.quoteAt<s.at+5000||row.referenceAt<=s.at)continue
      Object.assign(t,{status:'open',reason:row.source==='agregat'?'Intrare orientativă':'Intrare simulată la ask',
        checked:c.at,entry:row,cost:size*(row.price+row.fee+slip*(row.basket?.length??1))})
    }
    for(const r of current){
      if(!r.candidate)continue
      const key=id(r.match,r.venue,r.phase)
      if(this.tickets.has(key))continue
      const t:Ticket={signal:r,scope:c.scope,status:'pending',reason:'Așteaptă două cotații noi'}
      if(r.block)cancel(t,r.block,c.at)
      this.tickets.set(key,t)
    }
    this.last=c;this.rounds++
    this.rows.push(...current)
    return current
  }
  settle(results:Result[]){
    for(const t of this.tickets.values()){
      if(t.status!=='open'||!t.entry||t.cost==null)continue
      const entry=t.entry
      const finals=results.filter(s=>sameMatch(s.match,entry.match)&&s.at>entry.at&&s.at>s.match.start)
      if(finals.length!==1)continue
      const f=finals[0]
      if(!['H','A','D'].includes(f.winner)||f.winner==='D'&&entry.match.sport!=='soccer')continue
      Object.assign(t,{status:'settled',reason:'Scor final · decontare ipotetică',winner:f.winner,closed:f.at,net:((entry.side===f.winner)!==!!entry.basket?size:0)-t.cost})
    }
  }
}