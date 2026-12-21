import type {Match} from './types.ts'
import type {DirectData,ExchangeOffer,ReadMarket,Side} from './outlier-types.ts'

// Lectură anonimă. Singurul POST este interogarea documentată /books.
const gamma='https://gamma-api.polymarket.com'
const clob='https://clob.polymarket.com'
const leagues=new Map([['basketball_nba','nba'],['icehockey_nhl','nhl'],
  ['americanfootball_nfl','nfl'],['baseball_mlb','mlb']])
type Json=Record<string,any>
type Pair={condition:string;tokens:[string,string];home:number;terms:boolean;fee?:number;enabled?:boolean}
type Cache={sports?:Map<string,string>;expires:number;events:Map<string,{until:number;items:Json[]}>
  fees:Map<string,{until:number;value?:number}>;blocked?:string}
const sessions=new WeakMap<AbortSignal,Cache>()
const tolerance=15*60000
const canonical=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]/g,'')
const longNames=['trail blazers','maple leafs','red wings','blue jackets','golden knights',
  'red sox','white sox','blue jays']
function named(label:string,team:string){
  const full=canonical(team),name=canonical(label)
  const suffix=longNames.map(canonical).find(n=>full.endsWith(n))??canonical(team.trim().split(/\s+/).at(-1)!)
  return name.length>=3&&(name===full||name===suffix||
    name.replace(/^losangeles/,'la')===full.replace(/^losangeles/,'la'))
}
function values(v:unknown):string[]{
  try{
    const list=typeof v==='string'?JSON.parse(v):v
    return Array.isArray(list)&&list.every(s=>typeof s==='string')?list:[]
  }catch{return []}
}
function startTime(v:unknown){
  if(typeof v!=='string'||!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d(:?\d\d)?)$/.test(v))return NaN
  return Date.parse(v.replace(' ','T').replace(/([+-]\d\d)$/,'$1:00'))
}
function verified(league:string,text:string){
  const t=text.toLowerCase().replace(/[-\s]+/g,' ')
  if(/\b(exclud\w*|without|regulation only|regulation time only|does not include|not included|first half|first quarter|first period)\b/.test(t))return false
  const includes=(term:string)=>new RegExp('(?:includ(?:ing|es|ed)|counts?)[^.!?]{0,55}\\b'+term+
    '\\b|\\b'+term+'\\b[^.!?]{0,45}(?:included|counts?\\b)').test(t)
  if(league==='mlb')return includes('extra innings?')
  if(!includes('overtime'))return false
  if(league==='nhl')return includes('shoot ?outs?')
  // Un contract la 50/50 în caz de egalitate NFL se decontează altfel decât o miză rambursată.
  return league!=='nfl'||(/\btie\b/.test(t)&&/\brefund(ed)?\b/.test(t)&&!/50[ /]50/.test(t))
}
function coeff(rate:unknown,exponent:unknown){
  return typeof rate==='number'&&rate>=0&&rate<=1&&(rate===0||exponent===1)?rate:undefined
}
function pairFor(m:Json,e:Json,game:Match,league:string):Pair|undefined{
  if(!m||m.sportsMarketType!=='moneyline'||m.active!==true||m.closed!==false||m.archived||
     m.enableOrderBook!==true||m.acceptingOrders!==true||!/^0x[0-9a-f]{64}$/i.test(m.conditionId))return
  const times=[m.gameStartTime,m.eventStartTime,e.startTime].filter(v=>v!=null&&v!=='').map(startTime)
  if(!times.length||times.some(t=>!Number.isFinite(t)||Math.abs(t-game.start)>tolerance))return
  const labels=values(m.outcomes),tokens=values(m.clobTokenIds)
  if(labels.length!==2||tokens.length!==2||tokens[0]===tokens[1]||tokens.some(t=>!/^\d{1,78}$/.test(t)))return
  const home=labels.map(l=>named(l,game.home)),away=labels.map(l=>named(l,game.away))
  if(home[0]===home[1]||away[0]===away[1]||home[0]===away[0])return
  const fee=m.feesEnabled===false&&!m.feeSchedule?.rate?0:coeff(m.feeSchedule?.rate,m.feeSchedule?.exponent)
  const text=typeof m.description==='string'?m.description:''
  return {condition:m.conditionId,tokens:[tokens[0],tokens[1]],home:home.indexOf(true),
    terms:verified(league,text),fee,enabled:m.feesEnabled}
}

