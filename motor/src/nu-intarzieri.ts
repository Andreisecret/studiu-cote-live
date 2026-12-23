import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import {nicheFinals} from './niche-finals.ts'
import {read500} from './niche500.ts'
import {replayBoards} from './niche-replay.ts'
import {observations,type Observation} from './outlier-engine.ts'
import type {Signal} from './maker-semnale.ts'
import {post,variants} from './maker.ts'
import {csv} from './study.ts'
const src='date/contracte-nu',dir='rapoarte/nu-invers'
mkdirSync(dir,{recursive:true})
const json=(p:string)=>JSON.parse(readFileSync(p,'utf8'))
const list=json('date/nisa500/catalog.json').slice(0,500),contracts=json(src+'/matches.json')
const signals:Signal[]=json('rapoarte/maker-semnale.json').filter((s:Signal)=>s.venue==='polymarket'&&s.index<=500)
const delays=[500,1000,2000,5000,10000],res=[]
const final=nicheFinals(process.cwd())
assert.equal(signals.length,316)
assert.deepEqual(list.map((x:any)=>x.fixtureId),json('date/nisa500/plan.json').ids.slice(0,500))
const sets=new Set<string>()
for(const index of new Set(signals.map(s=>s.index))){
  const series=read500(process.cwd(),list[index-1]);assert(series)
  const {match:m}=series,ft=final(m);assert(ft)
  const picks=signals.filter(t=>t.index===index)
  const times=[...new Set(picks.flatMap(t=>delays.map(d=>t.signal+d)))].sort((a,b)=>a-b)
  const queries=new Map<number,Observation[]>()
  for(const c of replayBoards(series,'live',40000,0,times))queries.set(c.at,observations(c.games[0],c.at))
  for(const s of picks){
    const c=contracts.find((x:any)=>x.idx===s.index&&x.side===s.side)
    assert(c&&c.id===m.id&&c.outcome==='No'&&c.end_ms===m.end&&s.id===m.id&&s.win===(s.side===ft.winner))
    assert(s.signal>=c.kick&&s.signal<c.end_ms)
    for(const delay of delays){
      const placed=s.signal+delay
      const q=queries.get(placed)?.find(x=>x.venue===s.venue&&x.side===s.side)
      const reason=s.reason==='limit0'?'limit0':!q?'missing':q.block?'limit1':!q.candidate||q.price<.40-1e-10||q.price>.8+1e-10||q.edge<s.pp/100-1e-10?'rangeOrGap':'ok'
      const t:Signal={...s,placed,price:q?.price??null,limit:q?.limit??null,ref:q?.prob??null,referenceAt:q?.referenceAt??null,quoteAt:q?.quoteAt??null,reason,fresh:!!q&&q.quoteAt>s.signal}
      const original=!!post(s,'base'),modes=variants.filter(v=>post(t,v)),valid=modes.includes('base')
      if(delay===500){assert.equal(valid,original);assert.equal(reason,s.reason);assert.equal(t.price,s.price)}
      if(original||modes.length){
        for(const ms of [placed-30000,placed]){
          if(ms>=c.kick&&ms<c.end_ms)sets.add(new Date(ms).toISOString().slice(0,13))
        }
      }
      res.push({idx:index,market_slug:c.market_slug,home:m.home,away:m.away,side:s.side,stage:s.stage,pp:s.pp,signal:s.signal,delay,placed,end:c.end_ms,initial:s.initial,initialRef:s.ref0,yesIndicator:t.price,quoteAt:t.quoteAt,unibetProbability:t.ref,referenceAt:t.referenceAt,filter:reason==='ok'&&!t.fresh?'stale':reason,valid,original,noWins:!s.win,modes:modes.join('|')})
    }
  }
}
assert.equal(res.length,1580)
writeFileSync(src+'/delays.json',JSON.stringify(res))
csv(dir+'/semnale.csv',res)
const have=new Set(['observatii','signals'].flatMap(x=>readdirSync(src+'/'+x).filter(a=>a.endsWith('.parquet')).map(a=>a.slice(0,13))))
const want=[...sets].filter(h=>!have.has(h)).sort()
writeFileSync(src+'/ore-bbo.json',JSON.stringify(want))
console.log('BBO',want.length)
for(const d of delays)console.log(d,res.filter(x=>x.delay===d&&x.valid).length,res.filter(x=>x.delay===d&&x.valid&&x.original).length)
