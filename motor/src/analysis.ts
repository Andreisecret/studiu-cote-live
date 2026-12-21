import type {Quote,Series,Market,OutcomeResult} from './types.ts'
import type {Analysis,AnalysisOptions,Phase,Origin,Lead,Scenario,Decision,Strategy,BoardRow} from './analysis-types.ts'
import {summarize} from './stats.ts'
export type * from './analysis-types.ts'

// Illustrative costs and durations, never interpreted as an actual fee schedule.
export const defaults:AnalysisOptions={
  marginMethod:'proportional',
  preFreshMs:5*60_000,liveFreshMs:45_000,delayMs:5_000,stressDelayMs:30_000,
  exitMs:60_000,fee:.02,stressSlippage:.03,holdout:.30,resamples:500
}
const EPS=1e-10
const best=(qs:Quote[])=>qs.reduce((a,b)=>a.odds>=b.odds?a:b)
const ex=(q:Quote)=>q.role==='poly'||q.role==='kalshi'
const originOf=(q:Quote):Origin=>q.coarse??(q.observed?'observed':'archive')
const key=(q:Quote)=>JSON.stringify([q.book,q.outcome])
const unique=(qs:Quote[])=>[...new Set(qs.flatMap(q=>q.rowId==null?[]:[q.rowId]))]
const prob=(v:number|undefined):v is number=>v!=null&&v>0&&v<1&&Number.isFinite(v)
// A cached response is known at q.at, but its source may have last checked
// the offer much earlier. Do not confuse a check with a price change.
const checked=(q:Quote)=>q.checkedAt??q.at
const fresh=(q:Quote,at:number,age:number)=>checked(q)<=q.at&&q.at<=at&&at-checked(q)<=age
function active(q:Quote){return q.active&&q.odds>1&&Number.isFinite(q.odds)&&
  Number.isFinite(checked(q))&&checked(q)<=q.at&&(q.changed==null||q.changed<=checked(q))&&
  (q.limit==null||q.limit>0)&&(!ex(q)||!prob(q.bid)||!prob(q.ask)||q.bid<=q.ask+EPS)}
function settle(status:OutcomeResult|undefined,odds:number):number|null{
  switch(status){
    case 'WIN': return odds-1
    case 'LOSE': return -1
    case 'HALFLOSS': return -.5
    case 'HALFWIN': return (odds-1)/2
    case 'PUSH': case 'CANCELLED': return 0
    default: return null
  }
}
function push<K,T>(map:Map<K,T[]>,k:K,t:T){
  const arr=map.get(k)
  if(arr)arr.push(t);else map.set(k,[t])
}

// Record the interval in which the change occurred. Two overlapping sampling
// intervals do not establish that one feed moved before the other.
type Move={lo:number;hi:number;up:boolean;book:string}
function addLeads(timeline:Map<string,Quote[]>,phase:Phase,origin:Origin,age:number,leads:Map<string,Lead>){
  const moves=new Map<string,Map<string,Move[]>>()
  for(const rows of timeline.values()) for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i]
    if(!active(a)||!active(b)||!fresh(a,b.at,age)||!fresh(b,b.at,age)||checked(a)>=checked(b)||a.odds===b.odds)continue
    const exact=b.changed!=null&&b.changed>checked(a)&&b.changed<=checked(b)
    const m:Move={lo:exact?b.changed!:checked(a),hi:exact?b.changed!:checked(b),up:b.odds>a.odds,book:b.group||b.book}
    if(!moves.has(b.outcome))moves.set(b.outcome,new Map())
    push(moves.get(b.outcome)!,m.book,m)
  }
  for(const row of moves.values()){
    const books=[...row.keys()].sort()
    for(let i=0;i<books.length;i++)for(let j=i+1;j<books.length;j++){
      const a=books[i],b=books[j], left=row.get(a)!,right=row.get(b)!
      const id=JSON.stringify([phase,origin,a,b])
      let x=0,y=0
      while(x<left.length&&y<right.length){
        const l=left[x],r=right[y]
        if(Math.abs(l.hi-r.hi)>age||l.up!==r.up){
          if(l.hi<=r.hi)x++;if(l.hi>=r.hi)y++;continue
        }
        const lead=leads.get(id)??{phase,origin,a,b,aFirst:0,bFirst:0,uncertain:0}
        if(l.hi<r.lo)lead.aFirst++
        else if(r.hi<l.lo)lead.bFirst++
        else lead.uncertain++
        leads.set(id,lead)
        x++;y++
      }
    }
  }
}

