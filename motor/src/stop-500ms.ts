import {readFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
import {nicheFinals} from './niche-finals.ts'
import {folder500,read500} from './niche500.ts'
import {fee,interval} from './niche500-study.ts'
import {firstSignals} from './iesire-500ms.ts'
import {replayBoards} from './niche-replay.ts'
import {observations} from './outlier-engine.ts'
import {csv,atomic} from './study.ts'
import type {Venue} from './outlier-types.ts'
import type {Series,Quote} from './types.ts'
import type {Candidate} from './sampling.ts'

const contracts=10,slip=.01,eps=1e-10
const sides=['H','D','A']
const split=Date.parse('2026-11-28T00:00:00Z')
const durations=[5,10,20,30,60,120,300,600,900,0] // zero means no time exit
const tpGrid=[5,10],slGrid=[5,10,15,20,0] // zero means no protective exit
const grid=tpGrid.flatMap(tp=>slGrid.flatMap(sl=>durations.map(seconds=>({tp,sl,seconds}))))
const modes=['tight','delay','capped','quarter','stress','raw','priceStop','feesOnly'] as const
type Mode=typeof modes[number]
type Rule=typeof grid[number]
type Tick={ms:number;received:number;price?:number}
type Position={id:string;index:number;venue:Venue;side:string;entry:number;cost:number;entryPrice:number;endMs:number;win:boolean;stage:string;quarter:boolean}
type Close={trigger:'tp'|'sl'|'time'|'none';triggerMs:number|null;ms:number;settled:boolean;net:number;late:boolean}
type Trade=Position&Rule&Close&{mode:Mode}
const valid=(q:Quote)=>q.active&&Number.isFinite(q.odds)&&q.odds>1&&(q.changed??q.at)<=q.at&&(q.checkedAt??q.at)<=q.at
const full=(limit:number|undefined,p:number,fraction=1)=>Number.isFinite(limit)&&limit!*fraction+eps>=contracts*(p+slip)
const proceeds=(v:Venue,p:number)=>p>0?Math.max(0,contracts*(p-slip)-fee(v,contracts,p)):0

// Use a single state per side. All updates at the same timestamp are applied
// before inspecting the price. Suspensions win ties. Back limits are never bids.
export function paths(quotes:Quote[],entry:number,venue:Venue,side:string){
  const state=new Map<string,Quote>()
  const feesOnly:Tick[]=[],tight:Tick[]=[],raw:Tick[]=[],quarter:Tick[]=[],stress:Tick[]=[]
  for(let i=0;i<quotes.length;){
    const t=quotes[i].at
    let changed=false
    do{
      const q=quotes[i++]
      const prev=state.get(q.outcome)
      if(!prev||prev.at<t||valid(prev))state.set(q.outcome,q)
      if(q.outcome===side)changed=true
    }while(i<quotes.length&&quotes[i].at===t)
    if(t<=entry||!changed)continue
    const q=state.get(side)!
    if(!valid(q)||(q.checkedAt??t)<=entry)continue
    const ms=t-entry,price=1/q.odds,tick={ms,price,received:proceeds(venue,price)}
    raw.push(tick)
    const board=sides.map(k=>state.get(k)!)
    if(!board.every(b=>b&&valid(b)&&t-(b.checkedAt??b.at)<=5000&&full(b.limit,1/b.odds)))continue
    const sum=board.reduce((s,b)=>s+1/b.odds,0)
    if(sum<.99||sum>1.05)continue
    tight.push(tick)
    feesOnly.push({ms,price,received:contracts*price-fee(venue,contracts,price)})
    if(board.every(b=>full(b.limit,1/b.odds,.25)))quarter.push(tick)
    stress.push({ms,received:proceeds(venue,price-.02)})
  }
  return {tight,raw,quarter,stress,feesOnly}
}

// First qualifying tick strictly after the purchase. A scheduled timeout can
// only be priced at or after its deadline. A stop never guarantees its price.
// Once a market exit is triggered we do not cancel if the price reverses.
export function close(p:Pick<Position,'cost'|'endMs'|'win'>,ticks:Tick[],rule:Rule,lag=0,cap=false,stopPrice?:number):Close{
  const until=rule.seconds?rule.seconds*1000:Infinity
  const high=p.cost*(1+rule.tp/100),low=rule.sl?p.cost*(1-rule.sl/100):-Infinity
  let trigger:Close['trigger']='none',triggerMs:number|null=null
  for(const q of ticks){
    if(q.ms<=0)continue
    if(q.ms>=p.endMs)break
    if(trigger==='none'){
      if(q.ms>=until){trigger='time';triggerMs=until}
      else if(q.received+eps>=high){trigger='tp';triggerMs=q.ms}
      else if(rule.sl&&(stopPrice!=null?q.price!<=stopPrice*(1-rule.sl/100)+eps:q.received<=low+eps)){trigger='sl';triggerMs=q.ms}
      else continue
    }
    if(q.ms<triggerMs!+lag)continue
    return {trigger,triggerMs,settled:false,ms:q.ms,late:q.ms>until,
      net:(cap&&trigger==='tp'?Math.min(q.received,high):q.received)-p.cost}
  }
  if(trigger==='none'&&until<p.endMs){trigger='time';triggerMs=until}
  return {trigger,triggerMs,settled:true,ms:p.endMs,late:p.endMs>until,net:(p.win?contracts:0)-p.cost}
}

function evaluate(s:Series,index:number,winner:string,out:Trade[]){
  const signals=firstSignals(s,true).filter(o=>!o.block)
  if(!signals.length)return
  const times=[...new Set(signals.map(o=>o.at+500))].sort((a,b)=>a-b)
  for(const capture of replayBoards(s,'live',40000,0,times)){
    const at=capture.at
    for(const obs of observations(capture.games[0],at)){
      const {venue,side,price}=obs
      const init=signals.find(o=>o.venue===venue&&o.side===side&&o.at===at-500)
      if(!init||obs.block||!obs.candidate||obs.quoteAt<=init.at)continue
      const cost=contracts*(price+slip)+fee(venue,contracts,price)
      assert(full(obs.limit,price)&&full(init.limit,init.price))
      const p:Position={id:s.match.id,index,venue,side,entry:at,cost,entryPrice:price,endMs:s.match.end!-at,win:side===winner,
        stage:index>500?'extra':s.match.start>=split?'check':'train',
        quarter:full(obs.limit,price,.25)&&full(init.limit,init.price,.25)}
      const quotes=s.quotes.filter(q=>q.phase==='live'&&q.book===venue&&q.role===(venue==='kalshi'?'kalshi':'poly')&&
        Number.isSafeInteger(q.at)&&q.at>=s.match.actualStart!&&q.at<s.match.end!&&sides.includes(q.outcome)&&
        !q.coarse&&!q.scheduledOnly&&!q.observed).sort((a,b)=>a.at-b.at)
      const ticks=paths(quotes,at,venue,side)
      for(const mode of modes){
        if(mode==='quarter'&&!p.quarter)continue
        const stream=mode==='delay'||mode==='capped'||mode==='priceStop'?ticks.tight:ticks[mode]
        const pos=mode==='feesOnly'?{...p,cost:p.cost-contracts*slip}:p
        for(const rule of grid){
          const c=close(pos,stream,rule,mode==='delay'||mode==='stress'?500:0,mode==='capped',mode==='priceStop'?price:undefined)
          out.push({...pos,...rule,mode,...c})
        }
      }
    }
  }
}

function summary(rows:Trade[],ci=false){
  const byGame=new Map<string,{net:number;turnover:number}>()
  let cost=0,net=0
  for(const t of rows){
    cost+=t.cost;net+=t.net
    const g=byGame.get(t.id)??{net:0,turnover:0}
    g.net+=t.net;g.turnover+=t.cost;byGame.set(t.id,g)
  }
  const held=rows.map(t=>t.ms).sort((a,b)=>a-b)
  const exits=(kind:string)=>rows.filter(t=>!t.settled&&t.trigger===kind).length
  const groups=[...byGame.values()]
  const band=ci?interval(groups):null
  return {entries:rows.length,games:byGame.size,cost,net,roi:cost?net/cost:null,
    wins:rows.filter(t=>t.net>0).length,tpExits:exits('tp'),slExits:exits('sl'),timeExits:exits('time'),
    settled:rows.filter(t=>t.settled).length,late:rows.filter(t=>t.late).length,
    late5:rows.filter(t=>t.seconds>0&&t.ms>t.seconds*1000+5000).length,
    beyondStop:rows.filter(t=>t.sl&&t.net< -t.cost*t.sl/100-eps).length,
    medianSec:rows.length?(held[Math.floor((held.length-1)/2)]+held[Math.floor(held.length/2)])/2000:null,
    withoutBest:rows.length?net-Math.max(...groups.map(g=>g.net)):null,low:band?.[0]??null,high:band?.[1]??null}
}
function report(all:Trade[]){
  const bins=new Map<string,Trade[]>()
  for(const t of all){
    const k=[t.mode,t.tp,t.sl,t.seconds].join('/')
    const r=bins.get(k)??[];r.push(t);bins.set(k,r)
  }
  const rows=[]
  for(const values of bins.values()){
    const {mode,tp,sl,seconds}=values[0]
    const main=values.filter(v=>v.stage!=='extra')
    for(const [sample,list] of Object.entries({main,train:main.filter(v=>v.stage==='train'),check:main.filter(v=>v.stage==='check'),
      expanded:values,polymarket:main.filter(v=>v.venue==='polymarket'),kalshi:main.filter(v=>v.venue==='kalshi')})){
      rows.push({sample,mode,tp,sl,seconds,...summary(list)})
    }
  }
  const chosen=rows.filter(r=>r.sample==='train'&&r.mode==='tight'&&r.sl).sort((a,b)=>b.roi!-a.roi!)[0]
  const matches=(t:Rule)=>t.tp===chosen.tp&&t.sl===chosen.sl&&t.seconds===chosen.seconds
  const best=all.filter(t=>matches(t)&&t.mode==='tight'&&t.stage!=='extra')
  const selection={tp:chosen.tp,sl:chosen.sl,seconds:chosen.seconds,
    train:summary(best.filter(v=>v.stage==='train'),true),check:summary(best.filter(v=>v.stage==='check'),true),main:summary(best,true)}
  const base=rows.find(r=>r.sample==='main'&&r.mode==='tight'&&!r.sl&&!r.seconds&&r.tp===5)!
  assert.equal(base.entries,217);assert.equal(base.games,178)
  assert(Math.abs(base.cost-597.0922531313283)<1e-6&&Math.abs(base.net+93.0700045353707)<1e-6)
  assert.equal(selection.train.entries+selection.check.entries,217)
  assert(rows.every(r=>r.entries===r.tpExits+r.slExits+r.timeExits+r.settled))
  const friction=best.map(r=>1-proceeds(r.venue,r.entryPrice)/r.cost).sort((a,b)=>a-b)
  const roundTrip={median:friction[108],over:slGrid.slice(0,4).map(sl=>({sl,count:friction.filter(x=>x>=sl/100).length}))}
  return {selection,rows,roundTrip}
}

export function simulate(root:string){
  const dir=folder500(root)
  const catalog:Candidate[]=JSON.parse(readFileSync(join(dir,'catalog.json'),'utf8'))
  const plan=JSON.parse(readFileSync(join(dir,'plan.json'),'utf8'))
  assert.deepEqual(catalog.map(c=>c.fixtureId),plan.ids)
  assert.equal(new Set(plan.ids).size,plan.ids.length)
  const data=catalog.slice(0,530)
  const train=data.slice(0,500).filter(c=>c.match.start<split)
  assert.equal(train.length,344)
  assert(train.every(c=>c.match.end!<split))
  const final=nicheFinals(root),seen=new Set<string>(),all:Trade[]=[]
  for(const [i,c] of data.entries()){
    const s=read500(root,c);assert(s)
    const f=final(s.match);assert(f&&!seen.has(f.id))
    seen.add(f.id)
    evaluate(s,i+1,f.winner,all)
  }
  assert.equal(seen.size,530)
  const result=report(all)
  const out=join(root,'rapoarte','stop-500ms')
  mkdirSync(join(root,'rapoarte'),{recursive:true})
  const details=all.filter(t=>t.mode==='tight').map(t=>({...t,entry:new Date(t.entry).toISOString(),exit:new Date(t.entry+t.ms).toISOString()}))
  csv(out+'-pozitii.csv',details)
  csv(out+'.csv',result.rows)
  atomic(out+'.json',JSON.stringify(result))
  console.log(result.selection)
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))simulate(process.cwd())
