import {mkdirSync,writeFileSync,readFileSync,existsSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {api,definitions} from './oddspapi.ts'
import {papiMatch} from './papiModel.ts'
import {collectSelected} from './study-data.ts'
import {candidates} from './sampling.ts'
import type {Context} from './types.ts'
import type {Store} from './store.ts'

const day=86400000
const iso=(ts:number)=>new Date(ts).toISOString().slice(0,19)+'Z'
// Deterministic choice by fixture ID, independent of price history or outcomes.
export function stratify<T>(list:T[],n:number){
  if(list.length<=n)return list.slice()
  return Array.from({length:n},(_,i)=>list[Math.floor((i+.5)*list.length/n)])
}
export async function bulk(ctx:Context,db:Store,key:string,dir:string,max:number,reserve:number){
  if(!Number.isInteger(max)||max<1||max>150)throw Error('Selectează între 1 și 150 de meciuri.')
  const client=api(ctx,key,reserve)
  const access=await client.account()
  const books=['bwin.fr','unibet.fr','pmu'].filter(b=>access.includes(b))
  if(books.length!==3||!['kalshi','polymarket'].every(b=>access.includes(b)))throw Error('Catalog incomplet de operatori.')
  mkdirSync(dir,{recursive:true})
  const plan=join(dir,'lot.json')
  let ids:string[]=existsSync(plan)?JSON.parse(readFileSync(plan,'utf8')):[]
  const done=(id:string)=>existsSync(join(dir,id,'complete.json'))
  const pool=()=>candidates(db,true).filter(c=>c.market==='h2h|incl_ot'&&/^id\d+$/.test(c.fixtureId))
  if(!ids.length||ids.every(done)){
    await definitions(ctx,client)
    const end=ctx.get('bulk:before')??Math.floor(ctx.now()/day)*day-day
    const from=end-8*day
    for(const sportId of [11,15,14]){
      const cache='papi:fixtures:archive:lot-'+iso(from)+'-'+sportId
      if(ctx.get(cache))continue
      if(!client.canCharge())return
      const matches=await client.request('fixtures',{sportId:String(sportId),from:iso(from),to:iso(end),statusId:'2',language:'en'})
      if(!Array.isArray(matches))throw Error('Catalog indisponibil.')
      const items=[]
      for(const row of matches){
        const match=papiMatch(row)
        if(match?.finished && match.start>=from&&match.start<end&&Number(row.sportId)===sportId)
          items.push({fixtureId:String(row.fixtureId),sportId,match})
      }
      ctx.set(cache,{at:ctx.now(),items})
      ctx.log('Catalog sport '+sportId+' · '+items.length+' evenimente încheiate.')
    }
    const choices=pool().filter(c=>c.match.start>=from&&c.match.start<end&&!ids.includes(c.fixtureId)&&
      !existsSync(join(dir,'..','studiu',c.fixtureId,'complete.json')))
    ctx.log('Fereastra '+iso(from)+' – '+iso(end)+' · '+choices.length+' partide compatibile')
    // Put the first 72 spread across the entire window before the rest.
    const first=stratify(choices,72)
    ids=ids.concat([...first,...choices.filter(c=>!first.includes(c))].map(c=>c.fixtureId))
    writeFileSync(plan+'.tmp',JSON.stringify(ids));renameSync(plan+'.tmp',plan)
    ctx.set('bulk:before',from)
  }
  const options=new Map(pool().map(c=>[c.fixtureId,c]))
  if(ids.some(id=>!done(id)&&!options.has(id)))throw Error('Lipsesc metadate pentru un meci în curs. Verifică baza de date a proiectului.')
  const pending=ids.filter(id=>!done(id)&&options.has(id)).slice(0,max).map(id=>options.get(id)!)
  ctx.log(pending.length+' meciuri în această rulare. Pauză de minimum 3 secunde între cererile de istoric.')
  await collectSelected(ctx,client,dir,pending,books,c=>ids.indexOf(c.fixtureId)%6===2)
}