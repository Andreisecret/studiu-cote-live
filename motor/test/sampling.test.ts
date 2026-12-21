import test from 'node:test'
import type {TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {Store} from '../src/store.ts'
import {candidates} from '../src/sampling.ts'
import {papiSeries} from '../src/papiModel.ts'
import type {PapiDefinition} from '../src/papiModel.ts'

const time=Date.parse('2026-03-03T17:00:00Z')
const archive='papi:fixtures:archive:2026-03-03'
const sports=new Map([[11,['basketball','NBA']],[15,['icehockey','NHL']],
  [14,['americanfootball','NFL']],[10,['soccer','Ligue 1']]])
function fixture(fixtureId:string,sportId:number,offset=0){
  const [sport,league]=sports.get(sportId)!
  const start=time+offset
  const match={id:'papi:'+fixtureId,sport,league,start,actualStart:start+120_000,end:start+7_200_000,
    finished:true,home:'Paris Saint-Germain',away:'Olympique de Marseille'}
  return {fixtureId,sportId,match}
}
function market(sportId:number):PapiDefinition{
  const soccer=sportId===10
  const marketId=sportId*10+1
  const names=soccer?['1','X','2']:['1','2']
  return {sportId,marketId,marketName:soccer?'Full Time Result':sportId===15?
    'Winner (incl. overtime and penalties)':'Winner (incl. overtime)',
    handicap:0,playerProp:false,period:soccer?'fulltime':'result',
    marketType:soccer?'1x2':'moneyline',marketLength:names.length,
    outcomes:names.map((outcomeName,i)=>({outcomeId:marketId+i,outcomeName}))}
}
function database(t:TestContext){
  const db=new Store(':memory:')
  t.after(()=>db.close())
  db.set('papi:catalog',{markets:[...sports.keys()].map(market)})
  return db
}
test('catalogul extins este izolat și nu reintroduce meciuri în studiul inițial',t=>{
  const db=database(t)
  db.set(archive,{items:[fixture('id1',11)]})
  db.set('papi:fixtures:archive:lot-2026-03-03-11',{items:[fixture('id1',11),fixture('id2',11)]})
  assert.deepEqual(candidates(db).map(c=>c.fixtureId),['id1'])
  assert.deepEqual(candidates(db,true).map(c=>c.fixtureId),['id1','id2'])
})
test('Eșantion · ordinea și excluderile sunt stabile la reluare și la schimbarea rezultatelor',t=>{
  const db=database(t)
  const items=[fixture('h2',15),fixture('b2',11),fixture('a',14),fixture('h1',15),fixture('b1',11),
    fixture('b0',11,-1),fixture('id1100013273719948',11),fixture('id1500023472909962',15)]
  db.set(archive,{items})
  const before=db.db.prepare('SELECT total_changes() AS n').get()!.n
  const found=candidates(db)
  assert.equal(db.db.prepare('SELECT total_changes() AS n').get()!.n,before)
  assert.deepEqual(found.map(c=>c.fixtureId),['b0','b1','h1','a','b2','h2'])
  const c=found[0]
  db.save({source:'oddspapi',series:[{match:c.match,market:{id:c.market,outcomes:['H','A'],
    results:{H:'LOSE',A:'WIN'}},quotes:[{book:'pmu.fr',role:'fr',at:time-60_000,
      phase:'pre',active:true,odds:2,outcome:'A'}]}]})
  db.set(archive,{items:items.reverse()})
  db.set(archive+'-dup',{items})
  assert.deepEqual(candidates(db),found)
})
test('Eșantion · fără meciuri incomplete, simulări sau piețe cu altă perioadă',t=>{
  const db=database(t)
  const items=['late','end','start','league','sport','period'].map((id,i)=>fixture(id,i===5?15:11))
  items[0].match.finished=false
  items[1].match.end=items[1].match.actualStart
  items[2].match.actualStart=0
  items[3].match.league='NBA SRL'
  items[4].match.sport='ebasketball'
  db.set(archive,{items})
  db.set('papi:fixtures:pre:2026-03-03',{items:[fixture('pre',11)]})
  db.set('papi:catalog',{markets:[market(11),{...market(15),period:'fulltime'}]})
  assert.deepEqual(candidates(db),[])
  db.set('papi:catalog',{markets:[market(15),{...market(15),marketId:165}]})
  assert.deepEqual(candidates(db),[])
  db.set('papi:catalog',undefined)
  assert.deepEqual(candidates(db),[])
})
test('Eșantion · fotbalul verifică ambele cluburi din liga omonimă și transmite definițiile către papiSeries',t=>{
  const db=database(t)
  const wrongCountry=fixture('wrong',10)
  wrongCountry.match.home='Alt club'
  db.set(archive,{items:[fixture('nba',11),fixture('nhl',15),fixture('nfl',14),fixture('fr',10),wrongCountry]})
  assert.equal(candidates(db).length,3)
  db.save({source:'football-data',series:[{match:{...fixture('ref',10).match,id:'fd:ref',
    home:'Paris SG',away:'Marseille'},market:{id:'1x2|reg',outcomes:['H','D','A']},quotes:[]}]})
  const list=candidates(db)
  assert.deepEqual(list.map(x=>[x.marketId,x.outcomeIds]),[
    ['111',['111','112']],['151',['151','152']],['141',['141','142']],['101',['101','102','103']]])
  for(const c of list){
    const outcomes=Object.fromEntries(c.outcomeIds.map(id=>[id,{players:{'0':[
      {price:2,active:true,createdAt:new Date(time-60_000).toISOString()}]}}]))
    const data={bookmakers:{'pmu.fr':{markets:{[c.marketId]:{outcomes}}}}}
    const {series}=papiSeries(c.match,new Map([[c.marketId,c.definition]]),data,null)
    assert.equal(series[0].market.id,c.market)
    assert.equal(series[0].market.comparable,true)
    assert.equal(series[0].quotes.length,c.outcomeIds.length)
  }
})
