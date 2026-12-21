import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempDisposableSync,copyFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {simulate,partition,type Plan} from '../src/fr-trials.ts'
import {runExperiments,summary} from '../src/experiments.ts'
import {stratify} from '../src/expand.ts'
import type {Series,Quote} from '../src/types.ts'
import {timeGame,timeSummary,type Update} from '../src/football-timing.ts'

const plan:Plan=JSON.parse(readFileSync(new URL('../experimente.json',import.meta.url),'utf8'))
const start=Date.parse('2026-12-15T12:00Z')
const [a,b,d]=plan.books
const at=(s:number)=>start+s*1000
const close=(actual:number|null,target:number)=>assert.ok(actual!=null&&Math.abs(actual-target)<1e-8)
function prices(book:string,t:number,p:number):Quote[]{
  return [p,1-p].map((v,i)=>({at:at(t),book,role:'fr',phase:'live',outcome:i?'A':'H',odds:1/v,active:true}))
}
function game():Series{
  return {match:{id:'1',start,actualStart:start,end:at(800),home:'a',away:'b',sport:'basketball',league:'NBA'},
    market:{id:'h2h|incl_ot',comparable:true,outcomes:['A','H'],results:{H:'LOSE',A:'WIN'}},
    quotes:[...prices(a,0,.4),...prices(b,0,.43),...prices(a,60,.55),...prices(b,60,.56),
      ...prices(b,65,.4),...prices(a,66,.57),...prices(a,246,.68),...prices(b,246,.7),
      ...prices(b,252,.65),...prices(a,251,.9)]}
}
const run=(s:Series,rule='M',scenario='baza')=>simulate(s,plan).find(x=>x.rule===rule&&x.phase==='live'&&x.scenario===scenario)!
test('book both venues before observing the revised price, charge both legs',()=>{
  const s=game(),t=run(s)
  assert.equal(t.signal,at(60));assert.equal(t.buy,at(66))
  assert.equal(t.book,a);assert.equal(t.hedgeBook,b);assert.equal(t.exit,at(252))
  close(t.first,5.7);close(t.second,3.5);close(t.net,10-9.2*1.02)
  close(t.hold,-5.7*1.02)
  close(run(s,'M','fara_cost').net,.8)
  close(run(s,'M','cost_4').net,10-9.2*1.04)
  close(run(s,'M','alunecare').net,10-9.4*1.02)
  const delayed=run(s,'M','intarziere')
  assert.equal(delayed.signal,t.signal);assert.equal(delayed.buy,null)
  assert.equal(run(s,'R').side,'A')
})
test('same-second withdrawal, zero size or expired quote cannot supply an entry',()=>{
  const s=game()
  s.quotes.unshift({...prices(a,66,.6)[0],active:false})
  assert.equal(run(s).buy,null)
  const x=game();x.quotes.push({...prices(a,66,.57)[0],limit:1})
  assert.equal(run(x).buy,null)
  const y=game();y.quotes=y.quotes.filter(q=>q.at!==at(66));y.quotes.push(...prices(a,76,.6))
  assert.equal(run(y).buy,null)
})
test('failed cover stays exposed, missing results block any total',()=>{
  const s=game();s.quotes.push({...prices(b,249,.4)[1],active:false})
  const t=run(s)
  assert.equal(t.exit,null);assert.equal(t.net,t.hold);assert.equal(t.hedgeBook,b)
  assert.equal(summary([t],plan,true).open,1)
  assert.throws(()=>summary([t,t],plan,true))
  delete s.market.results
  const out=summary([run(s)],plan,true)
  assert.equal(out.net,null);assert.equal(out.roi,null);assert.equal(out.unknown,1)
})
test('lag uses two separate references and rebound needs 5 minutes of history',()=>{
  const s=game()
  s.quotes=[...prices(a,0,.72),...prices(b,0,.71),...prices(d,0,.65),...prices(d,5,.67),
    ...prices(a,240,.60),...prices(b,240,.6),...prices(a,300,.62),...prices(b,300,.62)]
  const lag=run(s,'L')
  assert.equal(lag.book,d);assert.equal(lag.signal,start);assert.equal(lag.refs,a+'+'+b)
  assert.equal(run(s,'D').signal,at(300))
  s.quotes=s.quotes.filter(q=>q.book!==a)
  assert.equal(run(s,'L').signal,null);assert.equal(run(s,'D').signal,null)
})
test('calendar boundary, overlapping games and deterministic subsampling',()=>{
  const m=game().match
  assert.equal(partition(m,plan),'control')
  assert.equal(partition({...m,start:start-86400000,actualStart:start-86400000},plan),'separat')
  assert.equal(partition({...m,start:start-86400000,actualStart:start-86400000,end:start-83000000},plan),'explorare')
  const ids=stratify(Array.from({length:123},(_,i)=>i),72)
  assert.equal(ids.length,72);assert.equal(new Set(ids).size,72)
  assert.equal(ids[0],0);assert.equal(ids.at(-1),122)
})
test('offline replay reads only signed-off files and escapes spreadsheet formulas',t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'studio-fr-'))
  t.after(()=>dir.remove())
  const root=dir.path
  for(const name of ['strategie.json','experimente.json'])copyFileSync(new URL('../'+name,import.meta.url),join(root,name))
  const s=game()
  s.match.id='papi:id22';s.match.home='=2+2'
  const dest=join(root,'date','extins')
  mkdirSync(join(dest,'id22'),{recursive:true})
  mkdirSync(join(dest,'id23'),{recursive:true})
  writeFileSync(join(dest,'lot.json'),'["id22","id23"]')
  writeFileSync(join(dest,'id22','fr-1.gz'),gzipSync(JSON.stringify(s.quotes)))
  writeFileSync(join(dest,'id22','complete.json'),JSON.stringify({
    match:s.match,market:s.market,parts:['fr-1.gz'],observations:s.quotes.length,retrieved:start}))
  const value=runExperiments(root)
  assert.equal(value.games,1);assert.equal(value.planned,2)
  const result=(f:string)=>readFileSync(join(root,'rapoarte',f),'utf8')
  assert.match(result('jurnal-fr.csv'),/"'=2\+2/)
  assert.match(result('experimente.html'),/Descărcare incompletă/)
  assert.deepEqual(runExperiments(root),value)
})
const gameUTC={id:'A',start,winner:2}
function ladder():Update[]{
  const out:Update[]=[]
  for(const book of ['bet365','pinnacle','sbobet','singbet']){
    out.push({at:at(-190*60),book,prices:[2.5,3.2,3.1]},
      {at:at(-145*60),book,prices:book==='pinnacle'?[2.5,3.2,3]:[1.9,3.4,4]})
  }
  out.push({at:at(-144*60),book:'pinnacle',prices:[2.2,3.2,3.4]},
    {at:at(-85*60),book:'sbobet',prices:[1.7,3.8,5]},
    {at:at(-83*60),book:'sbobet',prices:[1.8,3.5,4.7]})
  return out
}
test('UTC quote timing, same venue for both remaining selections and fees on all stakes',()=>{
  const rows=timeGame(gameUTC,ladder())
  const x=rows.find(x=>x.rule==='ecart'&&x.delay===1)!
  assert.equal(x.book,'pinnacle');assert.equal(x.price,2.2)
  assert.equal(x.coverBook,'sbobet');assert.equal(x.paid,10)
  const gross=10/2.2+10/3.5+10/4.7
  close(timeSummary([x],.02).net,10-1.02*gross)
  close(timeSummary([x],.02,true).net,-1.02*10/2.2)
  assert.equal(rows.find(x=>x.rule==='ecart'&&x.delay===5)!.entry,null)
  assert.ok(rows.some(x=>x.rule==='impuls'))
})
test('UTC observations at or after kick-off cannot rescue an uncovered position',()=>{
  const l=ladder();l.at(-1)!.at=start
  const row=timeGame(gameUTC,l).find(x=>x.rule==='ecart'&&x.delay===1)!
  assert.equal(row.paid,0);assert.equal(row.exit,null)
  close(timeSummary([row],.02).net,-1.02*10/2.2)
})