type Feed={book:string;group:string;role:Quote['role'];p:number[];quotes:Quote[]}
// All inverse prices lie strictly between zero and one on a complete board.
// Thus sum(q_i ** k) decreases from the selection count to zero. A board
// below 100% requires k < 1, an overround requires k > 1.
export function powerProbabilities(inv:number[],sum:number):number[]{
  if(sum===1)return inv
  const total=(k:number)=>inv.reduce((s,p)=>s+p**k,0)
  let lo=sum<1?0:1,hi=1
  while(total(hi)>1)hi*=2
  for(let i=0;i<56;i++){
    const mid=(lo+hi)/2
    if(mid===lo||mid===hi)break
    if(total(mid)>1)lo=mid
    else hi=mid
  }
  const k=(lo+hi)/2
  return inv.map(p=>p**k)
}
function feeds(frame:Quote[],market:Market,method:AnalysisOptions['marginMethod']):Feed[]{
  const books=new Map<string,Quote[]>()
  for(const q of frame)push(books,q.book,q)
  const out:Feed[]=[]
  for(const [book,quotes] of books){
    const first=quotes[0]
    if(quotes.length!==market.outcomes.length)continue
    const inv=market.outcomes.map(outcome=>{
      const q=quotes.find(item=>item.outcome===outcome)!
      if(ex(q)&&prob(q.bid)&&prob(q.ask))return (q.bid+q.ask)/2
      return 1/q.odds
    })
    const sum=inv.reduce((a,b)=>a+b,0)
    // An extreme overround or underround is frequently a placeholder or mismatched board.
    if(sum>1.5||sum<.7)continue
    const p=method==='power'?powerProbabilities(inv,sum):inv.map(x=>x/sum)
    out.push({book,group:first.group||book,role:first.role,p,quotes})
  }
  return out
}
type Predictor={variant:string;p:number[];used:Quote[];own:boolean}
function predictors(fs:Feed[],q:Quote):Predictor[]{
  const own=q.group||q.book
  const rest=fs.filter(f=>f.group!==own)
  let fr=rest.filter(f=>f.role==='fr')
  const fallback=q.role==='fr'&&!fr.length
  if(fallback)fr=fs.filter(f=>f.book===q.book)
  const ref=rest.filter(f=>f.role==='ref'),poly=rest.filter(f=>f.role==='poly'),kal=rest.filter(f=>f.role==='kalshi')
  const output:Predictor[]=[]
  const bases=fr.length?[fr,...(ref.length?[[...fr,...ref]]:[])]:[[]]
  for(const base of bases){
    const prefix=base.length?(base===fr?'FR':'FR+REF'):''
    for(const mask of [0,1,2,3]){
      if((mask&1)&&!poly.length||(mask&2)&&!kal.length)continue
      const used=[...base,...(mask&1?poly:[]),...(mask&2?kal:[])]
      if(!used.length)continue
      const distinct=[...new Map(used.map(f=>[f.group,f])).values()]
      const p=distinct[0].p.map((_,i)=>distinct.reduce((s,f)=>s+f.p[i],0)/distinct.length)
      const variant=[prefix,mask&1?'POLY':'',mask&2?'KALSHI':''].filter(Boolean).join('+')
      output.push({variant,p,used:distinct.flatMap(f=>f.quotes),own:fallback})
    }
  }
  return output
}

