import {readFileSync,readdirSync,mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
import {grid} from './maker.ts'
import {fee} from './niche500-study.ts'
import {csv} from './study.ts'
const src='date/contracte-nu',dir='rapoarte/nu-invers'
export const delays=[500,1000,2000,5000,10000],gaps=[10,15,20]
export const modes=['base','depth','recent','wait5','wait120','quarter','offset2','touch','carry','optimistic','adverse','wider','noCosts','latePost','book','stale30','freshSignal','book120','both30','both120','raw5','depth120','quarter120','stress120','cross120'] as const
export type Mode=typeof modes[number]
export type Event={slug:string,t:number,rx:number,bid:number|null,ask:number|null,kind:string,price:number|null,size:number|null,side:string|null,source:string,row:number,hash:string|null,bids:{price:number,size:number}[]|null,asks:{price:number,size:number}[]|null}
export type Signal={idx:number,market_slug:string,home:string,away:string,side:string,stage:string,pp:number,signal:number,delay:number,placed:number,end:number,valid:boolean,original:boolean,noWins:boolean,modes:string}
type Rule=typeof grid[number]
const N=10,eps=1e-8
const round=(x:number)=>Math.round(x*1e8)/1e8
const json=(p:string)=>JSON.parse(readFileSync(p,'utf8'))
function load(){
  const needed:string[]=json(src+'/ore-bbo.json')
  const listing=readdirSync(src+'/bbo')
  const missing=needed.filter(h=>{
    const parts=src+'/bbo/'+h+'.parts'
    return !(existsSync(parts)?json(parts).every((p:string)=>listing.includes(h+p+'.parquet')||listing.includes(h+p+'.empty')):listing.includes(h+'.parquet'))
  })
  console.log('Ore BBO neacoperite',missing)
  assert.equal(missing.length,0)
  const sql=`SET threads=3; SET memory_limit='1800MB';
  CREATE TEMP TABLE ids AS SELECT * FROM read_csv('${src}/tokens.csv', all_varchar=true);
  CREATE TEMP TABLE e AS SELECT e.* FROM read_parquet(['${src}/observatii/*.parquet','${src}/signals/*.parquet','${src}/record/*.parquet','${src}/bbo/*.parquet'],union_by_name=true) e
  WHERE event_type in ('book','best_bid_ask','last_trade_price') AND market_slug IN (SELECT DISTINCT market_slug FROM '${src}/delays.json');
  SELECT IF(count(*)=count(distinct (source,row_ordinal)),true,error('duplicate')) FROM e;
  SELECT IF(countif(i.outcome is distinct from 'No' OR lower(i.condition_id) is distinct from '0x'||lower(e.market_hex) OR i.side<>e.market_side OR e.mirror_dropped is distinct from false OR i.idx::int<>e.idx OR e.at_ms>=i.end_ms::bigint OR e.at_ms<i.kick::bigint OR e.received_ms IS NULL OR e.received_ms<e.at_ms)=0,true,error('unverified token or time')) FROM e LEFT JOIN ids i USING(asset_id,market_slug);
  COPY (SELECT market_slug slug,at_ms t,received_ms rx,event_type kind,IF(event_type='book',bids[-1].price,best_bid) bid,IF(event_type='book',asks[-1].price,best_ask) ask,bids,asks,price,size,side,source,row_ordinal AS row,transaction_hash AS hash FROM e ORDER BY market_slug,at_ms,row_ordinal) TO '${src}/replay-no.json' (format json,array true);`
  execFileSync(process.env.DUCKDB || 'duckdb',['-batch','-bail','-csv'],{input:sql})
  const paths=new Map<string,Event[]>()
  for(const e of json(src+'/replay-no.json') as Event[]){
    if(!paths.has(e.slug))paths.set(e.slug,[])
    paths.get(e.slug)!.push(e)
  }
  return paths
}
const quote=(e:Event)=>e.kind==='book'||e.kind==='best_bid_ask'
const valid=(e:Event)=>e.bid!=null&&e.ask!=null&&e.bid>0&&e.bid<e.ask&&e.ask<1
const pre=(e:Event,p:number)=>e.rx<=p&&e.t<=p
const lastQuote=(events:Event[],p:number)=>events.findLast(e=>pre(e,p)&&quote(e))
const volume=(mode:Mode)=>mode==='quarter'||mode==='quarter120'?40:10
const inBand=(p:number)=>p>=.4-eps&&p<=.8+eps
export function prepare(s:Signal,path:Event[],mode:Mode){
  const q=lastQuote(path,s.placed),a=path.findLast(e=>pre(e,s.placed)&&e.kind==='book')
  const age=q?s.placed-q.t:null,depthAge=a?s.placed-a.t:null
  const p=q?.bid!=null?round(q.bid-(mode==='offset2'?.02:.01)):null
  const ttl=mode==='wait5'?5000:mode.endsWith('120')?120000:30000
  const expiry=Math.min(s.placed+ttl,s.end-1)
  const conflict=q&&path.some(e=>e.t>q.t&&pre(e,s.placed)&&e.kind==='last_trade_price'&&e.price!=null&&(e.price<q.bid!-eps||e.price>q.ask!+eps))
  const depthOk=!!a&&a===q&&depthAge!<=500&&valid(a)&&a.bids!.at(-1)!.size>=N
  const reason=!q?'noQuote':!valid(q)?'invalid':age!>(mode==='stale30'?30000:mode==='recent'?500:5000)?'stale':
    mode==='freshSignal'&&q.t<s.signal?'beforeSignal':conflict&&mode!=='raw5'?'conflict':(mode==='depth'||mode==='depth120')&&!depthOk?'depth':p==null||p<=0||p>=q.ask!?'price':'posted'
  const head={idx:s.idx,slug:s.market_slug,side:s.side,stage:s.stage,pp:s.pp,delay:s.delay,mode,signal:s.signal,placed:s.placed,expiry,quoteTime:q?.t??null,quoteReceived:q?.rx??null,age,bid:q?.bid??null,ask:q?.ask??null,depthAge,depthOk,conflict:!!conflict,postStatus:reason,limit:p,band:p!=null&&inBand(p)}
  if(reason!=='posted'||p==null)return {head}
  const through=mode==='touch'||mode==='optimistic'?0:.01
  const fill=path.find(e=>{
    if(e.t<=s.placed||e.t>expiry||e.rx>=s.end)return false
    const px=p-through+eps
    if(e.kind==='book'&&['book','book120','both30','both120'].includes(mode))return !!e.asks?.length&&e.asks.filter(x=>x.price<=px).reduce((a,b)=>a+b.size,0)+eps>=N
    if(mode==='book'||mode==='book120')return false
    return e.kind==='last_trade_price'&&e.side==='SELL'&&e.price!<=px&&e.size!+eps>=volume(mode)
  })
  return {head,fill}
}
// Sweeping only observed NO bids. Levels are consumed from the best price down.
export function liquidate(e:Event,mode:Mode){
  if(e.kind!=='book'||!e.bids?.length)return
  let left=N,gross=0,fees=0
  for(const l of [...e.bids].sort((a,b)=>b.price-a.price)){
    if(l.price<=0||l.price>=1||l.size<=0)continue
    const take=Math.min(left,l.size*(volume(mode)===40?.25:1))
    gross+=take*l.price
    fees+=mode==='noCosts'?0:fee('polymarket',take,l.price)
    left-=take
    if(left<eps)break
  }
  if(left>eps)return
  const slip=Math.min(Math.max(0,gross-fees),N*(mode==='noCosts'?0:mode==='wider'?.03:.01))
  return {gross:round(gross),fees:round(fees),slip:round(slip),value:round(Math.max(0,gross-fees-slip))}
}
export function exit(s:Signal,path:Event[],fill:Event,p:number,rule:Rule,mode:Mode){
  const entryCost=round(N*p)
  const target=Math.ceil((p*(1+rule.tp/100)-eps)*100)/100
  const postAt=fill.rx+(mode==='latePost'?500:0)
  const deadline=rule.sec?fill.t+rule.sec*1000:Infinity
  const buffer=mode==='optimistic'?0:.01
  const cash=liquidate
  // Stops need a fresh depth message and cannot execute on the trigger itself.
  const stops=rule.sl?path.filter(e=>e.kind==='book'&&e.t>fill.t&&e.rx>fill.rx&&e.rx<deadline&&e.rx<s.end).sort((a,b)=>a.rx-b.rx):[]
  const stop=stops.find(e=>{
    const v=cash(e,mode)
    return v&&v.value<=entryCost*(1-rule.sl/100)+eps
  })?.rx??Infinity
  // Additional sensitivity: an observed sell past the stop can cancel the resting target.
  const sellStop=mode==='cross120'&&rule.sl?path.find(e=>e.t>fill.t&&e.rx>fill.rx&&e.rx<deadline&&e.rx<s.end&&e.kind==='last_trade_price'&&e.side==='SELL'&&e.size!>=N&&e.price!<=p*(1-rule.sl/100)+eps)?.rx??Infinity:Infinity
  const trigger=Math.min(deadline,stop,sellStop)
  const take=path.find(e=>{
    if(e.t<=postAt||e.t>=trigger||e.t>=s.end||target>=1)return false
    if(e.kind==='book'&&['book','book120','both30','both120'].includes(mode))return !!e.bids?.length&&e.bids.filter(x=>x.price>=target+buffer-eps).reduce((a,b)=>a+b.size,0)+eps>=N
    if(mode==='book'||mode==='book120')return false
    return e.kind==='last_trade_price'&&e.side==='BUY'&&e.price!+eps>=target+buffer&&e.size!+eps>=volume(mode)
  })
  const adverse=mode==='adverse'||mode==='stress120'?.1:0
  function result(reason:string,at:number,gross:number,fees:number,slip:number,e?:Event){
    const penalty=mode==='stress120'&&reason==='tp'?2*adverse:adverse
    const net=round(gross-fees-slip-entryCost-penalty)
    const timed=reason!=='tp'&&trigger<s.end
    const excess=timed?at-trigger-500:null
    return {entryCost,target,reason,exitTime:at,heldMs:at-fill.t,trigger:timed?trigger:null,lagAfter500:excess,
      missed:timed&&(reason==='settle'||excess!>1000),gross,fees,slip,adverse:penalty,net,exitRow:e?.row??null,exitSource:e?.source??null,exitHash:e?.hash??null,exitEvidence:e?.price??e?.bid??null,exitSize:e?.size??(reason==='tp'?e?.bids?.filter(l=>l.price>=target+buffer-eps).reduce((n,l)=>n+l.size,0):e?.bids?.at(-1)?.size)??null}
  }
  if(take)return result('tp',take.t,round(N*target),0,0,take)
  if(trigger<s.end){
    for(const e of path){
      if(e.kind!=='book'||e.t<trigger+500||e.t>=s.end)continue
      const v=cash(e,mode)
      if(v)return result(trigger<deadline?'stop':'time',e.t,v.gross,v.fees,v.slip,e)
    }
  }
  return result('settle',s.end,s.noWins?N:0,0,0)
}
const variant=(v:Mode)=>v==='quarter120'?'quarter':(['carry','quarter','offset2'].includes(v)?v:'base')
type Head=ReturnType<typeof prepare>['head']
type Order=Head&{cohort:string,fill:number|null,fillPrice:number|null,fillSize:number|null,fillRow:number|null,fillSource:string|null,fillHash:string|null}
type Trade=Order&Rule&ReturnType<typeof exit>
const sum=(a:Trade[],field:'net'|'entryCost'|'fees'|'slip')=>round(a.reduce((n,x)=>n+x[field],0))
const key=(x:{cohort:string,mode:string,delay:number,pp:number})=>[x.cohort,x.mode,x.delay,x.pp].join('/')
const code=(r:Rule)=>[r.tp,r.sl,r.sec].join('/')
export function run(){
 const paths=load(),signals:Signal[]=json(src+'/delays.json')
 const orders:Order[]=[],positions:Trade[]=[]
 const cohorts=['recheck','fixed']
 for(const cohort of cohorts)for(const mode of modes)for(const s of signals){
   if(cohort==='fixed'?(mode!=='base'&&mode!=='wait120'&&mode!=='recent')||!s.original:!s.modes.split('|').includes(variant(mode)))continue
   const path=paths.get(s.market_slug)??[]
   const {head,fill}=prepare(s,path,mode)
   const o={...head,cohort,fill:fill?.t??null,fillPrice:fill?.price??fill?.ask??null,fillSize:fill?.size??fill?.asks?.filter(l=>l.price<=head.limit!-.01+eps).reduce((n,l)=>n+l.size,0)??null,fillRow:fill?.row??null,fillSource:fill?.source??null,fillHash:fill?.hash??null}
   orders.push(o)
   if(!fill)continue
   assert(o.limit&&fill.t>s.placed&&fill.t<=o.expiry&&fill.t<s.end)
   for(const rule of grid){
     const result=exit(s,path,fill,o.limit,rule,mode)
     assert(result.exitTime>fill.t&&result.exitTime<=s.end)
     positions.push({...o,...rule,...result})
   }
 }
 const grouped=Map.groupBy(orders,key),closed=Map.groupBy(positions,t=>key(t)+'/'+code(t))
 const rows=[]
 for(const cohort of cohorts)for(const mode of modes){
   if(cohort==='fixed'&&mode!=='base'&&mode!=='wait120'&&mode!=='recent')continue
   for(const delay of delays)for(const pp of gaps)for(const scope of ['original','band']){
     const group={cohort,mode,delay,pp,scope}
     const all=grouped.get(key(group))??[],filter=(o:Order)=>o.postStatus==='posted'&&(scope==='original'||o.band)
     const posted=all.filter(filter)
     for(const rule of grid){
       const trades=(closed.get(key(group)+'/'+code(rule))??[]).filter(filter)
       assert.equal(trades.length,posted.filter(x=>!!x.fill).length)
       const net=sum(trades,'net'),cost=sum(trades,'entryCost')
       const qualified=trades.length>0&&trades.every(t=>!t.missed)
       const train=trades.filter(x=>x.stage==='train'),check=trades.filter(x=>x.stage==='check')
       assert.equal(new Set(trades.map(t=>t.idx)).size,trades.length)
       rows.push({...group,...rule,signals:all.length,posted:posted.length,n:trades.length,cost,netTimely:qualified?net:null,net:cost?net:null,roi:cost?round(net/cost):null,
         fees:sum(trades,'fees'),slip:sum(trades,'slip'),wins:trades.filter(x=>x.net>eps).length,tpHits:trades.filter(x=>x.reason==='tp').length,
         stops:trades.filter(x=>x.reason==='stop').length,timeouts:trades.filter(x=>x.reason==='time').length,settled:trades.filter(x=>x.reason==='settle').length,
         missed:trades.filter(x=>x.missed).length,nTrain:train.length,netTrain:train.length?sum(train,'net'):null,nCheck:check.length,netCheck:check.length?sum(check,'net'):null,
         withoutBest:trades.length?round(net-Math.max(...trades.map(x=>x.net))):null})
     }
   }
 }
 mkdirSync(dir,{recursive:true})
 csv(dir+'/ordine.csv',orders);csv(dir+'/pozitii.csv',positions);csv(dir+'/grila.csv',rows)
 const base=rows.filter(r=>r.mode==='base'&&r.cohort==='recheck'&&r.scope==='original')
 assert.equal(base.length,1500)
 csv(dir+'/principal.csv',base)
 writeFileSync(src+'/rezultate-replay.json',JSON.stringify({orders,positions,rows}))
 console.log('orders',orders.length,'grid',rows.length,'exits',positions.length)
 console.table(orders.filter(o=>o.cohort==='recheck'&&o.mode==='base'&&o.fill).map(o=>[o.idx,o.pp,o.delay,o.limit,o.age,o.fillPrice,o.fillSize]))
 for(const v of modes){
   const f=rows.filter(r=>r.cohort==='recheck'&&r.mode===v&&r.scope==='original')
   console.log(v,'traded,positive,positive in both,on time positive,band orders with fill',f.filter(r=>r.n).length,f.filter(r=>r.net!>0).length,f.filter(r=>r.netTrain!>0&&r.netCheck!>0).length,f.filter(r=>!r.missed&&r.net!>0).length,orders.filter(o=>o.cohort==='recheck'&&o.mode===v&&o.band&&o.fill).length)
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))run()
