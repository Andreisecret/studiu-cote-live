import test from 'node:test'
import assert from 'node:assert/strict'
import {Store} from '../src/store.ts'
import {matchRetail} from '../src/single.ts'
import {summarizeStudy} from '../src/study.ts'
import type {Decision} from '../src/strategy.ts'

test('Diferențiere între meciul real, simulare, juniori, dubluri și data locală',()=>{
  const db=new Store(':memory:')
  try{
    const fixture=(fixtureId:string,league:string)=>({fixtureId,match:{home:'ACF Fiorentina',away:'Bologna FC',
      sport:'soccer',league,start:Date.parse('2026-12-19T23:15:00Z')}})
    const actual=fixture('id1','Serie A')
    const objects=[fixture('id2','Serie A SRL'),actual,fixture('id3','Primavera 1')]
    db.set('papi:fixtures:pre:one',{items:objects})
    const find=(day='2026-12-20')=>matchRetail(db,'Fiorentina','Bologna','Serie A',day)
    assert.equal(find().fixtureId,'id1')
    assert.throws(()=>find('2026-12-19'))
    db.set('papi:fixtures:pre:two',{items:[actual]})
    assert.equal(find().fixtureId,'id1')
    db.set('papi:fixtures:pre:three',{items:[fixture('id4','Serie A')]})
    assert.throws(()=>find())
  }finally{db.close()}
})

test('Un rezultat lipsă nu este eliminat din profitul raportat și o intrare neacoperită suportă pierderea',()=>{
  const covered={entry:100,signal:50,net:1,hold:6,stake:9,state:'acoperit',costs:.1} as Decision
  const open={entry:300,signal:250,net:-4,hold:-4,stake:4,state:'deschis',costs:0} as Decision
  const unknown={...open,net:null,hold:null}
  const x=summarizeStudy([covered,open])
  assert.equal(x.net,-3)
  assert.equal(x.delta,-5)
  assert.equal(x.roi,-3/13)
  assert.equal(x.held,1)
  assert.equal(x.low,null)
  const y=summarizeStudy([covered,unknown])
  assert.equal(y.unknown,1)
  assert.equal(y.net,null)
  assert.equal(y.roi,null)
  assert.equal(summarizeStudy([]).roi,null)
})