type Timeline=Map<string,Quote[]>
// Non-ideal execution uses the first subsequent corroboration, never the
// most favorable one in a future window. Do not bridge a suspension.
function later(ticks:Timeline,q:Quote,trigger:number,target:number,age:number,exit=false):Quote|undefined{
  const rows=ticks.get(key(q))!
  let l=0,r=rows.length
  // The chosen quote may predate the actual signal. Only proceed from that
  // signal forward, scanning all intervening withdrawals on entry.
  while(l<r){
    const mid=(l+r)>>>1
    if(exit?rows[mid].at<target:rows[mid].at<=trigger)l=mid+1
    else r=mid
  }
  for(;l<rows.length;l++){
    const newer=rows[l]
    if(newer.at>target+age||!active(newer))return
    if(checked(newer)>=target&&checked(newer)>checked(q)&&fresh(newer,newer.at,age))return newer
  }
}
function amount(q:Quote):number|undefined{
  if(ex(q)&&prob(q.ask)&&q.askSize!=null)return q.ask*q.askSize
  return q.limit
}
function stakeOK(q:Quote,stake:number,strict:boolean){
  const m=amount(q)
  return m==null?!strict:Number.isFinite(m)&&m+EPS>=stake
}
function dec(q:Quote,opts:AnalysisOptions,scenario:Scenario){
  const raw=ex(q)?(prob(q.ask)?1/q.ask:q.odds)/(1+opts.fee):q.odds
  return 1+(raw-1)*(scenario==='pessimistic'?1-opts.stressSlippage:1)
}
function arbEdge(qs:Quote[],opts:AnalysisOptions,scenario:Scenario){
  return 1/qs.reduce((s,q)=>s+1/dec(q,opts,scenario),0)-1
}
function classification(s:Series,at:number){
  const {match,market}=s
  return market.settledAt??match.end??Math.max(match.actualStart??match.start,at)
}
function invalidate(d:Decision,reason:string){
  d.status='unverified';d.reason=reason;d.profit=null
  if(d.strategy==='arbitrage')d.reason+=' · risc de acoperire parțială'
}
function abstain(d:Decision,reason:string){
  d.status='abstain';d.reason=reason;d.profit=0
}
function record(d:Decision,value:number|null){
  d.profit=value
  if(value===null){d.status='unsettled';d.reason='Decontare necunoscută'}
  else{d.status='bet';d.reason=d.scenario==='ideal'?'Simulare la prima observație':'Preț și volum reverificate în simulare'}
}
function attach(d:Decision,quotes:Quote[]){
  d.rowIds=[...new Set([...d.rowIds,...unique(quotes)])]
}
function execute(d:Decision,s:Series,qs:Quote[],ticks:Timeline,opts:AnalysisOptions,age:number){
  const strict=d.scenario!=='ideal'
  const delay=d.scenario==='realistic'?opts.delayMs:opts.stressDelayMs
  const legs:Quote[]=[]
  for(const q of qs){
    const fill=strict?later(ticks,q,d.at,d.at+delay,age):q
    if(!fill)return invalidate(d,'Preț neverificat după întârziere')
    if(ex(q)&&(!prob(fill.ask)||!prob(q.ask)))return invalidate(d,'Lipsește prețul de cumpărare')
    legs.push(fill)
  }
  attach(d,legs)
  const t=Math.max(d.at,...legs.map(q=>q.at)), q=legs[0]
  d.entryAt=t
  if(d.strategy==='arbitrage'){
    // A cached best price is not proof of a simultaneous multi-leg fill.
    if(strict&&legs.some(q=>q.at!==t||checked(q)!==checked(legs[0])))return invalidate(d,'Oferte neverificate simultan')
    const edge=arbEdge(legs,opts,d.scenario)
    const stakes=legs.map(q=>(1+edge)/dec(q,opts,d.scenario))
    d.detail=legs.map((q,i)=>q.book+' '+q.outcome+' @'+dec(q,opts,d.scenario).toFixed(5)+' ×'+stakes[i].toFixed(6)).join(' | ')+
      ' | expunere maximă dacă lipsește o poziție: '+(1-Math.min(...stakes)).toFixed(6)+' u.'
    if(edge<=EPS)return abstain(d,'Marja a dispărut înainte de plasare')
    if(!legs.every((q,i)=>stakeOK(q,stakes[i],strict)))return invalidate(d,'Miză neverificabilă sau limită insuficientă')
    const statuses=legs.map(q=>s.market.results?.[q.outcome])
    d.result=statuses.map(x=>x??'UNDECIDED').join('/')
    const r=legs.map((q,i)=>settle(statuses[i],dec(q,opts,d.scenario)))
    d.exitAt=classification(s,t)
    return record(d,r.some(x=>x==null)?null:r.reduce<number>((p,x,i)=>p+x!*stakes[i],0))
  }
  const offered=dec(q,opts,d.scenario)
  d.entryOdds=offered
  if(d.probability!*offered*(d.strategy==='trading'?1-opts.fee:1)<=1+EPS)return abstain(d,'Avantajul a dispărut înainte de plasare')
  if(!stakeOK(q,1,strict||d.strategy==='trading'))return invalidate(d,'Miză neverificabilă sau limită insuficientă')
  if(d.strategy==='value'){
    const status=s.market.results?.[q.outcome]
    d.result=status??'UNDECIDED'
    d.exitAt=classification(s,t)
    return record(d,settle(status,offered))
  }
  const exit=later(ticks,q,t,t+opts.exitMs,age,true)
  if(!exit||!prob(exit.bid))return invalidate(d,'Lipsește prețul de revânzare la orizontul stabilit')
  attach(d,[exit])
  if(!exit.bidSize||exit.bidSize+EPS<offered)return invalidate(d,'Volum de ieșire insuficient sau necunoscut')
  d.exitAt=exit.at
  d.detail+=' | bid='+exit.bid
  d.result='EXIT'
  const net=exit.bid*(1-opts.fee)*(d.scenario==='pessimistic'?1-opts.stressSlippage:1)
  record(d,offered*net-1)
}

