import { setTimeout as wait } from 'node:timers/promises'
import type { Context, Match } from './types.ts'
import { identifyBook } from './books.ts'
import { papiMatch, papiSeries, papiResult } from './papiModel.ts'
import type { PapiDefinition, PapiSelection } from './papiModel.ts'

type Settings={days:number;maxEvents:number;live:boolean;reserve:number}
type Params=Record<string,string>
type Fixture={fixtureId:string;sportId:number;match:Match}
const day=86400000
const endpoint='https://api.oddspapi.io/v4/'
const iso=(ts:number)=>new Date(ts).toISOString().replace('.000Z','Z')
const daily=(time:number)=>iso(time).slice(0,10)
const seenSession=new WeakSet<AbortSignal>()
const knownRefs=['pinnacle','pinnacle+30','pinnacle+0','bet365','williamhill','betway','unibet','betsson']
const favorites=['winamax.fr','unibet.fr','pmu','pmu.fr','bet365.fr','betclic.fr','netbet.fr','bwin.fr','pokerstars.fr']

export function api(ctx:Context,key:string,keep:number,caps?:Readonly<Record<string,number>>){
  let remaining=0
  const allowance={...caps}
  let month=iso(ctx.now()).slice(0,7)
  const budget=()=>ctx.set('papi:budget',{month,remaining,reserve:keep})
  const request=async (name:string, params:Params={}):Promise<any>=>{
    const metered=name!=='account' && name!=='historical-odds'
    const cursor='papi:next:'+name
    const delay=name==='historical-odds'?3100:600
    for(let retry=0;retry<=1;retry++){
      ctx.signal.throwIfAborted()
      const pause=(ctx.get(cursor)??0)-ctx.now()
      if(pause>60000) throw Error('OddsPapi: limită de frecvență activă, reia mai târziu.')
      if(pause>0) await wait(pause,undefined,{signal:ctx.signal})
      // An exhausted request quota also blocks the free archive.
      if(metered && remaining<=keep) return undefined
      if(name!=='account' && remaining===0) return undefined
      if(metered){
        // Fiecare încercare, inclusiv după HTTP 429, consumă plafonul local.
        if(caps){
          if(!(allowance[name]>0))throw Error('OddsPapi: plafonul local de cereri pentru '+name+' a fost atins. Reia mai târziu.')
          allowance[name]--
        }
        remaining--
        budget()
      }
      ctx.set(cursor,ctx.now()+delay)
      let response:Response
      let data:any
      try{
        const q=new URLSearchParams({...params,apiKey:key})
        response=await ctx.fetch(endpoint+name+'?'+q,{redirect:'error',signal:ctx.signal})
        ctx.set(cursor,ctx.now()+delay)
        if(response.status===404 && ['historical-odds','fixtures','odds','settlements'].includes(name)) return null
        data=await response.json()
      }catch{
        ctx.signal.throwIfAborted()
        throw Error('OddsPapi: eroare de rețea sau răspuns invalid la '+name+'.')
      }
      if(response.ok) return data
      if(response.status===429){
        if(data?.error?.code==='RATE_LIMITED'){
          const ms=Math.max(delay,Number(data.error.retryMs)||0)
          ctx.set(cursor,ctx.now()+ms+100)
          if(retry===0 && ms<60000) continue
          throw Error('OddsPapi: prea multe cereri. Încearcă mai târziu.')
        }
        remaining=0;budget()
        throw Error('OddsPapi: cotă epuizată. Arhiva se va relua după resetare.')
      }
      throw Error('OddsPapi: HTTP '+response.status+' pentru '+name+'. Verifică cheia și accesul gratuit.')
    }
  }
  return {
    request,
    canCharge:()=>remaining>keep,
    async account(){
      const account=await request('account')
      const sub=account?.subscriptions?.find((s:any)=>s.is_active===true &&
        (!account.current_subscription_id || account.current_subscription_id===s.subscription_id))
      if(!sub || !Number.isInteger(sub.request_limit)||!Number.isInteger(sub.request_count)
          || sub.request_count<0 || sub.request_limit<0 || Number(sub.price??0)!==0){
        throw Error('OddsPapi: nu s-a putut confirma cota unui cont gratuit.')
      }
      month=iso(ctx.now()).slice(0,7)
      const prev=ctx.get('papi:budget')
      const actual=Math.max(0,sub.request_limit-sub.request_count)
      // Do not immediately spend a request twice if the provider counter lags behind.
      remaining=prev?.month===month && prev.remaining>0 ? Math.min(prev.remaining,actual) : actual
      budget()
      ctx.log('OddsPapi: '+remaining+' cereri rămase, rezervă '+keep+'.')
      if(!remaining) return []
      return Object.keys(sub.bookmakers??{})
    }
  }
}
type Client=ReturnType<typeof api>

