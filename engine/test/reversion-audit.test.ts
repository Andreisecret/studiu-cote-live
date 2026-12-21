import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempDisposableSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {auditMatch,auditReversion} from '../src/reversion-audit.ts'
import type {Quote,Series} from '../src/types.ts'

// Controlled boundary cases, never added to an empirical sample.
const t=Date.parse('2026-12-01T22:00:00Z')
const pair=(book:string,seconds:number,p:number):Quote[]=>['H','A'].map((outcome,i)=>({
  role:'fr',book,outcome,at:t+seconds*1000,active:true,odds:1/((i?1-p:p)*1.06),phase:'live'
}))
function fixture(id='id123'):Series{
  return {
    match:{id:'papi:'+id,sport:'basketball',league:'NBA',home:'H',away:'A',start:t-600000,actualStart:t,end:t+420000},
    market:{id:'h2h|incl_ot',comparable:true,outcomes:['H','A'],results:{H:'WIN',A:'LOSE'}},
    quotes:['bwin.fr','pmu.fr'].flatMap(book=>[...pair(book,0,.60),...pair(book,60,.55)])
  }
}
const fill=(seconds:number,props:Partial<Quote>={}):Quote=>({...pair('bwin.fr',seconds,.5)[0],odds:2,...props})

test('Audit R · prag exact după normalizare, cote egale și interval închis de confirmare',()=>{
  for(const time of [65,75]){
    const s=fixture()
    s.quotes.unshift(fill(time))
    const a=auditMatch(s)
    assert.equal(a.book,'bwin.fr')
    assert.equal(a.refs,'bwin.fr+pmu.fr')
    assert.equal(a.signal,t+60000)
    assert.ok(Math.abs(a.move!+.05)<1e-10)
    assert.equal(a.side,'H')
    assert.equal(a.buy,t+time*1000)
    assert.equal(a.first,5)
    assert.ok(Math.abs(a.hold!-4.9)<1e-10)
  }
})

test('Audit R · reducerea marjei singură nu poate genera semnal',()=>{
  const s=fixture()
  s.quotes=['bwin.fr','pmu.fr'].flatMap(book=>[
    ...pair(book,0,.60).map(q=>({...q,odds:q.odds*1.06/1.2})),
    ...pair(book,60,.60)
  ])
  assert.equal(auditMatch(s).status,'absent')
})

test('Audit R · o retragere blochează intrarea, inclusiv înaintea întârzierii și la egalitate de oră',()=>{
  for(const time of [60.001,64.999,65,75]){
    const s=fixture()
    s.quotes.push(fill(time,{active:false}),fill(time),fill(75))
    const a=auditMatch(s)
    assert.equal(a.status,'withdrawn')
    assert.equal(a.buy,null)
    assert.equal(a.hold,null)
    assert.equal(a.counts.withdrawnBeforeDelay,Number(time<65))
    assert.equal(a.counts.withdrawnDuringWindow,Number(time>=65))
  }
})

test('Audit R · perechi expirate, timp de verificare și limită insuficientă',()=>{
  const s=fixture()
  for(const q of s.quotes)if(q.at===t+60000)q.at-=15000
  assert.equal(auditMatch(s).signal,t+60000)
  s.quotes[1].active=false
  assert.equal(auditMatch(s).signal,null)
  s.quotes[1].active=true
  s.quotes[2].at--
  assert.equal(auditMatch(s).signal,null)
  const fresh=fixture()
  fresh.quotes.push(fill(64.999),fill(66,{checkedAt:t+64999}),fill(67,{book:'pmu.fr'}),fill(75.001))
  assert.equal(auditMatch(fresh).status,'timeout')
  fresh.quotes.push(fill(69,{limit:4}),fill(70))
  assert.equal(auditMatch(fresh).status,'insufficient')
})

test('Audit R · alegerea echipei oaspete, cea mai bună cotă și decontare incompletă',()=>{
  const s=fixture()
  for(const q of s.quotes)q.outcome=q.outcome==='H'?'A':'H'
  s.quotes.push(...pair('unibet.fr',60,.6),fill(65,{book:'unibet.fr',outcome:'A'}))
  const a=auditMatch(s)
  assert.equal(a.side,'A')
  assert.equal(a.book,'unibet.fr')
  assert.equal(a.counts.signalBookOutsideRefs,1)
  assert.equal(a.hold,-5.1)
  s.market.results={A:'LOSE',H:'UNDECIDED'}
  assert.equal(auditMatch(s).hold,null)
})

test('Audit R · două arhive izolate, control final independent și detectarea suprapunerilor',async t=>{
  const tmp=mkdtempDisposableSync(join(tmpdir(),'audit-r-'))
  t.after(()=>tmp.remove())
  const paths=['a','b'].map(x=>join(tmp.path,x))
  paths.forEach((base,i)=>{
    const id='id'+i,folder=join(base,id)
    mkdirSync(folder,{recursive:true})
    const {match,market,quotes}=fixture(id)
    quotes.push(fill(64,{active:i===0}),fill(66))
    writeFileSync(join(folder,'fr-0.gz'),gzipSync(JSON.stringify(quotes)))
    writeFileSync(join(folder,'complete.json'),JSON.stringify({match,market,parts:['fr-0.gz'],observations:quotes.length}))
  })
  mkdirSync(join(paths[0],'id99'))
  const audit=await auditReversion(paths)
  assert.equal(audit.completed,2)
  assert.equal(audit.pending,1)
  assert.equal(audit.statuses.entered,1)
  assert.equal(audit.statuses.withdrawn,1)
  assert.equal(audit.ok,true)
  assert.deepEqual(audit.differences,[])
  assert.doesNotMatch(JSON.stringify(audit),/hold|profit|payout|roi|"net"/i)
  await assert.rejects(auditReversion([paths[0],paths[0]]),/mai multe loturi/)
})