interface Candidate {
  variant:string; quotes:Quote[]; prediction?:Predictor; probability?:number; edge:number
}
// Compare *ordered* boards after checking activity and freshness. These are
// exactly the inputs of feed weights, price comparisons and edge triggers.
// Stake limits and depth affect fills only; execute() reads the complete
// timeline, and "open" always points at the newest row for the next signal.
function sameBoard(a:Quote[],b:Quote[]){
  if(a.length!==b.length)return false
  for(let i=0;i<a.length;i++){
    const x=a[i],y=b[i]
    if(x===y)continue
    if(x.book!==y.book||x.role!==y.role||x.group!==y.group||x.outcome!==y.outcome||
      x.odds!==y.odds||x.bid!==y.bid||x.ask!==y.ask)return false
  }
  return true
}
function processSeries(s:Series,phase:Phase,origin:Origin,rows:Quote[],opts:AnalysisOptions,cutoff:number|null,
  decisions:Decision[],leads:Map<string,Lead>,exclude:(msg:string,n?:number)=>void,boards:BoardRow[]) {
  const {match,market}=s
  const age=phase==='pre'?opts.preFreshMs:opts.liveFreshMs
  const coarse=origin==='open'||origin==='close'
  const split=cutoff!=null&&(match.actualStart??match.start)>=cutoff?'holdout':'explore'
  const scenarios:Scenario[]=coarse?['ideal']:['ideal','realistic','pessimistic']
  const ticks:Timeline=new Map()
  rows.sort((a,b)=>a.at-b.at||(a.rowId??0)-(b.rowId??0))
  for(const q of rows)push(ticks,key(q),q)
  if(!coarse)addLeads(ticks,phase,origin,age,leads)
  let previous=new Map<string,boolean>()
  let priorBoard:Quote[]=[]
  const captured=new Set<string>()
  const open=new Map<string,Quote>()
  const count=decisions.length
  for(let i=0;i<rows.length;){
    const at=rows[i].at
    let withdrawal=false
    do{
      const q=rows[i++]
      if(active(q))open.set(key(q),q)
      else {open.delete(key(q));withdrawal=true}
    }while(i<rows.length&&rows[i].at===at)
    const frame=[...open.values()].filter(q=>coarse||fresh(q,at,age))
    if(!withdrawal&&sameBoard(frame,priorBoard))continue
    priorBoard=frame
    const now=new Map<string,boolean>()
    const fs=feeds(frame,market,opts.marginMethod)
    // Take the first complete board for each actual combination, regardless
    // of the signal, outcome or eventual result. No mixing different events.
    if(!coarse && fs.some(f=>f.role==='fr') && fs.some(f=>f.role==='kalshi'||f.role==='poly')){
      const group='FR'+(fs.some(f=>f.role==='poly')?'+POLY':'')+(fs.some(f=>f.role==='kalshi')?'+KALSHI':'')
      if(!captured.has(group)){
        captured.add(group)
        const shown=fs.filter(f=>f.role!=='ref')
        const checks=shown.flatMap(f=>f.quotes.map(checked))
        const oldest=Math.min(...checks),newest=Math.max(...checks)
        for(const f of shown)for(const [j,outcome] of market.outcomes.entries()){
          const q=f.quotes.find(q=>q.outcome===outcome)!
          boards.push({matchId:match.id,sport:match.sport,league:match.league,home:match.home,away:match.away,market:market.id,
            origin,phase,at,group,outcome,book:f.book,role:f.role,odds:q.odds,probability:f.p[j],checkedAt:checked(q),
            oldest,newest,rowIds:unique(f.quotes)})
        }
      }
    }
    const fr=frame.filter(q=>q.role==='fr'),xs=frame.filter(ex)
    function evaluate(strategy:Strategy,book:string,outcome:string,cs:Candidate[]){
      if(!cs.length)return
      const tag=JSON.stringify([strategy,book,outcome])
      let trigger=false
      for(const c of cs){
        const id=tag+c.variant, positive=c.edge>EPS
        const prior=previous.get(id)
        if(prior===undefined||positive&&!prior)trigger=true
        now.set(id,positive)
      }
      if(!trigger)return
      for(const c of cs){
        const {prediction,quotes,variant,probability,edge}=c,first=quotes[0]
        const result=market.results?.[outcome]
        const indicator=result==='WIN'?1:result==='LOSE'?0:null
        const brier=probability!=null&&indicator!=null?(probability-indicator)**2:null
        const detail=(strategy==='arbitrage'?quotes.map(q=>q.book+'@'+q.odds).join(' | '):first.book)+
          (prediction?.own?' | reper FR propriu inclus':'')
        const refs=unique([...quotes,...(prediction?.used??[])])
        for(const scenario of scenarios){
          const d:Decision={matchId:match.id,league:match.league,sport:match.sport,market:market.id,at,
            phase,origin,split,strategy,book,variant,outcome,scenario,scope:quotes.some(ex)?'hypothetical':'fr',
            status:'abstain',reason:'',probability:probability??null,signalOdds:strategy==='arbitrage'?null:first.odds,
            result:'',entryAt:null,exitAt:null,entryOdds:null,edge,profit:null,brier,rowIds:refs,detail}
          if(edge<=EPS)abstain(d,'Fără avantaj estimat')
          else if(previous.get(tag+variant))abstain(d,'Semnal continuu deja evaluat')
          else execute(d,s,quotes,ticks,opts,age)
          decisions.push(d)
        }
      }
    }
    const memo=new Map<string,Predictor[]>()
    function estimate(q:Quote,book:string,idx:number){
      if(!memo.has(q.book))memo.set(q.book,predictors(fs,q))
      const trading=ex(q)
      const cs=memo.get(q.book)!.map(prediction=>{
        const probability=prediction.p[idx]
        return {quotes:[q],prediction,variant:prediction.variant,probability,
          edge:probability*dec(q,opts,'ideal')*(trading?1-opts.fee:1)-1}
      })
      evaluate(trading?'trading':'value',book,q.outcome,cs)
    }
    for(const [idx,outcome] of market.outcomes.entries()){
      const offers=fr.filter(q=>q.outcome===outcome)
      for(const q of offers)estimate(q,q.book,idx)
      if(offers.length)estimate(best(offers),'BEST',idx)
      for(const q of xs)if(q.outcome===outcome)estimate(q,q.book,idx)
    }
    // Every distinct portfolio is counted once, even when adding another
    // exchange does not improve the payout. International references never fill.
    const desk=new Set<string>()
    const choices=[fr,...(xs.length?[
      [...fr,...xs.filter(q=>q.role==='poly')],
      [...fr,...xs.filter(q=>q.role==='kalshi')], [...fr,...xs],xs
    ]:[])]
    for(const pool of choices){
      const selections=market.outcomes.map(outcome=>pool.filter(q=>q.outcome===outcome))
      if(selections.some(a=>!a.length))continue
      const legs=selections.map(a=>a.reduce((a,b)=>dec(a,opts,'ideal')>=dec(b,opts,'ideal')?a:b))
      if(new Set(legs.map(q=>q.group||q.book)).size<2)continue
      const variant=['fr','poly','kalshi'].filter(role=>legs.some(q=>q.role===role)).join('+').toUpperCase()
      if(desk.has(variant))continue
      desk.add(variant)
      evaluate('arbitrage','BEST','ALL',[{quotes:legs,variant,edge:arbEdge(legs,opts,'ideal')}])
    }
    previous=now
  }
  if(decisions.length===count)exclude('Fără combinație de surse comparabilă',rows.length)
}

