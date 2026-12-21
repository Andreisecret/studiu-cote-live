import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {tennisStudy,moreBooks,sampleBooks} from '../src/more-depth.ts'

const local=(file:string)=>existsSync(new URL('../date/depth-more/'+file,import.meta.url))
test('Marketlens · câștigătorul confruntării, date reale Counter-Strike și UFC',
  {skip:!local('extra.ready')},()=>{
    const cs=sampleBooks('cs'),ufc=sampleBooks('ufc'),all=[...cs,...ufc]
    assert.equal(cs.length,62)
    assert.equal(ufc.length,7)
    assert.equal(new Set(all.map(b=>b.market_id)).size,69)
    assert.equal(new Set(all.map(b=>b.meci+b.start_utc)).size,69)
    assert.equal(cs.reduce((s,b)=>s+b.reconciliate,0),10832)
    assert.equal(ufc.reduce((s,b)=>s+b.reconciliate,0),2496)
    assert.match(ufc[0].meci,/, Early Prelims\)/)
    for(const b of all){
      assert.ok(b.reconciliate>0)
      assert.ok(b.frames.length>0&&b.frames[0].at>=Date.parse(b.start_utc))
      assert.ok(b.frames.every((f,i)=>!i||f.at>b.frames[i-1].at))
    }
  })

test('PMXT · un contract pe meci, fără cadre reportate peste golurile din serie',
  {skip:!local('pmxt60.csv.gz')},()=>{
    const books=moreBooks()
    assert.equal(new Set(books.map(b=>b.meci)).size,11)
    assert.equal(books.length,11)
    let active=0,frames=0
    for(const book of books){
      for(const [i,f] of book.frames.entries()){
        frames++
        assert.ok(f.at>Date.UTC(2026,5,27)&&f.at<=Date.UTC(2026,5,28))
        const prev=book.frames[i-1]
        if(prev){
          assert.ok(f.at>prev.at)
          if(f.at-prev.at>60000||!f.bidSize)assert.ok(f.epoch>prev.epoch)
        }
        if(!f.bidSize){assert.equal(f.askSize,0);continue}
        assert.ok(f.bid>0&&f.ask>f.bid&&f.ask<1&&f.bidSize>0&&f.askSize>0)
        active++
      }
    }
    assert.equal(frames,10828)
    assert.equal(active,10646)
  })

test('Tenis · timpi, spread, costuri, scenarii și poziții incomplete pe arhiva publicată',
  {skip:!local('tennis-data.csv.gz')},()=>{
    const {result,games}=tennisStudy()
    assert.equal(result.catalog,2230)
    assert.equal(result.matches,1330)
    assert.equal(result.validQuotes,372074)
    assert.equal(result.cutoff,'2026-08-03')
    for(const lot of [result,...result.additional]){
      const usable=games.filter(g=>g.lot===lot.lot&&g.usable)
      assert.equal(new Set(usable.map(g=>g.match+g.day)).size,lot.matches)
      assert.equal(lot.summary.length,24)
      for(const g of usable){
        for(const s of g.narrow){
          assert.ok(s.signal.ask-s.signal.bid<=.02000001)
          if(s.wideEntry){
            assert.ok(s.wideEntry.ask-s.wideEntry.bid>.02)
            assert.equal(s.entry,undefined)
            assert.equal(s.exit,undefined)
          }
          if(s.entry)assert.ok(s.entry.ask-s.entry.bid<=.02000001)
        }
        assert.equal(new Set(g.signals.map(s=>s.strategy)).size,g.signals.length)
        for(const {signal,ref,entry,exit,strategy} of g.signals){
          const change=(signal.ask+signal.bid-ref.ask-ref.bid)/2
          assert.ok((strategy==='plus3'?change:-change)>=.03-1e-10)
          assert.ok(signal.t-ref.t>=120000&&signal.t-ref.t<=150000)
          if(entry)assert.ok(entry.t-signal.t>=120000&&entry.t-signal.t<=150000)
          if(exit)assert.ok(exit.t-entry!.t>=360000&&exit.t-entry!.t<=390000)
          for(const row of [ref,signal,entry,exit])if(row){
            assert.equal(row.segment,signal.segment)
            assert.ok(row.t<Date.parse(g.day)&&row.t>=Date.parse(g.day)-86400000)
          }
        }
      }
      for(const r of lot.summary){
        assert.equal(r.entries,r.complete+r.missingExits)
        assert.equal(r.signals,r.entries+r.missingEntry)
        if(!r.complete)continue
        assert.ok(r.worstNet!<=r.net!&&r.bestNet!>=r.net!)
        assert.ok(Math.abs(r.midpointChange!-(r.entrySpread!+r.exitSpread!)/2-r.gross!/r.complete)<2e-8)
        if(r.fee===0)assert.equal(r.net,r.gross)
        if(r.complete<30)assert.equal(r.low,null)
        else assert.ok(r.low!<=r.high!)
      }
    }
    const hold=result.summary.filter(r=>r.fee===.02&&r.split==='holdout')
    assert.deepEqual(hold.map(r=>[r.complete,r.missingExits,r.net]),[[111,3,-17.4642],[121,3,-19.692]])
    assert.ok(games.some(g=>g.narrow.some(s=>s.exit&&s.exit.ask-s.exit.bid>.02000001)))
    const narrow=result.diagnostic.summary.filter(r=>r.split==='holdout'&&r.lot==='ATP-WTA')
    assert.deepEqual(narrow.map(r=>[r.entries,r.complete,r.abstainWide]),[[50,50,4],[57,56,2]])
  })
