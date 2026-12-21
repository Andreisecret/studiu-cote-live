import type { Decision, Summary, Comparison, Dimension, Segment } from './analysis-types.ts'

type Cluster = {profit:number; bets:number}
const empty = () => ({low:null, high:null, pAdjusted:null})

// Resample whole matches, never individual odds snapshots. P-values are a
// centered-bootstrap diagnostic of zero mean profit per match, not per bet.
export function uncertainty(rows:Cluster[], n:number, test:boolean,seed=12782397){
  if (rows.length<20 || n<100 || !rows.some(x=>x.profit!==rows[0].profit)) return empty()

  const rand=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296}
  const observed=rows.reduce((s,x)=>s+x.profit,0)
  const estimates:number[]=[]
  let extremes=0
  for(let i=0;i<n;i++){
    let p=0, b=0
    for(let j=0;j<rows.length;j++){
      const row=rows[Math.floor(rand()*rows.length)]
      p+=row.profit;b+=row.bets
    }
    if(b) estimates.push(p/b)
    if(Math.abs(p-observed)>=Math.abs(observed)-1e-12) extremes++
  }
  if(estimates.length<n*.95) return empty()
  estimates.sort((a,b)=>a-b)
  return {low:estimates[Math.floor(.025*estimates.length)], high:estimates[Math.ceil(.975*estimates.length)-1],
    pAdjusted:test?(1+extremes)/(n+1):null}
}
function dims(d:Dimension,split:Segment):Dimension{
  const {strategy,scope,phase,origin,scenario,variant,book}=d
  return {strategy,scope,phase,origin,scenario,variant,book,split}
}
function summaryRow(group:Decision[],split:Segment,resamples:number):Summary {
  let abstentions=0,unverified=0,unsettled=0,bets=0,wins=0,profit=0,peak=0,drawdown=0,brier=0,scored=0
  const clusters=new Map<string, Cluster>(), matches=new Set<string>()
  const pnl=new Map<number,number>()
  for(const d of group) {
    matches.add(d.matchId)
    if(d.brier!==null){brier+=d.brier;scored++}
    if(d.status==='unverified'){unverified++;continue}
    if(d.status==='unsettled'){unsettled++;continue}
    const x=clusters.get(d.matchId)??{profit:0,bets:0}
    clusters.set(d.matchId,x)
    if(d.status==='abstain'){abstentions++;continue}
    const value=d.profit!
    x.profit+=value;x.bets++
    bets++;profit+=value;if(value>0)wins++
    const t=d.exitAt??d.entryAt??d.at
    pnl.set(t,(pnl.get(t)??0)+value)
  }
  let balance=0
  for(const [,p] of [...pnl].sort((a,b)=>a[0]-b[0])){
    balance+=p;peak=Math.max(balance,peak);drawdown=Math.max(drawdown,peak-balance)
  }
  return {...dims(group[0],split),matches:matches.size,bets,wins,winRate:bets?wins/bets:null,abstentions,unverified,unsettled,
    profit:bets||abstentions?profit:null, roi:bets?profit/bets:null,drawdown:bets?drawdown:null,brier:scored?brier/scored:null,
    ...uncertainty([...clusters.values()],resamples,split==='holdout')}
}
type Pair={base:number;alt:number;n:number}
// Decision groups are formed *before* selecting positive edges. An abstention
// contributes zero; unavailable or unverifiable data never contributes zero.
function paired(ds:Decision[],resamples:number):Comparison[] {
  const groups=new Map<string,{dim:Dimension;baseline:string;byMatch:Map<string,Pair>}>()
  const opportunities=new Map<string,Map<string,Decision>>()
  for (const d of ds) {
    if(d.strategy==='arbitrage'||d.profit===null) continue
    const k=JSON.stringify([d.matchId,d.market,d.phase,d.origin,d.at,d.strategy,d.scenario,d.book,d.outcome])
    let r=opportunities.get(k)
    if(!r){r=new Map();opportunities.set(k,r)}
    r.set(d.variant,d)
  }
  for(const rows of opportunities.values()) for(const d of rows.values()){
    const bases=d.variant.startsWith('FR+REF+')?['FR','FR+REF']:['FR']
    for(const baseline of bases){
      const base=rows.get(baseline)
      if(!base||d.variant===baseline) continue
      for(const split of ['all',d.split] as const){
        const dim=dims(d,split), k=JSON.stringify([dim,baseline])
        let g=groups.get(k)
        if(!g){g={dim,baseline,byMatch:new Map()};groups.set(k,g)}
        const pair=g.byMatch.get(d.matchId)??{base:0,alt:0,n:0}
        pair.n++;pair.base+=base.profit!;pair.alt+=d.profit!
        g.byMatch.set(d.matchId,pair)
      }
    }
  }
  const output:Comparison[]=[]
  for(const {dim,baseline,byMatch} of groups.values()){
    const pairs=[...byMatch.values()]
    const baselineProfit=pairs.reduce((s,p)=>s+p.base,0),profit=pairs.reduce((s,p)=>s+p.alt,0)
    output.push({...dim,baseline,matches:pairs.length,opportunities:pairs.reduce((s,p)=>s+p.n,0),
      baselineProfit,profit,deltaPerMatch:(profit-baselineProfit)/pairs.length,
      ...uncertainty(pairs.map(p=>({profit:p.alt-p.base,bets:1})),resamples,dim.split==='holdout')})
  }
  return output
}
export function summarize(ds:Decision[],resamples:number) {
  const groups=new Map<string,Decision[]>()
  for(const d of ds){
    const k=JSON.stringify(dims(d,'all'))
    const g=groups.get(k)
    if(g)g.push(d);else groups.set(k,[d])
  }
  const summary:Summary[]=[]
  for(const group of groups.values()) for(const split of ['all','explore','holdout'] as const){
    const sub=split==='all'?group:group.filter(d=>d.split===split)
    if(sub.length) summary.push(summaryRow(sub,split,resamples))
  }
  const comparisons=paired(ds,resamples)
  const facets=new Map<string,Decision[]>()
  for(const d of ds){
    const k=JSON.stringify([dims(d,'all'),d.sport,d.league,d.market])
    const g=facets.get(k)
    if(g)g.push(d);else facets.set(k,[d])
  }
  const breakdown=[...facets.values()].map(g=>({
    ...summaryRow(g,'all',0),sport:g[0].sport,league:g[0].league,market:g[0].market
  }))
  const tests=[...summary,...comparisons].filter(r=>r.split==='holdout')
  for(const r of tests) if(r.pAdjusted!==null) r.pAdjusted=Math.min(1,r.pAdjusted*tests.length)
  return {summary,comparisons,breakdown}
}
