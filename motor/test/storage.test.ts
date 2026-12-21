import test from 'node:test'
import type {TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempDisposableSync, writeFileSync, readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {crc32,deflateRawSync} from 'node:zlib'
import {Store} from '../src/store.ts'
import {readZip,parseCSV,download,archiveUrl,footballSeries,collectFootball,week} from '../src/football.ts'
import type {Context,Series} from '../src/types.ts'

function scratch(t:TestContext){
  const dir=mkdtempDisposableSync(join(tmpdir(),'cote-test-'))
  t.after(()=>dir.remove())
  return dir.path
}
function memory(t:TestContext){
  const db=new Store(':memory:')
  t.after(()=>db.close())
  return db
}
const start=Date.parse('2026-03-05T19:00:00Z')
function sample(id='sample:1',minutes=0):Series{
  return {
    match:{id,start:start+minutes*60_000,sport:'soccer',league:'Ligue 1',home:'PSG',away:'Marseille'},
    market:{id:'1x2|reg',outcomes:['H','D','A'],results:{H:'WIN',D:'LOSE',A:'LOSE'}},
    quotes:[{book:'pmu.fr',role:'fr',outcome:'H',odds:2,at:start-60000,active:true,phase:'pre',limit:42}]
  }
}
test('SQLite · reluarea nu dublează oferta. Observația directă și cea retrospectivă rămân distincte',t=>{
  const dir=mkdtempDisposableSync(join(tmpdir(),'cote-test-'))
  const path=join(dir.path,'cote.sqlite')
  const s=sample()
  const first=new Store(path)
  try{
    first.save({source:'x',series:[s]})
    first.set('progress',{page:2})
  }finally{first.close()}
  const db=new Store(path)
  t.after(()=>{db.close();dir.remove()})
  assert.deepEqual(db.get('progress'),{page:2})
  db.save({source:'y',series:[s]})
  assert.equal([...db.series()][0].quotes.length,1)
  s.quotes[0].observed=true
  db.save({source:'y',series:[s]})
  s.quotes[0].active=false
  s.quotes[0].limit=0
  db.save({source:'y',series:[s]})
  const [row]=[...db.series()]
  assert.deepEqual(row.quotes.map(q=>[q.observed,q.active,q.limit]),[[false,true,42],[true,false,0]])
  assert.equal(new Set(row.quotes.map(q=>q.rowId)).size,2)
  db.set('progress',undefined)
  assert.equal(db.get('progress'),undefined)
})
test('SQLite · respingerea unei cote anulează integral lotul, fără pierderea datelor anterioare',t=>{
  const db=memory(t)
  db.save({source:'x',series:[sample()]})
  const before=[...db.series()]
  const wrong=sample('wrong',80)
  wrong.quotes[0].outcome='unknown'
  assert.throws(()=>db.save({source:'x',series:[sample('new',30),wrong]}))
  assert.deepEqual([...db.series()],before)
  assert.equal(db.db.prepare('select count(*) as n from imports').get()!.n,1)
  db.save({source:'x',series:[sample('new',30)]})
  assert.equal([...db.series()].length,2)
})
test('SQLite · numele echivalente se reunesc. O decontare contestată exclude piața',t=>{
  const db=memory(t)
  const a=sample(),b=sample('b:1',3)
  a.match.finished=true
  b.match.home='Paris Saint-Germain'
  b.match.away='Olympique de Marseille'
  b.market.results={H:'UNDECIDED'}
  b.quotes[0].book='unibet.fr'
  db.save({source:'a',series:[a]})
  db.save({source:'b',series:[b]})
  const rows=[...db.series()]
  assert.equal(rows.length,1)
  assert.equal(rows[0].quotes.length,2)
  assert.equal(rows[0].match.finished,true)
  assert.equal(rows[0].market.results?.H,'WIN')
  b.market.results={H:'LOSE',D:'WIN',A:'LOSE'}
  db.save({source:'b',series:[b]})
  assert.equal([...db.series()][0].market.comparable,false)
  db.save({source:'a',series:[a]})
  assert.equal([...db.series()][0].market.comparable,false)
})
test('SQLite · ligi diferite și identificatori distincți ai aceleiași surse rămân separat',t=>{
  const db=memory(t)
  const first=sample('papi:1'),otherLeague=sample('theodds:2'),sameSource=sample('papi:3',2)
  otherLeague.match.league='Coupe de France'
  db.save({source:'oddspapi',series:[first]})
  db.save({source:'theodds',series:[otherLeague]})
  assert.equal([...db.series()].length,2)
  db.save({source:'oddspapi',series:[sameSource]})
  assert.deepEqual([...db.series()].map(s=>[s.match.id,s.match.league]).sort(),[
    ['papi:1','Ligue 1'],['papi:3','Ligue 1'],['theodds:2','Coupe de France']
  ])
})
test('SQLite · aliasurile ligii și ale echipelor între surse păstrează ora inițială',t=>{
  const db=memory(t)
  const first=sample('papi:1'),alias=sample('theodds:1',9),third=sample('fd:1',-10)
  alias.match.league='soccer_france_ligue_one'
  alias.match.home='Paris Saint-Germain'
  alias.match.away='Olympique de Marseille'
  alias.quotes[0].book='unibet.fr'
  third.match.league='France Ligue 1'
  third.quotes[0].book='betclic.fr'
  db.save({source:'oddspapi',series:[first]})
  db.save({source:'theodds',series:[alias]})
  alias.match.start+=4*60_000
  db.save({source:'theodds',series:[alias]})
  // A treia sursă se află la limita ferestrei de zece minute față de prima.
  db.save({source:'football-data',series:[third]})
  const rows=[...db.series()]
  assert.equal(rows.length,1)
  assert.equal(rows[0].match.id,first.match.id)
  assert.equal(rows[0].match.start,start)
  assert.equal(rows[0].match.league,first.match.league)
  assert.deepEqual(rows[0].quotes.map(q=>q.book).sort(),['betclic.fr','pmu.fr','unibet.fr'])
})
test('SQLite · candidații ambigui rămân separați. Nu amestecăm sporturi, perioade și selecții',t=>{
  const db=memory(t)
  const a=sample(),b=sample('b',18),c=sample('c',9)
  const other=sample('d')
  other.match.sport='icehockey'
  const halftime=sample()
  halftime.market.id='1x2|first-half'
  db.save({source:'x',series:[a,b,c,other,halftime]})
  assert.equal(new Set([...db.series()].map(s=>s.match.id)).size,4)
  assert.equal([...db.series()].length,5)
  a.market.outcomes=['H','A']
  db.save({source:'y',series:[a]})
  const conflict=[...db.series()].find(s=>s.match.id===a.match.id&&s.market.id===a.market.id)
  assert.equal(conflict?.market.comparable,false)
})

const header='Div,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,B365H,B365D,B365A,B365CH,B365CD,B365CA,B365>2.5,B365<2.5,AHh,B365AHH,B365AHA'
const sampleCsv=(division='F1')=>header+'\r\n'+division+',21/07/2026,20:30,"AC, Est",Nice,2,1,1.9,3.8,4.2,2,3.7,4.1,1.8,2,-0.75,1.88,2.01\r\n'
// Minimal synthetic ZIP with one or more members. No downloads or filesystem extraction.
function zip(members:[string,string][],deflate=false){
  const files:Buffer[]=[],directory:Buffer[]=[]
  let offset=0
  for(const [name,value] of members){
    const path=Buffer.from(name),data=Buffer.from(value),packed=deflate?deflateRawSync(data):data
    const local=Buffer.alloc(30),central=Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50,0)
    local.writeUInt16LE(20,4)
    local.writeUInt16LE(deflate?8:0,8)
    local.writeUInt32LE(crc32(data),14)
    local.writeUInt32LE(packed.length,18)
    local.writeUInt32LE(data.length,22)
    local.writeUInt16LE(path.length,26)
    central.writeUInt32LE(0x02014b50,0)
    central.writeUInt16LE(20,4)
    local.copy(central,6,4,30)
    central.writeUInt32LE(offset,42)
    directory.push(central,path)
    files.push(local,path,packed)
    offset+=local.length+path.length+packed.length
  }
  const end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50,0)
  end.writeUInt16LE(members.length,8)
  end.writeUInt16LE(members.length,10)
  end.writeUInt32LE(Buffer.concat(directory).length,12)
  end.writeUInt32LE(offset,16)
  return Buffer.concat([...files,...directory,end])
}
test('Football-Data · numai CSV cu identificator de divizie, în memorie, cu verificare CRC',()=>{
  for(const compressed of [false,true]){
    const files=readZip(zip([['E0.csv','valid'],['notes.txt','skip'],['not-a-division.csv','skip'],
      ['F1.csv.bak','skip'],['F2.CSV','ok']],compressed))
    assert.deepEqual([...files.keys()],['E0.csv','F2.CSV'])
    assert.equal(files.get('E0.csv')?.toString(),'valid')
  }
  assert.throws(()=>readZip(zip([['readme.txt','skip']])))
  assert.throws(()=>readZip(Buffer.from('not an archive')))
  const damaged=zip([['F1.csv','data']]); damaged[36]^=1
  assert.throws(()=>readZip(damaged),/corupte/i)
  assert.throws(()=>archiveUrl('2022'))
  assert.throws(()=>archiveUrl('25/26'))
  assert.equal(archiveUrl('2526'),'https://www.football-data.co.uk/mmz4281/2526/data.zip')
})
test('Football-Data · CSV cu ghilimele, oră de vară, handicap asiatic, deschidere și închidere',()=>{
  assert.deepEqual(parseCSV('a,"b""c","d\ne"\r\n'),[['a','b"c','d\ne']])
  assert.throws(()=>parseCSV('"unfinished'))
  const rows=footballSeries(Buffer.from(sampleCsv()+'F1,01/10/2026,20:00,A,B,,,2,2,2\n'),'2526')
  assert.equal(rows.length,3)
  const result=rows.find(x=>x.market.id==='1x2|reg')!
  assert.equal(result.match.home,'AC, Est')
  assert.equal(result.match.start,Date.parse('2026-07-21T19:30:00Z'))
  assert.ok(result.quotes.every(q=>q.role==='ref'&&!q.observed))
  assert.deepEqual(result.quotes.map(q=>q.coarse),['open','open','open','close','close','close'])
  assert.deepEqual(rows.find(x=>x.market.id==='total|reg|2.5')?.market.results,{O:'WIN',U:'LOSE'})
  assert.deepEqual(rows.find(x=>x.market.id==='ah|reg|-0.75')?.market.results,{H:'HALFWIN',A:'HALFLOSS'})
})
function synthetic(db:Store,fetch:Context['fetch'],now=start):Context{
  return {signal:new AbortController().signal,now:()=>now,fetch,get:db.get,set:db.set,save:db.save,log:()=>{}}
}
test('Football-Data · două cereri în șapte zile, inclusiv încercarea eșuată și repornirea',async t=>{
  const dir=scratch(t),db=memory(t)
  let calls=0
  const send:Context['fetch']=async()=>{
    calls++
    if(calls===1)return new Response('unavailable',{status:503})
    return new Response(new Uint8Array(zip([['F1.csv',sampleCsv()]])))
  }
  await assert.rejects(download(synthetic(db,send),dir,'2425'),/503/)
  await download(synthetic(db,send,start+1),dir,'2526')
  assert.equal(await download(synthetic(db,send,start+week-1),dir,'2324'),null)
  assert.equal(calls,2)
  await download(synthetic(db,send,start+week+1),dir,'2324')
  assert.equal(calls,3)
  writeFileSync(join(dir,'requests.json'),'{')
  await assert.rejects(download(synthetic(db,send,start+2*week),dir,'2526'))
  assert.equal(calls,3)
})
test('Football-Data · import întrerupt, reluat din cache fără rețea sau observații duplicate',async t=>{
  const dir=scratch(t),db=memory(t),controller=new AbortController()
  const bytes=zip([['F1.csv',sampleCsv()],['F2.csv',sampleCsv('F2').replace('Nice','Reims')]],true)
  let calls=0
  const send:Context['fetch']=async()=>{calls++;return new Response(new Uint8Array(bytes))}
  const first=synthetic(db,send)
  first.signal=controller.signal
  first.save=batch=>{db.save(batch);controller.abort()}
  await collectFootball(first,dir,['2526'])
  assert.equal(db.get('fd:2526'),undefined)
  assert.equal([...db.series()].length,3)
  await collectFootball(synthetic(db,send),dir,['2526'])
  await collectFootball(synthetic(db,send),dir,['2526'])
  assert.equal(calls,1)
  assert.deepEqual(readdirSync(dir).sort(),['2526.zip','requests.json'])
  assert.equal([...db.series()].length,6)
  assert.equal([...db.series()].flatMap(s=>s.quotes).length,20)
  assert.ok(db.get('fd:2526').hash)
})
