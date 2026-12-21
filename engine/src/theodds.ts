// Supplemental snapshots only. No account creation, subscription changes or order APIs.
// https://the-odds-api.com/liveapi/guides/v4/  (credits per market per ten named books)
import type { Context, Market, Match, OutcomeResult, Quote, Series } from './types.ts'
import { identifyBook } from './books.ts'

type Options = { maxCredits:number; markets:string[]; sports:string[] }
type Fixture = {
  id:string; sport_key:string; commence_time:string; home_team:string; away_team:string
  completed?:boolean; scores?:{name:string;score:string}[]
  bookmakers?:{key:string;markets:FeedMarket[]}[]
}
type Selection = { name:string; description?:string; price:number; point?:number; bet_limit?:number }
type FeedMarket = {key:string;last_update?:string;outcomes?:Selection[]}
type Pending = {match:Match; markets:Market[]; priority:number; seen:number}
type State = {tick:number; seen:Record<string,number>; pending:Record<string,Pending>; checked:Record<string,number>}
const hour=3_600_000
const books=['betclic_fr','netbet_fr','pmu_fr','unibet_fr','winamax_fr',
  'polymarket','kalshi','pinnacle','williamhill','draftkings']
const main=['h2h','totals','spreads']
const source='theodds'
const safe=(s:string)=>typeof s==='string' && /^[a-z0-9][a-z0-9_-]{0,119}$/i.test(s)
const busy=new Set<string>()

function header(r:Response,name:string) {
  const raw=r.headers.get('x-requests-'+name)
  return raw!==null && /^\d+$/.test(raw) ? Number(raw) : undefined
}

// Reserve before I/O (a timeout or an interruption may occur after billing).
// /sports is free and provides the shared account quota before any paid-in-credits request.
export function client(ctx:Context,key:string,maxCredits:number) {
  const usage='theodds:usage:'+new Date(ctx.now()).toISOString().slice(0,7)
  const cap=Math.min(500,Math.floor(maxCredits))
  let used=Number(ctx.get(usage)??0), left=0
  if(!Number.isSafeInteger(used)||used<0) throw new Error('Soldul local The Odds API nu este valid.')
  const available=()=>Math.min(cap-used,left)
  async function get<T>(path:string,cost:number,query:Record<string,string>={}):Promise<T> {
    if(ctx.signal.aborted || (cost && !(available()>=cost))) throw new Error('Cerere oprită. Buget insuficient sau oprire manuală.')
    if(cost && !usage.endsWith(new Date(ctx.now()).toISOString().slice(0,7)))
      throw new Error('Luna s-a schimbat. Verificarea soldului se va relua în runda următoare.')
    const url=new URL('https://api.the-odds-api.com/v4/sports'+path)
    url.search=new URLSearchParams({...query,apiKey:key}).toString()
    if(cost) ctx.set(usage,used+cost)
    let response:Response
    try { response=await ctx.fetch(url.href,{redirect:'error',signal:ctx.signal}) }
    catch { throw new Error('The Odds API nu a răspuns. Costul maxim rămâne rezervat.') }
    const remaining=header(response,'remaining'), serverUsed=header(response,'used'), actual=header(response,'last')
    if(cost===0 && path==='' && response.ok && (remaining===undefined || serverUsed===undefined))
      throw new Error('The Odds API nu a confirmat soldul. Nicio cerere cu credite.')
    used=Math.max(used+(actual??cost),serverUsed??0)
    left=remaining??Math.max(0,left-cost)
    ctx.set(usage,used)
    if(remaining!==undefined)ctx.set(usage+':remaining',remaining)
    if(!response.ok) throw new Error('The Odds API a răspuns cu HTTP '+response.status+'. Fără reîncercare în această rundă.')
    try { return await response.json() as T }
    catch { throw new Error('Răspuns JSON nevalid de la The Odds API.') }
  }
  return {get,available}
}

function fixture(e:Fixture):Match|undefined {
  const start=Date.parse(e.commence_time)
  if(!safe(e.id)||!safe(e.sport_key)||!e.home_team||!e.away_team||!Number.isFinite(start)||start<=0) return
  return {id:source+':'+e.id,sport:e.sport_key.split('_')[0],league:e.sport_key,home:e.home_team,away:e.away_team,start}
}

