import {mkdirSync,readFileSync,existsSync,writeFileSync,unlinkSync,copyFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as wait} from 'node:timers/promises'
import {execFileSync,spawn} from 'node:child_process'
import {Store} from './store.ts'
import {collectFootball} from './football.ts'
import {collectPapi} from './oddspapi.ts'
import {collectLive} from './theodds.ts'
import {report} from './report.ts'
import type {Context} from './types.ts'

const root=fileURLToPath(new URL('../',import.meta.url))
const cmd=process.argv[2]||'start'
const folder=join(root,'date')
const envFile=join(root,'.env')
function apiKey(file:string,variable:string):string|undefined {
  const path=join(root,'api-keys',file)
  // Use the dedicated local file directly. Do not copy its contents into the environment.
  if(existsSync(path)){
    const raw=readFileSync(path,'utf8').trim()
    if(!raw)return undefined
    if(!/^[a-zA-Z0-9._-]{8,256}$/.test(raw))throw Error('Format incorect în api-keys/'+file+'. Păstrează numai cheia pe o singură linie.')
    return raw
  }
  return process.env[variable]?.trim()
}
const config=JSON.parse(readFileSync(join(root,'config.json'),'utf8'))
const controller=new AbortController()
const {signal}=controller
const log=(s:string)=>console.log('['+new Date().toLocaleTimeString('ro-RO',{timeZone:'Europe/Paris'})+'] '+s)
const once=cmd==='once'
function stop(){
  if(!signal.aborted){log('Închid sesiunea și păstrez importurile finalizate…');controller.abort()}
}
function lock(dir:string){
  const path=join(dir,'sesiune.lock')
  try{writeFileSync(path,String(process.pid),{flag:'wx'})}
  catch(e:any){
    if(e.code!=='EEXIST')throw e
    const pid=Number(readFileSync(path,'utf8'))
    if(!Number.isSafeInteger(pid)||pid<=0)throw Error('Fișier de blocare invalid. Verifică '+path)
    try{process.kill(pid,0);throw Error('Există deja o sesiune activă. Oprește-o înainte de o nouă rulare.')}
    catch(err:any){if(err.code!=='ESRCH')throw err}
    unlinkSync(path)
    writeFileSync(path,String(process.pid),{flag:'wx'})
  }
  return ()=>{if(existsSync(path)&&readFileSync(path,'utf8')===String(process.pid))unlinkSync(path)}
}
function validate(){
  const {live:l,archive:a,analysis:s}=config
  const check=(v:number,lo:number,hi:number)=>Number.isInteger(v)&&v>=lo&&v<=hi
  if(!Array.isArray(config.seasons)||!config.seasons.every((k:unknown)=>typeof k==='string'&&/^\d{4}$/.test(k))
    ||!check(l.intervalSeconds,10,86400)||!check(l.maxCredits,0,500)||!check(a.days,1,366)
    ||!check(a.maxEvents,0,1000)||!check(a.reserve,1,250)||![l.markets,l.sports].every(a=>Array.isArray(a)&&a.every(s=>typeof s==='string'))
    ||!check(s.resamples,100,10000)||!(s.holdout>0&&s.holdout<1))throw Error('Verifică valorile din config.json.')
}
async function run(db:Store){
  validate()
  if(cmd==='reversion'){
    const {runReversion}=await import('./reversion-study.ts')
    log('Recalculez regula R din arhive locale și verific intrările independent…')
    const result=await runReversion(root)
    log(result.newGames+' meciuri noi · '+result.entries+' intrări în lotul principal · '+join(root,'rapoarte','reversie.html'))
    return
  }
  if(cmd==='experiment'){
    const {runExperiments}=await import('./experiments.ts')
    log('Simulare offline pe lotul extins…')
    const info=runExperiments(root)
    log(info.games+'/'+info.planned+' meciuri · '+info.observations+' cotații · '+join(root,'rapoarte','experimente.html'))
    return
  }
  if(cmd==='study'){
    const {runStudy}=await import('./study.ts')
    log('Analiză locală a strategiei · fără apeluri la furnizori…')
    const info=runStudy(db,root)
    log(info.games+' meciuri · '+info.quotes+' observații · '+join(root,'rapoarte','strategie.html'))
    return
  }
  if(cmd==='niche-replay'){
    const {runNiche}=await import('./niche-replay.ts')
    const result=runNiche(root)
    log(result.note)
    const {reportScanner}=await import('./scanner.ts')
    reportScanner(root)
    log(join(root,'rapoarte','scanner.html'))
    return
  }
  if(cmd==='scan-report'){
    const {reportScanner}=await import('./scanner.ts')
    const m=reportScanner(root)
    log(m.rounds+' capturi · '+m.rows.length+' comparații · '+join(root,'rapoarte','scanner.html'))
    return
  }
  if(cmd==='report'){
    log('Refac analiza din SQLite, fără conexiune la furnizori…')
    const stats=report(db,join(root,'rapoarte'),config.analysis)
    log(stats);return
  }
  if(existsSync(envFile))process.loadEnvFile(envFile)
  const scanning=['scan','scan-live','scan-niche','scan-follow'].includes(cmd)
  const niche=cmd.startsWith('niche')
  const papi=scanning?undefined:niche?process.env.ODDSPAPI_KEY?.trim():apiKey('oddspapi.txt','ODDSPAPI_KEY')
  const live=niche?undefined:apiKey('odds-api.txt','THE_ODDS_API_KEY')
  const recordRequest=db.db.prepare('INSERT INTO requests(source,endpoint,started,finished,status,credits,remaining) VALUES (?,?,?,?,?,?,?)')
  const ctx:Context={log,signal,now:Date.now,get:db.get,set:db.set,save:db.save,
    fetch:async(url,init={})=>{
      const u=new URL(url)
      const prices=scanning&&['gamma-api.polymarket.com','clob.polymarket.com'].includes(u.hostname)
      if(u.protocol!=='https:'||!prices&&!['www.football-data.co.uk','api.oddspapi.io','api.the-odds-api.com'].includes(u.hostname))throw Error('Sursa nu este configurată.')
      const start=Date.now()
      let response:Response|undefined
      try{
        response=await fetch(url,{...init,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(prices?7000:u.hostname==='api.oddspapi.io'?180_000:35_000)])})
        return response
      }finally{
        const value=(key:string)=>{
          const v=response?.headers.get('x-requests-'+key)
          return v!=null&&/^\d+$/.test(v)?Number(v):null
        }
        // Record only the endpoint, never the query string, account payload or credentials.
        recordRequest.run(u.hostname,u.pathname,start,Date.now(),response?String(response.status):signal.aborted?'anulat':'eroare',value('last'),value('remaining'))
      }
    }}
  const safe=async(label:string,fn:()=>Promise<void>)=>{
    try{await fn();return true}catch(e:any){
      if(!signal.aborted){
        let s=String(e?.message||'eroare')
        for(const v of [papi,live])if(v)s=s.replaceAll(v,'***')
        log(label+' · '+s.replace(/apiKey=[^\s&]*/gi,'apiKey=***').slice(0,240))
      }
      return false
    }
  }
  if(scanning){
    if(!live||!config.live.maxCredits)throw Error('The Odds API nu este configurat sau bugetul este zero.')
    const {scan}=await import('./scanner.ts')
    if(!await safe('Scanner',()=>scan(ctx,live,root,config.live.maxCredits,process.argv[3]?Number(process.argv[3]):undefined,cmd,process.argv[4]==='--open')))process.exitCode=2
    return
  }
  if(cmd==='niche-prepare'){
    if(!papi)throw Error('Lipsește ODDSPAPI_KEY. Configurează variabila de mediu sau engine/.env.')
    const {prepareNiche}=await import('./niche-history.ts')
    if(!await safe('Pregătire',()=>prepareNiche(ctx,db,papi,root,config.archive.reserve)))process.exitCode=2
    return
  }
  if(cmd==='niche500-fetch'){
    if(!papi)throw Error('Lipsește cheia OddsPapi.')
    const {collect500}=await import('./niche500.ts')
    const {verifyPilot}=await import('./niche500-study.ts')
    if(!await safe('Lot nou',async()=>{
      verifyPilot(root)
      await collect500(ctx,db,papi,root,config.archive.reserve,Number(process.argv[3]??500))
    }))process.exitCode=2
    return
  }
  if(cmd==='niche-history'){
    if(!papi)throw Error('Lipsește cheia OddsPapi.')
    const {fetchNiche}=await import('./niche-history.ts')
    if(!await safe('Istoric ligi secundare',()=>fetchNiche(ctx,db,papi,root,config.archive.reserve,Number(process.argv[3]??35))))process.exitCode=2
    return
  }
  if(cmd==='reversion-parity'){
    if(!papi)throw Error('Lipsește cheia OddsPapi.')
    const {parity}=await import('./reversion-parity.ts')
    if(!await safe('Verificare FR',()=>parity(ctx,db,papi,root,config.archive.reserve)))process.exitCode=2
    return
  }
  if(cmd==='reversion-fetch'){
    if(!papi)throw Error('Lipsește cheia OddsPapi.')
    const {downloadReversion}=await import('./reversion-data.ts')
    if(!await safe('Istoric FR',()=>downloadReversion(ctx,db,papi,root,Number(process.argv[3]??10),config.archive.reserve,process.argv[4] as 'reversie'|'reversie-nba'|undefined)))process.exitCode=2
    return
  }
  if(cmd==='bulk'){
    if(!papi)throw Error('Lipsește cheia OddsPapi.')
    const {bulk}=await import('./expand.ts')
    if(!await safe('Istoric',()=>bulk(ctx,db,papi,join(folder,'extins'),Number(process.argv[3]??6),config.archive.reserve)))process.exitCode=2
    return
  }
  if(cmd==='compare'){
    if(!papi)throw Error('Este necesară cheia OddsPapi.')
    const {compareDirect}=await import('./single.ts')
    if(!await safe('Comparație',()=>compareDirect(ctx,db,papi,join(root,'rapoarte'),config.archive.reserve)))process.exitCode=2
    return
  }
  if(cmd==='sample'){
    if(!papi)throw Error('Pentru extinderea eșantionului este necesară cheia OddsPapi.')
    const {downloadSample}=await import('./study-data.ts')
    if(!await safe('Eșantion',()=>downloadSample(ctx,db,papi,join(folder,'studiu'),Number(process.argv[3]??2),config.archive.reserve)))process.exitCode=2
    return
  }
  log('Sesiune manuală · '+(once?'un ciclu':'Ctrl+C pentru oprire')+' · numai citire de date, fără pariuri.')
  log('OddsPapi '+(papi?'· cheie locală':'· fără cheie')+'    The Odds API '+(live?'· cheie locală':'· fără cheie'))
  if(live)log('Plafon The Odds API · '+config.live.maxCredits+' credite pe lună · pauză '+config.live.intervalSeconds+' s între cicluri.')
  if(!live&&!papi)log('Doar arhiva publică. Pentru celelalte surse folosește Configurare.cmd.')
  let failed=false
  const football=async()=>{if(!await safe('Football-Data',()=>collectFootball(ctx,join(folder,'cache'),config.seasons)))failed=true}
  const historical=async()=>{
    if(!papi||signal.aborted)return
    const ok=await safe('OddsPapi',()=>collectPapi(ctx,papi,{...config.archive,live:false}))
    if(!ok)failed=true
    if(!signal.aborted&&ok&&!await safe('OddsPapi',()=>collectPapi(ctx,papi,{...config.archive,live:true})))failed=true
  }
  const watch=async()=>{
    if(!live||!config.live.maxCredits)return
    let errors=0, cycles=0
    do{
      const month='theodds:usage:'+new Date().toISOString().slice(0,7)
      const used=db.get(month)||0
      if(used>=config.live.maxCredits){log('Plafonul pentru live este atins.');break}
      const ok=await safe('The Odds API',()=>collectLive(ctx,live,config.live))
      errors=ok?0:errors+1
      if(!ok)failed=true
      if(db.get(month+':remaining')===0||db.get(month)>=config.live.maxCredits){log('Sesiunea live s-a oprit la limita creditelor.');break}
      if(once||errors>=3||signal.aborted)break
      if(++cycles%10===0)log('Sesiune live · '+cycles+' cicluri · Ctrl+C pentru oprire')
      await wait(config.live.intervalSeconds*1000,undefined,{signal}).catch(()=>{})
    }while(!signal.aborted)
  }
  await Promise.all([football(),historical(),watch()])
  const counts=db.db.prepare('select (select count(*) from events) as events,(select count(*) from quotes) as odds').get()!
  log('Arhivă locală · '+counts.events+' evenimente · '+counts.odds+' observații. Deschide Raport.cmd pentru analiză.')
  if(!signal.aborted&&!live)log('Importurile disponibile s-au încheiat. Pentru o nouă sesiune, pornește din nou colectorul.')
  if(failed&&!signal.aborted)process.exitCode=2
}
async function main(){
  if(cmd==='configure'){
    const dedicated=join(root,'api-keys')
    if(['odds-api.txt','oddspapi.txt'].some(name=>existsSync(join(dedicated,name)))){
      log('Chei locale în api-keys · odds-api.txt pentru The Odds API și oddspapi.txt pentru OddsPapi. O singură cheie pe fișier.')
      if(process.platform==='win32')spawn('explorer.exe',[dedicated],{windowsHide:false,stdio:'ignore'}).on('error',()=>console.log(dedicated)).unref()
      else console.log(dedicated)
      return
    }
    if(!existsSync(envFile))copyFileSync(join(root,'.env.example'),envFile)
    if(process.platform==='win32')execFileSync('notepad.exe',[envFile],{windowsHide:false})
    else console.log('Completează '+envFile)
    return
  }
  const commands=['once','start','report','sample','study','compare','bulk','experiment','reversion-fetch','reversion','reversion-parity','scan','scan-live','scan-niche','scan-follow','scan-report','niche-prepare','niche-history','niche-replay','niche500-fetch']
  if(!commands.includes(cmd))throw Error('Comenzi disponibile: '+[...commands,'configure'].join(', ')+'.')
  mkdirSync(folder,{recursive:true})
  const unlock=lock(folder)
  process.on('SIGINT',stop);process.on('SIGTERM',stop)
  let db:Store|undefined
  try{
    db=new Store(join(folder,'cote.sqlite'))
    await run(db)
  }finally{try{db?.close()}finally{unlock()}}
}
main().catch(e=>{if(!signal.aborted){console.error('Eroare · '+e.message);process.exitCode=1}})
