import {gunzipSync} from 'node:zlib'

import {readFileSync,existsSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {atomic,csv} from './study.ts'
import {folder500,qualifies,read500} from './niche500.ts'
import {readPilot} from './niche-history.ts'
import {simulateNiche} from './niche-replay.ts'
import {auditLatency} from './niche500-validate.ts'
import {nicheFinals} from './niche-finals.ts'
import type {Candidate} from './sampling.ts'
import type {Series,Quote} from './types.ts'
import {leagueName} from './niche.ts'

const totalsKeys=['quotes','unknownPhase','unibet','exchange','ask','bid','askSize','withLimit','checked'] as const
const offsets=[5,10,20]
const stages=['pre','live'] as const
const venues=['polymarket','kalshi'] as const
const second=new Set(['soccer_efl_champ','soccer_germany_bundesliga2','soccer_spain_segunda_division'])
const date=(t:number)=>new Date(t).toISOString()
const read=(path:string)=>JSON.parse(readFileSync(path,'utf8'))
const less=(x:number,y:number)=>x+1e-10<y
const yes=(n:number|undefined):n is number=>n!=null&&Number.isFinite(n)&&n>=0
type Replay=ReturnType<typeof simulateNiche>[number]
type Q=Replay['latencies'][number]
export function capacity(p:number,limit:number|undefined){
  if(!(p>0&&p<1)||!yes(limit))return 0
  return Math.floor((limit+1e-10)/(p+.01))
}
export function fee(venue:string,n:number,p:number){
  const cost=n*p*(1-p)*(venue==='kalshi'?.07:.05)
  return venue==='kalshi'?Math.ceil(cost*100-1e-9)/100:cost
}
// At the instant of the delayed check, look back for two full seconds. Each
// price must be purchasable within the execution buffer, with enough stake
// throughout. Any suspension during this interval invalidates the stress case.
export function sustained(quotes:Quote[],at:number,price:number,contracts=10){
  const start=at-2000,cap=price+.01
  let last:Quote|undefined
  const suitable=(q:Quote)=>q.active&&q.odds>1&&Number.isFinite(q.odds)&&1/q.odds<=cap+1e-10&&
    yes(q.limit)&&!less(q.limit,contracts*cap)&&(q.askSize==null||q.askSize>=contracts)
  for(const q of quotes){
    if(q.at>at)break
    if(q.at<=start){last=q;continue}
    if(!last||!suitable(last)||!suitable(q))return false
    last=q
  }
  return !!last&&suitable(last)
}

function record(s:Series,r:Replay,seconds:number){
  const q:Q|undefined=r.latencies.find(x=>x.delay===seconds*1000)
  const signal=Date.parse(r.signal!),at=signal+seconds*1000
  const entry=q?.cost!=null
  const capacity0=capacity(r.initial!,r.initialLimit)
  const capacity1=capacity(q?.price??0,q?.limit)
  const maxContracts=Math.min(capacity0,capacity1)
  const stake=(q?.price??0)+.01
  if(entry&&(!q?.price||!q.quoteAt||q.quoteAt>at||q.quoteAt<=signal||maxContracts<10||q.net==null||
    !r.winner||Math.abs(q.cost!-(10*stake+fee(r.venue,10,q.price)))>1e-8))throw Error('Capacitate sau preț neverificabil la '+r.id)
  const quotes=entry?s.quotes.filter(k=>k.phase===r.phase&&k.book===r.venue&&k.outcome===r.side&&
    !k.coarse&&!k.observed&&!k.scheduledOnly&&k.at<=at).sort((a,b)=>a.at-b.at||Number(b.active)-Number(a.active)):[]
  const stable=entry&&sustained(quotes,at,q!.price!)
  return {
    id:r.id,finalId:r.finalId,league:r.league,match:r.match,phase:r.phase,venue:r.venue,seconds,
    side:r.side,signal:r.signal,check:date(at),price0:r.initial,limit0:r.initialLimit,edge0:r.initialGap,
    price:q?.price,limit:q?.limit,ref:q?.ref,quoteAt:q?.quoteAt?date(q.quoteAt):null,refAt:q?.refAt?date(q.refAt):null,
    referenceAge:q?.refAt!=null?(at-q.refAt)/1000:null,updated:q?.updatedReference??null,capacity0,capacity1,maxContracts,
    entered:entry,stable,reason:q?.reason??'Limită insuficientă la semnal',
    winner:r.winner,commission:entry?10*q!.fee!:null,slip:entry?.10:null,turnover:q?.cost??null,net:q?.net??null
  }
}
export type Trade=ReturnType<typeof record>
function inventory(s:Series,rows:Replay[],checked:number){
  const m=s.match,league=rows[0].league
  const refs=s.quotes.filter(q=>q.book==='unibet.fr')
  const exch=s.quotes.filter(q=>q.book==='kalshi'||q.book==='polymarket')
  const withData=(venue:string,phase:string)=>rows.some(r=>r.phase===phase&&r.venue===venue&&r.observations>0)
  const poly=withData('polymarket','live'),kalshi=withData('kalshi','live')
  return {id:m.id,league,label:leagueName(league),division:second.has(league)?2:1,match:rows[0].match,
    scheduled:date(m.start),start:date(m.actualStart!),end:date(m.end!),finalId:rows[0].finalId,winner:rows[0].winner,quotes:s.quotes.length,
    unknownPhase:s.quotes.filter(q=>q.phase==='unknown').length,unibet:refs.length,liveUnibet:refs.filter(q=>q.phase==='live').length,
    exchange:exch.length,withLimit:exch.filter(q=>yes(q.limit)).length,ask:exch.filter(q=>q.ask!=null).length,
    bid:exch.filter(q=>q.bid!=null).length,askSize:exch.filter(q=>q.askSize!=null).length,
    both:poly&&kalshi,poly,kalshi,live:poly||kalshi,pre:withData('polymarket','pre')||withData('kalshi','pre'),
    signals:rows.filter(r=>r.signal).length,checked}
}
export function analyze500(s:Series,resolve:ReturnType<typeof nicheFinals>){
  const rows=simulateNiche(s,resolve)
  const checked=auditLatency(s,rows)
  const info=inventory(s,rows,checked)
  if(!info.finalId||!info.winner)throw Error('Scor lipsă · '+info.id)
  const trades=rows.filter(r=>r.signal).flatMap(r=>offsets.map(d=>record(s,r,d)))
  if(trades.filter(t=>t.entered).length!==checked)throw Error('Control de execuții nereușit.')
  return {info,trades}
}
type Audit=ReturnType<typeof analyze500>

function quantile(a:number[],p:number){
  if(!a.length)return null
  const index=(a.length-1)*p,i=Math.floor(index)
  return a[i]+(a[Math.min(i+1,a.length-1)]-a[i])*(index-i)
}
type Cluster={net:number;turnover:number}
export function interval(games:Cluster[],seed=41901){
  if(games.length<2)return null
  const ratios:number[]=[]
  let x=seed
  for(let i=0;i<5000;i++){
    let cost=0,net=0
    for(let k=0;k<games.length;k++){
      x=(Math.imul(x,1664525)+1013904223)>>>0
      const g=games[Math.floor(x/4294967296*games.length)]
      cost+=g.turnover;net+=g.net
    }
    if(cost>0)ratios.push(net/cost)
  }
  ratios.sort((a,b)=>a-b)
  return [quantile(ratios,.025)!,quantile(ratios,.975)!]
}
export type Scenario='base'|'size50'|'size100'|'quarter'|'stable'|'fresh'|'slip3'|'strict'|'first'
export function aggregate(all:Trade[],seconds:number,scenario:Scenario='base',withCI=false){
  const rows=all.filter(r=>r.seconds===seconds)
  const n=scenario==='size50'?50:scenario==='size100'?100:10
  const buffer=scenario==='slip3'||scenario==='strict'?.03:.01
  const fraction=scenario==='quarter'||scenario==='strict'?.25:1
  const clusters=new Map<string,Cluster>()
  let fees=0,cost=0,wins=0,net=0,count=0,updated=0,stale=0,volumeReject=0,priceSum=0,refSum=0,ageSum=0
  const caps:number[]=[]
  for(const r of rows){
    if(!r.entered)continue
    const p=r.price!,limit=r.limit!,p0=r.price0!,limit0=r.limit0!
    if(less(fraction*limit,n*(p+buffer))||less(fraction*limit0,n*(p0+buffer))){volumeReject++;continue}
    if((scenario==='fresh'||scenario==='strict')&&!r.updated)continue
    if((scenario==='stable'||scenario==='strict')&&!r.stable)continue
    if(scenario==='first'&&clusters.has(r.id))continue
    const comm=fee(r.venue,n,p)
    // Keep the original decisions fixed in slippage stress tests.
    const paid=(p+buffer)*n+comm
    const won=r.winner===r.side
    const pnl=(won?n:0)-paid
    if(scenario==='base'&&(Math.abs(pnl-r.net!)>1e-8||Math.abs(paid-r.turnover!)>1e-8))throw Error('Net sau cost inconsistent.')
    const g=clusters.get(r.id)??{net:0,turnover:0}
    g.net+=pnl;g.turnover+=paid;clusters.set(r.id,g)
    cost+=paid;fees+=comm;net+=pnl;count++;wins+=Number(won)
    priceSum+=p;refSum+=r.ref!;ageSum+=r.referenceAge!
    updated+=Number(r.updated);stale+=Number((r.referenceAge??0)>20)
    caps.push(r.maxContracts)
  }
  caps.sort((a,b)=>a-b)
  const groups=[...clusters.values()].sort((a,b)=>b.net-a.net)
  const rejected=rows.filter(t=>!t.entered)
  const illiquid=rejected.filter(t=>/limită/i.test(t.reason)).length
  return {scenario,seconds,contracts:n,signals:rows.length,blocked:illiquid,other:rejected.length-illiquid,volumeReject,
    entries:count,games:clusters.size,wins,updated,stale,
    meanPrice:count?priceSum/count:null,meanRef:count?refSum/count:null,winRate:count?wins/count:null,meanAge:count?ageSum/count:null,
    gross:count?net+fees+n*buffer*count:null,fees,slippage:n*buffer*count,turnover:cost,net:count?net:null,roi:cost?net/cost:null,
    noBest:groups.length>1?net-groups[0].net:null,noTwo:groups.length>2?net-groups[0].net-groups[1].net:null,
    interval:withCI?interval(groups):null,capacityMedian:quantile(caps,.5),capacityP10:quantile(caps,.1)}
}

export function grouped(audits:Audit[]){
  const games=audits.map(x=>x.info)
  const trades=audits.flatMap(x=>x.trades)
  const live=trades.filter(r=>r.phase==='live').sort((a,b)=>a.signal!.localeCompare(b.signal!)||
    b.edge0!-a.edge0!||a.venue.localeCompare(b.venue))
  const scenarios:Scenario[]=['base','size50','size100','quarter','stable','fresh','slip3','strict','first']
  const totals=(a:Trade[],ci=false)=>offsets.map(d=>aggregate(a,d,'base',ci))
  const leagues=[...new Set(games.map(s=>s.league))].sort().map(key=>({key,label:leagueName(key),
    games:games.filter(g=>g.league===key).length,comparable:games.filter(g=>g.league===key&&g.live).length,
    stats:totals(live.filter(r=>r.league===key))}))
  const divisions=[2,1].map(division=>({division,games:games.filter(g=>g.division===division).length,
    stats:totals(live.filter(r=>Number(second.has(r.league))+1===division))}))
  const months=[...new Set(games.map(g=>g.start.slice(0,7)))].sort().map(month=>{
    const ids=new Set(games.filter(g=>g.start.startsWith(month)).map(g=>g.id))
    return {month,games:ids.size,stats:totals(live.filter(r=>ids.has(r.id)))}
  })
  const inventory={total:games.length,live:games.filter(g=>g.live).length,both:games.filter(g=>g.both).length,
    poly:games.filter(g=>g.poly).length,kalshi:games.filter(g=>g.kalshi).length,pre:games.filter(g=>g.pre).length,
    first:games.map(g=>g.start).sort()[0],last:games.map(g=>g.start).sort().at(-1)??'',
    ...Object.fromEntries(totalsKeys.map(k=>[k,games.reduce((sum,g)=>sum+g[k],0)])) as Record<typeof totalsKeys[number],number>}
  const funnel=offsets.map(d=>{
    const events=live.filter(r=>r.seconds===d)
    const reasons=[...new Set(events.map(r=>r.reason))].sort()
    return {seconds:d,reasons:Object.fromEntries(reasons.map(k=>[k,events.filter(r=>r.reason===k).length]))}
  })
  return {inventory,primary:totals(live,true),pre:totals(trades.filter(r=>r.phase==='pre')),
    venue:venues.map(venue=>({venue,stats:totals(live.filter(r=>r.venue===venue),true)})),
    liquidity:scenarios.flatMap(s=>offsets.map(d=>aggregate(live,d,s,s==='stable'||s==='fresh'))),divisions,leagues,months,funnel}
}
export type Summary500=ReturnType<typeof grouped>
function loadStudy(root:string){
  const dir=folder500(root)
  const list:Candidate[]=read(join(dir,'catalog.json'))
  const plan=read(join(dir,'plan.json'))
  const pilot=readPilot(root)
  const old=new Set(pilot.map(c=>c.fixtureId))
  if(plan.exclusions?.join(',')!==pilot.map(c=>c.fixtureId).join(',')||
    plan.ids.join(',')!==list.map(c=>c.fixtureId).join(',')||new Set(plan.ids).size!==plan.ids.length||
    list.some(c=>!qualifies(c)||old.has(c.fixtureId))||plan.target!==500||plan.sizes.join(',')!=='10,50,100'||
    plan.grid!==40||plan.delays.join(',')!=='5,10,20'||plan.netFloor!==.02||plan.rawFloor!==.05)throw Error('Plan de verificat.')
  return {dir,list,plan,pilot}
}
export function verifyPilot(root:string,pilot=readPilot(root),resolver=nicheFinals(root)){
  const scores=new Set<string>()
  const control=pilot.map(c=>{
    const s:Series=JSON.parse(gunzipSync(readFileSync(join(root,'date','nisa',c.fixtureId,'series.gz'))).toString())
    if(s.match.id!==c.match.id||s.match.start!==c.match.start||s.match.actualStart!==c.match.actualStart||
      s.match.end!==c.match.end||s.match.home!==c.match.home||s.match.away!==c.match.away||s.match.league!==c.match.league)
      throw Error('Arhivă incompatibilă cu lotul pilot.')
    const a=analyze500(s,resolver)
    if(scores.has(a.info.finalId!))throw Error('Scor duplicat în pilot · '+a.info.id)
    scores.add(a.info.finalId!)
    return a
  })
  const check=grouped(control)
  for(const [i,r] of check.primary.entries()){
    if(r.entries!==[17,13,9][i]||Math.abs(r.net!-[4.291,31.548,28.662][i])>.002)
      throw Error('Pilotul nu este reprodus fidel. Verifică dacă sursele istorice au fost revizuite.')
  }
  return {scores,check}
}
export function runStudy500(root:string){
  const {dir,list,plan,pilot}=loadStudy(root),resolver=nicheFinals(root)
  const audits:Audit[]=[]
  const {scores,check}=verifyPilot(root,pilot,resolver)
  for(const c of list){
    const s=read500(root,c)
    if(!s)break
    const a=analyze500(s,resolver)
    if(scores.has(a.info.finalId!))throw Error('Scor duplicat în lot · '+a.info.id)
    scores.add(a.info.finalId!);audits.push(a)
  }
  if(!audits.length)throw Error('Nu sunt date noi.')
  const main=grouped(audits.slice(0,plan.target))
  const all=grouped(audits)
  const first500Live=grouped(audits.filter(x=>x.info.live).slice(0,plan.target))
  const first500Both=grouped(audits.filter(x=>x.info.both).slice(0,plan.target))
  const output={target:plan.target,at:new Date().toISOString(),planHash:createHash('sha256').update(readFileSync(join(dir,'plan.json'))).digest('hex'),
    pilot:check,main,all,first500Live,first500Both}
  const out=join(root,'rapoarte')
  mkdirSync(out,{recursive:true})
  const base=join(out,'nisa-500')
  atomic(base+'.json',JSON.stringify(output,null,2))
  csv(base+'-meciuri.csv',audits.map(({info},i)=>({number:i+1,sample:i<500?'principal':'suplimentar',...info})))
  csv(base+'-executii.csv',audits.flatMap(({trades},i)=>trades.map(t=>({number:i+1,sample:i<500?'principal':'suplimentar',...t}))))
  csv(base+'-lichiditate.csv',main.liquidity.map(({interval,...x})=>({...x,lower:interval?.[0],upper:interval?.[1]})))
  csv(base+'-ligi.csv',main.leagues.flatMap(l=>l.stats.map(({interval,...s})=>({league:l.key,total:l.games,comparable:l.comparable,...s}))))
  return output
}
export type Output500=ReturnType<typeof runStudy500>
