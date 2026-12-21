import {readFileSync,existsSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {cacheSeries} from './study-data.ts'
import {atomic,csv} from './study.ts'
import {simulate,type Plan,type Trial} from './fr-trials.ts'
import {reversionStats} from './reversion-stats.ts'
import {loadScoreReference,type ScoreReference} from './score-reference.ts'
import {protocol,specHashes,type Cohort} from './reversion-data.ts'
import {auditReversion} from './reversion-audit.ts'
import {diagnostics,priceResponse,type ResponseRow} from './reversion-diagnostics.ts'
import {reversionPage} from './reversion-page.ts'
import type {Market,Series} from './types.ts'
import type {Candidate} from './sampling.ts'

const iso=(n:number|null)=>n==null?null:new Date(n).toISOString()
const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'))
const digest=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex')
const unique=(items:string[])=>new Set(items).size
type Lot=Cohort|'explorare'|'control'
type Game={
  lot:Lot,id:string,league:string,start:number,actual:number,end:number,home:string,away:string,
  prices:number,live:number,liveBooks:number,comparable:boolean|null,pmu:number,bwin:number,unibet:number,source:string,checked:boolean,ref:boolean
}

export function grades(market:Market,source:string,ref:ScoreReference|undefined){
  if(market.id!=='h2h|incl_ot'||!market.comparable)throw Error('Piață incompatibilă')
  const h=market.results?.H,a=market.results?.A
  const binary=h==='WIN'&&a==='LOSE'||h==='LOSE'&&a==='WIN'
  if(binary){
    if(ref&&(ref.results.H!==h||ref.results.A!==a))throw Error('Conflict între decontare și scorul de referință.')
    return {market,source,checked:source==='OddsPapi'&&!!ref}
  }
  // An explicit void, push or unsettled status is never overridden by the scoreboard.
  if(market.results)return {market,source:'decontare incertă',checked:false}
  if(!ref)return {market,source,checked:false}
  return {market:{...market,results:ref.results},source:'Fixture Download',checked:false}
}

function evaluate(s:Series,source:string,lot:Lot,plan:Plan,ref:ScoreReference|undefined){
  const m=s.match
  const grade=grades(s.market,source,ref)
  const series={...s,market:grade.market,quotes:s.quotes.filter(q=>q.role==='fr'&&plan.books.includes(q.book))}
  const count=(b:string)=>series.quotes.filter(q=>q.book===b).length
  const game:Game={lot,id:m.id,league:m.league,start:m.start,actual:m.actualStart!,end:m.end!,home:m.home,away:m.away,
    prices:series.quotes.length,live:series.quotes.filter(q=>q.phase==='live').length,
    liveBooks:unique(series.quotes.filter(q=>q.phase==='live'&&q.active).map(q=>q.book)),comparable:null,
    pmu:count('pmu.fr'),bwin:count('bwin.fr'),unibet:count('unibet.fr'),source:grade.source,checked:grade.checked,ref:!!ref}
  const rows=simulate(series,plan).filter(t=>t.phase==='live'&&t.rule==='R')
  const base=rows.find(t=>t.scenario==='baza')!
  const path=priceResponse(series,base,plan)
  return {game,rows,path}
}
type Evaluated=ReturnType<typeof evaluate>
function cohort(name:string,part:Evaluated[],plan:Plan){
  const games=part.map(x=>x.game),all=part.flatMap(x=>x.rows),path=part.flatMap(x=>x.path)
  const count=(k:'pmu'|'bwin'|'unibet')=>games.filter(g=>g[k]>0).length
  const stats=reversionStats(all,plan)
  const basic=all.filter(t=>t.scenario==='baza')
  const ids=new Map(games.map(g=>[g.id,g]))
  const graded=basic.filter(x=>x.buy!=null).map(x=>ids.get(x.id)!)
  const withCost=stats.find(t=>t.mode==='hold'&&t.scenario==='baza')!
  const raw=stats.find(t=>t.mode==='hold'&&t.scenario==='fara_cost')!
  if(withCost.entries!==raw.entries||(withCost.net!=null&&raw.net!=null&&Math.abs(withCost.net+withCost.fees-raw.net)>1e-7))
    throw Error('Discrepanță de cost la păstrare')
  return {
    name,games:games.length,start:games.length?Math.min(...games.map(g=>g.start)):null,
    last:games.length?Math.max(...games.map(g=>g.start)):null,
    prices:games.reduce((n,g)=>n+g.prices,0),live:games.reduce((n,g)=>n+g.live,0),
    twoActive:games.filter(g=>g.liveBooks>=2).length,comparable:games.some(g=>g.comparable==null)?null:games.filter(g=>g.comparable).length,
    noLive:games.filter(g=>!g.live).length,pmu:count('pmu'),bwin:count('bwin'),unibet:count('unibet'),
    nba:games.filter(g=>g.league==='NBA').length,nhl:games.filter(g=>g.league==='NHL').length,nfl:games.filter(g=>g.league==='NFL').length,
    reference:games.filter(g=>g.ref).length,crossChecks:games.filter(g=>g.checked).length,
    official:graded.filter(g=>g.source==='OddsPapi').length,scoreOnly:graded.filter(g=>g.source==='Fixture Download').length,
    checked:graded.filter(g=>g.checked).length,diagnostics:diagnostics(all,path,plan.nominal),stats
  }
}
function journal(t:Trial,g:Game){
  return {...t,lot:g.lot,start:iso(t.start),end:iso(t.end),signal:iso(t.signal),buy:iso(t.buy),hedgeSignal:iso(t.hedgeSignal),exit:iso(t.exit),
    outcomeName:t.side==='H'?g.home:t.side==='A'?g.away:'',source:g.source,crossChecked:g.checked,
    firstCost:t.first*t.fee,firstTotal:t.first*(1+t.fee)}
}
function dashboard(items:Evaluated[],plan:Plan){
  const get=(name:Lot)=>items.filter(x=>x.game.lot===name)
  const main=get('reversie'),nba=get('reversie-nba'),all=[...main,...nba]
  const groups=[cohort('reversie',main,plan),cohort('reversie-nba',nba,plan),cohort('noi',all,plan),
    cohort('explorare',get('explorare'),plan),cohort('control',get('control'),plan),
    cohort('nba-total',all.filter(x=>x.game.league==='NBA'),plan)]
  const leagues=['NBA','NHL','NFL'].map(name=>cohort(name,main.filter(x=>x.game.league===name),plan))
  // For a price-source breakdown keep a complete five-scenario panel. The venue
  // is fixed by the signal before looking at any later measurements.
  const venues=plan.books.map(book=>cohort(book,main.filter(x=>x.rows[0].book===book),plan))
  const rows=items.flatMap(x=>x.rows.map(t=>({...t,cohort:x.game.lot,source:x.game.source,
    sideName:t.side==='H'?x.game.home:t.side==='A'?x.game.away:''})))
  return {groups,leagues,venues,rows}
}
export type Dashboard=ReturnType<typeof dashboard>
export type Group=Dashboard['groups'][number]
export type StudyInfo={
  expected:number,extraExpected:number,primaryComplete:boolean,extraComplete:boolean,hash:string,
  parity?:{total:number,prices:number,decisions:number},protocol:typeof specHashes,trialEngine:string,plan:Plan,audit:Awaited<ReturnType<typeof auditReversion>>
}
export async function runReversion(root:string){
  const {plan}=protocol(root)
  const data=join(root,'date'),report=join(root,'rapoarte')
  const score=loadScoreReference(join(data,'score-reference'))
  const items:Evaluated[]=[],dirs:string[]=[]
  const seen=new Set<string>(),expected:Record<Cohort,number>={reversie:0,'reversie-nba':0}
  const inputs=createHash('sha256')
  for(const key of ['reversie','reversie-nba'] as const){
    const base=join(data,key)
    if(!existsSync(join(base,'lot.json')))continue
    dirs.push(base)
    const {validation}=protocol(root,key)
    const candidates:Candidate[]=read(join(base,'lot.json'))
    const byId=new Map(candidates.map(x=>[x.match.id,x]))
    if(byId.size!==candidates.length)throw Error('Plan duplicat')
    expected[key]=byId.size
    for(const s of cacheSeries(base)){
      const m=s.match,c=byId.get(m.id)
      if(!c||seen.has(m.id)||JSON.stringify(c.match)!==JSON.stringify(m)||m.start<Date.parse(validation.startUTC)||
        m.start>=Date.parse(validation.stopUTC)||(key==='reversie-nba'&&m.league!=='NBA'))throw Error('Lot sau dată incompatibilă '+m.id)
      seen.add(m.id)
      const info=read(join(base,c.fixtureId,'complete.json'))
      const x=evaluate(s,info.source,key,plan,score(m))
      if(info.needed!==x.rows.some(t=>t.buy!=null))throw Error('Intrări diferite față de colectare '+m.id)
      inputs.update(JSON.stringify(s))
      items.push(x)
    }
  }
  const fresh=items.length
  if(!fresh)throw Error('Nu sunt meciuri noi complete.')
  for(const s of cacheSeries(join(data,'extins'))){
    const m=s.match
    if(m.start<Date.parse('2026-12-10T00:00Z')||m.start>=Date.parse('2026-12-18T00:00Z'))continue
    if(seen.has(m.id))throw Error('Meci reutilizat '+m.id)
    seen.add(m.id)
    const lot=m.start<Date.parse(plan.controlFromUTC)?'explorare':'control'
    items.push(evaluate(s,'OddsPapi',lot,plan,score(m)))
  }
  const stamps=items.map(x=>[x.game.league,x.game.start,x.game.home,x.game.away].join('|'))
  if(unique(stamps)!==items.length)throw Error('Meci duplicat după echipe și oră.')
  const audit=await auditReversion(dirs)
  if(!audit.ok||audit.completed!==fresh)throw Error('Verificarea independentă nu coincide. Verifică dacă preluarea este în curs.')
  const comparable=new Set(audit.comparable)
  for(const entry of items.slice(0,fresh)){
    entry.game.comparable=comparable.has(entry.game.id)
    if(!entry.game.comparable&&entry.rows.some(t=>t.signal!=null))throw Error('Semnal fără perechi comparabile')
  }
  const result=dashboard(items,plan)
  const [main,extra]=result.groups
  const info:StudyInfo={expected:expected.reversie,extraExpected:expected['reversie-nba'],
    primaryComplete:main.games===expected.reversie&&main.games>0,extraComplete:extra.games===expected['reversie-nba']&&extra.games>0,
    hash:inputs.digest('hex'),protocol:specHashes,trialEngine:digest(readFileSync(join(root,'src','fr-trials.ts'))),plan,audit}
  const file=(name:string)=>join(report,'reversie'+name)
  if(existsSync(file('-comparatie.json'))){
    const comparison:{samePrices:boolean,sameDecisions:boolean}[]=read(file('-comparatie.json'))
    info.parity={total:comparison.length,prices:comparison.filter(t=>t.samePrices).length,decisions:comparison.filter(t=>t.sameDecisions).length}
  }
  mkdirSync(report,{recursive:true})
  const {rows,...totals}=result
  atomic(file('.json'),JSON.stringify({info,...totals},null,2))
  csv(file('-jurnal.csv'),items.flatMap(x=>x.rows.map(t=>journal(t,x.game))))
  csv(file('-meciuri.csv'),items.map(({game:g})=>({...g,start:iso(g.start),actual:iso(g.actual),end:iso(g.end)})))
  const points:ResponseRow[]=items.flatMap(x=>x.path)
  csv(file('-preturi.csv'),points)
  csv(file('-scenarii.csv'),[...result.groups,...result.leagues,...result.venues].flatMap(g=>g.stats.map(({confirmedOnly,...s})=>({group:g.name,...s}))))
  atomic(file('.html'),reversionPage(info,result))
  return {newGames:fresh,official:main.official,entries:main.stats[0].entries,roi:main.stats[0].roi,extraEntries:extra.stats[0].entries,extraRoi:extra.stats[0].roi}
}