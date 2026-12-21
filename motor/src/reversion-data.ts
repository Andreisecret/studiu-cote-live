import {mkdirSync,writeFileSync,readFileSync,existsSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {api,definitions} from './oddspapi.ts'
import {papiMatch,papiSeries,papiResult} from './papiModel.ts'
import {simulate,type Plan} from './fr-trials.ts'
import {candidates,type Candidate} from './sampling.ts'
import {loadScoreReference} from './score-reference.ts'
import type {Context,Market,Series,Quote} from './types.ts'
import type {Store} from './store.ts'

const day=86400000
const books=['bwin.fr','pmu','unibet.fr']
const iso=(ts:number)=>new Date(ts).toISOString().slice(0,19)+'Z'
const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'))
function save(file:string,data:unknown){
  writeFileSync(file+'.tmp',Buffer.isBuffer(data)?data:JSON.stringify(data))
  renameSync(file+'.tmp',file)
}
export const specHashes={
  reversie:'07c12ae69fd14b87cc2ef554d3a3c2eef94eac434f2b2c229f724a444b59405f',
  'reversie-nba':'8e39d64220d9581bd4628c45bd91b09bba6800d89171f70f208d8f0ef345477d'
} as const
export type Cohort=keyof typeof specHashes
export function protocol(root:string,cohort:Cohort='reversie'){
  const spec=readFileSync(join(root,cohort+'.json'),'utf8').replaceAll('\r\n','\n')
  if(createHash('sha256').update(spec).digest('hex')!==specHashes[cohort])throw Error('Fișier de validare modificat.')
  const validation=JSON.parse(spec)
  const raw=readFileSync(join(root,'experimente.json'),'utf8').replaceAll('\r\n','\n')
  if(createHash('sha256').update(raw).digest('hex')!==validation.protocolSHA256)throw Error('Protocol FR modificat')
  const plan:Plan=JSON.parse(raw)
  if(plan.version!==validation.prior)throw Error('Versiune necunoscută')
  plan.phases=['live']
  return {validation,plan}
}
type Client=ReturnType<typeof api>
async function catalog(ctx:Context,db:Store,client:Client,dir:string,from:number,to:number,sports:number[]){
  const fn=join(dir,'lot.json')
  if(existsSync(fn))return read(fn) as Candidate[]
  await definitions(ctx,client)
  const fresh=new Set<string>()
  for(let t=from;t<to;t+=day*8)for(const sportId of sports){
    const cache='papi:fixtures:archive:lot-r-'+iso(t)+'-'+sportId
    let items=ctx.get(cache)?.items
    if(!items){
      if(!client.canCharge())throw Error('Rezervă atinsă înaintea completării catalogului.')
      const end=Math.min(to,t+day*8)
      const rows=await client.request('fixtures',{sportId:String(sportId),from:iso(t),to:iso(end),statusId:'2',language:'en'})
      if(!Array.isArray(rows))throw Error('Catalog indisponibil')
      items=[]
      for(const row of rows){
        const match=papiMatch(row)
        if(match?.finished && match.start>=t&&match.start<end&&Number(row.sportId)===sportId)
          items.push({fixtureId:String(row.fixtureId),sportId,match})
      }
      ctx.set(cache,{at:ctx.now(),items})
    }
    for(const row of items)fresh.add(row.fixtureId)
  }
  const eligible=candidates(db,true).filter(c=>fresh.has(c.fixtureId)&&/^id\d+$/.test(c.fixtureId)&&c.market==='h2h|incl_ot'&&
    c.match.start>=from&&c.match.start<to&&['studiu','extins'].every(old=>!existsSync(join(dir,'..',old,c.fixtureId,'complete.json'))))
  if(!eligible.length)throw Error('Nicio partidă eligibilă')
  save(fn,eligible)
  return eligible
}
export function parseFr(c:Candidate,data:any){
  const raw=data?.[c.fixtureId]??data
  if(raw&&(!raw.bookmakers||String(raw.fixtureId??c.fixtureId)!==c.fixtureId))throw Error('Identificator de meci incorect')
  const payload={bookmakers:Object.fromEntries(Object.entries(raw?.bookmakers??{}).filter(([b])=>books.includes(b)))}
  const parsed=papiSeries(c.match,new Map([[c.marketId,c.definition]]),payload,null)
  return parsed.series.filter(s=>s.market.id===c.market&&s.market.comparable).flatMap(s=>s.quotes)
}
async function priceHistory(client:Client,c:Candidate,base:string){
  const params={fixtureId:c.fixtureId,bookmakers:books.join(',')}
  const path=join(base,'fr-0.gz')
  if(existsSync(path))return JSON.parse(gunzipSync(readFileSync(path)).toString()) as Quote[]
  const data=await client.request('historical-odds',params)
  if(data===undefined)throw Error('Istoric indisponibil')
  const quotes=parseFr(c,data)
  save(path,gzipSync(JSON.stringify(quotes),{level:2}))
  return quotes
}
export function newMarket(c:Candidate):Market{
  return {id:c.market,comparable:true,outcomes:['H','A']}
}
export function readQuotes(dir:string,c:Candidate){
  if(!/^id\d+$/.test(c.fixtureId)||c.match.id!=='papi:'+c.fixtureId)throw Error('ID invalid')
  const file=join(dir,c.fixtureId,'fr-0.gz')
  if(existsSync(file))return JSON.parse(gunzipSync(readFileSync(file)).toString()) as Quote[]
}
export async function downloadReversion(ctx:Context,db:Store,key:string,root:string,max:number,reserve:number,cohort:Cohort='reversie'){
  if(!Number.isSafeInteger(max)||max<1||max>600)throw Error('Număr de partide invalid.')
  if(!Object.hasOwn(specHashes,cohort))throw Error('Lot nevalid.')
  const dir=join(root,'date',cohort)
  mkdirSync(dir,{recursive:true})
  const {plan,validation}=protocol(root,cohort)
  const lookup=loadScoreReference(join(root,'date','score-reference'))
  const client=api(ctx,key,reserve)
  const available=await client.account()
  if(!books.every(book=>available.includes(book)))throw Error('Verifică disponibilitatea celor trei case.')
  const all=await catalog(ctx,db,client,dir,Date.parse(validation.startUTC),Date.parse(validation.stopUTC),cohort==='reversie'?[11,15,14]:[11])
  const pending=all.filter(c=>!existsSync(join(dir,c.fixtureId,'complete.json'))).slice(0,max)
  ctx.log(all.length+' meciuri în lot · '+pending.length+' de preluat · NBA/NHL/NFL '+['NBA','NHL','NFL'].map(b=>all.filter(c=>c.match.league===b).length).join('/'))
  for(const [i,c] of pending.entries()){
    if(!/^id\d+$/.test(c.fixtureId)||c.match.id!=='papi:'+c.fixtureId)throw Error('Identificator nevalid')
    const base=join(dir,c.fixtureId)
    mkdirSync(base,{recursive:true})
    const quotes=await priceHistory(client,c,base)
    const s:Series={match:c.match,market:newMarket(c),quotes}
    const needed=simulate(s,plan).some(t=>t.rule==='R'&&t.buy!=null)
    let source=needed?'neconfirmat':'fără intrări'
    const ref=needed?lookup(s.match):undefined
    if(ref){
      s.market.results=ref.results
      source='Fixture Download'
    }else if(needed&&client.canCharge()){
      const grades=await client.request('settlements',{fixtureId:c.fixtureId})
      if(grades&&String(grades.fixtureId)===c.fixtureId){
        const [h,a]=c.outcomeIds.map(id=>papiResult(grades,c.marketId,id,'0'))
        s.market.results={H:h,A:a}
        if((h==='WIN'&&a==='LOSE')||(h==='LOSE'&&a==='WIN'))source='OddsPapi'
      }
    }
    save(join(base,'complete.json'),{match:s.match,market:s.market,parts:['fr-0.gz'],observations:quotes.length,retrieved:ctx.now(),source,needed})
    ctx.log((i+1)+'/'+pending.length+' · '+c.match.league+' · '+quotes.length+' observații · '+source)
  }
}