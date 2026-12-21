import {existsSync,readFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {cacheSeries} from './study-data.ts'
import {atomic,csv,summarizeStudy} from './study.ts'
import {replay,targets,type Decision} from './strategy.ts'
import {rules,scenarios,simulate,partition,type Plan,type Trial} from './fr-trials.ts'
import {uncertainty} from './stats.ts'
import {page} from './experiments-page.ts'

const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const protocol='1b077e93a9b2ad6a1aa3eb903a47ddd374ad12a61ccc36fdc80f7d05b2195c6c'
const iso=(t:number|null)=>t==null?null:new Date(t).toISOString()
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0)
const lots=['explorare','control','separat','ulterioare']
export function summary(group:Trial[],c:Plan,primary:boolean){
  if(new Set(group.map(x=>x.id)).size!==group.length)throw Error('Meci repetat în același test')
  const entries=group.filter(r=>r.buy!=null).sort((a,b)=>a.end-b.end)
  const open=entries.filter(r=>r.exit==null),closed=entries.filter(r=>r.exit!=null)
  const unknown=entries.filter(r=>r.net==null||r.hold==null).length
  const known=entries.length>0&&unknown===0
  const value=(rows:Trial[],f:(t:Trial)=>number)=>known?sum(rows.map(f)):null
  const net=value(entries,t=>t.net!),hold=value(entries,t=>t.hold!)
  const paid=sum(entries.map(x=>x.stake)),initial=sum(entries.map(x=>x.first*(1+x.fee)))
  const times=new Map<number,number>()
  for(const x of entries)times.set(x.end,(times.get(x.end)??0)+(x.net??0))
  let balance=0,peak=0,drawdown=0
  for(const profit of times.values()){
    balance+=profit
    peak=Math.max(peak,balance)
    drawdown=Math.max(drawdown,peak-balance)
  }
  const topHold=known?entries.reduce((a,b)=>a.hold!>=b.hold!?a:b):null
  const holdWithoutBest=topHold&&entries.length>1?(hold!-topHold.hold!)/(initial-topHold.first*(1+topHold.fee)):null
  const estimate=(hold:boolean)=>uncertainty(known?entries.map(x=>({profit:hold?x.hold!:x.net!,bets:hold?x.first*(1+x.fee):x.stake})):[],
    c.bootstrap,primary&&!hold,c.seed)
  const {low,high,pAdjusted}=estimate(false),alt=estimate(true)
  return {
    games:group.length,signals:group.filter(x=>x.signal!=null).length,entries:entries.length,closed:closed.length,open:open.length,
    unknown,noSize:entries.filter(x=>x.limits==='necunoscute').length,wins:known?entries.filter(x=>x.net!>1e-10).length:null,
    paid,cost:sum(entries.map(x=>x.charges)),net,roi:net!=null&&paid>0?net/paid:null,low,high,
    adjusted:pAdjusted===null?null:Math.min(1,rules.length*pAdjusted),drawdown:known?drawdown:null,
    closedNet:value(closed,x=>x.net!),openNet:value(open,x=>x.net!),holdPaid:initial,hold,holdROI:hold!=null&&initial>0?hold/initial:null,
    holdLow:alt.low,holdHigh:alt.high,holdWithoutBest,delta:net!=null&&hold!=null?net-hold:null
  }
}
function aggregate(trials:Trial[],c:Plan){
  return lots.filter(l=>trials.some(x=>x.lot===l)).flatMap(lot=>c.phases.flatMap(phase=>rules.flatMap(rule=>scenarios.map(scenario=>{
    const rows=trials.filter(x=>x.lot===lot&&x.rule===rule&&x.phase===phase&&x.scenario===scenario)
    return {lot,phase,rule,scenario,...summary(rows,c,lot==='control'&&phase==='live'&&scenario==='baza')}
  }))))
}
function replication(rows:Decision[]){
  return [...lots,'împreună'].filter(l=>l==='împreună'||rows.some(x=>x.lot===l)).flatMap(lot=>targets.flatMap(target=>
    ['pre','live'].flatMap(phase=>['bază','stres'].map(scenario=>{
      const group=rows.filter(x=>(x.lot===lot||lot==='împreună')&&x.target===target&&x.phase===phase&&x.scenario===scenario)
      return {lot,phase,target,scenario,...summarizeStudy(group)}
    }))))
}
export function runExperiments(root:string){
  const read=(file:string)=>readFileSync(join(root,file),'utf8')
  const raw=read('experimente.json').replaceAll('\r\n','\n')
  if(sha(raw)!==protocol)throw Error('Protocolul fr-live-1 s-a schimbat. Păstrează protocolul original și folosește un lot nou pentru o regulă nouă.')
  const c:Plan=JSON.parse(raw),original=JSON.parse(read('strategie.json'))
  const dir=join(root,'rapoarte'),ext=join(root,'date','extins')
  const planned:string[]=existsSync(join(ext,'lot.json'))?JSON.parse(read('date/extins/lot.json')):[]
  const ids=new Map(planned.map((id,i)=>['papi:'+id,i]))
  if(ids.size!==planned.length)throw Error('Plan duplicat')
  const rows:Trial[]=[],legacy:Decision[]=[],games=[]
  const digest=createHash('sha256')
  for(const s of cacheSeries(ext)){
    const m=s.match,index=ids.get(m.id)
    if(index==null)continue
    const lot=partition(m,c),both=index%6===2
    const quotes=s.quotes
    const count=(b:string)=>quotes.reduce((n,q)=>n+Number(b===q.book),0)
    const game={id:m.id,lot,league:m.league,home:m.home,away:m.away,start:iso(m.start),actual:iso(m.actualStart!),end:iso(m.end!),
      both,observations:quotes.length,unibet:count('unibet.fr'),pmu:count('pmu.fr'),bwin:count('bwin.fr'),polymarket:count('polymarket'),kalshi:count('kalshi')}
    games.push(game)
    digest.update(JSON.stringify(s))
    rows.push(...simulate(s,c))
    if(both)legacy.push(...replay(s,original,lot).rows)
  }
  if(!games.length)throw Error('Lipsesc partidele complete din date/extins. Rulează mai întâi comanda bulk.')
  const fr=aggregate(rows,c),replica=replication(legacy)
  const leagues:Record<string,number>={}
  for(const g of games)leagues[g.league]=(leagues[g.league]??0)+1
  const info={
    games:games.length,planned:planned.length,explore:games.filter(g=>g.lot==='explorare').length,control:games.filter(g=>g.lot==='control').length,
    leagues,unibet:games.filter(g=>g.unibet>0).length,bwin:games.filter(g=>g.bwin>0).length,pmu:games.filter(g=>g.pmu>0).length,
    observations:sum(games.map(g=>g.observations)),fr:sum(games.map(g=>g.pmu+g.unibet+g.bwin)),sample:games.filter(g=>g.both).length,
    both:games.filter(g=>g.kalshi&&g.polymarket).length,protocol,data:digest.digest('hex'),version:sha(JSON.stringify([fr,replica,rows,legacy])).slice(0,12)
  }
  mkdirSync(dir,{recursive:true})
  const file=(f:string)=>join(dir,f)
  const results={info,c,original,fr,replica}
  csv(file('lot-extins.csv'),games)
  csv(file('reguli-fr.csv'),fr)
  csv(file('jurnal-fr.csv'),rows.map(t=>({...t,start:iso(t.start),end:iso(t.end),signal:iso(t.signal),buy:iso(t.buy),hedgeSignal:iso(t.hedgeSignal),exit:iso(t.exit)})))
  csv(file('replicare.csv'),replica)
  csv(file('jurnal-replicare.csv'),legacy.map(t=>({...t,start:iso(t.start),entry:iso(t.entry),signal:iso(t.signal),
    signalChecked:iso(t.signalChecked),exit:iso(t.exit)})))
  atomic(file('experimente.json'),JSON.stringify(results,null,2))
  atomic(file('experimente.html'),page(root,results))
  return info
}
export type Experiment={
  info:ReturnType<typeof runExperiments>,c:Plan,fr:ReturnType<typeof aggregate>,replica:ReturnType<typeof replication>
}