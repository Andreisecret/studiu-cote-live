import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {readFileSync,mkdtempDisposableSync,mkdirSync,writeFileSync,copyFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {fileURLToPath} from 'node:url'
import {runReversion,grades} from '../src/reversion-study.ts'
import {protocol} from '../src/reversion-data.ts'
import {priceResponse,diagnostics} from '../src/reversion-diagnostics.ts'
import {fingerprint} from '../src/reversion-parity.ts'
import {simulate} from '../src/fr-trials.ts'
import type {Series,Quote,Market} from '../src/types.ts'
import type {ScoreReference} from '../src/score-reference.ts'

const cwd=fileURLToPath(new URL('../',import.meta.url))
const plan=protocol(cwd).plan
const a=plan.books[0],b=plan.books[1]
const start=Date.parse('2026-12-01T10:00:00Z')
function fixture(i=0):Series{
  const time=start+i*3600000
  const prices=(book:string,t:number,p:number):Quote[]=>[p,1-p].map((x,j)=>({book,role:'fr',phase:'live',outcome:j?'A':'H',
    active:true,at:time+t*1000,odds:1/x}))
  return {match:{id:'papi:id'+(100+i),start:time,actualStart:time,end:time+800000,league:'NBA',sport:'basketball',home:'Nord',away:'Sud',finished:true},
    market:{id:'h2h|incl_ot',comparable:true,outcomes:['H','A'],results:i%3===0?{H:'LOSE',A:'WIN'}:{H:'WIN',A:'LOSE'}},
    quotes:[...prices(a,0,.60),...prices(b,0,.60),...prices(a,60,.49),...prices(b,60,.51),
      ...prices(a,66,.52),...prices(a,75,.48),...prices(a,126,.64),...prices(b,126,.62),
      ...prices(a,246,.56),...prices(a,251,.60),...prices(a,366,.50),...prices(b,366,.50)]}
}
const eq=(a:number|null,b:number)=>assert.ok(a!=null&&Math.abs(a-b)<1e-8)
test('price recovery retains identical references and never carries an expired quote forward',()=>{
  const s=fixture()
  const rows=simulate(s,plan).filter(t=>t.rule==='R')
  const base=rows.find(t=>t.scenario==='baza')!
  const points=priceResponse(s,base,plan)
  eq(points[0].before,.6);eq(points[0].fromSignal,.13);eq(points[0].fromBuy,.115)
  assert.equal(points[0].recovered,true)
  assert.equal(points[1].later,null)
  eq(points[2].fromSignal,0)
  const d=diagnostics(rows,points,10)
  assert.equal(d.path[0].full,1)
  assert.equal(d.path[1].available,0)
  assert.equal(d.path[2].improved,0)
  assert.equal(d.common,1)
  assert.equal(d.worse,1)
})
test('unsettled games cannot be replaced with a score, conflicts stop the calculation',()=>{
  const m=fixture().market
  const score:ScoreReference={homeScore:121,awayScore:102,source:'reference',start,results:{H:'WIN',A:'LOSE'}}
  assert.throws(()=>grades(m,'OddsPapi',score),/Conflict/)
  const hollow:Market={...m,results:undefined}
  assert.equal(grades(hollow,'',score).market.results?.H,'WIN')
  assert.equal(grades({...m,results:{H:'PUSH',A:'PUSH'}},'OddsPapi',score).market.results?.H,'PUSH')
  assert.equal(grades(hollow,'',undefined).market.results,undefined)
  assert.throws(()=>grades({...m,id:'h2h|reg'},'',score))
})
test('combined history may reorder outcomes but must preserve a same-time correction and every price',()=>{
  const q=fixture().quotes
  assert.equal(fingerprint(q),fingerprint(q.slice().reverse()))
  assert.notEqual(fingerprint(q),fingerprint(q.slice(1)))
  assert.notEqual(fingerprint(q),fingerprint(q.map((x,i)=>i===1?{...x,odds:x.odds+.001}:x)))
  const y={...q[0],odds:1.55}
  assert.notEqual(fingerprint([q[0],y]),fingerprint([y,q[0]]))
})
test('a complete offline panel preserves the protocol, includes missing updates and rejects overlaps',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'reversie-local-'))
  t.after(()=>tmp.remove())
  const root=tmp.path
  mkdirSync(join(root,'src'))
  for(const name of ['reversie.json','reversie-nba.json','experimente.json','src/fr-trials.ts'])copyFileSync(join(cwd,name),join(root,name))
  const dir=join(root,'date','reversie')
  const manifest=[]
  for(let i=0;i<13;i++){
    const s=fixture(i),id=s.match.id.slice(5),base=join(dir,id)
    if(i===12)s.quotes=[]
    mkdirSync(base,{recursive:true})
    writeFileSync(join(base,'fr-0.gz'),gzipSync(JSON.stringify(s.quotes)))
    writeFileSync(join(base,'complete.json'),JSON.stringify({match:s.match,market:s.market,source:'OddsPapi',needed:i!==12,parts:['fr-0.gz'],observations:s.quotes.length}))
    manifest.push({fixtureId:id,match:s.match})
  }
  writeFileSync(join(dir,'lot.json'),JSON.stringify(manifest))
  const result=await runReversion(root)
  assert.equal(result.newGames,13);assert.equal(result.entries,12)
  const out=(suffix:string)=>readFileSync(join(root,'rapoarte','reversie'+suffix),'utf8')
  const summary=JSON.parse(out('.json'))
  assert.ok(summary.info.audit.ok)
  assert.equal(summary.groups[0].diagnostics.none,1)
  assert.equal(summary.groups[0].noLive,1)
  assert.equal(summary.groups[0].stats[0].dayLow,null)
  assert.equal(summary.groups[0].stats[0].wins,8)
  const html=out('.html')
  assert.match(html,/application\/json/)
  assert.doesNotMatch(html,/NaN%|undefined%/)
  await runReversion(root);assert.equal(out('.html'),html)
  writeFileSync(join(dir,'lot.json'),JSON.stringify([...manifest,manifest[0]]))
  await assert.rejects(runReversion(root),/Plan duplicat/)
})