import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Store} from '../src/store.ts'
import {report} from '../src/report.ts'
import {inspect,brier} from '../src/benchmark.ts'
import type {Quote,Series,Role} from '../src/types.ts'

function sandbox(t: import('node:test').TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'studiu-cote-'))
  const db=new Store(':memory:')
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  return {dir,db,read:(file:string)=>readFileSync(join(dir,file),'utf8')}
}
const time=Date.UTC(2026,1,1,13)
function fixture(i:number):Series {
  return {match:{id:'test:'+i,home:'A',away:'B',sport:'soccer',league:'Ligue 1',start:time+i*86400000,finished:true},
    market:{id:'1x2|reg',outcomes:['H','D','A'],results:{H:'WIN',D:'LOSE',A:'LOSE'}},quotes:[]}
}
test('1X2 · aceeași selecție de case, comparație la două momente, fără a simula prețuri nedatate',t=>{
  const {db}=sandbox(t)
  const s=fixture(0)
  function add(book:string,coarse:'open'|'close',odds:number[]){
    odds.forEach((v,i)=>s.quotes.push({book,role:'ref',outcome:s.market.outcomes[i],odds:v,coarse,
      at:s.match.start-(coarse==='open'?2:1),phase:'pre',active:true}))
  }
  add('a','open',[2,3,4]);add('b','open',[2,3,4])
  add('a','close',[1.5,4,5]);add('b','close',[2,4,6])
  add('incomplete','open',[99,100,100])
  const other=fixture(1)
  other.quotes=s.quotes.filter(q=>q.book==='a')
  db.save({source:'fixtures',series:[s,other]})
  const b=inspect(db)
  assert.equal(b.measured.length,0)
  assert.equal(b.bad,1)
  assert.equal(b.total.matches,1)
  assert.equal(b.evidence[0].books,2)
  assert.ok(Math.abs(b.total.open-brier([2,3,4],0).score)<1e-10)
  assert.ok(b.total.close<b.total.open)
  assert.notEqual(b.total.power.close,b.total.close)
  assert.deepEqual(b.total.indications,{before:0,closing:1,both:0,paired:1,pairedAll:1,withoutPinnacle:1})
  assert.equal(b.calibration.reduce((n,r)=>n+r.n,0),3)
})
test('Raport · pre și live, toate sursele, rentabilitate, trasabilitate, export și reproducere offline',t=>{
  const {db,dir,read}=sandbox(t)
  const series=Array.from({length:4},(_,i)=>{
    const s=fixture(i)
    s.match.league='=X<script> & "'
    s.match.actualStart=s.match.start
    s.match.end=s.match.start+7200000
    const send=(book:string,role:Role,odds:number[],phase:Quote['phase'],at:number)=>{
      odds.forEach((v,j)=>s.quotes.push({book,role,odds:v,outcome:s.market.outcomes[j],phase,at,active:true,limit:10,observed:true}))
    }
    for(const phase of ['pre','live'] as const)for(const ms of [0,6000,31000]){
      const at=s.match.start+(phase==='pre'?-100000:20000)+ms
      send('a','fr',[2.2,3,3],phase,at)
      send('b','fr',[1.5,4,5],phase,at)
      send('pinnacle','ref',[1.6,4,5],phase,at)
      send('polymarket','poly',[1.6,4,5],phase,at)
      send('kalshi','kalshi',[1.7,4,5],phase,at)
    }
    return s
  })
  db.save({source:'test',series})
  const run=()=>report(db,dir,{resamples:100})
  run()
  const original=read('index.html'),summary=JSON.parse(read('rezumat.json'))
  assert.match(original,/&lt;script&gt;/)
  assert.doesNotMatch(original,/<script>|Profitabilitate încă nedeterminată/)
  assert.match(read('acoperire.csv'),/"'=X/)
  assert.match(read('sensibilitate.csv'),/"power"/)
  assert.equal(summary.counts.live,180)
  assert.equal(summary.counts.fr,144)
  assert.equal(summary.matchedAll,4)
  assert.equal(summary.boardRows,4*2*4*3)
  assert.match(read('cote.csv'),/FR\+POLY\+KALSHI/)
  assert.match(original,/Comparații din baza locală/)
  for(const phase of ['pre','live']){
    const r=summary.summary.find((d:any)=>d.split==='holdout'&&d.strategy==='value'&&d.variant==='FR+REF+POLY+KALSHI'
      &&d.book==='a'&&d.phase===phase&&d.scenario==='realistic')
    assert.ok(r.bets>=1&&r.profit>0)
  }
  const lookup=()=>db.db.prepare('select count(*) as n from decisions').get()!.n
  const n=Number(lookup())
  assert.ok(n>0)
  assert.equal(read('decizii.csv').trim().split('\r\n').length,n+1)
  const files=readdirSync(dir)
  for (const [,csv] of original.matchAll(/href="\.\/([^"]+\.csv)"/g))assert.ok(files.includes(csv))
  run()
  assert.equal(read('index.html'),original)
  assert.equal(lookup(),n)
  assert.equal(db.db.prepare('select count(*) as n from reports').get()!.n,1)
})

test('Un start programat nu confirmă o execuție live în raport',t=>{
  const {db,dir,read}=sandbox(t)
  const series=[0,1,2].map(i=>{
    const s=fixture(i)
    for (const ms of [10000,16000]) for(const book of ['a','b']) {
      const odds=book==='a'?[2.2,3,3]:[1.5,4,5]
      odds.forEach((v,j)=>s.quotes.push({book,role:'fr',outcome:s.market.outcomes[j],phase:'live',
        scheduledOnly:true,active:true,odds:v,at:s.match.start+ms,observed:true,limit:10}))
    }
    return s
  })
  db.save({source:'test',series})
  report(db,dir,{resamples:100})
  const a=JSON.parse(read('rezumat.json'))
  assert.ok(a.summary.length&&a.summary.every((row:any)=>row.origin==='estimated'))
  assert.match(read('index.html'),/Profitabilitate încă nedeterminată/)
})
