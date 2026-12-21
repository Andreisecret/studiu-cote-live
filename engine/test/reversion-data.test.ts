import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {copyFileSync,mkdtempDisposableSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {downloadReversion,readQuotes} from '../src/reversion-data.ts'
import type {Context} from '../src/types.ts'
import {Store} from '../src/store.ts'

const start=Date.parse('2026-12-01T10:00:00Z')
const stamp=(t:number)=>new Date(start+t*1000).toISOString()
const match={sport:'basketball',league:'NBA',id:'papi:id1',start,actualStart:start,end:start+800000,home:'Nord',away:'Sud',finished:true}
const definition={marketId:111,marketName:'Winner (incl. overtime)',marketLength:2,marketType:'moneyline',period:'result',sportId:11,playerProp:false,
  outcomes:[{outcomeId:111,outcomeName:'1'},{outcomeId:112,outcomeName:'2'}]}
const item={fixtureId:'id1',sportId:11,match,definition,market:'h2h|incl_ot',marketId:'111',outcomeIds:['111','112']}
function setup(t:TestContext,price=0){
  const dir=mkdtempDisposableSync(join(tmpdir(),'reversie-cache-'))
  const db=new Store(':memory:'),urls:string[]=[]
  t.after(()=>{db.close();dir.remove()})
  for(const name of ['reversie.json','experimente.json'])copyFileSync(new URL('../'+name,import.meta.url),join(dir.path,name))
  const base=join(dir.path,'date','reversie')
  mkdirSync(base,{recursive:true})
  writeFileSync(join(base,'lot.json'),JSON.stringify([item]))
  let now=Date.parse('2026-12-19T15:00:00Z')
  const outcome=(away:boolean)=>({players:{'0':[[0,.61],[60,.5],[66,.51]].map(([s,p])=>({
    createdAt:stamp(s),price:1/(away?1-p:p),active:true
  }))}})
  const quote={markets:{'111':{outcomes:{'111':outcome(false),'112':outcome(true)}}}}
  const ctx:Context={now:()=>now+=10_000,set:db.set,get:db.get,log:()=>{},save:()=>{},signal:new AbortController().signal,
    fetch:async raw=>{
      const url=new URL(raw)
      const route=url.pathname.split('/').pop()!
      urls.push(route)
      if(route==='account')return Response.json({subscriptions:[{price,is_active:true,request_count:0,request_limit:250,
        bookmakers:{'bwin.fr':true,pmu:true,'unibet.fr':true}}]})
      if(route==='historical-odds'){
        if(url.searchParams.has('outcomeId')||url.searchParams.has('active'))throw Error('Incorrect selection')
        return Response.json({id1:{fixtureId:'id1',bookmakers:{'bwin.fr':quote,pmu:quote,other:quote}}})
      }
      if(route==='settlements')return Response.json({fixtureId:'id1',markets:{'111':{outcomes:{
        '111':{players:{'0':{result:'WIN'}}},'112':{players:{'0':{result:'LOSE'}}}
      }}}})
      throw Error('Unexpected request')
    }}
  const call=()=>downloadReversion(ctx,db,'synthetic',dir.path,1,5)
  return {db,urls,call,base,root:dir.path}
}
test('one historical request returns both sides from only the approved operators, resumable without re-downloading',async t=>{
  const {urls,call,base}=setup(t)
  await call()
  assert.deepEqual(urls,['account','historical-odds','settlements'])
  const q=readQuotes(base,item)!
  assert.equal(q.length,12)
  assert.deepEqual(new Set(q.map(x=>x.book)),new Set(['bwin.fr','pmu.fr']))
  assert.deepEqual(new Set(q.map(x=>x.outcome)),new Set(['H','A']))
  assert.equal(JSON.parse(readFileSync(join(base,'id1','complete.json'),'utf8')).market.results.H,'WIN')
  await call()
  assert.deepEqual(urls,['account','historical-odds','settlements','account'])
})
test('using a matched final result does not spend a settlement credit',async t=>{
  const {urls,call,base,root}=setup(t)
  const ref=join(root,'date','score-reference')
  mkdirSync(ref)
  writeFileSync(join(ref,'NBA.json'),JSON.stringify({league:'NBA',url:'https://fixturedownload.com/feed/json/nba-2026',
    games:[{DateUtc:stamp(0).replace('.000Z','Z'),HomeTeam:'Nord',AwayTeam:'Sud',HomeTeamScore:111,AwayTeamScore:112,Winner:'Sud'}]}))
  await call()
  assert.deepEqual(urls,['account','historical-odds'])
  const info=JSON.parse(readFileSync(join(base,'id1','complete.json'),'utf8'))
  assert.equal(info.source,'Fixture Download')
  assert.equal(info.market.results.H,'LOSE')
})
test('a paid subscription or modified plan blocks every historical request',async t=>{
  const paid=setup(t,5),changed=setup(t)
  await assert.rejects(paid.call(),/gratuit/)
  assert.deepEqual(paid.urls,['account'])
  writeFileSync(join(changed.root,'experimente.json'),'{}')
  await assert.rejects(changed.call(),/Protocol/)
  assert.deepEqual(changed.urls,[])
})