export function analyze(data:Series[],options:Partial<AnalysisOptions>={}):Analysis{
  const opts={...defaults,...options}
  for(const [k,v] of Object.entries(opts)){
    if(k==='marginMethod'){
      if(v!=='proportional'&&v!=='power')throw Error('Parametru invalid: marginMethod')
    }else if(typeof v!=='number'||!Number.isFinite(v)||v<0)throw Error('Parametru invalid: '+k)
  }
  if(opts.holdout>=1||opts.fee>=1||opts.stressSlippage>=1||!opts.exitMs||opts.stressDelayMs<opts.delayMs)
    throw Error('Verifică proporțiile și întârzierile simulării.')
  const matches=new Map<string,number>(), exclusions:Record<string,number>={}, warnings:string[]=[]
  const exclude=(msg:string,n=1)=>{exclusions[msg]=(exclusions[msg]??0)+n}
  const leads=new Map<string,Lead>(),decisions:Decision[]=[],boards:BoardRow[]=[]
  for(const s of data)matches.set(s.match.id,s.match.actualStart??s.match.start)
  const times=[...matches.values()].sort((a,b)=>a-b)
  const splitIdx=Math.max(1,Math.floor(times.length*(1-opts.holdout)))
  let cutoff:number|null=times[splitIdx]??null
  if(cutoff===times[0])cutoff=times.find(t=>t>times[0])??null
  for(const s of data) {
    const {match,market}=s
    if(market.comparable===false||market.outcomes.length<2||new Set(market.outcomes).size!==market.outcomes.length){
      exclude('Reguli sau rezultate incompatibile',s.quotes.length)
      continue
    }
    const slices=new Map<string,{phase:Phase;origin:Origin;rows:Quote[]}>()
    for(const q of s.quotes){
      if(q.role==='other'||!market.outcomes.includes(q.outcome)){exclude('Sursă sau selecție neidentificată');continue}
      const phase=q.phase,origin=q.scheduledOnly&&phase==='live'&&match.actualStart==null?'estimated':originOf(q)
      if(phase==='unknown'||!Number.isFinite(q.at)||(!q.coarse&&(
          (phase==='pre'&&q.at>=(match.actualStart??match.start))||
          (phase==='live'&&match.actualStart!=null&&q.at<match.actualStart)||
          (market.settledAt!=null&&q.at>=market.settledAt)||(match.end!=null&&q.at>=match.end)
      ))){exclude('Ora sau faza incertă');continue}
      if(!active(q)) exclude('Ofertă inactivă sau neverificabilă')
      // Withdrawals must remain in the replay so a previous active quote
      // cannot silently survive until a new offer arrives.
      const id=phase+origin
      if(!slices.has(id))slices.set(id,{phase,origin,rows:[]})
      slices.get(id)!.rows.push(q)
    }
    for(const slice of slices.values())
      processSeries(s,slice.phase,slice.origin,slice.rows,opts,cutoff,decisions,leads,exclude,boards)
  }
  if(!decisions.length)warnings.push('Nu există încă observații comparabile pentru simulări.')
  if(decisions.some(d=>d.origin==='estimated'))warnings.push('Live estimat se bazează doar pe ora programată. Aceste observații rămân separate de meciurile cu start confirmat.')
  if(!decisions.some(d=>d.status==='bet'&&d.scenario==='realistic'))warnings.push('Nicio poziție decontată cu preț și volum reverificate în scenariul realist.')
  if(decisions.some(d=>d.status==='unverified'))warnings.push('Ofertele fără confirmare au rezultat necunoscut și sunt excluse din profit, inclusiv din comparațiile directe.')
  if(!cutoff)warnings.push('Nu există încă o perioadă ulterioară separată pentru confirmare.')
  if(decisions.some(d=>d.origin==='open'||d.origin==='close'))warnings.push('Cotele fără oră exactă au doar valoare orientativă.')
  if(decisions.some(d=>d.detail.includes('reper FR propriu')))warnings.push('Când nu există alt reper francez, probabilitatea de bază include cota casei testate.')
  return {options:opts,cutoff,matches:matches.size,decisions,...summarize(decisions,opts.resamples),
    boards,leads:[...leads.values()],exclusions,warnings}
}
