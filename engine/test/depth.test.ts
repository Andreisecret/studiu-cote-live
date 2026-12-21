import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readHistory,study} from '../src/depth.ts'

test('Profunzime · un fișier trunchiat nu produce cotații',()=>{
  assert.throws(()=>readHistory(Buffer.alloc(0)),/incomplet/)
})

const skip=!existsSync(new URL('../date/depth/mlb-markets.csv',import.meta.url))&&'Eșantionul local Marketlens lipsește.'
test('Profunzime · reconciliere și simulare pe eșantioanele istorice Marketlens', {skip},()=>{
  const rows=study()
  assert.equal(rows.length,29)
  assert.equal(new Set(rows.map(r=>r.market_id)).size,29)
  assert.equal(rows.reduce((s,r)=>s+r.reconciliate,0),1046)
  let net=0,count=0,pending=0
  for(const r of rows){
    if('cost_intrare_usd' in r&&r.cost_intrare_usd!=null&&r.net_usd==null)pending++
    if(r.stare!=='simulare completă'){
      assert.equal(r.net_usd,undefined)
      continue
    }
    assert.ok(r.volum_ask!>=10&&r.volum_bid!>=10)
    const gap=(a:string,b:string)=>Date.parse(a)-Date.parse(b)
    const history=gap(r.semnal_utc!,r.ref_utc!)
    const delay=gap(r.intrare_utc!,r.semnal_utc!)
    const hold=gap(r.iesire_utc!,r.intrare_utc!)
    assert.ok(history>=60000&&history<=70000)
    assert.ok(delay>=5000&&delay<=15000)
    assert.ok(hold>=60000&&hold<=70000)
    assert.ok(r.mid_semnal!-r.mid_ref!>=.03-1e-10)
    assert.ok(Math.abs(r.net_usd!-10*(r.bid!*.98-r.ask!*1.02))<1e-8)
    net+=r.net_usd!
    count++
  }
  assert.equal(count,9)
  assert.equal(pending,3)
  assert.equal(net.toFixed(3),'-1.466')
  // The same pairing has two distinct starts. Only the earlier market offers
  // enough size at the first qualifying observation.
  const tampa=rows.filter(r=>r.selectie==='Tampa Bay Rays')
  assert.equal(tampa.length,2)
  assert.equal(tampa[0].net_usd,-.13)
  assert.equal(tampa[1].volum_ask,5)
  assert.equal(tampa[1].stare,'volum ask insuficient')
})