function line(match:Match,m:FeedMarket,o:Selection):{market:Market;outcome:string}|undefined {
  const pick=(id:string,outcomes:string[],outcome:string,comparable=true)=>({market:{id,outcomes,comparable},outcome})
  const side=o.name===match.home?'H':o.name===match.away?'A':o.name==='Draw'?'D':''
  const clock=match.sport==='soccer'?'reg':
    ['basketball','baseball','americanfootball','icehockey'].includes(match.sport)?'incl_ot':'match'
  // Keep the period and settlement rule in the identity. Even an exact score
  // for the full match must not be used to settle these earlier periods.
  const period=/^(h2h_3_way|h2h|spreads|totals)_(h[12]|q[1-4]|p[1-3]|1st_[1357]_innings)$/.exec(m.key)
  if(period) {
    const [,base,part]=period
    const tag='theodds:'+part
    if(base.startsWith('h2h') && side) {
      if(base==='h2h_3_way'||match.sport==='soccer'||m.outcomes?.some(x=>x.name==='Draw'))
        return pick('1x2|'+tag,['H','D','A'],side)
      return pick('h2h|'+tag,['H','A'],side)
    }
    if(base==='totals'&&Number.isFinite(o.point)&&['Over','Under'].includes(o.name))
      return pick('total|'+tag+'|'+o.point,['O','U'],o.name[0])
    if(base==='spreads'&&side&&side!=='D'&&Number.isFinite(o.point))
      return pick('ah|'+tag+'|'+(side==='A'?-o.point!:o.point),['H','A'],side)
    return
  }
  if(['team_totals','alternate_team_totals'].includes(m.key)) {
    const team=o.description===match.home?'H':o.description===match.away?'A':''
    if(team&&['Over','Under'].includes(o.name)&&Number.isFinite(o.point))
      return pick('team_total|'+clock+'|'+o.point+'|'+team,['O','U'],o.name[0],clock!=='match')
    return
  }
  if(m.key==='h2h'||m.key==='h2h_3_way') {
    if(!side) return
    if(m.key==='h2h_3_way'||match.sport==='soccer'||m.outcomes?.some(x=>x.name==='Draw'))
      return pick('1x2|reg',['H','D','A'],side)
    return pick('h2h|'+clock,['H','A'],side)
  }
  if(m.key==='btts' && ['Yes','No'].includes(o.name)) return pick('btts|reg',['Y','N'],o.name[0])
  if(m.key==='draw_no_bet' && side && side!=='D') return pick('ah|reg|0',['H','A'],side)
  if(m.key==='spreads'||m.key==='alternate_spreads') {
    if(side && side!=='D' && Number.isFinite(o.point))
      return pick('ah|'+clock+'|'+(side==='A'?-o.point!:o.point),['H','A'],side,clock!=='match')
    return
  }
  if(m.key==='totals'||m.key==='alternate_totals') {
    if(['Over','Under'].includes(o.name) && Number.isFinite(o.point))
      return pick('total|'+clock+'|'+o.point,['O','U'],o.name[0],clock!=='match')
    return
  }
  // Preserve unknown periods, participants and thresholds separately for review.
  // Never infer that a player prop settles the same way at all venues.
  const subject=encodeURIComponent(o.description??'')
  const id=['theodds',m.key,subject,o.point??''].join('|')
  return pick(id,[],o.name,false)
}

function snapshot(ctx:Context,events:Fixture[],markets:string[],state:State) {
  const at=ctx.now()
  const rows:Series[]=[]
  let usable=0
  for(const event of events) {
    const match=fixture(event)
    if(!match) continue
    const phase=match.start<=at?'live':'pre'
    const grouped=new Map<string,Series>()
    const current:Record<string,{id:string;outcome:string;book:string;market:Market}>={}
    for(const book of event.bookmakers??[]) {
      if(!books.includes(book.key)) continue
      const identity=identifyBook(book.key)
      for(const m of book.markets??[]) {
        if(!markets.includes(m.key)) continue // excludes automatically bundled lay prices
        // last_update is the last market check, NOT a bookmaker-wide price change.
        // Suspended markets may remain in the feed for up to 15 minutes.
        const checked=Date.parse(m.last_update??'')
        const fresh=checked<=at && at-checked<=(phase==='live'?45_000:300_000) && (phase==='pre'||checked>=match.start)
        for(const o of m.outcomes??[]) {
          if(!o.name || !Number.isFinite(o.price)) continue
          const part=line(match,m,o)
          if(!part) continue
          const {market,outcome}=part
          const series:Series=grouped.get(market.id)??{match,market,quotes:[]}
          grouped.set(market.id,series)
          if(!series.market.outcomes.includes(outcome)) series.market.outcomes.push(outcome)
          const limit=Number.isFinite(o.bet_limit) && o.bet_limit!>=0 ? o.bet_limit : undefined
          const q:Quote={...identity,outcome,odds:o.price,at,phase,scheduledOnly:phase==='live',observed:true,limit,
            active:fresh&&o.price>1&&limit!==0,checkedAt:Number.isFinite(checked)?checked:undefined}
          // Decimal indications and monetary limits do not establish executable bid/ask sizes.
          const id=JSON.stringify([market.id,book.key,outcome])
          if(current[id]) continue
          series.quotes.push(q)
          current[id]={id:market.id,outcome,book:book.key,market:series.market}
        }
      }
    }
    // Only close missing quotes within the same request scope. 'upcoming' is a partial list.
    const scope='theodds:open:'+event.id+':'+markets.join(',')
    const prior:typeof current=ctx.get(scope)??{}
    for(const [key,p] of Object.entries(prior)) {
      if(current[key]) continue
      const s:Series=grouped.get(p.id)??{match,market:p.market,quotes:[]}
      if(!s.market.outcomes.includes(p.outcome)) s.market.outcomes.push(p.outcome)
      s.quotes.push({...identifyBook(p.book),outcome:p.outcome,at,odds:0,active:false,phase,scheduledOnly:phase==='live',observed:true})
      grouped.set(p.id,s)
    }
    ctx.set(scope,current)
    let priority=0
    const old=state.pending[match.id]
    const seenMarkets=new Map(old?.markets.map(m=>[m.id,m]))
    for(const s of grouped.values()) {
      rows.push(s)
      const active=s.quotes.filter(q=>q.active)
      usable+=active.length
      const roles=new Set(active.map(q=>q.role))
      if(s.market.comparable && roles.has('fr') && roles.size>1) {
        priority=Math.max(priority,roles.size+(active.some(q=>q.limit)?1:0))
      }
      if(s.market.comparable&&!s.market.id.includes('|theodds:')) seenMarkets.set(s.market.id,s.market)
    }
    if(grouped.size) state.pending[match.id]={match,priority,seen:at,markets:[...seenMarkets.values()]}
  }
  const note=usable
    ? 'The Odds API · '+usable+' cote recente. Suma acceptată și ieșirea din poziție nu sunt confirmate.'
    : 'The Odds API · Nicio cotă activă și recentă pentru selecția verificată.'
  ctx.save({source,series:rows,note})
  ctx.log(note)
}

