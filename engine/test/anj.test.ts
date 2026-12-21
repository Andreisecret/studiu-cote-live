import test from 'node:test'
import assert from 'node:assert/strict'
import {anjReference,anjSources} from '../src/anj.ts'

test('ANJ · denumirile Football-Data și The Odds API trimit la aceeași competiție',()=>{
  const leagues=[
    ['Ligue 1','soccer_france_ligue_one'],['Ligue 2','soccer_france_ligue_two'],
    ['Premier League','soccer_epl'],['Championship','soccer_efl_champ'],
    ['Bundesliga','soccer_germany_bundesliga'],['2. Bundesliga','soccer_germany_bundesliga2'],
    ['Serie A','soccer_italy_serie_a'],['Serie B','soccer_italy_serie_b'],
    ['La Liga','soccer_spain_la_liga'],['La Liga 2','soccer_spain_la_liga2'],
    ['Eredivisie','soccer_netherlands_eredivisie'],['Süper Lig','soccer_turkey_super_league']
  ]
  const labels=new Set<string>()
  for(const [name,key] of leagues){
    const ref=anjReference('soccer',name,'1x2|reg')
    assert.equal(ref,anjReference('soccer',key,'1x2|reg'))
    assert.match(ref,/^Potrivire documentară ANJ.*anexa 1.*anexa 2.*1N2MA.*fără validare juridică/)
    labels.add(ref)
  }
  assert.equal(labels.size,leagues.length)
  assert.equal(anjReference('soccer',' Ligue   1 ','1x2|reg'),anjReference('soccer','LIGUE 1','1x2|reg'))
})
test('ANJ · excepțiile de fază, sporturile și piețele neverificate rămân necunoscute',()=>{
  for(const league of ['Ligue 1 U19','Coupe de France','FA Cup','UEFA Conference League','Scottish League Two','Liga','__proto__','']){
    assert.match(anjReference('soccer',league,'1x2|reg'),/^Necunoscut ANJ/)
  }
  for(const market of ['1x2|theodds:h1','1x2|incl_ot','ah|reg|0','total|reg|2.5','btts|reg','1x2|reg|extra','']){
    assert.match(anjReference('soccer','Ligue 1',market),/^Necunoscut ANJ/)
  }
  assert.match(anjReference('americanfootball','Ligue 1','1x2|reg'),/^Necunoscut ANJ/)
  assert.match(anjReference('esports','soccer_epl','1x2|reg'),/^Necunoscut ANJ/)
})
test('ANJ · pentru ligile nord-americane verificăm separat sportul și perioada',()=>{
  for(const league of ['basketball_nba','basketball_wnba','icehockey_nhl','baseball_mlb','americanfootball_nfl']){
    const sport=league.split('_')[0]
    assert.match(anjReference(sport,league,'h2h|incl_ot'),/^Potrivire documentară ANJ/)
    assert.match(anjReference(sport,league,'h2h|reg'),/^Necunoscut ANJ/)
    assert.match(anjReference('soccer',league,'h2h|incl_ot'),/^Necunoscut ANJ/)
  }
  assert.equal(anjSources.filter(url=>url.includes('.pdf')).length,2)
  assert.ok(anjSources.every(url=>/^https:\/\/(www|ressources)\.anj\.fr\//.test(url)))
})