class Unavailable extends Error {}
async function request(ctx:ReadMarket,path:string,ids?:string[]){
  ctx.signal.throwIfAborted()
  const options:RequestInit={signal:ctx.signal,redirect:'error',credentials:'omit',cache:'no-store'}
  if(ids){
    if(path!==clob+'/books')throw Error('Ruta de citire este nevalidă.')
    options.method='POST'
    options.headers={'Content-Type':'application/json'}
    options.body=JSON.stringify(ids.map(token_id=>({token_id})))
  }
  const r=await ctx.fetch(path,options)
  if([401,403,429,451].includes(r.status))throw new Unavailable('HTTP '+r.status+' · acces sau frecvență restricționată. Colectarea s-a oprit.')
  if(!r.ok)throw Error('HTTP '+r.status)
  return r.json()
}
async function catalog(ctx:ReadMarket,cache:Cache){
  if(cache.sports&&cache.expires>ctx.now())return cache.sports
  const all=await request(ctx,gamma+'/sports')
  if(!Array.isArray(all))throw Error('Catalog nevalid.')
  const sports=new Map<string,string>()
  for(const s of all){
    const league=String(s?.sport).toLowerCase()
    if(/^\d+$/.test(String(s?.series)))sports.set(league,String(s.series))
  }
  cache.sports=sports;cache.expires=ctx.now()+3600000
  return sports
}
async function events(ctx:ReadMarket,cache:Cache,league:string,series:string,games:Match[]){
  const times=games.map(x=>x.start),low=Math.min(...times)-tolerance,high=Math.max(...times)+tolerance
  const key=[league,series,low,high].join('|')
  const prev=cache.events.get(key)
  if(prev&&prev.until>ctx.now())return prev.items
  const query=new URLSearchParams({series_id:series,closed:'false',limit:'100',
    start_time_min:new Date(low).toISOString(),start_time_max:new Date(high).toISOString()})
  const items:Json[]=[]
  for(let page=0;page<4;page++){
    const data=await request(ctx,gamma+'/events/keyset?'+query)
    if(!Array.isArray(data?.events))throw Error('Evenimente nevalide.')
    for(const e of data.events){
      if(!e||e.closed||e.archived||e.ended||e.active===false||!Array.isArray(e.markets))continue
      if(Array.isArray(e.series)&&e.series.length&&!e.series.some((s:Json)=>String(s.id)===series))continue
      if(typeof e.slug==='string'&&!e.slug.startsWith(league+'-'))continue
      items.push(e)
    }
    if(!data.next_cursor){
      cache.events.set(key,{items,until:ctx.now()+60000})
      return items
    }
    query.set('after_cursor',data.next_cursor)
  }
  throw Error('Catalog parțial.')
}
async function fees(ctx:ReadMarket,cache:Cache,p:Pair){
  if(p.fee!==undefined)return p.fee
  const old=cache.fees.get(p.condition)
  if(old&&old.until>ctx.now())return old.value
  const info=await request(ctx,clob+'/clob-markets/'+p.condition)
  if(!Array.isArray(info?.t)||!p.tokens.every(token=>info.t.some((x:Json)=>x.t===token)))return
  // Nu folosim indicatorii istorici mbf/tbf ca rate și nu presupunem cost zero
  // când Gamma contrazice absența curbei de comision din CLOB.
  const value=info.fd==null?(p.enabled===true?undefined:0):coeff(info.fd.r,info.fd.e)
  cache.fees.set(p.condition,{value,until:ctx.now()+300000})
  return value
}
function top(rows:unknown,ask:boolean){
  if(!Array.isArray(rows))return
  let best:{price:number;size:number}|undefined
  for(const r of rows){
    const price=Number(r?.price),size=Number(r?.size)
    if(!(price>0&&price<1&&Number.isFinite(size)&&size>0))continue
    if(!best||(ask?price<best.price:price>best.price))best={price,size}
  }
  return best
}
function offer(book:Json,p:Pair,id:string,at:number):ExchangeOffer|undefined{
  if(!book||book.market!==p.condition||!p.tokens.includes(book.asset_id))return
  const ask=top(book.asks,true),bid=top(book.bids,false)
  if(!ask||bid&&bid.price>=ask.price)return
  const stamp=Number(book.timestamp),sourceTime=stamp<1e11?stamp*1000:stamp
  if(!Number.isSafeInteger(sourceTime)||sourceTime<=0||sourceTime>at+5000||at-sourceTime>120000)return
  const side:Side=book.asset_id===p.tokens[p.home]?'H':'A'
  const note=[!p.terms?'Reguli de prelungire sau de egalitate neconfirmate.':'',
    p.fee===undefined?'Comision neconfirmat.':''].filter(Boolean).join(' ')
  return {matchId:id,venue:'polymarket',side,contract:book.asset_id,at,sourceTime,ask:ask.price,
    askSize:ask.size,bid:bid?.price,bidSize:bid?.size,verifiedTerms:p.terms,feeRate:p.fee,note:note||undefined}
}

