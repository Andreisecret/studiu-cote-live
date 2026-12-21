import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {evaluateBooks,evaluateMinuteBooks,evaluateValidationBooks,orderStudy,summarizeOrders,type Book,type Frame} from '../src/order-tests.ts'

function f(t:number,bid:number,extra:Partial<Frame>={}):Frame{
  return {at:t*1000,bid,ask:bid+.01,bidSize:10,askSize:10,source:'trade',epoch:0,...extra}
}
const book=(frames:Frame[],id='test'):Book=>({
  sport:'test',meci:id,market_id:id,start_utc:new Date(0).toISOString(),selectie:'echipa 1',frames
})
const run=(frames:Frame[])=>evaluateBooks([book(frames)],'sintetic')
const base=(frames:Frame[],rule:string)=>run(frames).find(r=>r.strategie===rule&&r.scenariu==='baza')!

test('Carnet · semnale fixe, praguri incluse, spread și volum la primul nivel',()=>{
  const drop=[f(0,.40),f(60,.37)]
  assert.equal(base(drop,'A').stare,'intrare fără observație')
  assert.equal(base(drop,'B').stare,'fără semnal')
  assert.equal(base([f(0,.4),f(60,.43,{ask:.45,bidSize:15})],'B').stare,'intrare fără observație')
  assert.equal(base([f(0,.4),f(60,.43,{bidSize:14.99})],'B').stare,'fără semnal')
  assert.equal(base([f(0,.4),f(60,.43,{ask:.46,bidSize:30})],'B').stare,'fără semnal')
  assert.equal(base([f(0,.4,{bidSize:30})],'C').raport_volum,3)
  assert.equal(base([f(0,.4,{bidSize:29.9})],'C').stare,'fără semnal')
  assert.equal(base([f(0,.4,{ask:.43,bidSize:30})],'C').stare,'fără semnal')
  const rebound=[f(0,.4),f(300,.35),f(360,.36)]
  assert.equal(base(rebound,'D').mid_360,.405)
  assert.equal(base([f(0,.39),...rebound.slice(1)],'D').stare,'fără semnal')
  assert.equal(base([...rebound.slice(0,2),f(360,.355)],'D').stare,'fără semnal')
})

test('Carnet · repere anterioare, observații expirate și reconectări',()=>{
  assert.equal(base([f(0,.4),f(70,.35)],'A').mid_60,.405)
  assert.equal(base([f(0,.4),f(70.001,.35)],'A').stare,'fără semnal')
  assert.equal(base([f(11,.4),f(70,.35)],'A').stare,'fără semnal')
  assert.equal(base([f(0,.4),f(60,.35,{epoch:1})],'A').stare,'fără semnal')
  assert.equal(base([f(0,.4),f(60,.35,{bidSize:0})],'A').stare,'fără semnal')
  assert.equal(base([f(0,.4),f(60,.35),f(65,.3,{epoch:1})],'A').stare,'secvență întreruptă')
  assert.equal(base([f(0,.4),f(60,.35),f(65,.3,{ask:.29})],'A').stare,'intrare invalidă')
})

test('Carnet · nu se reîncearcă un semnal sau o observație cu volum prea mic',()=>{
  const initial=[f(0,.4),f(60,.36),f(64,.37),f(65,.37,{askSize:9})]
  const extended=[...initial,f(66,.37),f(120,.30),f(125,.32),f(305,.50)]
  assert.deepEqual(base(initial,'A'),base(extended,'A'))
  assert.equal(base(extended,'A').stare,'volum ask insuficient')
  assert.equal(base([f(0,.4),f(60,.36),f(75.001,.38)],'A').cost_intrare_usd,null)
})

test('Carnet · aceleași semnale, 10 contracte, 180 s după intrare și sensibilități distincte',()=>{
  const frames=[f(0,.43),f(60,.4),f(64,.2),f(65,.39),f(75,.41),
    f(244,.7),f(245,.50),f(255,.51)]
  const rows=run(frames).filter(r=>r.strategie==='A')
  assert.equal(rows.length,6)
  assert.equal(new Set(rows.map(r=>r.semnal_utc)).size,1)
  assert.deepEqual(rows.map(r=>r.net_usd),[.82,1,.64,.62,.714,.755])
  const sport=rows.find(r=>r.scenariu==='sport')!
  assert.equal(sport.cost_intrare_usd,4.12)
  assert.equal(sport.costuri_usd,.245)
  assert.equal(sport.cost_pct,null)
  const exact=base([f(0,.43),f(60,.4),f(75,.39),f(265,.5,{epoch:1})],'A')
  assert.equal(exact.net_usd,.82)
  const late=base([f(0,.43),f(60,.4),f(75,.39),f(265.001,.5)],'A')
  assert.equal(late.net_usd,null)
})