function booksToCheck(available:string[]){
  const rank=(slug:string)=>{
    const i=favorites.indexOf(slug)
    return i<0?favorites.length:i
  }
  const french=available.filter(s=>identifyBook(s).role==='fr').sort((a,b)=>rank(a)-rank(b))
  const ref=knownRefs.filter(s=>available.includes(s))
  // Skip redundant aliases of one feed; choose at most three external reference brands.
  const groups=new Set<string>()
  const distinct=(slug:string)=>{
    const {book}=identifyBook(slug)
    if(groups.has(book)) return false
    groups.add(book)
    return true
  }
  const plain=[...french.filter(distinct),...ref.filter(distinct).slice(0,3)]
  const exchanges=available.filter(s=>['poly','kalshi'].includes(identifyBook(s).role)).filter(distinct)
  return {plain,exchanges,all:[...plain,...exchanges]}
}

export async function definitions(ctx:Context, api:Client){
  const key='papi:catalog'
  let cache=ctx.get(key)
  if(!cache || (ctx.now()-cache.at>7*day && api.canCharge())){
    const markets=await api.request('markets',{language:'en'})
    if(!Array.isArray(markets) || !markets.length) throw Error('OddsPapi: catalog indisponibil sau rezerva de credite a fost atinsă.')
    cache={at:ctx.now(),markets}
    ctx.set(key,cache)
  }
  const bySport=new Map<number,Map<string,PapiDefinition>>()
  for(const d of cache.markets as PapiDefinition[]){
    if(!bySport.has(d.sportId)) bySport.set(d.sportId,new Map())
    bySport.get(d.sportId)!.set(String(d.marketId),d)
  }
  return bySport
}

function rankFixtures(fixtures:Fixture[], live:boolean) {
  // Rotate between sports; prioritise events likely to be listed by both exchanges.
  const distribution=new Map<string,number>()
  const priority=(m:Match)=> /ligue 1\b|premier league|champions league|nba\b|nfl\b|mlb\b|nhl\b|atp\b|wta\b|la liga|serie a\b|bundesliga/i.test(m.league)?0:1
  const sorted=fixtures.slice().sort((a,b)=>priority(a.match)-priority(b.match)
    || (live?1:-1)*(a.match.start-b.match.start))
  const indexed=sorted.map(f=>{
    const count=distribution.get(f.match.sport)??0
    distribution.set(f.match.sport,count+1)
    return {f,count}
  })
  return indexed.sort((a,b)=>a.count-b.count).map(({f})=>f)
}

async function fixtureList(ctx:Context, api:Client, from:number, live:boolean):Promise<Fixture[]>{
  const cache='papi:fixtures:'+(live?'pre:':'archive:')+daily(from)
  const old=ctx.get(cache)
  const ttl=live?3600000:ctx.now()-from<2*day?6*3600000:7*day
  if(old && (ctx.now()-old.at<ttl || !api.canCharge())) return old.items
  const response=await api.request('fixtures',{from:iso(from),to:iso(from+day),language:'en',statusId:live?'0':'2'})
  if(response===undefined) return []
  if(response!==null && !Array.isArray(response)) throw Error('OddsPapi: format de meciuri necunoscut.')
  const list:Fixture[]=[]
  for(const raw of response??[]){
    if(Number(raw.statusId)!==(live?0:2) || (live && !raw.hasOdds)) continue
    const match=papiMatch(raw)
    if(match) list.push({fixtureId:String(raw.fixtureId),sportId:Number(raw.sportId),match})
  }
  const items=rankFixtures(list,live)
  ctx.set(cache,{at:ctx.now(),items})
  return items
}

type Progress={bookSets:string[]; targets:string[]; completed:string[]; graded:boolean; grades?:any; done?:boolean; retryAfter?:number
  missing?:Record<string,PapiSelection>; attempts?:number; preOnly?:boolean}
