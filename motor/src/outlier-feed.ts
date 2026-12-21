import {readFileSync,mkdirSync,renameSync,writeFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {identifyBook} from './books.ts'
import {client} from './theodds.ts'
import type {Context,Match} from './types.ts'
import type {RefLine,Venue,ExchangeOffer} from './outlier-types.ts'

export type Config={version:string;intervalSeconds:number;sessionCredits:number;cycle:string[];books:string[];directPoly:boolean}
export type Selection='H'|'A'|'D'
export type Indication={venue:Venue;side:Selection;price:number;updated:number;limit?:number}
export type Board={match:Match;phase:'live'|'pre';threeWay:boolean;refs:RefLine[];indications:Indication[];offers:ExchangeOffer[]}
export type Capture={at:number;scope:string;games:Board[];notes:string[];available:number;duration:number;config:string}
type Fixture={id:string;sport_key:string;home_team:string;away_team:string;commence_time:string;
 bookmakers?:{key:string;markets?:{key:string;last_update?:string;outcomes?:{name:string;price:number;bet_limit?:number}[]}[]}[]}
const valid=(s:string)=>typeof s==='string'&&/^[a-z0-9_]{1,100}$/.test(s)
export function configFor(root:string):Config{
  const c:Config=JSON.parse(readFileSync(join(root,'scanner.json'),'utf8'))
  if(c.version!=='unibet-1'||!Array.isArray(c.cycle)||!c.cycle.length||!c.cycle.every(valid)||
    !Number.isSafeInteger(c.intervalSeconds)||c.intervalSeconds<40||c.intervalSeconds>600||
    !Array.isArray(c.books)||c.books.join(',')!=='unibet_fr,polymarket,kalshi'||
    !Number.isSafeInteger(c.sessionCredits)||c.sessionCredits<1||c.sessionCredits>490||typeof c.directPoly!=='boolean')throw Error('Configurația scanner.json nu este validă.')
  return c
}

export function asBoard(e:Fixture,at:number,books:string[]):Board|undefined{
  const start=Date.parse(e.commence_time)
  if(!valid(e.id)||!valid(e.sport_key)||!e.home_team||!e.away_team||e.home_team===e.away_team||
    !Number.isFinite(start)||start<at-12*3600_000||start>at+10*86400_000)return
  const match={id:'theodds:'+e.id,league:e.sport_key,sport:e.sport_key.split('_')[0],home:e.home_team,away:e.away_team,start}
  const threeWay=match.sport==='soccer'||match.sport==='handball'
  const refs:RefLine[]=[],indications:Indication[]=[]
  for(const book of e.bookmakers??[]){
    if(!['unibet_fr','polymarket','kalshi'].includes(book.key)||!books.includes(book.key))continue
    const id=identifyBook(book.key)
    const markets=book.markets?.filter(m=>m.key==='h2h')
    if(!markets||markets.length!==1)continue
    const market=markets[0],updated=Date.parse(market.last_update??'')
    if(!Number.isFinite(updated)||updated>at||!market.outcomes?.length)continue
    const prices=new Map<Selection,{price:number;bet_limit?:number}>()
    for(const o of market.outcomes){
      const side=o.name===match.home?'H':o.name===match.away?'A':o.name==='Draw'?'D':undefined
      if(!side||prices.has(side)||!Number.isFinite(o.price)||o.price<=1){prices.clear();break}
      prices.set(side,o)
    }
    const H=prices.get('H')?.price,A=prices.get('A')?.price,D=prices.get('D')?.price
    if(!H||!A||threeWay!==prices.has('D'))continue
    if(id.book==='unibet.fr'){
      refs.push({book:id.book,group:id.group,H,A,D,at:updated})
    }else if(id.role==='poly'||id.role==='kalshi'){
      for(const [side,o] of prices){
        const limit=Number.isFinite(o.bet_limit)&&o.bet_limit!>=0?o.bet_limit:undefined
        indications.push({venue:id.book as Venue,side,price:1/o.price,limit,updated})
      }
    }
  }
  return {match,phase:start<=at?'live':'pre',threeWay,refs,indications,offers:[]}
}

export function archive(root:string){return join(root,'date','scanner')}
export function saveCapture(root:string,snap:Capture){
  const dir=archive(root)
  mkdirSync(dir,{recursive:true})
  const file=join(dir,snap.at+'-'+snap.scope+'.json')
  writeFileSync(file+'.tmp',JSON.stringify(snap));renameSync(file+'.tmp',file)
}
export function* snapshots(root:string):Generator<Capture>{
  const dir=archive(root)
  if(!existsSync(dir))return
  for(const f of readdirSync(dir).filter(x=>/^\d{13}-[a-z0-9_]+\.json$/.test(x)).sort()){
    const s:Capture=JSON.parse(readFileSync(join(dir,f),'utf8'))
    if(!['outlier-1','unibet-1'].includes(s.config)||s.at+'-'+s.scope+'.json'!==f)throw Error('Captură incompatibilă.')
    // Old captures remain untouched on disk. Discard every other operator before replay.
    for(const g of s.games)g.refs=g.refs.filter(r=>r.book==='unibet.fr')
    yield s
  }
}

export async function connect(ctx:Context,key:string,conf:Config,maxCredits:number){
  const api=client(ctx,key,maxCredits)
  const leagues=await api.get<{key:string;active:boolean;has_outrights:boolean}[]>('',0)
  const active=new Set(leagues.filter(l=>l.active&&!l.has_outrights).map(l=>l.key))
  active.add('upcoming')
  const cycle=conf.cycle.filter(k=>active.has(k))
  if(!cycle.length)throw Error('Nu sunt competiții active în lista cerută.')
  return {cycle,active,available:api.available,fetchBooks:async(scope:string):Promise<Capture>=>{
    if(!active.has(scope)||!valid(scope))throw Error('Competiție nevalidă sau inactivă.')
    const before=ctx.now()
    const rows=await api.get<Fixture[]>('/'+scope+'/odds',1,{markets:'h2h',bookmakers:conf.books.join(','),oddsFormat:'decimal',includeBetLimits:'true'})
    const at=ctx.now()
    if(!Array.isArray(rows))throw Error('Răspuns de cote nevalid.')
    const games=rows.filter(e=>scope==='upcoming'||e.sport_key===scope).map(e=>asBoard(e,at,conf.books)).filter((b):b is Board=>!!b)
    if(new Set(games.map(g=>g.match.id)).size!==games.length)throw Error('Eveniment duplicat în aceeași captură.')
    return {scope,games,at,notes:[],available:api.available(),duration:at-before,config:conf.version}
  },
  async scores(league:string){
    if(!valid(league)||league==='upcoming'||!active.has(league)||api.available()<2)return []
    return api.get<{id:string;sport_key:string;home_team:string;away_team:string;commence_time:string;completed:boolean;scores?:{name:string;score:string}[]}[]>('/'+league+'/scores',2,{daysFrom:'3'})
  }}
}