test('Carnet · lipsa ieșirii păstrează ambele limite ale rezultatului și toate intrările',()=>{
  const before=[f(0,.43),f(60,.4),f(65,.39)]
  const partial=[...before,f(245,.5,{bidSize:9}),f(246,.6)]
  const bad=base(partial,'A')
  assert.equal(bad.stare,'volum bid insuficient')
  assert.equal(bad.net_usd,null)
  assert.equal(bad.net_min_usd,-4.08)
  assert.equal(bad.net_max_usd,5.92)
  const rows=evaluateBooks([book(partial),book([...before,f(245,.50)],'2'),book([],'3')],'lot')
  const summary=summarizeOrders(rows)
  assert.deepEqual(summarizeOrders(rows),summary)
  const x=summary.find(r=>r.strategie==='A'&&r.scenariu==='baza')!
  assert.equal(x.meciuri,3)
  assert.equal(x.semnale,2)
  assert.equal(x.intrari,2)
  assert.equal(x.inchise,1)
  assert.equal(x.net_usd,null)
  assert.equal(x.roi_pct,null)
  assert.equal(x.net_inchise_usd,.82)
  assert.equal(x.net_min_usd,-3.26)
  assert.equal(x.net_max_usd,6.74)
  assert.equal(x.p_brut,.75)
  assert.equal(x.p_bonferroni,1)
  assert.ok(x.bootstrap_valide<x.bootstrap_total)
  assert.equal(summary.find(r=>r.strategie==='B')!.roi_min_pct,null)
})

test('Carnet · corecție pentru 4 teste, fără dublarea unui meci sau amestec între loturi',()=>{
  const win=[f(0,.43),f(60,.4),f(65,.39),f(245,.50)]
  const books=Array.from({length:8},(_,i)=>book(win,String(i)))
  const rows=evaluateBooks(books,'lot1').concat(evaluateBooks([book([])],'lot2'))
  const s=summarizeOrders(rows).find(r=>r.lot==='lot1'&&r.strategie==='A'&&r.scenariu==='baza')!
  assert.ok(Math.abs(s.p_bonferroni!-4/256)<1e-10)
  assert.equal(s.net_usd,6.56)
  assert.equal(s.bootstrap_min_pct,s.roi_pct)
  assert.throws(()=>evaluateBooks([...books,books[0]],'lot'),/singură/)
  assert.throws(()=>run([f(10,.2),f(5,.25)]),/ordonate/)
})

test('Carnet · la frecvența de un minut intrările au timpi separați față de loturile rapide',()=>{
  const history=book([f(0,.43),f(60,.4),f(120,.39),f(180,.4),f(300,.50),f(360,.49)])
  assert.equal(base(history.frames,'A').stare,'intrare fără observație')
  const rows=evaluateMinuteBooks([history],'1min').filter(r=>r.strategie==='A')
  assert.equal(rows[0].intarziere_s,60)
  assert.equal(rows[0].net_usd,.82)
  assert.equal(rows[4].intarziere_s,120)
  assert.equal(rows[4].net_usd,.62)
})

test('Carnet · validare la 5 și 60 s cu același semnal și opt teste per lot',()=>{
  const win=[f(0,.35),f(60,.39,{bidSize:20}),f(65,.4),f(120,.39),f(245,.51),f(300,.50)]
  const books=Array.from({length:8},(_,i)=>book(win,String(i)))
  const rows=evaluateValidationBooks(books,'CS')
  assert.equal(rows.length,8*4*7)
  const b=rows.filter(r=>r.strategie==='B')
  assert.equal(new Set(b.map(r=>r.semnal_utc)).size,1)
  assert.equal(b.find(r=>r.scenariu==='comparatie_60')!.net_usd,.82)
  assert.equal(b.find(r=>r.scenariu==='baza')!.net_usd,.816)
  for(const s of summarizeOrders(b)){
    if(s.scenariu==='baza'||s.scenariu==='comparatie_60')
      assert.ok(Math.abs(s.p_bonferroni!-8/256)<1e-10)
    else assert.equal(s.p_bonferroni,null)
  }
})

