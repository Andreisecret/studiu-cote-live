import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import type {Match} from './types.ts'

// Fixture Download autorizează extrase locale pentru uz personal necomercial.
// Termenii și atribuirea rămân lângă fiecare extras. Acesta nu este un flux live.
const sports={NBA:'basketball',NHL:'icehockey',NFL:'americanfootball'} as const
type League=keyof typeof sports
const leagues=Object.keys(sports) as League[]
const feed=(league:League)=>'https://fixturedownload.com/feed/json/'+league.toLowerCase()+'-2026'
const terms='https://fixturedownload.com/terms'
const credit='Fixture Download · personal and non-commercial use only'

type Game={
  MatchNumber:number; DateUtc:string; HomeTeam:string; AwayTeam:string
  HomeTeamScore:number|null; AwayTeamScore:number|null; Winner:string
}
type Archive={league:League;url:string;at:string;terms:string;credit:string;games:Game[]}
export type ScoreReference={
  start:number;source:string;homeScore:number;awayScore:number
  results:{H:'WIN';A:'LOSE'}|{H:'LOSE';A:'WIN'}
}

function stamp(value:string){
  return /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}Z$/.test(value)
    ? Date.parse(value.replace(' ','T')) : NaN
}
function team(name:string){
  return typeof name==='string'?name.normalize('NFD').replace(/\p{M}/gu,'')
    .toLowerCase().trim().replace(/\s+/g,' '):''
}
function identity(league:string,start:number,home:string,away:string){
  return JSON.stringify([league,start,team(home),team(away)])
}
function final(g:Game,source:string):ScoreReference|undefined{
  const {HomeTeamScore:h,AwayTeamScore:a}=g
  const start=stamp(g.DateUtc)
  if(!Number.isFinite(start)||!team(g.HomeTeam)||!team(g.AwayTeam)||team(g.HomeTeam)===team(g.AwayTeam))return
  if(h===null||a===null||!Number.isSafeInteger(h)||!Number.isSafeInteger(a)||h<0||a<0||h===a)return
  // Nu deducem o victorie de sezon regulat dintr-o egalitate NFL. Câștigătorul
  // declarat trebuie să coincidă cu scorul final, inclusiv prelungiri/departajare.
  if(team(g.Winner)!==team(h>a?g.HomeTeam:g.AwayTeam))return
  return {start,source,homeScore:h,awayScore:a,results:h>a?{H:'WIN',A:'LOSE'}:{H:'LOSE',A:'WIN'}}
}

/** Descărcare opțională, doar în memorie. Un singur flux public per ligă. */
export async function fetchScoreReference(league:League,from:number,to:number,signal?:AbortSignal):Promise<Archive>{
  if(!leagues.includes(league)||!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from>=to)
    throw Error('Ligă sau perioadă nevalidă pentru scoruri.')
  const url=feed(league)
  const response=await fetch(url,{redirect:'error',signal:signal??AbortSignal.timeout(20000)})
  if(!response.ok)throw Error('Fixture Download '+league+' · HTTP '+response.status)
  const raw:Game[]=await response.json()
  if(!Array.isArray(raw))throw Error('Nu am recunoscut formatul scorurilor '+league+'.')
  const games=raw.filter(g=>stamp(g.DateUtc)>=from&&stamp(g.DateUtc)<to&&
      Number.isInteger(g.HomeTeamScore)&&Number.isInteger(g.AwayTeamScore))
    .map(({MatchNumber,DateUtc,HomeTeam,AwayTeam,HomeTeamScore,AwayTeamScore,Winner})=>
      ({MatchNumber,DateUtc,HomeTeam,AwayTeam,HomeTeamScore,AwayTeamScore,Winner}))
  return {league,url,at:new Date().toISOString(),terms,credit,games}
}

/** Se aplică numai piețelor h2h|incl_ot ale meciurilor terminate. */
export function scoreLookup(archives:Archive[]){
  const index=new Map<string,ScoreReference|undefined>()
  for(const a of archives){
    if(!leagues.includes(a.league)||a.url!==feed(a.league)||!Array.isArray(a.games))
      throw Error('Arhivă locală de scoruri nevalidă.')
    for(const g of a.games){
      const key=identity(a.league,stamp(g.DateUtc),g.HomeTeam,g.AwayTeam)
      // O dublură, chiar cu același scor, nu este o identificare unică.
      index.set(key,index.has(key)?undefined:final(g,a.url))
    }
  }
  return (match:Match):ScoreReference|undefined=>{
    if(match.finished!==true||!Object.hasOwn(sports,match.league)||
      sports[match.league as League]!==match.sport||!Number.isSafeInteger(match.start))return
    const found=index.get(identity(match.league,match.start,match.home,match.away))
    return found&&{...found,results:{...found.results}}
  }
}

/** Nu efectuează cereri și nu modifică arhivele sau baza de cote. */
export function loadScoreReference(dir='date/score-reference'){
  const archives:Archive[]=[]
  for(const league of leagues){
    const file=join(dir,league+'.json')
    if(!existsSync(file))continue
    const archive:Archive=JSON.parse(readFileSync(file,'utf8'))
    if(archive.league!==league)throw Error('Liga nu corespunde numelui fișierului '+league+'.')
    archives.push(archive)
  }
  return scoreLookup(archives)
}
