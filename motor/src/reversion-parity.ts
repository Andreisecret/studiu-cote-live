// Resolve the same six fixtures by both archive query shapes, using only
// completed historical events. Compare time series, not just final winners.
import {join} from 'node:path'
import {readFileSync,existsSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {api} from './oddspapi.ts'
import {candidates} from './sampling.ts'
import {atomic} from './study.ts'
import {parseFr,protocol} from './reversion-data.ts'
import {simulate} from './fr-trials.ts'
import type {Context,Quote} from './types.ts'
import type {Store} from './store.ts'

export function fingerprint(quotes:Quote[]){
  const sorted=quotes.slice().sort((x,y)=>x.at-y.at||x.book.localeCompare(y.book)||x.outcome.localeCompare(y.outcome)||Number(y.active)-Number(x.active))
  const rows=sorted.map(q=>[q.at,q.changed,q.phase,q.book,q.role,q.outcome,q.active,q.odds,q.limit])
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}
export async function parity(ctx:Context,db:Store,key:string,root:string,reserve:number){
  const archive=join(root,'date','extins')
  const ids:string[]=JSON.parse(readFileSync(join(archive,'lot.json'),'utf8'))
  const {plan}=protocol(root)
  const client=api(ctx,key,reserve)
  const available=await client.account()
  if(!['bwin.fr','pmu','unibet.fr'].every(b=>available.includes(b)))throw Error('Surse indisponibile')
  const pool=candidates(db,true).filter(c=>ids.includes(c.fixtureId)&&/^id\d+$/.test(c.fixtureId)&&
    c.match.start>=Date.parse('2026-12-10T00:00Z')&&c.match.start<Date.parse('2026-12-18T00:00Z')&&
    existsSync(join(archive,c.fixtureId,'complete.json')))
  const selected=['NBA','NHL','NFL'].flatMap(league=>pool.filter(x=>x.match.league===league).slice(0,2))
  if(selected.length!==6)throw Error('Șase meciuri de control necesare.')
  const reports=[]
  for(const c of selected){
    const base=join(archive,c.fixtureId)
    const old=JSON.parse(readFileSync(join(base,'complete.json'),'utf8'))
    const previous:Quote[]=old.parts.filter((f:string)=>/^fr-\d+\.gz$/.test(f)).flatMap((f:string)=>
        JSON.parse(gunzipSync(readFileSync(join(base,f))).toString()))
    const response=await client.request('historical-odds',{fixtureId:c.fixtureId,bookmakers:'bwin.fr,pmu,unibet.fr'})
    const now=parseFr(c,response)
    const replay=(quotes:Quote[])=>simulate({match:old.match,market:old.market,quotes},plan).filter(t=>t.rule==='R')
    const original=fingerprint(previous),combined=fingerprint(now)
    reports.push({fixtureId:c.fixtureId,league:c.match.league,previous:previous.length,combined:now.length,
      originalDigest:original,combinedDigest:combined,samePrices:original===combined&&previous.length>0,
      sameDecisions:JSON.stringify(replay(previous))===JSON.stringify(replay(now))})
  }
  atomic(join(root,'rapoarte','reversie-comparatie.json'),JSON.stringify(reports,null,2))
  ctx.log(reports.filter(x=>x.samePrices).length+'/6 serii de cote identice · '+reports.filter(x=>x.sameDecisions).length+'/6 seturi de decizii identice.')
}