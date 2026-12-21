import {parseCSV} from './football.ts'
import {api} from './oddspapi.ts'
import {papiSeries} from './papiModel.ts'
import {join} from 'node:path'
import {readFileSync,writeFileSync,renameSync} from 'node:fs'
import type {Context,Match} from './types.ts'
import type {Store} from './store.ts'

export function matchRetail(db:Store,home:string,away:string,league:string,day:string){
  const name=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
    .replace(/^(acf|fc) | fc$/g,'').trim()
  const items=new Map<string,{match:Match,fixtureId:string}>()
  const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'})
  for(const row of db.db.prepare("select key from state where key like 'papi:fixtures:pre:%'").all()){
    for(const f of db.get(String(row.key)).items){
      const m:Match=f.match
      if(m.sport!=='soccer'||m.league!==league||name(m.home)!==name(home)||name(m.away)!==name(away)||date.format(m.start)!==day)continue
      items.set(f.fixtureId,f)
    }
  }
  if(items.size!==1)throw Error('Nu am găsit un singur meci compatibil în catalog.')
  return [...items.values()][0]
}

export async function compareDirect(ctx:Context,db:Store,key:string,dir:string,reserve:number){
  const [header,line]=parseCSV(readFileSync(join(dir,'direct.csv'),'utf8').replace(/^\uFEFF/,''))
  const row=Object.fromEntries(header.map((k,i)=>[k,line[i]]))
  if(row.market!=='1/N/2'||row.sport!=='soccer'||row.channel!=='retail')throw Error('Este necesar un reper fizic de fotbal 1X2.')
  const {match,fixtureId}=matchRetail(db,row.home,row.away,row.league,row.validationDeadlineParis.slice(0,10))
  if(ctx.now()>=match.start)throw Error('Meciul a început deja.')
  const def=ctx.get('papi:catalog').markets.find((m:any)=>m.sportId===10&&String(m.marketId)==='101')
  if(!def)throw Error('Lipsește definiția pentru 1X2.')
  const cl=api(ctx,key,reserve)
  const books=await cl.account()
  const requested=['unibet.fr','bwin.fr','pmu','winamax.fr','netbet.fr','bet365.fr','kalshi','polymarket','pinnacle','pinnacle+30'].filter(b=>books.includes(b))
  if(!requested.length||!cl.canCharge())throw Error('Fără surse disponibile ori buget insuficient.')
  const data=await cl.request('odds',{fixtureId,bookmakers:requested.join(','),language:'en'})
  const at=ctx.now()
  if(!data||String(data.fixtureId)!==fixtureId||Number(data.statusId)!==0||at>=match.start)throw Error('Cotele pre-meci sunt indisponibile.')
  const {series}=papiSeries(match,new Map([['101',def]]),data,null,at)
  const winner=series.find(s=>s.market.id==='1x2|reg'&&s.market.comparable)
  if(!winner)throw Error('Lipsește piața 1X2 comparabilă.')
  ctx.save({source:'oddspapi',series:[winner],note:'Verificare manuală FDJ · '+fixtureId})
  const table=['source,book,observedUTC,home,draw,away,pHome,pDraw,pAway']
  const add=(source:string,book:string,time:string,odds:number[])=>{
    if(!odds.every(o=>o>1&&Number.isFinite(o))||!/^[a-z0-9._-]+$/i.test(book))return
    const sum=odds.reduce((s,n)=>s+1/n,0)
    table.push([source,book,new Date(time).toISOString(),...odds,...odds.map(o=>(1/o/sum).toFixed(6))].join(','))
  }
  add('FDJ-retail','ParionsSport',row.readAtUtc,[row.homeOdds,row.drawOdds,row.awayOdds].map(Number))
  for(const book of new Set(winner.quotes.map(q=>q.book))){
    const q=winner.quotes.filter(q=>q.book===book&&q.active)
    if(q.length!==3)continue
    add('OddsPapi',book,new Date(at).toISOString(),['H','D','A'].map(k=>q.find(x=>x.outcome===k)?.odds??0))
  }
  const file=join(dir,'verificare.csv')
  writeFileSync(file+'.tmp','\uFEFF'+table.join('\r\n')+'\r\n')
  renameSync(file+'.tmp',file)
  ctx.log(match.home+' – '+match.away+' · '+(table.length-2)+' surse complete prin OddsPapi · reper separat FDJ.')
}
