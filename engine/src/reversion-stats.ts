// Frozen live rule R. Returns, including ROI bounds, are fractions. Monetary
// values are in the same units as Plan.nominal. No fills can be inferred from odds.
import {scenarios,type Trial,type Plan} from './fr-trials.ts'

type Settings=Pick<Plan,'nominal'|'bootstrap'|'seed'>
type Mode='hold'|'hedge'
type Cluster={net:number;turnover:number}
type Position={trial:Trial;principal:number;fees:number;turnover:number;net:number|null}
const eps=1e-10
const add=<T>(xs:T[],fn:(x:T)=>number)=>xs.reduce((s,x)=>s+fn(x),0)
const money=(n:number)=>Math.abs(n)<eps?0:n
const day=(trial:Trial)=>new Date(trial.start).toISOString().slice(0,10)
const emptyInterval={low:null,high:null,valid:0}

// Whole-match or UTC-date clusters, including no-entry games. A common seed
// preserves pairing across modes/scenarios when the cohort is identical.
function interval(clusters:Cluster[],settings:Settings,minActive:number){
  const active=clusters.filter(c=>c.turnover>0)
  if(active.length<minActive||settings.bootstrap<1000)return emptyInterval
  const ratio=active[0].net/active[0].turnover
  if(!active.some(x=>Math.abs(x.net/x.turnover-ratio)>eps))return emptyInterval
  let seed=(settings.seed|0)||0x5eeda
  const samples:number[]=[]
  for(let b=0;b<settings.bootstrap;b++){
    let total=0,net=0
    for(let i=0;i<clusters.length;i++){
      seed^=seed<<13
      seed^=seed>>>17
      seed^=seed<<5
      const x=clusters[Math.floor((seed>>>0)*clusters.length/4294967296)]
      total+=x.turnover
      net+=x.net
    }
    if(total>0)samples.push(net/total)
  }
  if(samples.length<settings.bootstrap*.95)return {...emptyInterval,valid:samples.length}
  samples.sort((a,b)=>a-b)
  const low=samples[Math.floor(.025*samples.length)],high=samples[Math.ceil(.975*samples.length)-1]
  if(high-low<eps)return {...emptyInterval,valid:samples.length}
  return {low,high,valid:samples.length}
}

// Realized P&L is booked at the match end, not at order placement. Sum
// simultaneous settlements before advancing the equity curve.
function drawdown(entries:Position[]){
  const times=new Map<number,number>()
  for(const x of entries)times.set(x.trial.end,(times.get(x.trial.end)??0)+x.net!)
  let total=0,peak=0,worst=0
  for(const [,p] of [...times].sort((a,b)=>a[0]-b[0])){
    total+=p
    peak=Math.max(peak,total)
    worst=Math.max(worst,peak-total)
  }
  return money(worst)
}

function position(trial:Trial,mode:Mode):Position{
  // Trial.stake and charges may include the hedge. It is essential not to
  // attribute these to the primary buy-and-hold counterfactual.
  const principal=trial.first+(mode==='hedge'?trial.second:0)
  const fees=mode==='hold'?trial.first*trial.fee:trial.charges
  const turnover=mode==='hold'?principal+fees:trial.stake
  const net=mode==='hold'?trial.hold:trial.net
  if(!(principal>0)||!Number.isFinite(turnover)||!Number.isFinite(fees)||fees<0||
    Math.abs(principal+fees-turnover)>1e-7||net!=null&&!Number.isFinite(net)||
    !Number.isFinite(trial.end))throw Error('Valori monetare sau decontare invalide pentru '+trial.id)
  return {trial,principal,fees,turnover,net:net==null?null:money(net)}
}