const startProgress=():Progress=>({bookSets:[],targets:[],completed:[],graded:false})
function remember(p:Progress,selections:Map<string,PapiSelection>){
  p.missing??={}
  for(const [key,s] of selections){
    if((s.market.results?.[s.code]??'UNDECIDED')==='UNDECIDED') p.missing[key]=s
    else delete p.missing[key]
  }
}
async function archive(ctx:Context,api:Client,f:Fixture, defs:Map<string,PapiDefinition>, books:ReturnType<typeof booksToCheck>){
  const {fixtureId,match}=f
  const stateKey='papi:progress:'+fixtureId
  const p:Progress=ctx.get(stateKey)??startProgress()
  const settle=async()=>{
    const grades=await api.request('settlements',{fixtureId})
    if(grades && String(grades.fixtureId)!==fixtureId) throw Error('OddsPapi: decontarea nu corespunde meciului.')
    p.attempts=(p.attempts??0)+1
    return grades
  }
  const finish=()=>{
    delete p.grades
    if(Object.keys(p.missing??{}).length && (p.attempts??0)<3) p.retryAfter=ctx.now()+day
    else {
      p.done=true
      if(Object.keys(p.missing??{}).length) ctx.log('OddsPapi: decontare incompletă după trei verificări pentru '+fixtureId+'.')
      delete p.missing
      delete p.retryAfter
    }
    ctx.set(stateKey,p)
  }
  // Recheck only selections for which a quote was actually saved. A missing
  // grade must never overwrite a settled one, or cause a full history replay.
  if(p.retryAfter && p.missing){
    if(p.retryAfter>ctx.now() || !api.canCharge()) return
    const grades=await settle()
    const changes=[]
    for(const [key,{market,mid,oid,pid,code}] of Object.entries(p.missing)){
      const result=papiResult(grades,mid,oid,pid)
      if(result==='UNDECIDED') continue
      changes.push({match,market:{...market,results:{[code]:result}},quotes:[]})
      delete p.missing[key]
    }
    if(changes.length) ctx.save({source:'oddspapi',series:changes,note:'Decontări • '+fixtureId})
    if(!p.preOnly || !match.finished) return finish()
    // A pre-match snapshot has now turned up in the archive discovery list.
    p.graded=true; p.grades=grades
    delete p.preOnly; delete p.retryAfter
    ctx.set(stateKey,p)
  }
  const pull=async (params:Params)=>{
    const raw=await api.request('historical-odds',{fixtureId,...params})
    if(!raw) return []
    const payload=raw[fixtureId]??raw
    if(String(payload.fixtureId??fixtureId)!==fixtureId || !payload.bookmakers)
      throw Error('OddsPapi: format istoric necunoscut pentru '+fixtureId+'.')
    // Only spend a settlement credit after seeing actual data for this event.
    if(!p.graded && Object.keys(payload.bookmakers).length && api.canCharge()){
      p.grades=await settle()
      p.graded=true
      ctx.set(stateKey,p)
    }
    const {series,targets,unmapped,selections}=papiSeries(match,defs,payload,p.grades)
    if(unmapped) ctx.log('OddsPapi: '+unmapped+' piețe sau selecții fără definiție pentru '+fixtureId+'.')
    if(series.length) ctx.save({source:'oddspapi',series,note:'Arhivă • '+fixtureId})
    remember(p,selections)
    return targets
  }
  // Legacy progress records did not retain selection identifiers.
  if(p.retryAfter){
    if(p.retryAfter>ctx.now() || !api.canCharge()) return
    p.graded=false; p.bookSets=[]; p.completed=[]; delete p.retryAfter
  }
  // No query with active=true: withdrawals must overwrite earlier active observations.
  for(let i=0;i<books.plain.length;i+=3){
    const labels=books.plain.slice(i,i+3).join(',')
    if(p.bookSets.includes(labels)) continue
    const targets=await pull({bookmakers:labels})
    p.targets=[...new Set([...p.targets,...targets])]
    p.bookSets.push(labels)
    ctx.set(stateKey,p)
  }
  // Some exchange feeds permit one outcome per request. Keep complete sets ahead
  // of exotic markets and resume the same queue on the next manual invocation.
  const ranks=new Map<string,number>()
  for(const d of defs.values()){
    const n=keyPriority(d)
    for(const o of d.outcomes??[]) ranks.set(String(o.outcomeId),n)
  }
  p.targets.sort((a,b)=>(ranks.get(a)??9)-(ranks.get(b)??9)||Number(a)-Number(b))
  const todo=p.targets.flatMap(id=>books.exchanges.map(book=>({id,book})))
    .filter(x=>!p.completed.includes(x.book+':'+x.id))
  const take=6
  for(const {book,id} of todo.slice(0,take)){
    await pull({bookmakers:book,outcomeId:id})
    p.completed.push(book+':'+id)
    ctx.set(stateKey,p)
  }
  if(todo.length<=take) finish()
  ctx.log('OddsPapi: '+match.home+' – '+match.away+', '+p.targets.length+' selecții cu ofertă franceză, '+Math.max(0,todo.length-take)+' cereri rămase pentru burse.')
}

function keyPriority(d:PapiDefinition){
  if(d.playerProp) return 7
  if(!['fulltime','result'].includes(d.period)) return 5
  if(/^(1x2|moneyline|winner|h2h)$/i.test(d.marketType) || /^(winner|match winner|full time result)/i.test(d.marketName)) return 0
  if(/both teams to score/i.test(d.marketName)) return 1
  return d.marketType==='totals'||d.marketType==='handicap'?2:3
}

