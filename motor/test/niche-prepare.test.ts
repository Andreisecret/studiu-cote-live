import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {crc32} from 'node:zlib'
import {prepareNiche,readPilot} from '../src/niche-history.ts'
import {collect500,folder500,read500} from '../src/niche500.ts'
import {verifyPilot} from '../src/niche500-study.ts'
import {Store} from '../src/store.ts'
import type {Context} from '../src/types.ts'

// Un sezon fictiv într-o arhivă ZIP cu un singur CSV, fără acces la furnizori.
function season(){
  const data=Buffer.from(['Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,B365H,B365D,B365A',
    ...Array.from({length:35},(_,i)=>'E1,10/12/2026,16:00,H'+i+',A'+i+',1,0,2,3,4')].join('\n'))
  const name=Buffer.from('E1.csv'),local=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(20,4)
  local.writeUInt32LE(crc32(data),14)
  local.writeUInt32LE(data.length,18)
  local.writeUInt32LE(data.length,22)
  local.writeUInt16LE(name.length,26)
  central.writeUInt32LE(0x02014b50)
  central.writeUInt16LE(20,4)
  local.copy(central,6,4)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1,8)
  end.writeUInt16LE(1,10)
  end.writeUInt32LE(central.length+name.length,12)
  end.writeUInt32LE(local.length+name.length+data.length,16)
  return Buffer.concat([local,name,data,central,name,end])
}
const markets=[{sportId:10,marketId:101,marketName:'Full Time Result',marketLength:3,
  period:'fulltime',handicap:0,marketType:'1x2',playerProp:false,
  outcomes:['1','X','2'].map((outcomeName,i)=>({outcomeId:101+i,outcomeName}))}]
const fixtures=(first:boolean)=>Array.from({length:first?35:581},(_,i)=>{
  const date=first?'2026-12-10':'2026-12-01'
  return {fixtureId:'id10000018'+(first?100000:200000)+i,sportId:10,sportName:'Soccer',statusId:2,
    tournamentName:'Championship',participant1Name:'H'+i,participant2Name:'A'+i,
    startTime:date+'T16:00:00Z',trueStartTime:date+'T16:00:45Z',trueEndTime:date+'T17:51:00Z'}
})
function setup(t:TestContext){
  const temp=mkdtempDisposableSync(join(tmpdir(),'nisa-'))
  const root=temp.path,dir=join(root,'date')
  mkdirSync(dir)
  const db=new Store(join(dir,'cote.sqlite'))
  t.after(()=>{db.close();temp.remove()})
  const calls:URL[]=[]
  const sub={is_active:true,price:0,request_count:0,request_limit:100,
    bookmakers:{'unibet.fr':{},kalshi:{},polymarket:{}}}
  let time=Date.parse('2026-12-18T00:00Z')
  const ctx:Context={get:db.get,set:db.set,save:db.save,signal:new AbortController().signal,
    now:()=>time+=5000,log:()=>{},fetch:async url=>{
      const u=new URL(url)
      calls.push(u)
      if(u.href==='https://www.football-data.co.uk/mmz4281/2627/data.zip')return new Response(season())
      if(u.origin!=='https://api.oddspapi.io')throw Error('Host nepermis')
      if(u.pathname==='/v4/account')return Response.json({subscriptions:[sub]})
      if(u.pathname==='/v4/markets')return Response.json(markets)
      if(u.pathname==='/v4/fixtures')return Response.json(fixtures(u.searchParams.get('from')==='2026-12-08T00:00:00Z'))
      if(u.pathname==='/v4/historical-odds')return Response.json({bookmakers:{}})
      throw Error('Sursă neprevăzută')
    }}
  const prepare=()=>prepareNiche(ctx,db,'synthetic',root,5)
  const collect=(max:number)=>collect500(ctx,db,'synthetic',root,5,max)
  return {db,ctx,root,calls,sub,prepare,collect}
}