function summary(rows:Trial[],scenario:Trial['scenario'],mode:Mode,plan:Settings){
  const entries=rows.filter(t=>t.buy!=null).map(t=>position(t,mode))
  const settled=entries.filter(x=>x.net!=null)
  const missing=entries.filter(x=>x.net==null)
  const complete=entries.length>0&&missing.length===0
  const principal=add(entries,x=>x.principal),fees=add(entries,x=>x.fees)
  const turnover=add(entries,x=>x.turnover)
  const knownNet=settled.length?money(add(settled,x=>x.net!)):null
  const net=complete?knownNet:null
  // Mechanical binary-payout bounds, not predictions. Both strategies can
  // collect at most one nominal payout under the modeled complementary rules.
  const netMin=entries.length?money((knownNet??0)-add(missing,x=>x.turnover)):null
  const netMax=netMin==null?null:money(netMin+missing.length*plan.nominal)
  const wins=settled.filter(x=>x.net!>0),losses=settled.filter(x=>x.net!<0)
  const best=complete?settled.reduce((a,b)=>b.net!>a.net!?b:a):null
  const withoutBestNet=best&&entries.length>1?money(net!-best.net!):null
  const published=entries.filter(x=>x.trial.limits==='publicate')
  const pubPaid=add(published,x=>x.turnover)
  const pubNet=published.length&&published.every(x=>x.net!=null)?money(add(published,x=>x.net!)):null
  const byId=new Map(entries.map(x=>[x.trial.id,x]))
  const days=new Map<string,Cluster>()
  const games:Cluster[]=rows.map(t=>{
    const x=byId.get(t.id),d=day(t)
    const group=days.get(d)??{net:0,turnover:0}
    // Unknowns prevent any bootstrap below. Zeroes here represent abstentions.
    const g={net:x?.net??0,turnover:x?.turnover??0}
    group.net+=g.net
    group.turnover+=g.turnover
    days.set(d,group)
    return g
  })
  const eligible=complete&&entries.length>=10
  const ci=eligible?interval(games,plan,10):emptyInterval
  const blocks=eligible?interval([...days.values()],plan,5):emptyInterval
  const hedged=mode==='hedge'?entries.filter(x=>x.trial.exit!=null).length:0
  const signals=rows.filter(t=>t.signal!=null).length
  return {
    scenario,mode,games:rows.length,dates:days.size,entryDates:[...days.values()].filter(d=>d.turnover>0).length,
    signals,unfilled:signals-entries.length,entries:entries.length,hedged,exposed:entries.length-hedged,
    unknown:missing.length,settled:settled.length,wins:wins.length,losses:losses.length,
    ties:settled.length-wins.length-losses.length,winRate:settled.length?wins.length/settled.length:null,
    // Trial.limits describes all attempted fills together. For hold this is
    // conservative if the later hedge lacked a limit. Neither value proves a fill.
    limitsKnown:published.length,limitsUnknown:entries.length-published.length,confirmedFills:0,
    confirmedOnly:{entries:published.length,turnover:pubPaid,net:pubNet,roi:pubNet==null?null:pubNet/pubPaid},
    principal,fees,turnover,payout:net==null?null:money(turnover+net),gross:net==null?null:money(net+fees),
    net,knownNet,netMin,netMax,gains:complete?add(wins,x=>x.net!):null,
    lossAmount:complete?add(losses,x=>-x.net!):null,roi:net==null?null:net/turnover,
    roiMin:netMin==null?null:netMin/turnover,roiMax:netMax==null?null:netMax/turnover,
    ciLow:ci.low,ciHigh:ci.high,ciValid:ci.valid,dayLow:blocks.low,dayHigh:blocks.high,dayValid:blocks.valid,
    bestId:best?.trial.id??null,bestNet:best?.net??null,withoutBestNet,
    withoutBestRoi:withoutBestNet==null?null:withoutBestNet/(turnover-best!.turnover),
    maxDrawdown:complete?drawdown(entries):null
  }
}

export type ReversionSummary=ReturnType<typeof summary>
export function reversionStats(rows:Trial[],plan:Settings):ReversionSummary[]{
  if(!(plan.nominal>0)||!Number.isFinite(plan.nominal)||!Number.isSafeInteger(plan.seed)||
    !Number.isSafeInteger(plan.bootstrap)||plan.bootstrap<0)throw Error('Parametri statistici invalizi.')
  const ids=new Map<string,Trial>()
  const byScenario=new Map(scenarios.map(s=>[s,new Map<string,Trial>()] as const))
  for(const t of rows){
    const group=byScenario.get(t.scenario)
    if(!group||t.rule!=='R'||t.phase!=='live'||!Number.isFinite(t.start))
      throw Error('Se cer exclusiv simulări R live cu date valide.')
    if(group.has(t.id))throw Error('Meci repetat în același scenariu '+t.id)
    const known=ids.get(t.id)
    if(known&&(known.start!==t.start||known.end!==t.end||known.signal!==t.signal||
      known.side!==t.side||known.book!==t.book))throw Error('Semnal sau meci diferit între scenarii '+t.id)
    if(t.buy!=null&&(t.signal==null||t.buy<t.signal||t.buy>=t.end))throw Error('Timp de intrare invalid '+t.id)
    ids.set(t.id,t)
    group.set(t.id,t)
  }
  return scenarios.flatMap(s=>{
    const group=byScenario.get(s)!
    if(group.size!==ids.size)throw Error('Lipsesc meciuri din scenariul '+s)
    const ordered=[...group.values()].sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id))
    return (['hold','hedge'] as const).map(mode=>summary(ordered,s,mode,plan))
  })
}
