import type {Series,Quote} from './types.ts'
import type {Store} from './store.ts'
import {powerProbabilities} from './analysis.ts'
import {uncertainty} from './stats.ts'

type Acc={n:number;open:number;close:number;wins:number;sumSq:number;shift:number;first:number;last:number}
const empty=():Acc=>({n:0,open:0,close:0,wins:0,sumSq:0,shift:0,first:Infinity,last:-Infinity})
type Point={score:number;prob:number[];hit:number}
export function brier(odds:number[],truth:number,power=false):Point{
  const prob=odds.map(o=>1/o)
  const total=prob.reduce((a,b)=>a+b)
  const p=power?powerProbabilities(prob,total):prob.map(v=>v/total)
  return {score:p.reduce((s,v,i)=>s+(v-Number(i===truth))**2,0),prob:p,hit:Number(p.indexOf(Math.max(...p))===truth)}
}
function add(a:Acc,x:Point,y:Point,start:number){
  const diff=y.score-x.score
  a.n++;a.open+=x.score;a.close+=y.score;a.wins+=y.hit
  a.shift+=y.prob.reduce((s,v,i)=>s+Math.abs(v-x.prob[i]),0)*0.5
  a.sumSq+=diff**2;a.first=Math.min(a.first,start);a.last=Math.max(a.last,start)
}
function finish(a:Acc){
  const n=a.n||1,delta=(a.close-a.open)/n
  return {matches:a.n,open:a.open/n,close:a.close/n,delta,move:a.shift/n,favorite:a.wins/n,
    from:a.n?new Date(a.first).toISOString().slice(0,10):'',to:a.n?new Date(a.last).toISOString().slice(0,10):''}
}
function meanPoint(points:Point[],truth:number){
  const probs=[0,1,2].map(i=>points.reduce((s,p)=>s+p.prob[i],0)/points.length)
  return brier(probs.map(v=>1/v),truth)
}

function screen(boards:{name:string;odds:number[]}[]){
  const picks=[0,1,2].map(i=>boards.reduce((x,y)=>x.odds[i]>=y.odds[i]?x:y))
  const sum=picks.reduce((v,row,i)=>v+1/row.odds[i],0)
  return {sum,flag:new Set(picks.map(x=>x.name)).size>=2&&sum<1-1e-10,
    offers:picks.map((x,i)=>x.name+' @'+x.odds[i]).join(' | ')}
}

