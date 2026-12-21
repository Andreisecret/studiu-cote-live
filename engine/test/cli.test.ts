import test, {type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {fork,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {cpSync,existsSync,mkdirSync,mkdtempDisposableSync,readdirSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// Preload before importing main.ts. Even a regression in the report path must
// never contact an actual provider. The parent controls SIGINT over IPC on Windows.
const fileKeys={live:'synthetic-live-018293',papi:'synthetic-papi-594781'}
const preload=(liveKey:string)=>`
globalThis.fetch=async (url,{signal})=>{
  const {hostname,pathname,searchParams}=new URL(url)
  const papi=hostname==='api.oddspapi.io'
  if((!papi&&hostname!=='api.the-odds-api.com')||
      searchParams.get('apiKey')!==(papi?'${fileKeys.papi}':'${liveKey}'))throw Error('Incorrect provider or key')
  console.log('mock-fetch '+hostname+pathname)
  if(process.argv[2]==='start'){
    return new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>{
        console.log('mock-aborted')
        reject(signal.reason)
      },{once:true})
      process.once('message',msg=>{if(msg==='stop')process.emit('SIGINT')})
      process.send('ready')
    })
  }
  if(process.argv[2]!=='once')throw Error('Offline')
  if(papi&&pathname==='/v4/account')return Response.json({
    subscriptions:[{is_active:true,price:0,request_count:100,request_limit:100}]
  })
  const catalog=pathname==='/v4/sports'
  if(!catalog&&pathname!=='/v4/sports/upcoming/odds')throw Error('Unexpected request')
  const market={key:'h2h',last_update:new Date().toISOString(),
    outcomes:[{name:'Nord',price:2},{name:'Draw',price:3},{name:'Sud',price:4}]}
  const fixture={id:'cli1',sport_key:'soccer_france_ligue_one',home_team:'Nord',away_team:'Sud',
    commence_time:new Date(Date.now()+3600000).toISOString(),
    bookmakers:[{key:'betclic_fr',markets:[market]}]}
  return Response.json(catalog?[{key:fixture.sport_key,active:true}]:[fixture],{headers:{
    'x-requests-remaining':catalog?'500':'499','x-requests-used':catalog?'0':'1'
  }})
}
`

function sandbox(t:TestContext,fromFiles=false){
  const temp=mkdtempDisposableSync(join(tmpdir(),'cote-cli-'))
  t.after(()=>temp.remove())
  const cwd=temp.path
  cpSync(new URL('../src/',import.meta.url),join(cwd,'src'),{recursive:true})
  const cfg=JSON.parse(readFileSync(new URL('../config.json',import.meta.url),'utf8'))
  cfg.seasons=[]
  cfg.archive.maxEvents=1
  cfg.live={intervalSeconds:30,maxCredits:10,sports:[],markets:['h2h']}
  writeFileSync(join(cwd,'config.json'),JSON.stringify(cfg))
  writeFileSync(join(cwd,'package.json'),'{"type":"module"}')
  const liveKey=fromFiles?fileKeys.live:'cli-synthetic-key'
  writeFileSync(join(cwd,'mock.mjs'),preload(liveKey))
  const env:NodeJS.ProcessEnv={SystemRoot:process.env.SystemRoot}
  if(!fromFiles)env.THE_ODDS_API_KEY=liveKey
  const execArgv=['--import','./mock.mjs']
  const entry=join(cwd,'src','main.ts')
  const lock=join(cwd,'date','sesiune.lock')
  function run(cmd:string,status=0){
    const r=spawnSync(process.execPath,[...execArgv,entry,cmd],{
      cwd,env,encoding:'utf8',timeout:15000,killSignal:'SIGKILL',windowsHide:true
    })
    assert.ifError(r.error)
    assert.equal(r.status,status,r.stdout+r.stderr)
    return r.stdout+r.stderr
  }
  return {cwd,env,entry,execArgv,lock,run}
}

test('CLI · pregătirea izolată cere doar ODDSPAPI_KEY, iar extinderea verifică pilotul înainte de rețea',t=>{
  const {cwd,run,lock}=sandbox(t,true)
  mkdirSync(join(cwd,'api-keys'))
  for(const name of ['odds-api.txt','oddspapi.txt'])writeFileSync(join(cwd,'api-keys',name),'invalid !')
  const absent=run('niche-prepare',1)
  assert.match(absent,/Lipsește ODDSPAPI_KEY/)
  writeFileSync(join(cwd,'.env'),'ODDSPAPI_KEY=synthetic-niche\n')
  const preflight=run('niche500-fetch',2)
  assert.match(preflight,/niche-prepare/)
  assert.doesNotMatch(absent+preflight,/mock-fetch|synthetic-niche|Format incorect/)
  assert.equal(existsSync(lock),false)
})

test('CLI · sesiunea concurentă este refuzată, Ctrl+C anulează cererea și eliberează blocarea',async t=>{
  const {cwd,env,entry,execArgv,lock,run}=sandbox(t)
  const child=fork(entry,['start'],{cwd,env,execArgv,silent:true,timeout:20000,killSignal:'SIGKILL'})
  let output=''
  for(const s of [child.stdout!,child.stderr!])s.setEncoding('utf8').on('data',v=>{output+=v})
  const closed=once(child,'close')
  try{
    const [msg]=await Promise.race([once(child,'message'),closed])
    assert.equal(msg,'ready',output)
    const pid=String(child.pid)
    assert.equal(readFileSync(lock,'utf8'),pid)
    const refused=run('once',1)
    assert.match(refused,/sesiune activă/)
    assert.doesNotMatch(refused,/mock-fetch/)
    assert.equal(readFileSync(lock,'utf8'),pid)
    child.send('stop')
    assert.deepEqual(await closed,[0,null],output)
    assert.match(output,/mock-aborted/)
    assert.equal(existsSync(lock),false)
    assert.doesNotMatch(run('report'),/mock-fetch/)
  }finally{
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')
    await closed
  }
})

test('CLI · un singur ciclu persistă cotele, iar raportul le recitește offline',t=>{
  const {cwd,lock,run}=sandbox(t)
  const output=run('once')
  assert.equal(output.match(/mock-fetch/g)?.length,2)
  assert.equal(existsSync(lock),false)
  assert.doesNotMatch(run('report'),/mock-fetch/)
  const {counts}=JSON.parse(readFileSync(join(cwd,'rapoarte','rezumat.json'),'utf8'))
  assert.equal(counts.matches,1)
  assert.equal(counts.quotes,3)
  assert.equal(counts.fr,3)
  const calls=readFileSync(join(cwd,'rapoarte','cereri.csv'),'utf8')
  assert.match(calls,/upcoming\/odds/)
  assert.doesNotMatch(calls,/cli-synthetic-key|apiKey/i)
  assert.ok(existsSync(join(cwd,'rapoarte','index.html')))
  assert.equal(existsSync(lock),false)
})

test('CLI · cheile brute din api-keys ajung doar la furnizorul corect și lipsesc din consolă și rapoarte',t=>{
  const {cwd,run}=sandbox(t,true)
  const folder=join(cwd,'api-keys')
  mkdirSync(folder)
  writeFileSync(join(folder,'odds-api.txt'),'\uFEFF\r\n\r\n'+fileKeys.live+'\r\n')
  writeFileSync(join(folder,'oddspapi.txt'),'\uFEFF\n'+fileKeys.papi+'\n\n')
  const output=run('once')
  assert.match(output,/mock-fetch api\.oddspapi\.io\/v4\/account/)
  assert.match(output,/mock-fetch api\.the-odds-api\.com\/v4\/sports\/upcoming\/odds/)
  const report=run('report')
  assert.doesNotMatch(report,/mock-fetch/)
  const reports=join(cwd,'rapoarte')
  assert.ok(existsSync(join(reports,'cereri.csv')))
  for(const key of Object.values(fileKeys)) {
    assert.ok(!(output+report).includes(key),'Cheie afișată în consolă')
    for(const f of readdirSync(reports,{recursive:true,withFileTypes:true})){
      if(f.isFile())assert.ok(!readFileSync(join(f.parentPath,f.name)).includes(key),'Cheie expusă în '+f.name)
    }
  }
})