// Score feeds expose final scores, not the exact settlement terms of each operator.
// Avoid inferring regulation results in cup games, retirement cases or partial periods.
const domestic=/^soccer_(epl|efl_champ|germany_bundesliga2?|france_ligue_(one|two)|italy_serie_[ab]|spain_la_liga2?)$/
const finalScore=/^(basketball_nba|icehockey_nhl|baseball_mlb|americanfootball_nfl)$/
function grade(m:Market,h:number,a:number):Market['results'] {
  const [type,,line,team]=m.id.split('|')
  if(type==='1x2'||type==='h2h'||type==='btts') {
    const win=type==='btts'?(h&&a?'Y':'N'):h>a?'H':h<a?'A':'D'
    if(!m.outcomes.includes(win)) return
    return Object.fromEntries(m.outcomes.map(o=>[o,o===win?'WIN':'LOSE']))
  }
  const value=Number(line)
  if(!['ah','total','team_total'].includes(type)||!Number.isInteger(2*value)) return
  const total=type==='team_total'?(team==='H'?h:a):h+a
  const delta=type==='ah'?h-a+value:total-value
  const result=(x:number):OutcomeResult=>x===0?'PUSH':x>0?'WIN':'LOSE'
  return {[m.outcomes[0]]:result(delta),[m.outcomes[1]]:result(-delta)}
}

async function score(ctx:Context,api:ReturnType<typeof client>,state:State) {
  if(api.available()<2) return
  const now=ctx.now()
  const due=Object.values(state.pending).filter(({match:m,markets})=>m.start<now-3*hour &&
    (domestic.test(m.league)||finalScore.test(m.league)) &&
    markets.some(mk=>mk.id.includes(domestic.test(m.league)?'|reg':'|incl_ot')) &&
    (state.checked[m.league]??0)<now-4*hour).sort((a,b)=>a.match.start-b.match.start)[0]
  if(!due) return
  const sport=due.match.league
  state.checked[sport]=now
  const events=await api.get<Fixture[]>('/'+sport+'/scores',2,{daysFrom:'3'})
  const series:Series[]=[]
  for(const e of events) {
    const known=state.pending[source+':'+e.id]
    if(!known || !e.completed || e.sport_key!==sport || known.match.league!==sport) continue
    const match={...known.match,finished:true}
    const points=(team:string)=>e.scores?.find(s=>s.name===team)?.score
    const h=points(match.home), a=points(match.away)
    if(h==null||a==null||!/^\d+$/.test(h)||!/^\d+$/.test(a)) continue
    for(const market of known.markets) {
      if(!market.id.includes(domestic.test(sport)?'|reg':'|incl_ot')) continue
      const results=grade(market,+h,+a)
      if(results) series.push({match,market:{...market,results,settledAt:ctx.now()},quotes:[]})
    }
    delete state.pending[match.id]
  }
  ctx.save({source,series,note:'Rezultate deduse din scoruri finale pentru '+sport+': '+series.length+' piețe.'})
}

