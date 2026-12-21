import {pair} from './strategy.ts'
import type {Trial,Plan} from './fr-trials.ts'
import type {Quote,Series} from './types.ts'

const sum=(values:number[])=>values.reduce((a,b)=>a+b,0)
const average=(values:number[])=>values.length?sum(values)/values.length:null
type Line={H:Quote[],A:Quote[]}
const horizons=[60,180,300] as const
export function priceResponse(series:Series,t:Trial,plan:Plan){
  if(t.phase!=='live'||t.rule!=='R'||t.buy===null||t.signal===null||t.scenario!=='baza')return []
  const refs=t.refs.split('+')
  if(new Set(refs).size<2||new Set(refs).size!==refs.length)throw Error('Surse de referință insuficiente.')
  const lines=new Map<string,Line>(refs.map(name=>[name,{H:[],A:[]}]))
  for(const q of series.quotes){
    if(q.role!=='fr'||q.phase!=='live'||q.observed||q.scheduledOnly||q.coarse||
       q.at<series.match.actualStart!||q.at>=t.end||!lines.has(q.book))continue
    if(q.outcome==='H'||q.outcome==='A')lines.get(q.book)![q.outcome].push(q)
  }
  for(const l of lines.values())for(const k of ['H','A'] as const)l[k].sort((a,b)=>a.at-b.at||Number(b.active)-Number(a.active))
  function probability(at:number){
    const values:number[]=[]
    for(const l of lines.values()){
      const x=pair(l,at,plan.freshLive*1000)
      if(!x)return null
      values.push(t.side==='H'?x.p:1-x.p)
    }
    return average(values)
  }
  const atSignal=probability(t.signal),atBuy=probability(t.buy)
  const before=probability(t.signal-60000)
  if(atSignal==null||before==null||t.move==null||Math.abs(atSignal-before-t.move)>1e-8)
    throw Error('Mișcarea nu a putut fi reconstituită la semnal.')
  return horizons.map(seconds=>{
    const at=t.buy!+seconds*1000
    const later=at>=t.end?null:probability(at)
    return {id:t.id,seconds,before,atSignal,atBuy,later,
      fromSignal:later==null?null:later-atSignal,
      fromBuy:atBuy==null||later==null?null:later-atBuy,
      recovered:later==null?null:later>=before}
  })
}
export type ResponseRow=ReturnType<typeof priceResponse>[number]
export function diagnostics(rows:Trial[],points:ResponseRow[],nominal:number){
  const first=rows.filter(t=>t.scenario==='baza')
  const entries=first.filter(t=>t.buy!=null)
  const slow=new Map(rows.filter(t=>t.scenario==='intarziere'&&t.buy!=null).map(t=>[t.id,t]))
  const paired=entries.filter(t=>slow.has(t.id))
  const result=(xs:Trial[])=>{
    if(!xs.length||xs.some(t=>t.hold==null))return null
    const paid=sum(xs.map(t=>t.first*(1+t.fee)))
    return sum(xs.map(t=>t.hold!))/paid
  }
  const signalPaid=sum(entries.map(t=>nominal/t.shown!*(1+t.fee)))
  const atSignalRoi=entries.length&&entries.every(t=>t.hold!=null)?
    (sum(entries.map(t=>t.result==='WIN'?nominal:0))-signalPaid)/signalPaid:null
  return {
    none:first.filter(t=>t.signal==null).length,
    withdrawals:first.filter(t=>t.reason==='Intrare · cotă retrasă').length,
    timeouts:first.filter(t=>t.reason==='Intrare · reverificare lipsă').length,
    priceLimit:first.filter(t=>t.reason==='Intrare · preț sau limită').length,
    averageDelay:average(entries.map(t=>(t.buy!-t.signal!)/1000)),
    move:average(entries.map(t=>t.move!)),atSignalRoi,
    worse:entries.filter(t=>t.entryOdds!<t.shown!).length,
    better:entries.filter(t=>t.entryOdds!>t.shown!).length,
    same:entries.filter(t=>t.entryOdds===t.shown).length,
    common:paired.length,onlyFast:entries.length-paired.length,onlySlow:slow.size-paired.length,
    fast:result(paired),slow:result(paired.map(t=>slow.get(t.id)!)),
    path:horizons.map(seconds=>{
      const xs=points.filter(p=>p.seconds===seconds&&p.fromSignal!=null)
      const valid=xs.filter(p=>p.fromBuy!=null)
      return {seconds,total:entries.length,available:xs.length,
        improved:xs.filter(p=>p.fromSignal!>1e-10).length,full:xs.filter(p=>p.recovered).length,
        mean:average(xs.map(p=>p.fromSignal!)),paired:valid.length,meanSinceBuy:average(valid.map(p=>p.fromBuy!))}
    })
  }
}