const skip=!existsSync(new URL('../date/depth/mlb-markets.csv',import.meta.url))&&'Eșantionul local lipsește.'
test('Carnet · calendar, coerență între scenarii și poziții incomplete pe arhiva Marketlens', {skip},()=>{
  const {loturi,jurnal,rezumate}=orderStudy()
  assert.deepEqual(loturi.map(l=>[l.lot,l.meciuri]),[['MLB',23],['NBA',6]])
  assert.equal(jurnal.length,29*4*6)
  const selections=new Map<string,string|null>()
  for(const r of jurnal){
    const key=r.market_id+r.strategie
    if(selections.has(key))assert.equal(r.semnal_utc,selections.get(key))
    selections.set(key,r.semnal_utc)
    if(r.intrare_utc){
      assert.equal(r.epoca_intrare,r.epoca_semnal)
      const gap=(Date.parse(r.intrare_utc)-Date.parse(r.semnal_utc!))/1000
      assert.ok(gap>=r.intarziere_s&&gap<=r.intarziere_s+10)
      assert.ok(r.volum_ask!>=10)
    }
    if(r.iesire_utc){
      const gap=(Date.parse(r.iesire_utc)-Date.parse(r.intrare_utc!))/1000
      assert.ok(gap>=180&&gap<=190&&r.volum_bid!>=10)
      assert.equal(r.net_usd,r.net_min_usd)
      assert.equal(r.net_usd,r.net_max_usd)
    }else assert.equal(r.net_usd,null)
  }
  for(const r of rezumate){
    if(!r.intrari||r.deschise)assert.equal(r.net_usd,null)
    if(r.intrari)assert.ok(Math.abs(r.net_max_usd!-r.net_min_usd!-10*r.deschise)<1e-8)
  }
  const b=rezumate.find(r=>r.lot==='NBA'&&r.strategie==='B'&&r.scenariu==='baza')!
  assert.deepEqual([b.inchise,b.deschise,b.net_inchise_usd,b.net_min_usd,b.net_max_usd],[3,1,.018,-7.02,2.98])
})

const skipPMXT=!existsSync(new URL('../date/depth-more/pmxt60.csv.gz',import.meta.url))&&'Arhiva PMXT lipsește.'
test('Carnet · intervale de un minut și schimbarea ipotezei de întârziere pe PMXT', {skip:skipPMXT},async()=>{
  const {moreBooks}=await import('../src/more-depth.ts')
  const books=moreBooks()
  assert.equal(books.length,11)
  const rows=evaluateMinuteBooks(books,'PMXT').filter(r=>r.strategie==='B')
  for(const r of rows.filter(r=>r.intrare_utc)){
    assert.equal(Date.parse(r.intrare_utc!)-Date.parse(r.semnal_utc!),r.intarziere_s*1000)
    assert.equal(Date.parse(r.iesire_utc!)-Date.parse(r.intrare_utc!),180_000)
  }
  const totals=summarizeOrders(rows)
  assert.equal(totals.find(r=>r.scenariu==='baza')!.net_usd,.698)
  assert.equal(totals.find(r=>r.scenariu==='intarziere')!.net_usd,-.862)
})

const skipValidation=!existsSync(new URL('../date/depth-more/extra.ready',import.meta.url))&&'Arhivele de validare lipsesc.'
test('Carnet · loturi Marketlens separate, fără dublarea meciurilor și fără ieșiri imputate', {skip:skipValidation},async()=>{
  const {sampleBooks}=await import('../src/more-depth.ts')
  const cs=sampleBooks('cs'),ufc=sampleBooks('ufc')
  assert.equal(cs.length,62)
  assert.equal(ufc.length,7)
  const rows=[...evaluateValidationBooks(cs,'CS'),...evaluateValidationBooks(ufc,'UFC')]
  assert.equal(new Set(rows.map(r=>r.market_id)).size,69)
  assert.equal(rows.length,69*4*7)
  const comparison=rows.filter(r=>r.strategie==='B'&&r.scenariu==='comparatie_60')
  for(const r of comparison){
    const active=rows.find(x=>x.market_id===r.market_id&&x.strategie==='B'&&x.scenariu==='baza')!
    assert.equal(r.semnal_utc,active.semnal_utc)
    if(!r.intrare_utc)continue
    const elapsed=Date.parse(r.intrare_utc)-Date.parse(r.semnal_utc!)
    assert.ok(elapsed>=60000&&elapsed<=70000)
  }
  const totals=summarizeOrders(comparison)
  const b=totals.find(r=>r.lot==='CS')!
  assert.deepEqual([b.intrari,b.inchise,b.net_inchise_usd,b.net_usd],[17,13,-4.3426,null])
  assert.equal(totals.find(r=>r.lot==='UFC')!.intrari,0)
})
