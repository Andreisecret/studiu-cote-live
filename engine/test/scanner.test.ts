import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {reportScanner,scan} from '../src/scanner.ts'
import {configFor,asBoard,snapshots} from '../src/outlier-feed.ts'
import type {Context} from '../src/types.ts'
const start=Date.parse('2026-03-19T13:00:00Z')
const league='soccer_efl_champ'
const iso=(x:number)=>new Date(x).toISOString()
const away='=1+2'
const home='<svg onload="throw 1">'
function f(now:number){
  const book=(key:string,h:number)=>({key,markets:[{key:'h2h',last_update:iso(now),outcomes:[
    {name:home,price:h,bet_limit:200},{name:'Draw',price:4,bet_limit:100},{name:away,price:4,bet_limit:100}]}]})
  return {id:'sample1',sport_key:league,commence_time:iso(start),home_team:home,away_team:away,
    bookmakers:[book('unibet_fr',2),book('pinnacle',1.01),book('unibet_uk',3),book('kalshi',2.5)]}
}
function fake(t:TestContext){
  const dir=mkdtempDisposableSync(join(tmpdir(),'cote-scan-'))
  t.after(()=>dir.remove())
  const root=dir.path
  mkdirSync(join(root,'date'))
  const config=JSON.parse(readFileSync(new URL('../scanner.json',import.meta.url),'utf8'))
  writeFileSync(join(root,'scanner.json'),JSON.stringify(config))
  let now=start-100000,used=0
  const calls:string[]=[]
  const state=new Map()
  const ctx:Context={now:()=>now,signal:new AbortController().signal,log:()=>{},save:()=>{},
    get:k=>state.get(k),set:(k,v)=>state.set(k,v),fetch:async(url)=>{
      const u=new URL(url)
      calls.push(u.pathname)
      assert.equal(u.host,'api.the-odds-api.com')
      const catalog=u.pathname==='/v4/sports'
      if(!catalog){
        assert.equal(u.searchParams.get('bookmakers'),'unibet_fr,polymarket,kalshi')
        assert.equal(u.searchParams.get('markets'),'h2h')
        assert.equal(u.searchParams.get('includeBetLimits'),'true')
        used++
      }
      return Response.json(catalog?[{key:league,active:true}]:[f(now)],{headers:{
        'x-requests-used':String(used),'x-requests-remaining':String(500-used),'x-requests-last':catalog?'0':'1'}})
    }}
  return {root,ctx,calls,set:(v:number)=>{now=v},config}
}
test('calculatorul Unibet FR respinge 1X2 incomplet și nu citește un operator alternativ',()=>{
  const now=start-200000,a=f(now),books=a.bookmakers.map(b=>b.key)
  const g=asBoard(a,now,books)!
  assert.deepEqual(g.refs.map(r=>r.book),['unibet.fr'])
  assert.deepEqual(g.indications.map(p=>p.venue),['kalshi','kalshi','kalshi'])
  a.bookmakers[0].markets[0].outcomes.splice(1,1)
  assert.equal(asBoard(a,now,books)!.refs.length,0)
})
test('scanerul reproduce aceeași intrare după repornire, iar raportarea este offline și protejează HTML și CSV',async t=>{
  const {root,ctx,set,calls}=fake(t)
  const secret='FAKE-SCANNER-KEY'
  await scan(ctx,secret,root,10,1,'scan-niche')
  assert.equal([...reportScanner(root,ctx.now()).tickets.values()][0].status,'pending')
  set(start-35000)
  await scan(ctx,secret,root,10,1,'scan-follow')
  const m=reportScanner(root,ctx.now())
  assert.equal(m.rounds,2)
  assert.equal(m.tickets.size,1)
  assert.equal([...m.tickets.values()][0].status,'open')
  assert.equal([...snapshots(root)].length,2)
  assert.equal(calls.length,4)
  const html=readFileSync(join(root,'rapoarte','scanner.html'),'utf8')
  assert.ok(html.includes('&lt;svg'))
  assert.ok(!html.includes(home))
  for(const name of ['scanner.html','scanner.csv','scanner.json']){
    const output=readFileSync(join(root,'rapoarte',name),'utf8')
    assert.ok(!output.includes(secret))
    assert.ok(!output.includes('pinnacle'))
  }
  assert.ok(readFileSync(join(root,'rapoarte','scanner.csv'),'utf8').includes("'=1+2"))
})
test('configurația și bugetul sunt validate înaintea achiziției de date',async t=>{
  const {root,ctx,calls,config}=fake(t)
  await assert.rejects(scan(ctx,'mock',root,10,25,'scan-niche'))
  assert.equal(calls.length,0)
  await assert.rejects(scan(ctx,'mock',root,0,1,'scan-niche'))
  assert.deepEqual(calls,['/v4/sports'])
  config.books.push('unibet_uk')
  writeFileSync(join(root,'scanner.json'),JSON.stringify(config))
  assert.throws(()=>configFor(root))
})