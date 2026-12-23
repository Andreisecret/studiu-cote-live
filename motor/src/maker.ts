import {readFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
import {collect,gaps,type Signal} from './maker-semnale.ts'
import {read500,folder500} from './niche500.ts'
import {interval,fee} from './niche500-study.ts'
import type {Venue} from './outlier-types.ts'
import type {Quote} from './types.ts'
import type {Candidate} from './sampling.ts'
import {atomic,csv} from './study.ts'
const n=10,eps=1e-10
const sides=['H','D','A']
const levels=[5,10],stops=[0,5,10,15,20],durations=[0,5,10,20,30,60,120,300,600,900]
export const grid=levels.flatMap(tp=>stops.flatMap(sl=>durations.map(sec=>({tp,sl,sec}))))
export const variants=['base','touch','quarter','depth','wait5','wait120','offset2','feeK','carry','optimistic','adverse','wider','noCosts','latePost'] as const
type Mode=typeof variants[number]
type Rule=typeof grid[number]
const active=(q:Quote)=>q.active&&q.odds>1&&Number.isFinite(q.odds)&&(q.changed??q.at)<=q.at&&(q.checkedAt??q.at)<=q.at
export const cents=(p:number)=>Math.round(p*100)
const enough=(limit:number|null|undefined,price:number,fraction=1)=>Number.isFinite(limit)&&limit!*fraction+eps>=n*price
export function makerFee(v:Venue,p:number,charge:boolean){
  return charge&&v==='kalshi'?Math.ceil(.0175*n*p*(1-p)*100-1e-9)/100:0
}
export function askFor(cost:number,tp:number,v:Venue,charge:boolean){
  for(let k=1;k<100;k++){
    const p=k/100
    if(n*p-makerFee(v,p,charge)+eps>=cost*(1+tp/100))return k
  }
  throw Error('Țintă imposibilă')
}
export type Point={t:number;active:boolean;p:number;capacity:number;depth:number;sum:number}
export function timeline(quotes:Quote[],side:string){
  const book=new Map<string,Quote>(),ticks:Point[]=[]
  for(let i=0;i<quotes.length;){
    const t=quotes[i].at
    let changed=false
    do{
      const q=quotes[i++]
      const prev=book.get(q.outcome)
      if(!prev||prev.at<t||active(prev))book.set(q.outcome,q)
      if(q.outcome===side)changed=true
    }while(i<quotes.length&&quotes[i].at===t)
    if(!changed)continue
    const q=book.get(side)!,p=active(q)?1/q.odds:0
    const b=sides.map(k=>book.get(k)!)
    const complete=b.every(a=>a&&active(a)&&t-(a.checkedAt??a.at)<=5000)
    const sum=complete?b.reduce((a,x)=>a+1/x.odds,0):0
    const depth=complete&&sum>=.99&&sum<=1.05?Math.min(...b.map(x=>(x.limit??0)*x.odds)):0
    ticks.push({t,active:active(q),p,capacity:(q.limit??0)*q.odds,depth,sum})
  }
  return ticks
}
export function post(r:Signal,mode:Mode){
  if(r.reason!=='ok'||(!r.fresh&&mode!=='carry'))return
  const p=(cents(r.price!)-(mode==='offset2'?2:1))/100
  const fraction=mode==='quarter'?.25:1
  if(p<.40||p>.80||p>=r.price!||r.ref!-p+eps<r.pp/100||
    !enough(r.limit0,r.initial,fraction)||!enough(r.limit,r.price!,fraction))return
  const ttl=mode==='wait5'?5000:mode==='wait120'?120000:30000
  return {p,placed:r.placed,expiry:r.placed+ttl,venue:r.venue,mode,fraction}
}
type Order=NonNullable<ReturnType<typeof post>>
export function buy(o:Order,ticks:Point[]){
  const {p,mode,fraction}=o
  for(let i=0;i<ticks.length;i++){
    const q=ticks[i]
    if(q.t<=o.placed)continue
    if(q.t>o.expiry)break
    if(!q.active)return {status:'suspended',i:-1}
    const distance=mode==='touch'||mode==='optimistic'?0:1
    if(cents(q.p)>cents(p)-distance)continue
    if(mode!=='adverse'&&q.capacity*fraction+eps<n)continue
    if(mode==='depth'&&q.depth*fraction+eps<n)continue
    return {status:'filled',i}
  }
  return {status:'expired',i:-1}
}

// Rest the profit-taking order only after the buy, and credit its limit, never
// a more favorable jump. Missing bids make all executions hypothetical.
// Aggressive stop/timeout: wait for a usable print, charge taker fees + buffer.
export function sell(o:Order,ticks:Point[],i:number,rule:Rule,win:boolean,end:number){
  const {p,venue:v,mode,fraction}=o
  const charge=mode==='feeK',start=ticks[i].t
  const cost=n*p+makerFee(v,p,charge)
  const ask=askFor(cost,rule.tp,v,charge)
  const deadline=rule.sec?start+rule.sec*1000:Infinity
  const result=(reason:string,t:number,returned:number)=>({cost,ask:ask/100,net:returned-cost,reason,held:(t-start)/1000,late:t>deadline})
  const spread=mode==='wider'?.03:mode==='noCosts'?0:.01
  let trigger=Infinity
  for(let j=i+1;j<ticks.length;j++){
    const q=ticks[j]
    if(q.t>=end)break
    if(q.t<=start||!q.active||q.depth*fraction+eps<n)continue
    const exit=Math.max(0,q.p-spread)
    const value=mode==='noCosts'?n*exit:Math.max(0,n*(exit-.01)-fee(v,n,exit))
    if(trigger===Infinity&&q.t<deadline){
      // A back quote alone is not a bid. Primary requires a one-cent
      // overrun and a corroborating 1X2 book (1 minus the other two asks).
      if((mode!=='latePost'||q.t>start+500)&&cents(q.p)>=ask+(mode==='optimistic'?0:1)&&
        (mode==='optimistic'||cents(1-q.sum+q.p)>=ask)){
        return result('tp',q.t,n*ask/100-makerFee(v,ask/100,charge))
      }
      if(rule.sl&&value<=cost*(1-rule.sl/100)+eps)trigger=q.t
    }
    const startExit=Math.min(deadline,trigger)
    if(q.t>=startExit+500)return result(trigger<=deadline?'sl':'time',q.t,value)
  }
  return result('settle',end,win?n:0)
}

type Detail={id:string;index:number;venue:Venue;stage:string;side:string;pp:number;mode:Mode;
  post:number;fill:number;waitMs:number;price:number;win:boolean;marked:number;ref:number;age:number}&Rule&ReturnType<typeof sell>
type Ticket={id:string;venue:Venue;index:number;stage:string;side:string;pp:number;mode:Mode;price:number;status:string}
const byDate=(x:number)=>new Date(x).toISOString()
function stats(a:Detail[],ci=false){
  let cost=0,net=0
  const games=new Map<string,{net:number;turnover:number}>()
  for(const t of a){
    cost+=t.cost;net+=t.net
    const x=games.get(t.id)??{net:0,turnover:0}
    x.net+=t.net;x.turnover+=t.cost;games.set(t.id,x)
  }
  const groups=[...games.values()]
  const sorted=a.map(t=>t.held).sort((a,b)=>a-b)
  const medianSec=sorted.length?(sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2:null
  const band=ci?interval(groups):null
  const count=(r:string)=>a.filter(t=>t.reason===r).length
  return {entries:a.length,games:games.size,cost,net,roi:cost?net/cost:null,
    positive:a.filter(r=>r.net>0).length,tpExits:count('tp'),stopExits:count('sl'),timeExits:count('time'),settled:count('settle'),
    medianSec,late:a.filter(t=>t.late).length,late5:a.filter(t=>t.sec>0&&t.held>t.sec+5).length,low:band?.[0]??null,high:band?.[1]??null,
    withoutBest:groups.length?net-Math.max(...groups.map(x=>x.net)):null}
}
function compile(all:Detail[],orders:Ticket[],signals:Signal[]){
  const rows=[],funnels=[]
  const cut={main:(t:Ticket|Signal|Detail)=>t.index<=500,train:(t:Ticket|Signal|Detail)=>t.stage==='train',
    check:(t:Ticket|Signal|Detail)=>t.stage==='check',expanded:(t:Ticket|Signal|Detail)=>t.index<=530,
    polymarket:(t:Ticket|Signal|Detail)=>t.index<=500&&t.venue==='polymarket',kalshi:(t:Ticket|Signal|Detail)=>t.index<=500&&t.venue==='kalshi'}
  for(const mode of variants)for(const pp of gaps){
    const details=all.filter(r=>r.mode===mode&&r.pp===pp)
    for(const [sample,include] of Object.entries(cut)){
      const s=signals.filter(r=>include(r)&&r.pp===pp)
      const posted=orders.filter(t=>include(t)&&t.mode===mode&&t.pp===pp)
      const filled=posted.filter(t=>t.status==='filled').length
      funnels.push({sample,mode,pp,signals:s.length,eligible:s.filter(t=>t.reason==='ok').length,
        fresh:s.filter(t=>t.reason==='ok'&&t.fresh).length,posted:posted.length,
        suspended:posted.filter(t=>t.status==='suspended').length,expired:posted.filter(t=>t.status==='expired').length,filled})
      const trades=details.filter(include)
      for(const rule of grid){
        const subset=trades.filter(r=>r.tp===rule.tp&&r.sl===rule.sl&&r.sec===rule.sec)
        assert.equal(subset.length,filled)
        rows.push({sample,mode,pp,...rule,orders:posted.length,...stats(subset,mode==='base'&&!rule.sl&&!rule.sec&&sample==='main')})
      }
    }
  }
  const same=(r:Rule&{pp:number},t:Rule&{pp:number})=>r.tp===t.tp&&r.sl===t.sl&&r.sec===t.sec&&r.pp===t.pp
  const selected=rows.filter(t=>t.mode==='base'&&t.sample==='train'&&t.roi!=null).sort((a,b)=>b.roi!-a.roi!)[0]
  const selection=selected?['train','check','main','expanded'].map(sample=>rows.find(t=>t.sample===sample&&t.mode==='base'&&same(t,selected))):[]
  const both=rows.filter(t=>t.mode==='base'&&t.sample==='main'&&t.roi!=null&&t.roi>0&&
    ['train','check'].every(k=>rows.some(r=>r.mode==='base'&&r.sample===k&&same(r,t)&&r.roi!=null&&r.roi>0)))
  return {funnels,rows,selection,both}
}
export function run(root:string,reuse=false){
  const folder=join(root,'rapoarte')
  mkdirSync(folder,{recursive:true})
  const list:Candidate[]=JSON.parse(readFileSync(join(folder500(root),'catalog.json'),'utf8'))
  const signals:Signal[]=reuse?JSON.parse(readFileSync(join(folder,'maker-semnale.json'),'utf8')):collect(root)
  const trades:Detail[]=[],orders:Ticket[]=[]
  for(const index of new Set(signals.filter(r=>r.reason==='ok').map(r=>r.index))){
    const s=read500(root,list[index-1]);assert(s)
    for(const r of signals.filter(r=>r.index===index&&r.reason==='ok')){
      assert.equal(r.id,s.match.id)
      const {id,venue,side,pp,stage}=r
      const quotes=s.quotes.filter(q=>q.phase==='live'&&q.book===venue&&q.role===(venue==='kalshi'?'kalshi':'poly')&&
        Number.isSafeInteger(q.at)&&q.at>=s.match.actualStart!&&q.at<s.match.end!&&sides.includes(q.outcome)&&
        !q.coarse&&!q.scheduledOnly&&!q.observed).sort((a,b)=>a.at-b.at)
      const ticks=timeline(quotes,side)
      for(const mode of variants){
        const o=post(r,mode);if(!o)continue
        const {status,i}=buy(o,ticks)
        const key={index,id,venue,side,pp,stage,mode,price:o.p}
        orders.push({...key,status})
        if(i<0)continue
        const fill=ticks[i].t
        assert(fill>o.placed&&fill<=o.expiry)
        for(const rule of grid){
          const exit=sell(o,ticks,i,rule,r.win,s.match.end!)
          assert(exit.held>0&&exit.net>=-exit.cost-eps)
          if(exit.reason==='tp')assert(exit.net+eps>=exit.cost*rule.tp/100)
          trades.push({...key,...rule,post:o.placed,fill,waitMs:fill-o.placed,win:r.win,marked:ticks[i].p,ref:r.ref!,age:(o.placed-r.referenceAt!)/1000,...exit})
        }
      }
    }
  }
  const details=compile(trades,orders,signals)
  const diagnostics=gaps.map(pp=>{
    const f=trades.filter(r=>r.mode==='base'&&r.index<=500&&r.pp===pp&&r.tp===10&&r.sl===20&&r.sec===10)
    const median=(values:number[])=>{
      const a=values.sort((x,y)=>x-y)
      return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2
    }
    const average=(values:number[])=>values.reduce((a,b)=>a+b,0)/values.length
    const wins=f.filter(t=>t.win).length
    const cost=f.reduce((a,t)=>a+t.cost,0)
    return {pp,wins,holdNet:wins*n-cost,holdROI:wins*n/cost-1,
      price:average(f.map(t=>t.price)),ref:average(f.map(t=>t.ref)),refAge:median(f.map(t=>t.age)),medianWait:median(f.map(t=>t.waitMs))/1000,
      medianHeld:median(f.map(t=>t.held)),drop10:f.filter(t=>t.price-t.marked>=.10-eps).length,
      after30:f.filter(t=>t.held>30).length}
  })
  const result={...details,diagnostics}
  const out=join(folder,'maker')
  atomic(out+'.json',JSON.stringify(result))
  csv(out+'.csv',result.rows)
  csv(out+'-ordine.csv',orders)
  csv(out+'-pozitii.csv',trades.filter(t=>t.mode==='base').map(r=>({...r,post:byDate(r.post),fill:byDate(r.fill)})))
  console.log(result.funnels.filter(t=>t.sample==='main'&&t.mode==='base'))
  console.log('Train and check positive',result.both.length)
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))run(process.cwd(),process.argv.includes('--reuse'))