export function inspect(db:Store,resamples=500){
  const sources=new Map<string,Acc>(),leagues=new Map<string,Acc>(),total=empty(),power=empty()
  const calibration=Array.from({length:10},(_,i)=>({bin:i,n:0,est:0,actual:0}))
  const measured:Series[]=[]
  const evidence:{match:string;league:string;start:string;result:string;books:number;pre:number;close:number;home:number;draw:number;away:number;
    powerPre:number;powerClose:number;sumPre:number;sumClose:number;flagPre:boolean;flagClose:boolean;offersPre:string;offersClose:string;
    sumWithoutPinnacle:number|null;flagWithoutPinnacle:boolean|null;offersWithoutPinnacle:string|null}[]=[]
  const coverage=new Map<string,{sport:string;league:string;events:Set<string>;markets:number;quotes:number;FR:number;POLY:number;KALSHI:number;live:number;coarse:number}>()
  let bad=0,unmatched=0
  for(const s of db.series()){
    const {match:m,market:k,quotes}=s
    const l=m.sport+'|'+m.league
    const cov=coverage.get(l)??{sport:m.sport,league:m.league,events:new Set<string>(),markets:0,quotes:0,FR:0,POLY:0,KALSHI:0,live:0,coarse:0}
    coverage.set(l,cov);cov.events.add(m.id);cov.markets++
    for(const q of quotes){
      cov.quotes++
      if(q.role==='fr')cov.FR++
      if(q.role==='poly')cov.POLY++
      if(q.role==='kalshi')cov.KALSHI++
      if(q.phase==='live')cov.live++
      if(q.coarse)cov.coarse++
    }
    // Keep the coverage counts for every imported row. Incompatible player and period
    // definitions can be extremely large and cannot produce valid simulated decisions.
    if(k.comparable===false)unmatched+=quotes.filter(q=>!q.coarse||['fr','kalshi','poly'].includes(q.role)).length
    else if(quotes.some(q=>!q.coarse||['fr','kalshi','poly'].includes(q.role)))measured.push({...s,quotes:quotes.filter(q=>!q.coarse||q.role==='fr'||q.role==='kalshi'||q.role==='poly')})
    if(k.id!=='1x2|reg'||!quotes.some(q=>q.coarse)||m.sport!=='soccer')continue
    const outcomes=['H','D','A']
    const truth=outcomes.findIndex(t=>k.results?.[t]==='WIN')
    if(truth<0||k.comparable===false){bad++;continue}
    const groups=new Map<string,Map<string,Quote>>()
    for(const q of quotes)if(q.coarse&&q.active&&q.role==='ref'){
      const id=q.group||q.book
      if(!groups.has(id))groups.set(id,new Map())
      groups.get(id)!.set(q.coarse+q.outcome,q)
    }
    const before:Point[]=[],after:Point[]=[],powerBefore:Point[]=[],powerAfter:Point[]=[]
    const first:{name:string;odds:number[]}[]=[],last:{name:string;odds:number[]}[]=[]
    for(const [name,g] of groups){
      const o=outcomes.map(k=>g.get('open'+k)?.odds??0)
      const c=outcomes.map(k=>g.get('close'+k)?.odds??0)
      if(![...o,...c].every(n=>Number.isFinite(n)&&n>1))continue
      const x=brier(o,truth),y=brier(c,truth)
      first.push({name,odds:o});last.push({name,odds:c})
      powerBefore.push(brier(o,truth,true));powerAfter.push(brier(c,truth,true))
      if(!sources.has(name))sources.set(name,empty())
      add(sources.get(name)!,x,y,m.start)
      before.push(x);after.push(y)
    }
    if(before.length<2){bad++;continue}
    const x=meanPoint(before,truth),y=meanPoint(after,truth)
    const alternative=meanPoint(powerBefore,truth),alternativeClose=meanPoint(powerAfter,truth)
    const pre=screen(first),close=screen(last)
    const subset=last.filter(o=>o.name!=='pinnacle')
    const comparison=subset.length>=2?screen(subset):undefined
    add(power,alternative,alternativeClose,m.start)
    add(total,x,y,m.start)
    if(!leagues.has(m.league))leagues.set(m.league,empty())
    add(leagues.get(m.league)!,x,y,m.start)
    y.prob.forEach((v,i)=>{const bin=calibration[Math.min(9,Math.floor(v*10))];bin.n++;bin.est+=v;bin.actual+=Number(i===truth)})
    evidence.push({match:m.id,league:m.league,start:new Date(m.start).toISOString(),result:outcomes[truth],books:before.length,pre:x.score,close:y.score,home:y.prob[0],draw:y.prob[1],away:y.prob[2],
      powerPre:alternative.score,powerClose:alternativeClose.score,sumPre:pre.sum,sumClose:close.sum,flagPre:pre.flag,flagClose:close.flag,offersPre:pre.offers,offersClose:close.offers,
      sumWithoutPinnacle:comparison?.sum??null,flagWithoutPinnacle:comparison?.flag??null,offersWithoutPinnacle:comparison?.offers??null})
  }
  const compress=(map:Map<string,Acc>)=>[...map].map(([label,a])=>({label,...finish(a)})).sort((a,b)=>b.matches-a.matches||a.label.localeCompare(b.label))
  const {low,high}=uncertainty(evidence.map(e=>({profit:e.close-e.pre,bets:1})),resamples,false)
  const overlap=evidence.filter(e=>e.flagWithoutPinnacle!==null)
  const indications={before:evidence.filter(e=>e.flagPre).length,closing:evidence.filter(e=>e.flagClose).length,
    both:evidence.filter(e=>e.flagPre&&e.flagClose).length,paired:overlap.length,
    pairedAll:overlap.filter(e=>e.flagClose).length,withoutPinnacle:overlap.filter(e=>e.flagWithoutPinnacle).length}
  return {measured,unmatched,sources:compress(sources),leagues:compress(leagues),total:{...finish(total),low,high,power:finish(power),indications},bad,evidence,
    calibration:calibration.filter(b=>b.n).map(b=>({range:(b.bin*10)+'–'+(b.bin*10+10)+'%',n:b.n,forecast:b.est/b.n,actual:b.actual/b.n})),
    coverage:[...coverage.values()].map(({events,...rest})=>({...rest,matches:events.size})).sort((a,b)=>b.matches-a.matches)}
}
