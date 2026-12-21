import {mkdirSync,existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {gzipSync,gunzipSync} from 'node:zlib'
import {api} from './oddspapi.ts'
import {papiMatch,papiSeries} from './papiModel.ts'
import type {Candidate} from './sampling.ts'
import {leagues,nicheDefinition,readPilot} from './niche-history.ts'
import type {Context,Match,Quote,Series} from './types.ts'
import type {Store} from './store.ts'

type Item={fixtureId:string;sportId:number;match:Match}
type Client=ReturnType<typeof api>
const day=86400000
const anchor=Date.parse('2026-12-08T00:00:00Z')
const iso=(t:number)=>new Date(t).toISOString().replace('.000Z','Z')
function save(path:string,b:Buffer|string){
  writeFileSync(path+'.tmp',b)
  renameSync(path+'.tmp',path)
}
export const folder500=(root:string)=>join(root,'date','nisa500')
export function qualifies(x:Item){
  const m=x.match
  return x.sportId===10&&/^id10\d+$/.test(x.fixtureId)&&m?.id==='papi:'+x.fixtureId&&m.sport==='soccer'&&m.finished===true&&
    [m.start,m.actualStart,m.end].every(v=>v!=null&&Number.isSafeInteger(v)&&v>0)&&m.end!>m.actualStart!&&
    m.start>=anchor-13*8*day&&m.start<anchor+8*day&&
    leagues.some(([prefix,name])=>x.fixtureId.startsWith(prefix)&&m.league===name)
}
// Prespecify an independent sample, newest completed blocks first, ignoring prices,
// winners and profitability. The original 35 discovery fixtures cannot re-enter.
export function order500(items:Item[],prior:Set<string>){
  const distinct=new Map<string,Item>()
  const keys=new Set<string>()
  for(const x of items.filter(qualifies).sort((a,b)=>b.match.start-a.match.start||a.fixtureId.localeCompare(b.fixtureId))){
    const m=x.match,k=JSON.stringify([m.league,m.start,m.home,m.away])
    if(distinct.has(x.fixtureId)||keys.has(k))continue
    keys.add(k)
    if(!prior.has(x.fixtureId))distinct.set(x.fixtureId,x)
  }
  return [...distinct.values()]
}
async function catalog(ctx:Context,db:Store,client:Client,root:string,prior:Set<string>){
  const dir=folder500(root),path=join(dir,'catalog.json')
  if(existsSync(path))return JSON.parse(readFileSync(path,'utf8')) as Candidate[]
  const def=nicheDefinition(db)
  let items:Item[]=[]
  for(let i=0;i<=13;i++){
    const from=iso(anchor-8*i*day),to=iso(anchor+(1-i)*8*day)
    const cache='papi:fixtures:archive:lot-nisa-'+from+'-10'
    let rows:Item[]|undefined=ctx.get(cache)?.items
    if(!rows){
      if(!client.canCharge())throw Error('Rezerva de cereri a fost atinsă. Blocurile sunt salvate. Reia după reînnoirea cotei.')
      const data=await client.request('fixtures',{sportId:'10',from,to,statusId:'2',language:'en'})
      if(!Array.isArray(data))throw Error('Catalog de meciuri indisponibil.')
      rows=[]
      for(const row of data){
        const match=papiMatch(row)
        if(match?.finished&&Number(row.sportId)===10&&match.start>=Date.parse(from)&&match.start<Date.parse(to))
          rows.push({fixtureId:String(row.fixtureId),sportId:10,match})
      }
      ctx.set(cache,{at:ctx.now(),items:rows})
    }
    items=order500([...items,...rows],prior)
    ctx.log(from.slice(0,10)+' · '+rows.length+' rezultate în catalog · '+items.length+' meciuri noi eligibile')
    if(items.length>=575)break
  }
  if(items.length<500)throw Error('Catalog incomplet, '+items.length+' meciuri eligibile. Blocurile sunt salvate.')
  const list=items.map(x=>({...x,...def}))
  save(path,JSON.stringify(list))
  return list
}

export function parse500(c:Candidate,data:any,books:string[],outcomeId?:string){
  if(data===undefined)throw Error('Nu a fost disponibil istoricul.')
  if(data===null)return []
  const raw=data[c.fixtureId]??data
  if(!raw?.bookmakers||String(raw.fixtureId??c.fixtureId)!==c.fixtureId)throw Error('Istoric incompatibil cu meciul.')
  const only=Object.fromEntries(Object.entries(raw.bookmakers).filter(([b])=>books.includes(b)))
  const parsed=papiSeries(c.match,new Map([[c.marketId,c.definition]]),{bookmakers:only},null)
  const side=outcomeId?['H','D','A'][c.outcomeIds.indexOf(outcomeId)]:null
  return parsed.series.filter(s=>s.market.id==='1x2|reg'&&s.market.comparable).flatMap(s=>s.quotes)
    .filter(q=>books.includes(q.book)&&(!outcomeId||q.outcome===side))
}
export function archive500(root:string,id:string){
  if(!/^id10\d+$/.test(id))throw Error('ID invalid.')
  return join(folder500(root),id,'series.gz')
}
export function read500(root:string,c:Candidate){
  const f=archive500(root,c.fixtureId)
  if(!existsSync(f))return
  const s:Series=JSON.parse(gunzipSync(readFileSync(f)).toString())
  const m=s.match
  if(m.id!=='papi:'+c.fixtureId||m.start!==c.match.start||m.end!==c.match.end||m.actualStart!==c.match.actualStart||
     m.league!==c.match.league||m.home!==c.match.home||m.away!==c.match.away||s.market.id!=='1x2|reg'||!s.market.comparable)throw Error('Arhivă incompatibilă cu lotul.')
  return s
}
async function harvest(ctx:Context,client:Client,c:Candidate,root:string){
  const dir=join(folder500(root),c.fixtureId)
  mkdirSync(dir,{recursive:true})
  const pull=async(books:string[],outcomeId?:string):Promise<Quote[]>=>{
    const f=join(dir,books.join('-')+'-'+(outcomeId??'all')+'.gz')
    if(existsSync(f))return JSON.parse(gunzipSync(readFileSync(f)).toString())
    const query:Record<string,string>={fixtureId:c.fixtureId,bookmakers:books.join(',')}
    if(outcomeId)query.outcomeId=outcomeId
    for(let i=0;;i++){
      try {
        const data=await client.request('historical-odds',query)
        const rows=parse500(c,data,books,outcomeId)
        save(f,gzipSync(JSON.stringify(rows),{level:1}))
        return rows
      }catch(e){
        ctx.signal.throwIfAborted()
        if(i>=2||!/eroare de rețea|HTTP 5\d\d/.test(String(e)))throw e
        ctx.log('Răspuns temporar indisponibil. Reîncerc segmentul după o pauză.')
        await wait(10000*(i+1),undefined,{signal:ctx.signal})
      }
    }
  }
  let quotes:Quote[]=[]
  try{
    quotes=await pull(['unibet.fr','kalshi'])
  }catch(e){
    if(!/HTTP (400|413|422)|eroare de rețea|HTTP 5\d\d/.test(String(e)))throw e
    quotes=await pull(['unibet.fr'])
    for(const id of c.outcomeIds)quotes=quotes.concat(await pull(['kalshi'],id))
  }
  for(const id of c.outcomeIds)quotes=quotes.concat(await pull(['polymarket'],id))
  quotes.sort((a,b)=>a.at-b.at||Number(b.active)-Number(a.active))
  const s:Series={match:c.match,market:{id:'1x2|reg',comparable:true,outcomes:['H','D','A']},quotes}
  save(archive500(root,c.fixtureId),gzipSync(JSON.stringify(s),{level:2}))
  return s
}

export async function collect500(ctx:Context,db:Store,key:string,root:string,reserve:number,max:number){
  if(!Number.isSafeInteger(max)||max<0)throw Error('Limita de meciuri este invalidă.')
  const seen=new Set(readPilot(root).map(c=>c.fixtureId))
  const dir=folder500(root)
  mkdirSync(dir,{recursive:true})
  // Primul interval de opt zile provine din pilot. Rămân cel mult 13 noi.
  const client=api(ctx,key,reserve,{fixtures:13})
  const books=await client.account()
  if(!['unibet.fr','kalshi','polymarket'].every(b=>books.includes(b)))throw Error('Acces incomplet la surse.')
  const list=await catalog(ctx,db,client,root,seen)
  ctx.log(list.length+' candidați noi în șapte campionate.')
  if(max>list.length||list.some(c=>!qualifies(c)||c.marketId!=='101'||c.outcomeIds.join(',')!=='101,102,103')||
     new Set(list.map(c=>c.fixtureId)).size!==list.length)throw Error('Limita sau lista de meciuri este invalidă.')
  if(!max)return
  if(list.some(x=>seen.has(x.fixtureId)))throw Error('Lotul se suprapune cu pilotul.')
  const plan=join(dir,'plan.json')
  if(!existsSync(plan))save(plan,JSON.stringify({target:500,ids:list.map(x=>x.fixtureId),exclusions:[...seen],createdAt:ctx.now(),sizes:[10,50,100],delays:[5,10,20],grid:40,netFloor:.02,rawFloor:.05}))
  if(JSON.parse(readFileSync(plan,'utf8')).ids.join(',')!==list.map(x=>x.fixtureId).join(','))throw Error('Ordinea nu corespunde planului fixat.')
  for(const [i,c] of list.slice(0,max).entries()){
    ctx.signal.throwIfAborted()
    if(existsSync(archive500(root,c.fixtureId)))continue
    const s=await harvest(ctx,client,c,root)
    const counts=['unibet.fr','kalshi','polymarket'].map(b=>s.quotes.filter(q=>q.book===b&&q.phase==='live').length)
    save(join(dir,'progress.json'),JSON.stringify({count:i+1,target:max,last:ctx.now(),match:c.fixtureId,live:counts}))
    if(i<3||(i+1)%10===0||i+1===max)ctx.log((i+1)+'/'+max+' · '+c.match.league+' · observații live Unibet / Kalshi / Polymarket '+counts.join(' / '))
  }
}
