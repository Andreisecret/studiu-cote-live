import test from 'node:test'
import type {TestContext} from 'node:test'
import assert from 'node:assert/strict'
import * as sqlite from 'node:sqlite'
import {indexFinals} from '../src/niche-finals.ts'
import type {Market,Match} from '../src/types.ts'

const Database=(sqlite as typeof sqlite & {Database?:typeof sqlite.DatabaseSync}).Database??sqlite.DatabaseSync
const start=Date.parse('2026-12-08T19:45:00Z')
const local:Match={id:'fd:2627:E1:08/12/2026:QPR:Wolves',sport:'soccer',league:'Championship',
  start,finished:true,home:'QPR',away:'Wolves'}
const fixture:Match={...local,id:'papi:id1000001812345',actualStart:start+50000,
  home:'Queens Park Rangers',away:'Wolverhampton Wanderers'}
const result:Market={id:'1x2|reg',outcomes:['H','D','A'],results:{H:'LOSE',D:'WIN',A:'LOSE'}}
function setup(t:TestContext){
  const db=new Database(':memory:')
  t.after(()=>db.close())
  db.exec('CREATE TABLE events(id TEXT,meta TEXT);CREATE TABLE markets(event TEXT,name TEXT,meta TEXT)')
  function add(m:Match,market?:Market){
    db.prepare('INSERT INTO events VALUES(?,?)').run(m.id,JSON.stringify(m))
    if(market)db.prepare('INSERT INTO markets VALUES(?,?,?)').run(m.id,market.id,JSON.stringify(market))
  }
  return {db,add}
}
test('Decontare 1X2 · egal după timp regulamentar, identitate prin aliasuri explicite, fără scrieri',t=>{
  const {db,add}=setup(t)
  add(local,result)
  const before=db.prepare('SELECT total_changes() AS n').get()!.n
  const lookup=indexFinals(db)
  assert.deepEqual(lookup(fixture),{winner:'D',id:local.id})
  assert.equal(db.prepare('SELECT total_changes() AS n').get()!.n,before)
  for(const changes of [{home:'Queens Park'},{away:'Wolves U21'},{home:fixture.away,away:fixture.home},
    {sport:'esoccer'},{start:start+86400000},{start:start+60000},{league:'Scottish Championship'},
    {id:'papi:id1000004412345'},{finished:false},{finished:undefined}]){
    assert.equal(lookup({...fixture,...changes}),undefined)
  }
})
test('Decontare 1X2 · refuză dublura chiar dacă o singură înregistrare are scor',t=>{
  const {db,add}=setup(t)
  add(local,result)
  add({...local,id:'fd:2627:E1:copy'})
  assert.equal(indexFinals(db)(fixture),undefined)
})
test('Decontare 1X2 · ignoră alți furnizori, alte perioade, piețe conflictuale și verdicte incomplete',t=>{
  for(const market of [{...result,id:'1x2|first-half'},{...result,comparable:false},
    {...result,results:{H:'WIN',D:'UNDECIDED',A:'LOSE'} as const},
    {...result,results:{H:'WIN',D:'WIN',A:'LOSE'} as const}]){
    const {db,add}=setup(t)
    add(local,market)
    add({...local,id:'theodds:123'},result)
    assert.equal(indexFinals(db)(fixture),undefined)
  }
})
test('Decontare 1X2 · ligă cu denumire alternativă și diacritice, fără confuzie cu alt campionat',t=>{
  const {db,add}=setup(t)
  const id='fd:2627:T1:example'
  add({...local,id,league:'Süper Lig',home:'Kasimpasa',away:'Amedspor'},
    {...result,results:{H:'WIN',D:'LOSE',A:'LOSE'}})
  const game={...fixture,id:'papi:id1000005212222',league:'Super Lig',
    home:'Kasımpaşa Istanbul',away:'Amed Sportif Faaliyetler'}
  assert.deepEqual(indexFinals(db)(game),{winner:'H',id})
})
test('Decontare 1X2 · aliasuri ale celor șapte competiții, cu prefix și divizie distincte',t=>{
  const {db,add}=setup(t)
  const rows=[
    ['id10000018','E1','Championship','Championship','Preston','Stoke','Preston North End','Stoke City'],
    ['id10000044','D2','2. Bundesliga','2. Bundesliga','Osnabruck','Cottbus','VfL 1899 Osnabrück','Energie Cottbus'],
    ['id10000185','G1','Super League Greece','Super League','PAOK','Kifisia','PAOK Thessaloniki','AE Kifisia FC'],
    ['id10000036','SC0','Scottish Premiership','Premiership','St Johnstone','Rangers','St. Johnstone FC','Glasgow Rangers'],
    ['id10000054','SP2','La Liga 2','LaLiga 2','Celta B','Sociedad B','RC Celta Fortuna','Real Sociedad San Sebastian B'],
    ['id10000038','B1','Jupiler Pro League','Pro League','St. Gilloise','Mechelen','Union Saint-Gilloise','Yellow-Red KV Mechelen'],
    ['id10000052','T1','Süper Lig','Super Lig','Buyuksehyr','Goztep','Istanbul Basaksehir','Goztepe Izmir']
  ]
  for(const [,d,league,,home,away] of rows){
    add({...local,id:'fd:2627:'+d+':123',league,home,away},result)
  }
  const lookup=indexFinals(db)
  for(const [prefix,d,,league,,,home,away] of rows){
    const game={...fixture,id:'papi:'+prefix+'123456',league,home,away}
    assert.deepEqual(lookup(game),{winner:'D',id:'fd:2627:'+d+':123'})
    assert.equal(lookup({...game,id:'papi:id10000999123456'}),undefined)
    assert.equal(lookup({...game,start:game.start+3600000}),undefined)
    assert.equal(lookup({...game,away:away+' II'}),undefined)
  }
})
