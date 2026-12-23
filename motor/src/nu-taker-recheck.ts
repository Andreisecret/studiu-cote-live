import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import {nicheFinals} from './niche-finals.ts'
import {read500} from './niche500.ts'
import {replayBoards} from './niche-replay.ts'
import {observations,type Observation} from './outlier-engine.ts'
import type {Signal} from './maker-semnale.ts'
import {post} from './maker.ts'
import type {Event,Signal as Candidate} from './nu-replay.ts'
import {csv} from './study.ts'
const src='date/contracte-nu/',out='rapoarte/nu-taker/'
mkdirSync(out,{recursive:true})
const json=(p:string)=>JSON.parse(readFileSync(p,'utf8'))
const list=json('date/nisa500/catalog.json').slice(0,500)
const paths=Map.groupBy(json(src+'replay-no.json') as Event[],e=>e.slug)
const raw:Signal[]=json('rapoarte/maker-semnale.json').filter((s:Signal)=>s.venue==='polymarket'&&s.index<=500)
const signals:Candidate[]=json(src+'delays.json')
assert.equal(raw.length,316);assert.equal(signals.length,1580)
assert.deepEqual(list.map((x:any)=>x.fixtureId),json('date/nisa500/plan.json').ids.slice(0,500))
const final=nicheFinals(process.cwd())
const checks=[]
for(const [idx,all] of Map.groupBy(signals.filter(x=>x.valid),x=>x.idx)){
 const series=read500(process.cwd(),list[idx-1]);assert(series)
 const result=final(series.match);assert(result)
 const times=new Set<number>(),pairs=[]
 for(const s of all){
  assert(s.noWins===(s.side!==result.winner))
  const signal=raw.find(x=>x.index===s.idx&&x.pp===s.pp&&x.side===s.side&&x.signal===s.signal)!
  assert(signal&&signal.reason!=='limit0')
  times.add(s.placed)
  for(const e of paths.get(s.market_slug)??[]){
    if(e.kind!=='book'||e.t<=s.placed||e.rx>s.placed+120000||e.rx>=s.end)continue
    times.add(e.rx);pairs.push({s,signal,e})
  }
 }
 const bank=new Map<number,Observation[]>()
 for(const c of replayBoards(series,'live',40000,0,[...times].sort((a,b)=>a-b)))bank.set(c.at,observations(c.games[0],c.at))
 for(const {s,signal,e} of pairs){
  const q=bank.get(e.rx)?.find(a=>a.venue==='polymarket'&&a.side===s.side)
  const t:Signal={...signal,placed:e.rx,price:q?.price??null,limit:q?.limit??null,ref:q?.prob??null,referenceAt:q?.referenceAt??null,quoteAt:q?.quoteAt??null,
   fresh:!!q&&q.quoteAt>s.signal,reason:!q?'missing':q.block?'limit1':!q.candidate||q.price<.40-1e-10||q.price>.8+1e-10||q.edge<s.pp/100-1e-10?'rangeOrGap':'ok'}
  checks.push({idx,pp:s.pp,delay:s.delay,slug:s.market_slug,placed:s.placed,rx:e.rx,at:e.t,source:e.source,row:e.row,valid:!!post(t,'base'),yes:t.price,unibet:t.ref,refAt:t.referenceAt,quoteAt:t.quoteAt,reason:t.reason})
 }
}
checks.sort((a,b)=>a.rx-b.rx||a.row-b.row)
writeFileSync(src+'taker-wait.json',JSON.stringify(checks))
csv(out+'reconfirmari.csv',checks)
console.log(checks.length,checks.filter(x=>x.valid).length)
for(const d of [500,1000,2000,5000,30000,120000]){
 const a=checks.filter(x=>x.valid&&x.rx-x.placed<=d)
 console.log(d,new Set(a.map(x=>[x.idx,x.pp,x.delay].join('/'))).size,new Set(a.map(x=>x.idx)).size)
}