test('pornire fără date · sezon unic, 35 de arhive, 581 candidați fără pilot și reluare din cache',async t=>{
  const {db,root,calls,prepare,collect}=setup(t)
  await assert.rejects(collect(530),/niche-prepare/)
  assert.equal(calls.length,0)
  await prepare()
  assert.deepEqual(calls.slice(0,4).map(u=>u.pathname),['/mmz4281/2627/data.zip','/v4/account','/v4/markets','/v4/fixtures'])
  assert.equal(calls.length,4+35*3)
  assert.equal(db.get('papi:budget').remaining,98)
  const pilot=readPilot(root)
  assert.equal(pilot.length,35)
  assert.ok(pilot.every(c=>c.match.actualStart===c.match.start+45000&&c.market==='1x2|reg'))
  assert.throws(()=>verifyPilot(root),/nu este reprodus fidel/)
  calls.length=0
  await prepare()
  assert.deepEqual(calls.map(u=>u.pathname),['/v4/account'])
  await collect(1)
  assert.equal(calls[2].searchParams.get('from'),'2026-11-30T00:00:00Z')
  assert.equal(calls[2].searchParams.get('to'),'2026-12-08T00:00:00Z')
  assert.equal(db.get('papi:budget').remaining,97)
  const read=(name:string)=>JSON.parse(readFileSync(join(folder500(root),name+'.json'),'utf8'))
  const list=read('catalog'),plan=read('plan')
  assert.equal(list.length,581)
  assert.deepEqual(plan.exclusions,pilot.map(c=>c.fixtureId))
  assert.ok(plan.ids.every((id:string)=>!plan.exclusions.includes(id)))
  assert.equal(plan.target,500)
  assert.deepEqual(plan.delays,[5,10,20])
  assert.equal(plan.grid,40)
  assert.deepEqual(read500(root,list[0])?.quotes,[])
  calls.length=0
  await collect(2)
  assert.equal(calls.length,5)
  assert.ok(calls.slice(1).every(u=>u.searchParams.get('fixtureId')===list[1].fixtureId))
})
test('rezerva se păstrează la reluare, iar un abonament plătit nu permite cereri de catalog',async t=>{
  const {db,root,sub,calls,prepare}=setup(t)
  sub.price=1
  await assert.rejects(prepare(),/cont gratuit/)
  assert.equal(calls.length,2)
  sub.price=0
  sub.request_limit=6
  await assert.rejects(prepare(),/Rezerva/)
  assert.equal(db.get('papi:budget').remaining,5)
  assert.equal(calls.at(-1)?.pathname,'/v4/markets')
  await assert.rejects(prepare(),/Rezerva/)
  assert.equal(calls.at(-1)?.pathname,'/v4/account')
  assert.equal(existsSync(join(root,'date','nisa','lot.json')),false)
})
test('Football-Data la limită oprește pregătirea înaintea cererilor OddsPapi',async t=>{
  const {root,ctx,calls,prepare}=setup(t)
  const dir=join(root,'date','cache')
  mkdirSync(dir)
  writeFileSync(join(dir,'requests.json'),JSON.stringify([ctx.now(),ctx.now()]))
  await assert.rejects(prepare(),/Football-Data/)
  assert.equal(calls.length,0)
})
test('pilot întrerupt · lotul rămâne fix și reluarea sare peste prima arhivă completă',async t=>{
  const {root,ctx,calls,prepare,collect}=setup(t)
  const normal=ctx.fetch
  let history=0
  ctx.fetch=async url=>{
    if(new URL(url).pathname==='/v4/historical-odds'&&++history===4)return Response.json({},{status:503})
    return normal(url)
  }
  await assert.rejects(prepare(),/HTTP 503/)
  const plan=join(root,'date','nisa','lot.json'),fixed=readFileSync(plan,'utf8')
  const first=JSON.parse(fixed)[0].fixtureId
  calls.length=0
  await assert.rejects(collect(530),/incompletă/)
  assert.equal(calls.length,0)
  await prepare()
  assert.equal(readFileSync(plan,'utf8'),fixed)
  assert.equal(calls.length,1+34*3)
  assert.ok(calls.every(u=>u.searchParams.get('fixtureId')!==first))
  assert.equal(readPilot(root).length,35)
})
test('plafonul pe catalog oprește reîncercarea după HTTP 429 înainte de consumarea unui alt credit',async t=>{
  const {db,ctx,calls,prepare}=setup(t)
  const normal=ctx.fetch
  ctx.fetch=async url=>{
    if(new URL(url).pathname!=='/v4/markets')return normal(url)
    calls.push(new URL(url))
    return Response.json({error:{code:'RATE_LIMITED',retryMs:10}},{status:429})
  }
  await assert.rejects(prepare(),/plafonul local/)
  assert.equal(calls.filter(u=>u.pathname==='/v4/markets').length,1)
  assert.equal(db.get('papi:budget').remaining,99)
})