export async function collectPapi(ctx:Context,key:string,options:Settings):Promise<void>{
  if(!key?.trim() || options.maxEvents<=0 || ctx.signal.aborted) return
  const {live}=options
  // The free plan has current pre-match snapshots only. No credit loop on live ticks.
  if(live){
    if(seenSession.has(ctx.signal) || ctx.now()-(ctx.get('papi:lastPre')??0)<6*3600000) return
    seenSession.add(ctx.signal)
    ctx.set('papi:lastPre',ctx.now())
  }
  const apiClient=api(ctx,key.trim(),Math.max(1,options.reserve||5))
  const books=booksToCheck(await apiClient.account())
  if(!books.plain.length){
    ctx.log('OddsPapi: fără cotă disponibilă sau fără surse comparabile în cont.')
    return
  }
  const catalog=await definitions(ctx,apiClient)
  if(live){
    const list=await fixtureList(ctx,apiClient,ctx.now(),true)
    const f=list.find(x=>x.match.start>ctx.now() && catalog.has(x.sportId))
    if(!f || !apiClient.canCharge()) return
    const raw=await apiClient.request('odds',{fixtureId:f.fixtureId,language:'en'})
    const at=ctx.now()
    if(!raw || String(raw.fixtureId)!==f.fixtureId || Number(raw.statusId)!==0 || at>=f.match.start) return
    const bookmakerOdds=Object.fromEntries(Object.entries(raw.bookmakerOdds??{}).filter(([slug])=>books.all.includes(slug)))
    const {series,selections}=papiSeries(f.match,catalog.get(f.sportId)!,{bookmakerOdds},null,at)
    if(series.length){
      ctx.save({source:'oddspapi',series,note:'Pre-meci • '+f.fixtureId})
      const stateKey='papi:progress:'+f.fixtureId
      const p:Progress=ctx.get(stateKey)??startProgress()
      remember(p,selections)
      p.preOnly=true
      p.retryAfter=f.match.start+8*3600000
      ctx.set(stateKey,p)
      const queue:Fixture[]=ctx.get('papi:queue')??[]
      ctx.set('papi:queue',[...queue.filter(x=>x.fixtureId!==f.fixtureId),f])
    }
    return
  }
  const days=Math.max(1,Math.floor(options.days))
  const today=Math.floor(ctx.now()/day)*day
  const offset=ctx.get('papi:cursorDate')===today?(ctx.get('papi:dayOffset')??0)%days:0
  const from=today-(offset+1)*day
  const list=await fixtureList(ctx,apiClient,from,false)
  // An unfinished exchange job can outlive the rolling discovery window.
  // Remember it with its fixture (not just a day offset) and rotate it to the
  // back of the queue after each pass. This works even when Windows restarts.
  const resume:Fixture[]=ctx.get('papi:queue')??[]
  const available=[...new Map([...resume,...list].filter(f=>catalog.has(f.sportId))
    .map(f=>[f.fixtureId,f])).values()]
  ctx.log('OddsPapi: '+daily(from)+', '+list.length+' meciuri, '+resume.length+' în curs de import.')
  const pending=available.map(f=>({f,p:ctx.get('papi:progress:'+f.fixtureId) as Progress|undefined}))
    .filter(({p})=>!p?.done && (!p?.retryAfter || p.retryAfter<=ctx.now() && apiClient.canCharge()))
  // Divide each pass between new events and previously started archive jobs.
  const started=pending.filter(x=>x.p)
  const fresh=pending.filter(x=>!x.p)
  const turn=ctx.get('papi:turn')??0
  const selected:Fixture[]=[]
  while(selected.length<options.maxEvents && (started.length||fresh.length)){
    const choosePrevious:boolean=started.length>0 && (!fresh.length || (selected.length+turn)%2===0)
    selected.push((choosePrevious?started:fresh).shift()!.f)
  }
  const queue=new Map(resume.filter(f=>!ctx.get('papi:progress:'+f.fixtureId)?.done)
    .map(f=>[f.fixtureId,f]))
  for(const f of selected){
    ctx.signal.throwIfAborted()
    ctx.set('papi:queue',[...new Map([[f.fixtureId,f] as const,...queue]).values()])
    await archive(ctx,apiClient,f,catalog.get(f.sportId)!,books)
    queue.delete(f.fixtureId)
    if(!ctx.get('papi:progress:'+f.fixtureId)?.done) queue.set(f.fixtureId,f)
    ctx.set('papi:queue',[...queue.values()])
  }
  ctx.set('papi:cursorDate',today)
  ctx.set('papi:dayOffset',(offset+1)%days)
  ctx.set('papi:turn',(turn+1)%2)
  if(!apiClient.canCharge()) ctx.log('OddsPapi: am păstrat rezerva. Cererile care consumă credite sunt în pauză.')
}
