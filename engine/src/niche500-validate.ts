// Independent verification of the fixed 5, 10 and 20 second sensitivity tests.
// It takes the original signal, side and settlement as inputs. No scanner,
// fee, price, market-building or signal-detection code is called here.
import type {simulateNiche} from './niche-replay.ts'
import type {Quote,Series} from './types.ts'

type Rows=ReturnType<typeof simulateNiche>
type Row=Rows[number]
const offsets=[0,5000,10000,20000] as const
const sides=['H','D','A'] as const
const tolerance=1e-10
const effective=(q:Quote)=>q.checkedAt??q.at
const active=(q:Quote)=>q.active&&Number.isFinite(q.odds)&&q.odds>1&&
  effective(q)<=q.at&&(q.changed??q.at)<=q.at

type Snapshot={ref:(Quote|undefined)[],exchange:(Quote|undefined)[]}
const snapshot=():Snapshot=>({ref:[],exchange:[]})

// Split unsorted data into time buckets ending at the specified instants.
// For each outcome and bucket retain the last publication. A suspension
// wins ties, including if the source emitted an active row after it.
function asOf(s:Series,r:Row,start:number,signal:number,stop:number){
  const cuts=offsets.map(snapshot)
  for(const q of s.quotes){
    if(q.phase!==r.phase||q.coarse||q.observed||q.scheduledOnly||
       !Number.isSafeInteger(q.at)||q.at<start||q.at>=stop||q.at>signal+20000)continue
    const ref=q.book==='unibet.fr'&&q.role==='fr'
    if(!ref&&(q.book!==r.venue||q.role!==(r.venue==='kalshi'?'kalshi':'poly')))continue
    const side=q.outcome==='H'?0:q.outcome==='D'?1:q.outcome==='A'?2:-1
    if(side<0)continue
    const ms=q.at-signal
    const cut=cuts[ms<=0?0:ms<=5000?1:ms<=10000?2:3]
    const quotes=ref?cut.ref:cut.exchange
    const old=quotes[side]
    if(!old||q.at>old.at||q.at===old.at&&active(old))quotes[side]=q
  }
  for(let i=1;i<cuts.length;i++){
    for(let k=0;k<3;k++){
      cuts[i].ref[k]??=cuts[i-1].ref[k]
      cuts[i].exchange[k]??=cuts[i-1].exchange[k]
    }
  }
  return cuts
}

function assess(board:Snapshot,r:Row,at:number,start:number,stop:number){
  if(at<start||at>=stop)return
  const live=r.phase==='live'
  let oldest=Infinity,margin=0,probability=0
  for(let i=0;i<3;i++){
    const u=board.ref[i],x=board.exchange[i]
    if(!u||!x||!active(u)||!active(x)||at-effective(x)>(live?30000:60000))return
    oldest=Math.min(oldest,effective(u))
    margin+=1/u.odds
    if(sides[i]===r.side)probability=1/u.odds
  }
  if(margin<.98||margin>1.3||at-oldest>(live?90000:300000)||!Number.isSafeInteger(oldest))return
  probability/=margin
  const offer=board.exchange[sides.indexOf(r.side!)]!
  const source=effective(offer)
  if(!Number.isSafeInteger(source)||source>at||Math.abs(oldest-source)>(live?40000:90000)||
    live&&Math.min(oldest,source)<start)return
  const price=1/offer.odds
  const venueFee=10*price*(1-price)*(r.venue==='kalshi'?.07:.05)
  const fees=r.venue==='kalshi'?Math.ceil(100*venueFee-1e-9)/100:venueFee
  const principal=10*price+.10
  const cost=principal+fees
  const gap=probability-price
  const eligible=gap+tolerance>=.05&&gap-.01-fees/10+tolerance>=.02&&cost<10
  const funded=offer.limit!=null&&Number.isFinite(offer.limit)&&offer.limit+tolerance>=principal
  return {price,gap,cost,source,oldest,eligible,funded}
}

