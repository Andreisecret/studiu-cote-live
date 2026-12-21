import {setTimeout as wait} from 'node:timers/promises'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {configFor,connect,saveCapture,snapshots,archive} from './outlier-feed.ts'
import {nichePlan,Queue} from './niche.ts'
import {Monitor,resultFrom,type Result} from './outlier-engine.ts'
import {atomic} from './study.ts'
import {writePage} from './outlier-page.ts'
import {readPoly} from './outlier-poly.ts'
import type {Context} from './types.ts'
import type {ReadMarket} from './outlier-types.ts'

function restore(root:string){
  const m=new Monitor(),pairs=new Monitor(true)
  for(const s of snapshots(root)){m.update(s);pairs.update(s)}
  const file=join(archive(root),'results.json')
  const results:Result[]=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):[]
  m.settle(results);pairs.settle(results)
  return {m,pairs,file,results}
}
export function reportScanner(root:string,at=Date.now()){
  const {m,pairs}=restore(root)
  m.expire(at);pairs.expire(at)
  writePage(root,m,at,false,undefined,pairs)
  return m
}

function reader(ctx:Context):ReadMarket{
  let failed=false
  return {now:ctx.now,signal:ctx.signal,fetch:async(url,options)=>{
    if(failed)throw Error('Serviciu indisponibil în această sesiune.')
    const u=new URL(url)
    const allowed=(options?.method??'GET')==='GET'
      ?u.origin==='https://gamma-api.polymarket.com'&&['/sports','/events/keyset'].includes(u.pathname)||
       u.origin==='https://clob.polymarket.com'&&/^\/clob-markets\/0x[\da-f]{64}$/i.test(u.pathname)
      :options?.method==='POST'&&url==='https://clob.polymarket.com/books'
    if(!allowed||u.username||u.password)throw Error('Rută de cotații nevalidă.')
    try{return await ctx.fetch(url,{...options,credentials:'omit',redirect:'error'})}
    catch(e){failed=true;throw e}
  }}
}

export async function scan(ctx:Context,key:string,root:string,maxCredits:number,n?:number,mode='scan',open=false){
  const cfg=configFor(root)
  const count=n??cfg.sessionCredits
  if(!Number.isSafeInteger(count)||count<1||count>cfg.sessionCredits)throw Error('Numărul cerut depășește limita sesiunii.')
  const {m,pairs,file,results}=restore(root)
  const feed=await connect(ctx,key,cfg,maxCredits)
  const direct=reader(ctx)
  const scopes=nichePlan(feed.active)
  const targeted=mode==='scan-follow'
  const covered=scopes.filter(k=>m.coverage.get(k)?.both.size)
  if(targeted&&!covered.length)throw Error('Nu sunt ligi cu piețe comune. Pornește întâi scan-niche.')
  const queue=mode==='scan-niche'||targeted?new Queue(targeted?covered:scopes):undefined
  const path=join(root,'rapoarte','scanner.html')
  const budget=Math.min(count,feed.available())
  if(budget<1)throw Error('Bugetul de credite este epuizat.')
  ctx.log('Unibet FR · Polymarket și Kalshi · simulare · cel mult '+budget+' credite · '+(queue?'cel puțin '+cfg.intervalSeconds+' s între citirile aceleiași ligi':'interval '+cfg.intervalSeconds+' s')+' · Ctrl+C pentru oprire.')
  let spent=0,i=0
  const checked=new Set<string>()
  try{
    while(spent<budget&&feed.available()>=1&&!ctx.signal.aborted){
      const next=queue?.next(ctx.now(),budget-spent)
      if(queue&&!next)break
      if(next&&next.due>ctx.now())await wait(next.due-ctx.now(),undefined,{signal:ctx.signal}).catch(()=>{})
      if(ctx.signal.aborted)break
      const scope=next?.scope??(mode==='scan-live'?'upcoming':feed.cycle[i%feed.cycle.length])
      const before=ctx.now()
      const snap=await feed.fetchBooks(scope)
      spent++;i++
      if(cfg.directPoly){
        const relevant=snap.games.filter(g=>g.refs.length===1).map(g=>g.match)
        const extra=await readPoly(direct,relevant)
        for(const game of snap.games)game.offers=extra.offers.filter(o=>o.matchId===game.match.id)
        snap.notes.push(...extra.notes)
      }
      snap.at=ctx.now();snap.duration=snap.at-before
      for(const g of snap.games)g.phase=g.match.start<=snap.at?'live':'pre'
      saveCapture(root,snap)
      const rows=m.update(snap),combos=pairs.update(snap)
      if(targeted||!next?.repeat)queue?.revisit(snap,[...rows,...combos],cfg.intervalSeconds)
      for(const r of combos.filter(r=>r.candidate))ctx.log('Pereche 1X2 · '+r.venue+' · '+r.match.home+' – '+r.match.away+' · '+r.basket!.map(l=>l.side).join('+')+' · net estimat '+(r.net*100).toFixed(2)+' pp')
      const matches=new Set(rows.map(r=>r.match.id))
      ctx.log([i,scope,snap.games.length+' meciuri',matches.size+' comparabile',rows.length+' prețuri',rows.filter(r=>r.candidate).length+' abateri favorabile',feed.available()+' credite utilizabile'].join(' · '))
      for(const r of rows.filter(r=>r.candidate))ctx.log(r.venue+' · '+r.match.home+' – '+r.match.away+' · '+r.side+' · net estimat '+(r.net*100).toFixed(2)+' pp · '+(r.block??r.source))
      for(const note of snap.notes)ctx.log(note)
      writePage(root,m,ctx.now(),true,feed.available(),pairs)
      if(i===1&&open&&process.platform==='win32')spawn('explorer.exe',[path],{windowsHide:false,stdio:'ignore'}).on('error',()=>ctx.log(path)).unref()
      // Keep at least one price check for any newly detected opportunity.
      if(budget-spent>=3&&feed.available()>=3&&!ctx.signal.aborted){
        const due=[...m.tickets.values(),...pairs.tickets.values()].filter(t=>t.status==='open'&&(!queue||scopes.includes(t.signal.match.league))&&ctx.now()-t.signal.match.start>=2*3600000&&
          ctx.now()-t.signal.match.start<72*3600000&&!checked.has(t.signal.match.league))
        if(due.length){
          const league=due[0].signal.match.league
          checked.add(league);spent+=2
          const scores=await feed.scores(league)
          for(const game of new Map(due.map(t=>[t.signal.match.id,t.signal.match])).values()){
            const finals=scores.filter(s=>'theodds:'+s.id===game.id)
            if(finals.length!==1)continue
            const result=resultFrom(game,finals[0],ctx.now())
            if(result&&!results.some(f=>f.match.id===game.id))results.push(result)
          }
          atomic(file,JSON.stringify(results))
          m.settle(results);pairs.settle(results)
        }
      }
      if(spent<budget&&feed.available()>=1)await wait(queue?1000:Math.max(1000,before+cfg.intervalSeconds*1000-ctx.now()),undefined,{signal:ctx.signal}).catch(()=>{})
    }
  }finally{
    m.expire(ctx.now());pairs.expire(ctx.now())
    writePage(root,m,ctx.now(),false,feed.available(),pairs)
    ctx.log(path)
  }
}