async function tick(ctx:Context,key:string,options:Options) {
  const api=client(ctx,key,options.maxCredits)
  const catalog=await api.get<{key:string;active:boolean;has_outrights:boolean}[]>('',0)
  if(!(api.available()>=1)) {ctx.log('The Odds API · Buget lunar epuizat.'); return}
  const now=ctx.now()
  const state:State=ctx.get('theodds:schedule')??{tick:0,seen:{},pending:{},checked:{}}
  const all=!options.sports.length || options.sports.includes('all') || options.sports.includes('*')
  const sports=catalog.filter(s=>safe(s.key) && s.active!==false && !s.has_outrights &&
    (all || options.sports.some(k=>k===s.key||s.key.startsWith(k+'_')))).map(s=>s.key)
  const upcoming=all || options.sports.includes('upcoming')
  if(!sports.length&&!upcoming) {ctx.log('The Odds API · Nicio competiție activă pentru filtrul ales.');return}
  for(const [id,p] of Object.entries(state.pending)) if(p.match.start<now-72*hour) delete state.pending[id]
  const tick=state.tick++
  const age=(sport:string)=>now-(state.seen[sport]??0)
  const priority=(p:Pending)=> p.priority * (p.seen>=now-hour?1:0.2) +
    (p.match.start<=now && p.match.start>=now-3*hour?6:Math.abs(p.match.start-now)<hour?3:0)
  const eligible=Object.values(state.pending).filter(p=>sports.includes(p.match.league) && p.match.start>=now-4*hour)
  const best=eligible.sort((a,b)=>priority(b)-priority(a)||age(b.match.league)-age(a.match.league))[0]
  const explore=sports.sort((a,b)=>age(b)-age(a))[0]
  const sport=upcoming && (tick%4===0||!explore)?'upcoming':
    tick%4!==3 && best && priority(best)>0?best.match.league:explore
  const requested=[...new Set(options.markets.filter(m=>safe(m)&&!m.endsWith('_lay')&&m!=='outrights'))]
  const auto=!options.markets.length||requested.includes('all')||options.markets.includes('*')
  if(!auto&&!requested.length) {ctx.log('The Odds API · Filtru de piețe nevalid.');return}
  const featured=auto?main:requested.filter(m=>main.includes(m))
  const extra=requested.filter(m=>!main.includes(m))
  const args={bookmakers:books.join(','),oddsFormat:'decimal',includeBetLimits:'true'}
  try {
    if(!featured.length || (best && (auto?tick%6===5 && api.available()>=2:extra.length && tick%2===1))) {
      const target=best?.match.league??explore
      if(!target) {ctx.log('The Odds API · Niciun eveniment pentru piețe suplimentare.');return}
      state.seen[target]=now
      const id=best?.match.id.split(':')[1] ??
        (await api.get<Fixture[]>('/'+target+'/events',0)).find(e=>fixture(e))?.id
      if(!id || !safe(id)) {ctx.log('The Odds API · Nu există meciuri pentru '+target+'.');return}
      const path='/'+target+'/events/'+id
      let candidates=extra
      if(auto) {
        const event=await api.get<Fixture>(path+'/markets',1,{bookmakers:args.bookmakers})
        const providers=new Map<string,Set<string>>()
        for(const b of event.bookmakers??[]) for(const m of b.markets??[]) {
          if(!books.includes(b.key)||!safe(m.key)||main.includes(m.key)||m.key.endsWith('_lay')) continue
          const roles=providers.get(m.key)??new Set<string>()
          providers.set(m.key,roles.add(identifyBook(b.key).role))
        }
        candidates=[...providers].filter(([,r])=>r.has('fr')&&r.size>1).map(([m])=>m).sort()
      }
      if(!candidates.length || api.available()<1) {ctx.log('The Odds API · Nicio piață suplimentară comună verificabilă.');return}
      const market=candidates[Math.floor(tick/(auto?6:featured.length?2:1))%candidates.length]
      const e=await api.get<Fixture>(path+'/odds',1,{...args,markets:market})
      snapshot(ctx,[e],[market],state)
    } else {
      state.seen[sport]=now
      const markets=featured.slice(0,Math.min(featured.length,api.available()))
      const events=await api.get<Fixture[]>('/'+sport+'/odds',markets.length,{...args,markets:markets.join(',')})
      snapshot(ctx,events,markets,state)
    }
    await score(ctx,api,state)
  } finally {ctx.set('theodds:schedule',state)}
}

export async function collectLive(ctx:Context,key:string,options:Options):Promise<void> {
  if(!key.trim()||!(options.maxCredits>=1)||ctx.signal.aborted) {ctx.log('The Odds API · Colectare inactivă.');return}
  if(busy.has(key)) {ctx.log('The Odds API · Verificare încă în curs.');return}
  busy.add(key)
  try {await tick(ctx,key,options)} finally {busy.delete(key)}
}
