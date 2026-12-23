import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
import {grid} from './maker.ts'
import {delays,gaps,type Event,type Signal} from './nu-replay.ts'
import {fee} from './niche500-study.ts'
import {csv} from './study.ts'
const src='date/contracte-nu/',out='rapoarte/nu-taker/'
const read=(file:string)=>JSON.parse(readFileSync(file,'utf8'))
const eps=1e-8,N=10
type Rule=typeof grid[number]
type Pick=Signal&{filter:string}
type Check={idx:number,pp:number,delay:number,rx:number,row:number,source:string,valid:boolean}
export const scenarios=['base','fresh','broad','quiet30','fraction','feesOnly','stress','next250','next1000','next3000','immediate','asof','fastSL','wait5','wait30','wait120','wait30fast','wait30stress','broadFast','fixed','fixedBroad','signalOnly','lag250','lag1000','lag3000'] as const
export type Mode=typeof scenarios[number]
const fraction=(m:Mode)=>m==='fraction'?.25:1
const slip=(m:Mode)=>m==='feesOnly'?0:m==='stress'||m==='wait30stress'?.03:.01
const broad=(m:Mode)=>['broad','fixedBroad','broadFast'].includes(m)
const waitFor=(m:Mode)=>m==='wait5'?5000:m.startsWith('wait30')?30000:m==='wait120'?120000:0
const lag=(m:Mode)=>m.startsWith('lag')?Number(m.slice(3)):0
const r8=(p:number)=>Math.round(p*1e8)/1e8
const book=(e:Event)=>e.kind==='book'
const inBand=(p:number)=>p>=.4-eps&&p<=.8+eps
const key=(x:{idx:number,pp:number,delay:number})=>x.idx+'/'+x.pp+'/'+x.delay
// FOK for a target of ten shares. The two sides use their own observed levels.
export function sweep(e:Event,side:'buy'|'sell',m:Mode,consumed=0){
  if(!book(e)||e.ask!=null&&e.bid!=null&&e.bid>=e.ask)return
  const buy=side==='buy',levels=buy?e.asks:e.bids
  if(!levels?.length)return
  const sorted=[...levels].sort((a,b)=>buy?a.price-b.price:b.price-a.price)
  let left=N,gross=0,fees=0,worst=0,used=0,available=0
  for(const l of sorted){
    if(!(l.size>0&&l.price>0&&l.price<1))continue
    const depleted=Math.min(consumed,l.size)
    consumed-=depleted
    const capacity=(l.size-depleted)*fraction(m)
    available+=capacity
    const n=Math.min(left,capacity)
    if(n<=eps)continue
    left-=n;worst=l.price;gross+=l.price*n;fees+=fee('polymarket',n,l.price);used++
    if(left<eps)break
  }
  if(left>eps)return
  const commission=Math.round(fees*1e5)/1e5
  const buffer=buy?N*slip(m):Math.min(N*slip(m),Math.max(0,gross-commission))
  const value=buy?gross+commission+buffer:gross-commission-buffer
  return {avg:r8(gross/N),gross:r8(gross),fees:commission,slip:r8(buffer),value:r8(value),worst,used,available:r8(available)}
}
type Leg=NonNullable<ReturnType<typeof sweep>>
// Only already received messages can inform decisions. Broad is an optimistic
// control accounting for visible top-level trades since the book.
export function available(path:Event[],at:number,side:'buy'|'sell',m:Mode,ageMax:number){
  const b=path.findLast(x=>x.t<=at&&x.rx<=at&&book(x))
  if(!b)return {status:'missing'}
  if(at-b.t>ageMax)return {status:'stale',b}
  let consumed=0
  for(const e of path){
    if(e.t<b.t||e.t===b.t&&e.row<=b.row||e.t>at||e.rx>at)continue
    if(!broad(m))return {status:'changed',b}
    if(e.kind==='best_bid_ask'&&(e.bid!==b.bid||e.ask!==b.ask))return {status:'bbo',b}
    if(e.kind==='last_trade_price'){
      if(e.price!<b.bid!-eps||e.price!>b.ask!+eps)return {status:'conflict',b}
      if(side==='buy'&&e.side==='BUY'&&e.price===b.ask||side==='sell'&&e.side==='SELL'&&e.price===b.bid)consumed+=e.size!
    }
  }
  const leg=sweep(b,side,m,consumed)
  return {status:leg?'ok':'thin',b,leg}
}
type Purchase={b:Event,leg:Leg,at:number}
export function enter(s:Pick,path:Event[],m:Mode,checks:Check[]=[]):{status:string,trade?:Purchase,observed?:Event}{
  const allowed=waitFor(m)
  if(allowed){
    for(const c of checks){
      if(!c.valid||c.rx<=s.placed||c.rx>s.placed+allowed||c.rx>=s.end)continue
      const choice=available(path,c.rx,'buy',m,500)
      if(choice.b?.source!==c.source||choice.b.row!==c.row||!choice.leg)continue
      return {status:'filled',trade:{b:choice.b,leg:choice.leg,at:c.rx},observed:choice.b}
    }
    return {status:'unconfirmed'}
  }
  if(s.placed>=s.end)return {status:'finished'}
  const age=m==='fresh'?500:m==='quiet30'?30000:5000
  const initial=available(path,s.placed,'buy',m,age)
  if(!initial.b||!initial.leg)return {status:initial.status,observed:initial.b}
  const when=s.placed+lag(m)
  if(when>=s.end)return {status:'finished'}
  const a=lag(m)?available(path,when,'buy',m,age):initial
  if(!a.b||!a.leg||a.leg.worst>initial.leg.worst+eps)return {status:'changedBeforeMatch',observed:a.b}
  return {status:'filled',trade:{b:a.b,leg:a.leg,at:when},observed:a.b}
}
export function close(s:Pick,path:Event[],x:Purchase,m:Mode,rule:Rule){
  const cost=x.leg.value,until=rule.sec?x.at+rule.sec*1000:Infinity
  const latency=['immediate','broadFast','wait30fast'].includes(m)?0:m.startsWith('next')?Number(m.slice(4)):500+lag(m)
  const ticks=path.filter(e=>book(e)&&e.t>x.at&&e.rx<s.end).sort((a,b)=>a.rx-b.rx||a.row-b.row)
  let trigger=until,why='time',signal:Event|undefined
  const valueAtEntry=m==='fastSL'&&rule.sl?sweep(x.b,'sell',m):undefined
  if(valueAtEntry&&valueAtEntry.value<=cost*(1-rule.sl/100)+eps){trigger=x.at;why='sl';signal=x.b}
  for(const b of ticks){
    if(b.rx>=trigger)break
    const v=sweep(b,'sell',m)
    if(!v)continue
    if(v.value>=cost*(1+rule.tp/100)-eps){trigger=b.rx;why='tp';signal=b;break}
    if(rule.sl&&v.value<=cost*(1-rule.sl/100)+eps){trigger=b.rx;why='sl';signal=b;break}
  }
  const requested=trigger<s.end
  const due=trigger+latency
  function result(exitTime:number,leg?:Leg,observation?:Event){
    const net=r8((leg?leg.value:s.noWins?N:0)-cost)
    const late=requested&&(!leg||exitTime>due+1000)
    const label=leg?why:'settle'
    return {tp:rule.tp,sl:rule.sl,sec:rule.sec,trigger:requested?why:'none',triggerTime:requested?trigger:null,
      triggerBid:signal?.bid??null,due:requested?due:null,reason:label,exitTime,heldMs:exitTime-x.at,delayAfterDue:requested?exitTime-due:null,
      exitAvg:leg?.avg??null,exitLevels:leg?.used??null,exitGross:leg?.gross??(s.noWins?N:0),exitFee:leg?.fees??0,exitSlip:leg?.slip??0,
      exitSource:observation?.source??null,exitRow:observation?.row??null,exitBookTime:observation?.t??null,late,net,timelyNet:late?null:net}
  }
  if(requested&&due<s.end){
    if(latency===0&&signal){
      const leg=sweep(signal,'sell',m)
      if(leg)return result(due,leg,signal)
    }
    if(m==='asof'){
      const q=available(path,due,'sell',m,1000)
      if(q.leg&&q.b&&q.b.t>x.at)return result(due,q.leg,q.b)
    }
    // A later snapshot is diagnostic only when more than one second late.
    for(const b of path){
      if(!book(b)||b.t<due||b.t>=s.end)continue
      const v=sweep(b,'sell',m)
      if(v)return result(b.t,v,b)
    }
  }
  return result(s.end)
}
type Order=ReturnType<typeof log>
function log(s:Pick,m:Mode,y:ReturnType<typeof enter>){
  const x=y.trade
  return {mode:m,idx:s.idx,slug:s.market_slug,side:s.side,stage:s.stage,pp:s.pp,delay:s.delay,signal:s.signal,placed:s.placed,entryTime:x?.at??null,
    status:y.status,source:y.observed?.source??null,row:y.observed?.row??null,bookTime:y.observed?.t??null,received:y.observed?.rx??null,
    age:x?x.at-x.b.t:null,ask:y.observed?.ask??null,bid:y.observed?.bid??null,askQty:y.observed?.asks?.at(-1)?.size??null,
    entryAvg:x?.leg.avg??null,worst:x?.leg.worst??null,entryLevels:x?.leg.used??null,entryGross:x?.leg.gross??null,entryFee:x?.leg.fees??null,entrySlip:x?.leg.slip??null,cost:x?.leg.value??null,band:!!x&&inBand(x.leg.avg)}
}
type Position=Order&ReturnType<typeof close>
const group=(x:{mode:string,delay:number,pp:number})=>[x.mode,x.delay,x.pp].join('/')
const code=(x:Rule)=>[x.tp,x.sl,x.sec].join('/')
const total=(a:Position[])=>a.length?r8(a.reduce((n,x)=>n+x.net,0)):null
function stats(a:Position[]){
 const cost=r8(a.reduce((n,x)=>n+x.cost!,0)),net=total(a)
 const misses=a.filter(x=>x.late).length
 const fees=r8(a.reduce((n,x)=>n+x.entryFee!+x.exitFee,0)),buffer=r8(a.reduce((n,x)=>n+x.entrySlip!+x.exitSlip,0))
 const train=a.filter(x=>x.stage==='train'),check=a.filter(x=>x.stage==='check')
 const sold=a.filter(x=>x.reason!=='settle').length
 assert.equal(new Set(a.map(x=>x.idx)).size,a.length)
 return {n:a.length,cost,fees,buffer,misses,sold,settled:a.length-sold,net,roi:cost?r8(net!/cost):null,
   netTimely:misses?null:net,netTraded:misses||sold!==a.length?null:net,
   withoutBest:net===null?null:r8(net-Math.max(...a.map(x=>x.net))),
   nTrain:train.length,nCheck:check.length,netTrain:total(train),netCheck:total(check)}
}
function include(s:Pick,m:Mode){
  if(m==='fixed'||m==='fixedBroad')return s.original
  if(m==='signalOnly')return s.filter==='ok'
  if(m==='fraction')return s.modes.split('|').includes('quarter')
  return s.valid
}
export function run(){
 const signals:Pick[]=read(src+'delays.json'),events:Event[]=read(src+'replay-no.json'),checks:Check[]=read(src+'taker-wait.json')
 const raw=read(src+'matches.json'),books=Map.groupBy(events,x=>x.slug),bank=Map.groupBy(checks,key)
 assert.equal(new Set(raw.map((x:any)=>x.idx)).size,500)
 assert.equal(signals.length,1580)
 assert.deepEqual(delays.map(d=>signals.filter(x=>x.valid&&x.delay===d).length),[73,85,90,63,37])
 for(const path of books.values())assert(path.every((e,i)=>e.rx>=e.t&&(!i||e.t>=path[i-1].t)))
 const orders:Order[]=[],positions:Position[]=[]
 for(const m of scenarios)for(const s of signals){
   if(!include(s,m))continue
   const path=books.get(s.market_slug)??[]
   const y=enter(s,path,m,bank.get(key(s))??[]),o=log(s,m,y)
   orders.push(o)
   if(!y.trade)continue
   const x=y.trade
   assert(x.b.rx<=x.at&&x.at>=s.placed&&x.at<s.end&&x.leg.available+eps>=N)
   for(const rule of grid){
     const result=close(s,path,x,m,rule)
     assert(result.exitTime>x.at&&result.exitTime<=s.end&&result.net>=-x.leg.value-eps)
     positions.push({...o,...result})
   }
 }
 const byOrder=Map.groupBy(orders,group),byRule=Map.groupBy(positions,t=>group(t)+'/'+code(t))
 const rows=[]
 for(const mode of scenarios)for(const delay of delays)for(const pp of gaps)for(const scope of ['original','band'])for(const rule of grid){
   const key=group({mode,delay,pp}),signals=byOrder.get(key)??[]
   const select=(x:Order)=>x.status==='filled'&&(scope==='original'||x.band)
   const a=(byRule.get(key+'/'+code(rule))??[]).filter(select)
   assert.equal(a.length,signals.filter(select).length)
   rows.push({mode,scope,delay,pp,...rule,signals:signals.length,...stats(a)})
 }
 const main=rows.filter(x=>x.mode==='base'&&x.scope==='original')
 assert.equal(main.length,1500)
 mkdirSync(out,{recursive:true})
 csv(out+'ordine.csv',orders);csv(out+'pozitii.csv',positions);csv(out+'grila.csv',rows);csv(out+'principal.csv',main);csv(out+'interval-nu.csv',rows.filter(t=>t.mode==='base'&&t.scope==='band'))
 const coverage=scenarios.flatMap(mode=>delays.map(delay=>{
   const a=orders.filter(x=>x.mode===mode&&x.delay===delay)
   const f=a.filter(x=>x.status==='filled'),b=f.filter(x=>x.band)
   return {mode,delay,signals:a.length,entries:f.length,games:new Set(f.map(x=>x.idx)).size,inBand:b.length,gamesInBand:new Set(b.map(x=>x.idx)).size}
 }))
 csv(out+'acoperire.csv',coverage)
 writeFileSync(src+'rezultate-taker.json',JSON.stringify({orders,positions,rows,coverage}))
 console.log('orders, positions, grid',orders.length,positions.length,rows.length)
 console.log('mode / entries / matches / band / with fills / positive incl. late / timely positive / traded positive / positive both splits / positive ex best')
 for(const mode of scenarios){
   const a=rows.filter(x=>x.mode===mode&&x.scope==='original'),e=orders.filter(x=>x.mode===mode&&x.status==='filled')
   console.log(mode,e.length,new Set(e.map(x=>x.idx)).size,e.filter(x=>x.band).length,a.filter(x=>x.n).length,a.filter(x=>x.net!>0).length,a.filter(x=>x.netTimely!>0).length,a.filter(x=>x.netTraded!>0).length,a.filter(x=>x.netTrain!>0&&x.netCheck!>0&&x.netTimely!>0).length,a.filter(x=>x.withoutBest!>0&&x.netTimely!>0).length)
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))run()
