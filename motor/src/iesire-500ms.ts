import {readFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
import {read500,folder500} from './niche500.ts'
import {nicheFinals} from './niche-finals.ts'
import {fee,interval} from './niche500-study.ts'
import {replayBoards} from './niche-replay.ts'
import {observations,type Observation} from './outlier-engine.ts'
import type {Series,Quote} from './types.ts'
import type {Venue} from './outlier-types.ts'
import type {Candidate} from './sampling.ts'
import {atomic,csv} from './study.ts'

const n=10, slip=.01, eps=1e-10
const sides=['H','D','A']
const venues:Venue[]=['polymarket','kalshi']
const targets=[.05,.10]
const valid=(q:Quote)=>q.active&&q.odds>1&&Number.isFinite(q.odds)&&(q.changed??q.at)<=q.at&&(q.checkedAt??q.at)<=q.at
const full=(q:Quote)=>valid(q)&&Number.isFinite(q.limit)&&q.limit!+eps>=n*(1/q.odds+slip)
const buy=(v:Venue,p:number)=>n*(p+slip)+fee(v,n,p)
const sale=(v:Venue,p:number)=>n*(p-slip)-fee(v,n,p)
const iso=(x:number)=>new Date(x).toISOString()
const tests=['last','limit','spread1','spread2','spread4','persistent','hedge','hedgeAll','active3','depthCheck','tight','slow','sellNow'] as const
type Exit=typeof tests[number]
type Entry={id:string;side:string;venue:Venue;at:number;cost:number}
type Hit={ms:number;received:number;extra:number}
type Hits=Partial<Record<Exit,Hit>>
const pay=(q:Quote)=>1/q.odds

// Publication timestamps only. The sell book is NOT present in this archive.
// "last" models a taker sale based on the next qualifying back quote, net of
// exit costs. "limit" credits the minimum net target only, with no price improvement.
// The other two H/D/A back prices are used solely for distinct hedging tests.
export function exits(entry:Entry,quotes:Quote[],target:number):Hits{
  const {venue:v,cost,side,at}=entry
  const hits:Hits={}
  const state=new Map<string,Quote>()
  const hurdle=cost*(1+target)
  let since:number|undefined,stable:number|undefined
  let firstQuote=true
  for(let i=0;i<quotes.length;){
    const t=quotes[i].at
    let changed=false,other=false
    do{
      const q=quotes[i++]
      state.set(q.outcome,q)
      if(q.outcome===side)changed=true
      else other=true
    }while(i<quotes.length&&quotes[i].at===t)
    if(t<=at)continue
    const ms=t-at
    if(changed){
      const q=state.get(side)!
      if(valid(q)&&(q.checkedAt??t)>at){
        const p=pay(q),received=sale(v,p)
        const book=sides.map(k=>state.get(k))
        const complete=book.every(r=>r&&valid(r)&&t-r.at<=30000)
        const total=complete?book.reduce((a,r)=>a+pay(r!),0):Infinity
        const quality=complete&&book.every(r=>full(r!)&&t-r!.at<=5000)&&total>=.99&&total<=1.05
        if(quality&&p>.02&&sale(v,p-.02)+eps>=hurdle){
          stable??=t
          if(t-stable>=500)hits.slow??={ms,received:sale(v,p-.02),extra:0}
        }else stable=undefined
        if(received+eps>=hurdle){
          hits.last??={ms,received,extra:0}
          if(firstQuote)hits.sellNow??={ms,received,extra:0}
          if(complete)hits.active3??={ms,received,extra:0}
          if(full(q))hits.depthCheck??={ms,received,extra:0}
          if(quality)hits.tight??={ms,received,extra:0}
          hits.limit??={ms,received:hurdle,extra:0}
          since??=t
          if(t-since>=500)hits.persistent??={ms,received,extra:0}
        }else since=undefined
        for(const cut of [1,2,4] as const){
          const price=p-cut/100
          if(price<=0)continue
          const net=sale(v,price)
          if(net+eps>=hurdle)hits[`spread${cut}`]??={ms,received:net,extra:0}
        }
      }else {since=undefined;stable=undefined}
      firstQuote=false
    }
    // A matched trio returns $10 at resolution, not immediate cash. Demand
    // both other legs updated after entry and within 500 ms of each other.
    if(other&&!hits.hedgeAll){
      const legs=sides.filter(s=>s!==side).map(s=>state.get(s))
      if(legs.every(q=>q&&full(q)&&(q.checkedAt??q.at)>at&&t-(q.checkedAt??q.at)<=500)){
        const extra=buy(v,pay(legs[0]!))+buy(v,pay(legs[1]!))
        if(n-extra+eps>=hurdle)hits.hedge??={ms,received:n,extra}
        if(n+eps>=(cost+extra)*(1+target))hits.hedgeAll={ms,received:n,extra}
      }
    }
    if(hits.hedgeAll&&hits.persistent&&hits.spread4&&hits.slow)break
  }
  return hits
}

export function firstSignals(s:Series,event:boolean){
  const found:Observation[]=[]
  const times=event?[...new Set(s.quotes.filter(q=>q.phase==='live').map(q=>q.at))].sort((a,b)=>a-b):undefined
  for(const c of replayBoards(s,'live',40000,0,times)){
    for(const obs of observations(c.games[0],c.at)){
      if(obs.candidate&&!found.some(f=>f.venue===obs.venue))found.push(obs)
    }
    if(found.length===2)break
  }
  return found
}
type Trigger='event'|'grid'
type RecordTP=Entry&{index:number;trigger:Trigger;delay:number;signal:number;quoteAt:number|null;initial:number;
 price:number|null;reason:string;fresh:boolean;gap:number;limit0?:number;limit?:number;win:boolean;hits:Hits[]}
function replay(s:Series,index:number,trigger:Trigger,winner:string):RecordTP[]{
  const signals=firstSignals(s,trigger==='event')
  if(!signals.length)return []
  const delays=trigger==='grid'?[500,5000]:[500]
  const times=[...new Set(signals.flatMap(o=>delays.map(ms=>o.at+ms)))].sort((a,b)=>a-b)
  const snapshots=new Map<number,Observation[]>()
  for(const c of replayBoards(s,'live',40000,0,times))snapshots.set(c.at,observations(c.games[0],c.at))
  return signals.flatMap(o=>{
    const quotes=s.quotes.filter(q=>q.phase==='live'&&q.book===o.venue&&q.role===(o.venue==='kalshi'?'kalshi':'poly')&&
      q.at>=s.match.actualStart!&&q.at<s.match.end!&&Number.isSafeInteger(q.at)&&!q.observed&&!q.scheduledOnly&&!q.coarse&&sides.includes(q.outcome))
      .sort((a,b)=>a.at-b.at||Number(valid(b))-Number(valid(a)))
    return delays.map(delay=>{
      const at=o.at+delay
      const check=snapshots.get(at)?.find(r=>r.side===o.side&&r.venue===o.venue)
      const reason=o.block?'limit0':!check?'missing':check.block?'limit1':!check.candidate?'gap':'ok'
      const fresh=!!check&&check.quoteAt>o.at
      const entry={id:s.match.id,venue:o.venue,side:o.side,at,cost:reason==='ok'?buy(o.venue,check!.price):0}
      if(entry.cost)assert(Math.abs(entry.cost-n*(check!.price+check!.fee+slip))<1e-8)
      const hits=entry.cost?targets.map(goal=>exits(entry,quotes,goal)):[]
      return {...entry,index,trigger,delay,signal:o.at,quoteAt:check?.quoteAt??null,initial:o.price,
        price:check?.price??null,reason,fresh,gap:o.edge,limit0:o.limit,limit:check?.limit,win:o.side===winner,hits}
    })
  })
}
function sum(rows:RecordTP[],k:number,method:Exit|'hold',ci=false){
  const groups=new Map<string,{net:number;turnover:number}>()
  let cost=0,net=0,won=0,unhitWin=0,hitNet=0,extra=0
  const times:number[]=[]
  for(const r of rows){
    const h=method==='hold'?undefined:r.hits[k][method]
    const amount=r.cost+(h?.extra??0)
    const pnl=(h?h.received:r.win?n:0)-amount
    if(h){
      assert(h.ms>0&&pnl+eps>=targets[k]*(method==='hedgeAll'?amount:r.cost))
      times.push(h.ms);hitNet+=pnl;extra+=h.extra
    }else if(r.win)unhitWin++
    const g=groups.get(r.id)??{net:0,turnover:0}
    g.net+=pnl;g.turnover+=amount;groups.set(r.id,g)
    cost+=amount;net+=pnl;won+=Number(pnl>0)
  }
  times.sort((a,b)=>a-b)
  const m=times.length
  const seconds=[.5,1,5,10,20,60,300,900]
  return {method,target:method==='hold'?null:targets[k],entries:rows.length,games:groups.size,hits:m,unhitWin,
    unhitLoss:rows.length-m-unhitWin,hitNet,missNet:net-hitNet,cost,extra,net,roi:cost?net/cost:null,won,
    medianSeconds:m?(times[Math.floor((m-1)/2)]+times[Math.floor(m/2)])/2000:null,
    bySecond:Object.fromEntries(seconds.map(d=>[d,times.filter(t=>t<=1000*d).length])),
    interval:ci?interval([...groups.values()]):null}
}
function analysis(all:RecordTP[],trigger:Trigger,delay:number,strict:boolean){
  const signals=all.filter(r=>r.trigger===trigger&&r.delay===delay)
  const rows=signals.filter(r=>r.cost&&(!strict||r.fresh))
  const results=(subset:RecordTP[],ci=false)=>[sum(subset,0,'hold',ci),...targets.flatMap((_,k)=>tests.map(test=>sum(subset,k,test,ci&&['limit','last','slow','tight'].includes(test))))]
  return {trigger,delay,strict,signals:signals.length,funded:signals.filter(r=>r.reason!=='limit0').length,
    reasons:Object.fromEntries(['limit0','limit1','gap','missing','ok'].map(code=>[code,signals.filter(r=>r.reason===code).length])),
    overall:results(rows,true),...Object.fromEntries(venues.map(v=>[v,results(rows.filter(r=>r.venue===v))]))}
}

export function run(root:string){
  const dir=folder500(root)
  const plan=JSON.parse(readFileSync(join(dir,'plan.json'),'utf8'))
  const list:Candidate[]=JSON.parse(readFileSync(join(dir,'catalog.json'),'utf8'))
  assert.deepEqual(list.map(r=>r.fixtureId),plan.ids)
  assert.equal(new Set(plan.ids).size,plan.ids.length)
  const records:RecordTP[]=[], final=nicheFinals(root),ids=new Set<string>()
  let count=0,live=0,bids=0
  for(const c of list.slice(0,530)){
    const s=read500(root,c)
    assert(s)
    const settled=final(s.match)
    assert(settled&&!ids.has(settled.id))
    ids.add(settled.id)
    count++
    if(count<=500)for(const q of s.quotes)if(q.phase==='live'&&['polymarket','kalshi'].includes(q.book)){
      live++;if(q.bid!=null)bids++
    }
    for(const trigger of ['event','grid'] as const)records.push(...replay(s,count,trigger,settled.winner))
  }
  assert.equal(count,530)
  const summarize=(rows:RecordTP[])=>[analysis(rows,'event',500,true),analysis(rows,'event',500,false),
    analysis(rows,'grid',500,true),analysis(rows,'grid',500,false),analysis(rows,'grid',5000,true)]
  const main=summarize(records.filter(r=>r.index<=500))
  const benchmark=main[4].overall[0]
  assert.equal(main[4].signals,787);assert.equal(benchmark.entries,341);assert.equal(benchmark.games,251)
  assert(Math.abs(benchmark.net+269.89027776724896)<1e-6)
  const output={live,bids,main,expanded:summarize(records)}
  const out=join(root,'rapoarte','iesire-500ms')
  mkdirSync(join(root,'rapoarte'),{recursive:true})
  atomic(out+'.json',JSON.stringify(output,null,2))
  csv(out+'.csv',records.flatMap(r=>targets.map((target,k)=>{
    const {hits,signal,at,quoteAt,...base}=r
    return {...base,signal:iso(signal),at:iso(at),quoteAt:quoteAt?iso(quoteAt):null,target,
      ...Object.fromEntries(tests.flatMap(key=>{
        const h=hits[k]?.[key]
        return [[key+'Ms',h?.ms],[key+'Net',r.cost?((h?h.received:r.win?n:0)-r.cost-(h?.extra??0)):null],[key+'Extra',h?.extra]]
      }))}
  })))
  return output
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=run(process.cwd())
  for(const s of result.main)console.log(s.trigger,s.delay,s.strict,s.signals,s.overall[0].entries,s.overall.slice(0,3).map(t=>t.roi))
}