function check(ok:unknown,r:Row,why:string):asserts ok{
  if(!ok)throw Error('Audit 1X2 · '+r.id+' · '+r.venue+' · '+r.phase+' · '+why)
}
function equal(actual:number|null|undefined,expected:number|null){
  return expected===null?actual===null:actual!=null&&Number.isFinite(actual)&&Math.abs(actual-expected)<1e-8
}
const pnl=(row:Row,cost:number)=>row.winner==null?null:(row.winner===row.side?10:0)-cost

/** Number of independently verified hypothetical fills at 5, 10 and 20 s.
 * Pass the default (unpaired, 40 s, offset 0) simulation for one match.
 * The 40 s confirmation and the immediate control are not counted. */
export function auditLatency(s:Series,rows:ReturnType<typeof simulateNiche>):number{
  const m=s.match
  if(!m.actualStart||!m.end||m.end<=m.actualStart||s.market.id!=='1x2|reg'||
    !s.market.comparable||s.market.outcomes.slice().sort().join(',')!=='A,D,H')
    throw Error('Audit 1X2 · date de intrare incompatibile')
  const seen=new Set<string>()
  let count=0
  for(const r of rows){
    check(r.id===m.id&&r.first===m.actualStart&&r.end===m.end,r,'meci diferit')
    if(r.paired){check(!r.latencies.length,r,'latențe pe perechi');continue}
    const key=r.venue+'|'+r.phase
    check(!seen.has(key),r,'semnal duplicat')
    seen.add(key)
    if(!r.signal){
      check(!r.latencies.length&&r.initialCost==null&&r.initialNet==null,r,'intrare fără semnal')
      continue
    }
    const cut=Math.min(m.start,m.actualStart)
    const start=r.phase==='live'?m.actualStart:cut-86400000
    const stop=r.phase==='live'?m.end:cut
    const at=Date.parse(r.signal)
    check(r.side&&sides.includes(r.side)&&at>=start&&at<stop&&(at-start)%40000===0,r,'semnal în afara grilei')
    const boards=asOf(s,r,start,at,stop)
    const signal=assess(boards[0],r,at,start,stop)
    check(signal?.eligible,r,'semnal neeligibil')
    check(equal(r.initial,signal.price)&&equal(r.initialGap,signal.gap),r,'preț sau diferență la semnal')
    check(equal(r.initialRefAge,(at-signal.oldest)/1000)&&equal(r.initialPriceAge,(at-signal.source)/1000),
      r,'vechimea cotelor la semnal')
    if(!signal.funded){
      check(!r.latencies.length&&r.initialCost==null&&r.initialNet==null,r,'limită inițială')
      continue
    }
    check(equal(r.initialCost,signal.cost)&&equal(r.initialNet,pnl(r,signal.cost)),r,'cost sau net inițial')
    for(let i=1;i<offsets.length;i++){
      const delay=offsets[i]
      const records=r.latencies.filter(x=>x.delay===delay)
      check(records.length===1,r,'verificare lipsă sau duplicată la '+delay+' ms')
      const row=records[0]
      const fill=assess(boards[i],r,at+delay,start,stop)
      // These exploratory tests only require a newer exchange publication,
      // not a Unibet refresh or continuous availability between snapshots.
      const entered=fill&&fill.source>at&&fill.funded&&fill.eligible
      const why=' la '+delay+' ms'
      if(!entered){
        check(row.cost===null&&row.net===null&&row.updatedReference===null&&row.reason!=='Eligibil',
          r,'intrare nejustificată'+why)
        continue
      }
      check(row.reason==='Eligibil'&&equal(row.cost,fill.cost),r,'cost de intrare'+why)
      check(row.updatedReference===(fill.oldest>at),r,'actualizarea Unibet'+why)
      check(equal(row.net,pnl(r,fill.cost)),r,'profit net'+why)
      count++
    }
  }
  return count
}
