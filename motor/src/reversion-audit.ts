// Read-only audit. The replay has no dependency on the implementation under
// test. That module is loaded only after all independent decisions are frozen.
import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import type {Quote,Series} from './types.ts'

const root=fileURLToPath(new URL('../',import.meta.url))
const sha=(data:string|Buffer)=>createHash('sha256').update(data).digest('hex')
function protocol(){
  const raw=readFileSync(join(root,'experimente.json'),'utf8').replaceAll('\r\n','\n')
  const lock=JSON.parse(readFileSync(join(root,'reversie.json'),'utf8'))
  const p=JSON.parse(raw)
  if(sha(raw)!==lock.protocolSHA256||p.version!==lock.prior||p.grid!==5||p.delay!==5||
    p.windowLive!==10||p.freshLive!==15||p.nominal!==10||p.cost!==.02||
    p.books.join(',')!=='bwin.fr,pmu.fr,unibet.fr')throw Error('Protocol R diferit de cel fixat.')
  return {...p,phases:['live']}
}
type Plan={books:string[],grid:number,delay:number,windowLive:number,freshLive:number,nominal:number,cost:number}
type Side='H'|'A'
type State={book:string,H?:Quote,A?:Quote}
type Board={book:string,H:Quote,A:Quote,p:number}
type Status='absent'|'withdrawn'|'timeout'|'insufficient'|'entered'
const checked=(q:Quote)=>q.checkedAt??q.at
const eligible=(q:Quote)=>q.active&&Number.isFinite(q.odds)&&q.odds>1&&
  (q.limit==null||q.limit>0)&&checked(q)<=q.at&&(q.changed==null||q.changed<=q.at)
function counters(){
  return {
    liveRows:0,withdrawalRows:0,simultaneousRows:0,gridTicks:0,missingPairs:0,inactivePairs:0,
    stalePairs:0,overroundRejected:0,usablePairs:0,commonTicks:0,withdrawnBeforeDelay:0,
    withdrawnDuringWindow:0,unknownLimits:0,invalidTiming:0,ungradedEntries:0,
    signalAge0to5s:0,signalAge5to10s:0,signalAge10to15s:0,
    entryDelay5to10s:0,entryDelay10to15s:0,signalBookOutsideRefs:0
  }
}
type Counts=ReturnType<typeof counters>
function board(state:State,time:number,age:number,counts:Counts):Board|undefined{
  const {book,H,A}=state
  if(!H||!A){counts.missingPairs++;return}
  if(!eligible(H)||!eligible(A)){counts.inactivePairs++;return}
  if(Math.min(checked(H),checked(A))<time-age){counts.stalePairs++;return}
  const overround=1/H.odds+1/A.odds
  if(overround<.98||overround>1.3){counts.overroundRejected++;return}
  counts.usablePairs++
  // Equivalent to normalizing both reciprocal prices to sum to one.
  return {book,H,A,p:A.odds/(H.odds+A.odds)}
}
function rowsFor(s:Series,p:Plan,counts:Counts){
  const events=new Map<string,Quote>()
  for(const q of s.quotes){
    if(q.role!=='fr'||!p.books.includes(q.book)||q.phase!=='live'||q.observed||q.scheduledOnly||
      q.coarse||!['H','A'].includes(q.outcome)||q.at<s.match.actualStart!||q.at>=s.match.end!)continue
    counts.liveRows++
    if(!q.active)counts.withdrawalRows++
    const key=q.at+'#'+q.book+'#'+q.outcome
    const old=events.get(key)
    if(old)counts.simultaneousRows++
    // At equal times, any withdrawal wins. Keep the last update otherwise.
    if(!old||old.active||!q.active)events.set(key,q)
  }
  return [...events.values()].sort((a,b)=>a.at-b.at)
}