export async function readPoly(ctx:ReadMarket,games:Match[]):Promise<DirectData>{
  const offers:ExchangeOffer[]=[],notes:string[]=[]
  const inputs=games.filter(g=>leagues.has(g.league)&&g.sport===g.league.split('_')[0]&&
    !g.finished&&Number.isSafeInteger(g.start)&&g.start>0)
  if(!inputs.length)return {offers,notes}
  if(!sessions.has(ctx.signal))sessions.set(ctx.signal,{expires:0,events:new Map(),fees:new Map()})
  const cache=sessions.get(ctx.signal)!
  ctx.signal.throwIfAborted()
  if(cache.blocked)return {offers,notes:[cache.blocked]}
  for(const store of [cache.events,cache.fees])for(const [k,v] of store)if(v.until<=ctx.now())store.delete(k)
  try{
    const sports=await catalog(ctx,cache)
    const candidates:{id:string;p:Pair}[]=[]
    for(const [key,league] of leagues){
      const selected=inputs.filter(g=>g.league===key),series=sports.get(league)
      if(!selected.length||!series)continue
      let all:Json[]
      try{all=await events(ctx,cache,league,series,selected)}
      catch(e){
        ctx.signal.throwIfAborted()
        if(e instanceof Unavailable)throw e
        notes.push('Polymarket · catalog indisponibil pentru '+league+'.')
        continue
      }
      for(const game of selected){
        const found:Pair[]=[]
        for(const e of all)for(const m of e.markets){
          const pair=pairFor(m,e,game,league)
          if(pair)found.push(pair)
        }
        if(found.length===1)candidates.push({id:game.id,p:found[0]})
      }
    }
    const tokens=new Map<string,{id:string;p:Pair}>()
    for(const c of candidates){
      if(candidates.some(d=>d!==c&&d.p.tokens.some(t=>c.p.tokens.includes(t))))continue
      try{c.p.fee=await fees(ctx,cache,c.p)}
      catch(e){ctx.signal.throwIfAborted();if(e instanceof Unavailable)throw e}
      for(const token of c.p.tokens)tokens.set(token,c)
    }
    const ids=[...tokens.keys()]
    for(let i=0;i<ids.length;i+=100){
      const slice=ids.slice(i,i+100)
      const books=await request(ctx,clob+'/books',slice)
      const at=ctx.now()
      if(!Array.isArray(books))throw Error('Registru nevalid.')
      for(const token of slice){
        const hits=books.filter(b=>b?.asset_id===token)
        if(hits.length!==1)continue
        const {id,p}=tokens.get(token)!
        const q=offer(hits[0],p,id,at)
        if(q)offers.push(q)
      }
    }
    if(!ids.length)notes.push('Polymarket · nicio piață moneyline identificată univoc.')
    else if(offers.length<ids.length)notes.push('Polymarket · '+(ids.length-offers.length)+' selecții fără ofertă recentă validă.')
  }catch(e){
    ctx.signal.throwIfAborted()
    const note='Polymarket · '+(e instanceof Unavailable?e.message:'Date publice indisponibile sau format neașteptat.')
    if(e instanceof Unavailable)cache.blocked=note
    notes.push(note)
  }
  return {offers,notes}
}
