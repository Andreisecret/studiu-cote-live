import test from 'node:test'
import assert from 'node:assert/strict'
import {fetchScoreReference,scoreLookup} from '../src/score-reference.ts'
import type {Match} from '../src/types.ts'

const start=Date.parse('2026-11-24T00:00:00Z')
const match:Match={id:'papi:123',sport:'icehockey',league:'NHL',start,actualStart:start+470000,
  home:'Montreal Canadiens',away:'Boston Bruins',finished:true}
const game={MatchNumber:23,DateUtc:'2026-11-24 00:00:00Z',HomeTeam:'Montréal Canadiens',
  AwayTeam:'Boston Bruins',HomeTeamScore:3,AwayTeamScore:4,Winner:'Boston Bruins'}
const archive={league:'NHL' as const,url:'https://fixturedownload.com/feed/json/nhl-2026',
  at:'2026-12-19T10:00:00Z',terms:'https://fixturedownload.com/terms',credit:'Fixture Download',games:[game]}

test('Scoruri · acceptă ora programată UTC exactă și diacriticele, fără confuzie cu startul efectiv',()=>{
  const score=scoreLookup([archive])
  assert.deepEqual(score(match),{start,source:archive.url,homeScore:3,awayScore:4,results:{H:'LOSE',A:'WIN'}})
  for(const changed of [{finished:false},{league:'NBA'},{sport:'soccer'},{start:start+60000},
    {start:match.actualStart!},{home:match.away,away:match.home},{home:'Canadiens'}]){
    assert.equal(score({...match,...changed}),undefined)
  }
})
test('Scoruri · respinge dublurile, câștigătorii contradictorii și scorurile neconfirmate',()=>{
  assert.equal(scoreLookup([archive,archive])(match),undefined)
  for(const change of [{Winner:game.HomeTeam},{Winner:''},{HomeTeamScore:4},{HomeTeamScore:-1},
    {HomeTeamScore:null},{AwayTeamScore:4.2},{DateUtc:'2026-11-24 00:00:00'}]){
    assert.equal(scoreLookup([{...archive,games:[{...game,...change}]}])(match),undefined)
  }
})
test('Scoruri · egalitatea NFL nu devine victorie pentru oaspeți',()=>{
  const nfl={...archive,league:'NFL' as const,url:'https://fixturedownload.com/feed/json/nfl-2026',
    games:[{...game,HomeTeamScore:21,AwayTeamScore:21,Winner:''}]}
  assert.equal(scoreLookup([nfl])({...match,sport:'americanfootball',league:'NFL'}),undefined)
})
test('Scoruri · un singur flux fără chei, perioadă UTC semi-deschisă și fără persistare',async t=>{
  const stub=t.mock.method(globalThis,'fetch',async(url:string)=>{
    assert.equal(url,archive.url)
    return Response.json([{...game,DateUtc:'2026-11-23 23:59:59Z'},
      {...game,HomeTeamScore:5,Winner:game.HomeTeam},{...game,DateUtc:'2026-11-25 00:00:00Z'}])
  })
  const batch=await fetchScoreReference('NHL',start,start+86400000)
  assert.equal(batch.games.length,1)
  const lookup=scoreLookup([batch])
  assert.deepEqual(lookup(match)?.results,{H:'WIN',A:'LOSE'})
  assert.equal(stub.mock.callCount(),1)
})
