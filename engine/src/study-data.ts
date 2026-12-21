import {mkdirSync,writeFileSync,readFileSync,renameSync,existsSync,readdirSync} from 'node:fs'
import {gzipSync,gunzipSync} from 'node:zlib'
import {join} from 'node:path'
import type {Context,Market,Match,Quote,Series} from './types.ts'
import type {Store} from './store.ts'
import {api} from './oddspapi.ts'
import {papiSeries,papiResult} from './papiModel.ts'
import {candidates} from './sampling.ts'
import type {Candidate} from './sampling.ts'

type Meta={match:Match,market:Market,parts:string[],retrieved:number,observations:number}
function atomic(file:string,b:Buffer|string){
  writeFileSync(file+'.tmp',b)
  renameSync(file+'.tmp',file)
}
export const pilots=['id1100013273719948','id1500023472909962']
export async function downloadSample(ctx:Context,db:Store,key:string,dir:string,max:number,reserve:number){
  if(!Number.isInteger(max)||max<1||max>20)throw Error('Alege între 1 și 20 de meciuri pe sesiune.')
  const pool=candidates(db).filter(c=>c.market==='h2h|incl_ot'&&/^id\d+$/.test(c.fixtureId))
  const pending=pool.filter(x=>!existsSync(join(dir,x.fixtureId,'complete.json'))&&
    !existsSync(join(dir,'..','extins',x.fixtureId,'complete.json'))).slice(0,max)
  ctx.log(pool.length+' meciuri eligibile din catalog · '+pending.length+' de verificat. Ctrl+C păstrează fișierele încheiate.')
  if(!pending.length)return
  const client=api(ctx,key,reserve)
  const available=await client.account()
  if(!['polymarket','kalshi'].every(b=>available.includes(b)))throw Error('Accesul gratuit la ambele burse nu a fost confirmat.')
  const french=['bwin.fr','unibet.fr','pmu'].filter(b=>available.includes(b))
  if(!french.length)throw Error('Lipsesc sursele franceze din eșantion.')
  await collectSelected(ctx,client,dir,pending,french,()=>true)
}

export async function collectSelected(ctx:Context,client:ReturnType<typeof api>,dir:string,pending:Candidate[],french:string[],includeExchange:(c:Candidate)=>boolean){
  for(const [i,c] of pending.entries()){
    if(!client.canCharge()){ctx.log('Rezerva de cereri a fost atinsă.');break}
    const {fixtureId,marketId,match,definition,outcomeIds}=c
    ctx.signal.throwIfAborted()
    const base=join(dir,fixtureId)
    mkdirSync(base,{recursive:true})
    const parts:string[]=[]
    let observations=0
    const selections=new Map<string,string>()
    for(const outcomeId of outcomeIds){
      if(!/^\d+$/.test(outcomeId))throw Error('Selecție invalidă')
      for(const [label,bookmakers] of [['fr',french.join(',')],['kalshi','kalshi'],['polymarket','polymarket']]){
        if(label!=='fr'&&!includeExchange(c))continue
        ctx.signal.throwIfAborted()
        const part=label+'-'+outcomeId+'.gz'
        const path=join(base,part)
        let q:Quote[]
        if(existsSync(path)){
          q=JSON.parse(gunzipSync(readFileSync(path)).toString())
        }else{
          const data=await client.request('historical-odds',{fixtureId,bookmakers,outcomeId})
          if(data===undefined)throw Error('Nu a fost confirmat accesul la istoric.')
          const raw=data?.[fixtureId]??data
          if(raw&&(!raw.bookmakers||String(raw.fixtureId??fixtureId)!==fixtureId))throw Error('Arhiva nu corespunde partidei.')
          const payload={bookmakers:Object.fromEntries(Object.entries(raw?.bookmakers??{}).filter(([b])=>bookmakers.split(',').includes(b)))}
          const parsed=papiSeries(match,new Map([[marketId,definition]]),payload,null)
          q=parsed.series.filter(s=>s.market.id===c.market&&s.market.comparable).flatMap(s=>s.quotes)
          if(parsed.series.length&&!q.length)throw Error('Verifică definiția pieței '+marketId)
          atomic(path,gzipSync(JSON.stringify(q),{level:2}))
        }
        observations+=q.length
        if(q.length){
          const sides=new Set(q.map(x=>x.outcome))
          if(sides.size!==1)throw Error('Colectorul a primit mai multe selecții pentru o singură cerere.')
          selections.set(q[0].outcome,outcomeId)
        }
        parts.push(part)
      }
    }
    const market:Market={id:c.market,outcomes:['H','A'],comparable:true}
    if(selections.size===2 && client.canCharge()){
      const grades=await client.request('settlements',{fixtureId})
      if(grades&&String(grades.fixtureId)===fixtureId){
        market.results=Object.fromEntries([...selections].map(([side,id])=>[side,papiResult(grades,marketId,id,'0')]))
      }
    }
    const info:Meta={match,market,parts,observations,retrieved:ctx.now()}
    atomic(join(base,'complete.json'),JSON.stringify(info))
    ctx.log((i+1)+'/'+pending.length+' · '+match.league+' · '+match.home+' – '+match.away+' · '+observations+' observații.')
  }
}

export function* studySeries(db:Store,dir:string):Generator<Series>{
  for(const id of pilots){
    const row=db.db.prepare('select e.meta as game,m.meta as market,m.id as id from markets m join events e on e.id=m.event where m.event=? and m.name=?').get('papi:'+id,'h2h|incl_ot')
    if(!row)continue
    const quotes=db.db.prepare("select * from quotes where market=? and origin='archive' and (role in ('kalshi','poly') or book in ('bwin.fr','unibet.fr','pmu.fr')) order by at,id").all(row.id).map((q:any)=>({
      ...JSON.parse(q.extra),book:q.book,role:q.role,outcome:q.outcome,at:q.at,odds:q.odds,active:!!q.active,phase:q.phase,rowId:q.id
    }))
    yield {match:JSON.parse(String(row.game)),market:JSON.parse(String(row.market)),quotes}
  }
  yield* cacheSeries(dir)
}

export function* cacheSeries(dir:string):Generator<Series>{
  if(!existsSync(dir))return
  const list: {base:string,info:Meta}[]=[]
  for(const id of readdirSync(dir).filter(id=>/^id\d+$/.test(id)&&!pilots.includes(id))){
    const base=join(dir,id)
    if(!existsSync(join(base,'complete.json')))continue
    const info:Meta=JSON.parse(readFileSync(join(base,'complete.json'),'utf8'))
    if(info.match.id!=='papi:'+id)throw Error('Identificator de meci incorect')
    list.push({base,info})
  }
  for(const {base,info} of list.sort((a,b)=>a.info.match.actualStart!-b.info.match.actualStart!)){
    const quotes:Quote[]=[]
    for(const part of info.parts){
      if(!/^(fr|kalshi|polymarket)-\d+\.gz$/.test(part))throw Error('Nume de arhivă nevalid.')
      for(const q of JSON.parse(gunzipSync(readFileSync(join(base,part))).toString()))quotes.push(q)
    }
    if(quotes.length!==info.observations)throw Error('Arhivă incompletă.')
    yield {match:info.match,market:info.market,quotes}
  }
}