export function auditMatch(s:Series,p:Plan=protocol()){
  const {match,market}=s
  if(!match.actualStart||!match.end||match.end<=match.actualStart||market.id!=='h2h|incl_ot'||
    !market.comparable||[...market.outcomes].sort().join()!=='A,H')throw Error('Piață incompatibilă '+match.id)
  const counts=counters()
  const rows=rowsFor(s,p,counts)
  const decision={id:match.id,status:'absent' as Status,signal:null as number|null,book:'',side:'',refs:'',
    move:null as number|null,shown:null as number|null,buy:null as number|null,first:0,
    entryOdds:null as number|null,hold:null as number|null,result:'',counts}
  const states:State[]=p.books.map(book=>({book}))
  const prior=new Map<number,Board[]>()
  let cursor=0
  for(let t=match.actualStart;t<match.end;t+=1000*p.grid){
    counts.gridTicks++
    while(cursor<rows.length&&rows[cursor].at<=t){
      const q=rows[cursor++]
      states.find(b=>b.book===q.book)![q.outcome as Side]=q
    }
    const now=states.map(b=>board(b,t,p.freshLive*1000,counts)).filter((b):b is Board=>!!b)
    const earlier=prior.get(t-60000)
    prior.delete(t-60000)
    prior.set(t,now)
    if(!earlier||earlier.length<2||now.length<2)continue
    const refs=now.filter(b=>earlier.some(old=>old.book===b.book))
    if(refs.length<2)continue
    counts.commonTicks++
    let before=0,after=0
    for(const b of refs){
      before+=earlier.find(old=>old.book===b.book)!.p
      after+=b.p
    }
    const homeMove=(after-before)/refs.length
    if(Math.abs(homeMove)<.05-1e-10)continue
    const side:Side=homeMove<0?'H':'A'
    // The highest current price can also come from a third book without
    // a valid previous price. The fixed plan uses alphabetical tie-breaking.
    const pick=now.reduce((best,b)=>b[side].odds>best[side].odds?b:best)
    if(!refs.includes(pick))counts.signalBookOutsideRefs++
    const age=t-checked(pick[side])
    if(age<=5000)counts.signalAge0to5s++
    else if(age<=10000)counts.signalAge5to10s++
    else counts.signalAge10to15s++
    Object.assign(decision,{status:'timeout',signal:t,side,book:pick.book,refs:refs.map(b=>b.book).join('+'),
      move:-Math.abs(homeMove),shown:pick[side].odds})
    const min=t+p.delay*1000,max=min+p.windowLive*1000
    for(let i=cursor;i<rows.length&&rows[i].at<=max;i++){
      const q=rows[i]
      if(q.book!==pick.book||q.outcome!==side)continue
      if(!eligible(q)){
        if(q.at<min)counts.withdrawnBeforeDelay++
        else counts.withdrawnDuringWindow++
        decision.status='withdrawn'
        return decision
      }
      if(checked(q)<min)continue
      const first=p.nominal/q.odds
      if(first>=p.nominal||(q.limit!=null&&first>q.limit)){
        decision.status='insufficient'
        return decision
      }
      if(q.limit==null)counts.unknownLimits++
      const delay=q.at-t
      if(delay<5000||delay>15000||age>15000||age<0)counts.invalidTiming++
      if(delay<=10000)counts.entryDelay5to10s++
      else counts.entryDelay10to15s++
      const result=market.results?.[side]??'UNDECIDED'
      const inverse=market.results?.[side==='H'?'A':'H']
      const graded=(result==='WIN'&&inverse==='LOSE')||(result==='LOSE'&&inverse==='WIN')
      if(!graded)counts.ungradedEntries++
      const hold=graded?(result==='WIN'?p.nominal:0)-first*(1+p.cost):null
      Object.assign(decision,{status:'entered',first,buy:q.at,entryOdds:q.odds,result,hold})
      return decision
    }
    return decision
  }
  return decision
}

function read(base:string,id:string){
  const meta=readFileSync(join(base,id,'complete.json'))
  const info=JSON.parse(meta.toString())
  if(info.match?.id!=='papi:'+id||!Array.isArray(info.parts)||info.parts.length!==1||
      info.parts[0]!=='fr-0.gz')throw Error('Structură incompatibilă '+id)
  const data=readFileSync(join(base,id,'fr-0.gz'))
  const quotes:Quote[]=JSON.parse(gunzipSync(data).toString())
  if(!Array.isArray(quotes)||quotes.length!==info.observations)throw Error('Istoric incomplet '+id)
  const series:Series={match:info.match,market:info.market,quotes}
  return {series,signature:sha(meta)+sha(data)}
}

export async function auditReversion(dirs:string|string[]=join(root,'date','reversie')){
  const plan=protocol(),totals=counters()
  const statuses:Record<Status,number>={absent:0,withdrawn:0,timeout:0,insufficient:0,entered:0}
  const cases=new Map<string,{base:string,signature:string,calculated:ReturnType<typeof auditMatch>}>()
  let pending=0
  for(const base of typeof dirs==='string'?[dirs]:dirs){
    for(const id of readdirSync(base).filter(x=>/^id\d+$/.test(x)).sort()){
      if(!existsSync(join(base,id,'complete.json'))){pending++;continue}
      if(cases.has(id))throw Error('Meci prezent în mai multe loturi '+id)
      const {series,signature}=read(base,id)
      const calculated=auditMatch(series,plan)
      cases.set(id,{base,signature,calculated})
      statuses[calculated.status]++
      for(const k of Object.keys(totals) as (keyof Counts)[])totals[k]+=calculated.counts[k]
    }
  }
  // Final pass only. Do not mix a snapshot taken during collection with
  // changes to existing dossiers between the two independent calculations.
  const {simulate}=await import('./fr-trials.ts')
  const differences:{id:string,fields:string[]}[]=[]
  const fields=['id','signal','side','book','refs','move','shown','buy','entryOdds','first','result','hold'] as const
  for(const [id,{base,signature,calculated}] of cases){
    const current=read(base,id)
    if(current.signature!==signature)throw Error('Date modificate între verificări '+id)
    const trials=simulate(current.series,plan).filter(t=>t.phase==='live'&&t.rule==='R'&&t.scenario==='baza')
    if(trials.length!==1){differences.push({id,fields:['scenario']});continue}
    const t=trials[0],diff:string[]=[]
    for(const key of fields){
      const x=calculated[key],y=t[key]
      if(typeof x==='number'&&typeof y==='number'&&Math.abs(x-y)<=1e-9)continue
      if(x!==y)diff.push(key)
    }
    const status:Status=t.signal==null?'absent':t.buy!=null?'entered':
      t.reason==='Intrare · cotă retrasă'?'withdrawn':t.reason==='Intrare · reverificare lipsă'?'timeout':'insufficient'
    if(calculated.status!==status)diff.push('status')
    if(diff.length)differences.push({id,fields:diff})
  }
  const comparable=[...cases.values()].filter(x=>x.calculated.counts.commonTicks>0).map(x=>x.calculated.id)
  return {completed:cases.size,pending,comparable,signals:cases.size-statuses.absent,statuses,counts:totals,
    differences,ok:cases.size>0&&!differences.length&&!totals.invalidTiming}
}
if(import.meta.main){
  const result=await auditReversion(process.argv.length>2?process.argv.slice(2):undefined)
  console.log(JSON.stringify(result,null,2))
  if(!result.ok)process.exitCode=1
}
