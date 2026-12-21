import {existsSync,readFileSync,mkdirSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {join} from 'node:path'
import {Monitor,observations,type Observation} from './outlier-engine.ts'
import {size,slip} from './outlier.ts'
import type {Board,Capture,Selection} from './outlier-feed.ts'
import type {Quote,Series,Match} from './types.ts'
import type {Venue} from './outlier-types.ts'
import {atomic,csv} from './study.ts'
import {nicheFinals} from './niche-finals.ts'
import {leagueName} from './niche.ts'

const key:Record<string,string>={
  'Championship':'soccer_efl_champ','2. Bundesliga':'soccer_germany_bundesliga2',
  'Super League':'soccer_greece_super_league','Premiership':'soccer_spl',
  'LaLiga 2':'soccer_spain_segunda_division','Pro League':'soccer_belgium_first_div','Super Lig':'soccer_turkey_super_league'
}
const sides:Selection[]=['H','D','A']
const markets:Venue[]=['polymarket','kalshi']
type Phase='pre'|'live'
type Final={id:string;winner:Selection}
type BySide=Partial<Record<Selection,Quote>>
const eligible=(q:Quote)=>q.active&&Number.isFinite(q.odds)&&q.odds>1&&
  (q.checkedAt??q.at)<=q.at&&(q.changed??q.at)<=q.at
const stamp=(q:Quote)=>q.checkedAt??q.at
const scopes:Phase[]=['pre','live']
const ts=(at:number)=>new Date(at).toISOString()

// Only the latest known publication of each outcome is visible at a given
// tick. An inactive update erases the prior price even with identical time.
export function* replayBoards(series:Series,phase:Phase,period=40_000,offset=0,exact?:number[]):Generator<Capture>{
  const m=series.match
  if(!Object.hasOwn(key,m.league)||m.sport!=='soccer'||!m.finished||!m.actualStart||!m.end||m.end<=m.actualStart||
     series.market.id!=='1x2|reg'||!series.market.comparable||!Number.isSafeInteger(period)||period<1000||offset<0||offset>=period)throw Error('Serie sau pas nevalid pentru simularea 1X2.')
  const match:Match={id:m.id,start:m.actualStart,home:m.home,away:m.away,league:key[m.league],sport:m.sport}
  const kick=Math.min(m.start,m.actualStart)
  const from=phase==='live'?m.actualStart:kick-86400000
  const stop=phase==='live'?m.end:kick
  const rows=series.quotes.filter(q=>q.phase===phase&&Number.isSafeInteger(q.at)&&q.at>=from&&q.at<stop&&
    !q.observed&&!q.scheduledOnly&&!q.coarse&&sides.includes(q.outcome as Selection)&&
    (q.book==='unibet.fr'&&q.role==='fr'||q.book==='kalshi'&&q.role==='kalshi'||q.book==='polymarket'&&q.role==='poly'))
    .sort((a,b)=>a.at-b.at||Number(eligible(b))-Number(eligible(a)))
  if(!rows.length)return
  const state=new Map<string,BySide>()
  let idx=0
  if(exact?.some((at,i)=>!Number.isSafeInteger(at)||i>0&&at<=exact[i-1]))throw Error('Ore de verificare neordonate.')
  for(let tick=0;;tick++){
    const at=exact?exact[tick]:from+offset+tick*period
    if(at==null||at>=stop)break
    if(at<from)continue
    while(idx<rows.length&&rows[idx].at<=at){
      const q=rows[idx++]
      const b=state.get(q.book)??{}
      b[q.outcome as Selection]=q
      state.set(q.book,b)
    }
    const g:Board={phase,match,threeWay:true,refs:[],offers:[],indications:[]}
    const u=state.get('unibet.fr')
    if(u?.H&&u.D&&u.A&&[u.H,u.D,u.A].every(eligible)){
      const time=Math.min(stamp(u.H),stamp(u.D),stamp(u.A))
      g.refs.push({book:'unibet.fr',at:time,H:u.H.odds,D:u.D.odds,A:u.A.odds})
    }
    for(const venue of markets){
      const b=state.get(venue)
      if(!b||!sides.every(k=>b[k]&&eligible(b[k]!)&&at-stamp(b[k]!)<=(phase==='pre'?60000:30000)))continue
      for(const side of sides){
        const q=b[side]!
        g.indications.push({venue,side,price:1/q.odds,limit:q.limit,updated:stamp(q)})
      }
    }
    yield {at,scope:match.league,games:[g],config:'unibet-1',available:0,duration:0,notes:[]}
  }
}

// Secondary latency test. Inspect the same 40 s signals once, at a fixed delay.
 // Require a new indicative exchange quote, but allow a still valid Unibet line.
export function delayChecks(s:Series,phase:Phase,monitor:Monitor){
  const checks:{row:Observation;delay:number;hit?:Observation;quote?:Observation;reason:string}[]=[]
  const offsets=[5000,10000,20000,40000]
  const entries=[...monitor.tickets.values()].map(t=>t.signal).filter(r=>!r.block)
  if(!entries.length)return checks
  // Only four instants per signal, with the same book-building semantics as the scanner.
  const times=[...new Set(entries.flatMap(r=>offsets.map(d=>r.at+d)))].sort((a,b)=>a-b)
  const ticks=new Map<number,Observation[]>()
  for(const capture of replayBoards(s,phase,40000,0,times)){
    ticks.set(capture.at,observations(capture.games[0],capture.at))
  }
  for(const row of entries)for(const delay of offsets){
    const same=ticks.get(row.at+delay)?.find(r=>r.venue===row.venue&&r.side===row.side)
    const reason=!same?'Fără piață completă':same.quoteAt<=row.at?'Bursa nu s-a actualizat':
      same.block??(!same.candidate?'Sub prag':'Eligibil')
    checks.push({row,delay,quote:same,hit:reason==='Eligibil'?same:undefined,reason})
  }
  return checks
}

export function simulateNiche(s:Series,resolve:(m:Match)=>Final|undefined,period=40000,offset=0,paired=false){
  const read=scopes.map(phase=>{
    const monitor=new Monitor(paired)
    for(const capture of replayBoards(s,phase,period,offset))monitor.update(capture)
    monitor.expire(Infinity)
    const checks=!paired&&period===40000&&offset===0?delayChecks(s,phase,monitor):[]
    return {phase,monitor,checks}
  })
  // Scoring takes place after the full decision path of both phases is fixed.
  const final=resolve(s.match)
  return read.flatMap(({monitor,phase,checks})=>{
    if(final&&monitor.last)monitor.settle([{at:s.match.end!,match:monitor.last.games[0].match,winner:final.winner}])
    return markets.map(venue=>{
      const rows=monitor.rows.filter(r=>r.venue===venue)
      const t=[...monitor.tickets.values()].find(t=>t.signal.venue===venue)
      const r=t?.signal,e=t?.entry
      // Descriptive control. The scanner never enters on the first observation.
      const latencies=checks.filter(c=>c.row.venue===venue).map(({delay,hit,quote,reason})=>{
        const cost=hit?size*(hit.price+hit.fee+slip):null
        const net=hit&&final&&cost!=null?(hit.side===final.winner?size:0)-cost:null
        return {delay,reason,cost,net,updatedReference:hit&&r?hit.referenceAt>r.at:null,
          price:quote?.price,limit:quote?.limit,ref:quote?.prob,quoteAt:quote?.quoteAt,refAt:quote?.referenceAt,fee:quote?.fee}
      })
      const cost0=!paired&&r&&!r.block?size*(r.price+r.fee+slip):null
      const net0=cost0!=null&&final&&r?(final.winner===r.side?size:0)-cost0:null
      return {id:s.match.id,league:key[s.match.league],match:s.match.home+' – '+s.match.away,
        phase,venue,paired,first:s.match.actualStart!,end:s.match.end!,observations:rows.length,overpriced:rows.filter(r=>r.edge<=-.05).length,
        signal:r?ts(r.at):null,side:r?.side,initial:r?.price,initialLimit:r?.limit,initialGap:r?.edge,initialCost:cost0,initialNet:net0,
        initialRefAge:r?(r.at-r.referenceAt)/1000:null,initialPriceAge:r?(r.at-r.quoteAt)/1000:null,legs:(e??r)?.basket?.map(x=>x.side+'@'+x.price).join(' / '),reason:t?.reason??(rows.length?'Fără semnal':'Fără prețuri comparabile'),
        checked:t?.checked?ts(t.checked):null,entry:e?ts(e.at):null,price:e?.price,prob:e?.prob,edge:e?.edge,netEdge:e?.net,
        sourceTime:e?ts(e.quoteAt):null,referenceTime:e?ts(e.referenceAt):null,limit:e?.limit,fee:e?.fee,cost:t?.cost,
        status:t?.status??'absent',finalId:final?.id,winner:final?.winner,net:t?.net??null,latencies}
    })
  })
}

type Row=ReturnType<typeof simulateNiche>[number]
export function summary(rows:Row[]){
  const entries=rows.filter(r=>r.entry)
  const turnover=entries.reduce((a,r)=>a+r.cost!,0)
  const unknown=entries.filter(r=>r.net==null).length
  const net=unknown||!entries.length?null:entries.reduce((a,r)=>a+r.net!,0)
  const byGame=new Map<string,number>()
  for(const r of entries)byGame.set(r.id,(byGame.get(r.id)??0)+(r.net??0))
  const exBest=net!=null&&byGame.size>1?net-Math.max(...byGame.values()):null
  return {games:new Set(rows.map(r=>r.id)).size,comparable:new Set(rows.filter(r=>r.observations).map(r=>r.id)).size,
    signals:rows.filter(r=>r.signal).length,entries:entries.length,enteredGames:byGame.size,wins:entries.filter(r=>r.net!=null&&r.net>0).length,
    unknown,turnover,net,roi:net!=null?net/turnover:null,exBest,extraCost:net!=null?net-.20*entries.reduce((a,r)=>a+(r.paired?2:1),0):null}
}
const times=[
  {name:'40 s · principal',period:40000,offset:0},
  {name:'40 s · pornire cu 20 s mai târziu',period:40000,offset:20000},
  {name:'80 s · citire mai rară',period:80000,offset:0}
]
const fmt=(x:number|null)=>x==null?'—':x.toLocaleString('ro-RO',{minimumFractionDigits:2,maximumFractionDigits:2})
const pct=(x:number|null)=>x==null?'—':fmt(100*x)+'%'
const pipe=(values:(string|number)[])=>'| '+values.join(' | ')+' |'
function statsLine(label:string,s:ReturnType<typeof summary>){
  return pipe([label,s.comparable+'/'+s.games,s.signals,s.entries,s.enteredGames,s.wins,s.unknown,fmt(s.turnover),fmt(s.net),pct(s.roi),fmt(s.exBest)])
}
const header=[pipe(['Grup','Comparabile','Semnale','Intrări','Meciuri cu intrări','Pe plus','Nedecontate','Cost','Net','Randament','Fără meciul cel mai bun']),
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
export function runNiche(root:string){
  const folder=join(root,'date','nisa'),dir=join(root,'rapoarte')
  const plan:{fixtureId:string;match:Match}[]=JSON.parse(readFileSync(join(folder,'lot.json'),'utf8'))
  if(new Set(plan.map(r=>r.fixtureId)).size!==plan.length)throw Error('Același meci apare de două ori în lot.')
  const paired:Row[]=[]
  const final=nicheFinals(root),results:Row[][]=times.map(()=>[]),inventory=[]
  for(const c of plan){
    if(!/^id10\d+$/.test(c.fixtureId))throw Error('ID invalid în lot.')
    const file=join(folder,c.fixtureId,'series.gz')
    if(!existsSync(file))continue
    const s:Series=JSON.parse(gunzipSync(readFileSync(file)).toString())
    if(s.match.id!=='papi:'+c.fixtureId||s.match.start!==c.match.start||s.match.home!==c.match.home||
      s.match.away!==c.match.away||s.match.league!==c.match.league)throw Error('Meci incompatibil cu planul.')
    inventory.push({id:s.match.id,league:key[s.match.league],count:s.quotes.length,
      unibet:s.quotes.some(q=>q.book==='unibet.fr'),kalshi:s.quotes.some(q=>q.book==='kalshi'),polymarket:s.quotes.some(q=>q.book==='polymarket')})
    paired.push(...simulateNiche(s,final,40000,0,true))
    times.forEach((v,i)=>results[i].push(...simulateNiche(s,final,v.period,v.offset)))
  }
  const rows=results[0],all=summary(rows)
  const finals=new Set(rows.filter(r=>r.finalId).map(r=>r.finalId))
  if(finals.size!==new Set(rows.filter(r=>r.finalId).map(r=>r.id)).size)throw Error('Decontare duplicată.')
  const summaries=markets.flatMap(venue=>scopes.map(phase=>({venue,phase,...summary(rows.filter(r=>r.phase===phase&&r.venue===venue))})))
  const sensitivity=results.map((r,i)=>({...times[i],...summary(r)}))
  const leagues=Object.values(key).map(league=>({league,...summary(rows.filter(r=>r.league===league))}))
  const control=rows.filter(r=>r.initialCost!=null)
  const immediate={entries:control.length,games:new Set(control.map(r=>r.id)).size,
    wins:control.filter(r=>r.initialNet!>0).length,
    cost:control.reduce((n,r)=>n+r.initialCost!,0),
    unknown:control.filter(r=>r.initialNet==null).length,
    net:control.length&&!control.some(r=>r.initialNet==null)?control.reduce((n,r)=>n+r.initialNet!,0):null}
  const second=(r:Row)=>['soccer_efl_champ','soccer_germany_bundesliga2','soccer_spain_segunda_division'].includes(r.league)
  const divisions=[{name:'Divizii secunde',...summary(rows.filter(second))},{name:'Prime divizii',...summary(rows.filter(r=>!second(r)))}]
  const latency=[5000,10000,20000,40000].map(delay=>{
    const candidates=rows.flatMap(r=>r.latencies.filter(x=>x.delay===delay&&x.cost!=null).map(x=>({...x,id:r.id})))
    const turnover=candidates.reduce((n,x)=>n+x.cost!,0)
    const net=candidates.length&&!candidates.some(x=>x.net==null)?candidates.reduce((n,x)=>n+x.net!,0):null
    const byMatch=new Map<string,number>()
    for(const c of candidates)byMatch.set(c.id,(byMatch.get(c.id)??0)+(c.net??0))
    const ordered=[...byMatch.values()].sort((a,b)=>b-a)
    const withoutTwo=net!=null&&ordered.length>2?net-ordered[0]-ordered[1]:null
    return {withoutTwo,seconds:delay/1000,entries:candidates.length,games:new Set(candidates.map(x=>x.id)).size,
      updated:candidates.filter(x=>x.updatedReference).length,wins:candidates.filter(x=>x.net!=null&&x.net>0).length,
      turnover,net,roi:net!=null?net/turnover:null}
  })
  const reasons=new Map<string,number>()
  for(const r of rows.filter(r=>r.signal))reasons.set(r.reason,(reasons.get(r.reason)??0)+1)
  const note=(all.games===plan.length?'Test încheiat':'Test parțial')+' · '+all.games+' din '+plan.length+' meciuri. '+all.comparable+
    ' au avut prețuri comparabile. '+all.signals+' semnale au produs intrări în '+all.enteredGames+' meciuri distincte. Citire simulată la 40 s, confirmare obligatorie din ambele surse.'
  const pairs={all:summary(paired),byVenue:markets.map(venue=>({venue,...summary(paired.filter(r=>r.venue===venue))})),rows:paired}
  const output={note,planned:plan.length,all,pairs,inventory,summaries,leagues,divisions,sensitivity,immediate,latency,reasons:Object.fromEntries(reasons),rows}
  mkdirSync(dir,{recursive:true})
  const base=join(dir,'nisa-istoric')
  atomic(base+'.json',JSON.stringify(output,null,2))
  csv(base+'.csv',rows.map(({latencies,...row})=>row))
  csv(base+'-perechi.csv',paired.map(({latencies,...row})=>row))
  csv(base+'-intarzieri.csv',rows.flatMap(r=>r.latencies.map(x=>({match:r.match,id:r.id,phase:r.phase,venue:r.venue,side:r.side,signal:r.signal,...x}))))
  atomic(base+'.md',[
    '# Fotbal · abateri față de Unibet FR în șapte campionate','',note,'',
    'Am ales meciurile după competiție și oră, prin rotație între ligi, înainte de citirea cotelor. Lotul include meciuri încheiate între 8 și 15 decembrie 2026 UTC. Datele istorice vin de la OddsPapi. Rezultatele 1X2 provin din arhiva Football-Data. Verificarea se face după ligă, echipe în aceeași ordine și ora programată UTC exactă. '+finals.size+' rezultate distincte identificate.','',
    '## Rezultatul principal','',...header,
    ...summaries.map(s=>statsLine(s.venue+' · '+s.phase,s)),statsLine('Împreună',all),'',
    '## Ce s-a întâmplat cu semnalele','',pipe(['Decizie','Număr']),'|---|---:|',
    ...[...reasons].map(([reason,n])=>pipe([reason,n])),'',
    'Ca verificare separată, cumpărarea imediată la primul semnal eligibil, fără a aștepta actualizarea celor două surse, ar fi produs '+immediate.entries+' poziții ipotetice în '+immediate.games+' meciuri. Dintre ele, '+immediate.wins+' ar fi fost pe plus. Rezultatul după costuri ar fi fost '+fmt(immediate.net)+' unități din '+fmt(immediate.cost)+' cheltuite. Acest calcul presupune o execuție instantanee neverificabilă și nu intră în rezultatul principal.','',
    '## Ce se schimbă dacă reverificăm doar bursa','',
    'Verificare exploratorie pe aceleași semnale inițiale, o singură dată la fiecare întârziere. Cerem o actualizare a prețului bursei după detecție, limita necesară, o linie completă Unibet încă valabilă și aceleași praguri. Aici permitem ca Unibet să nu se fi actualizat între timp. Coloana Unibet nou numără cazurile în care toate cele trei cote de referință s-au reînnoit. Arhiva poate avea actualizări mai rapide decât fluxul accesibil scannerului.','',
    pipe(['Timp','Intrări','Meciuri','Unibet nou','Pe plus','Cost','Net','Randament','Fără cele mai bune două meciuri']),'|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...latency.map(x=>pipe([x.seconds+' s',x.entries,x.games,x.updated,x.wins,fmt(x.turnover),fmt(x.net),pct(x.roi),fmt(x.withoutTwo)])),'',
    '[Jurnal cu întârzieri](nisa-istoric-intarzieri.csv)','',
    '## Verificare separată pentru o opțiune scumpă','',
    'Simulăm cumpărarea simultană a celorlalte două rezultate 1X2 pe aceeași bursă. Cerem un preț cu cel puțin 5 pp peste reper pe opțiunea exclusă, iar suma prețurilor celorlalte două rezultate trebuie să fie cu minimum 5 pp sub reperul lor. Cerem minimum 2 pp după ambele comisioane și două rezerve de execuție. Cerem actualizarea tuturor celor trei prețuri, inclusiv cel exclus, și verificăm limita fiecărui preț cumpărat. Cel mult un rezultat poate plăti la final. În fișier, side este opțiunea exclusă, iar legs sunt opțiunile cumpărate. Aceasta este o ipoteză exploratorie, formulată după primele capturi. Nu combinăm rezultatele cu strategia principală.','',
    ...header,...pairs.byVenue.map(s=>statsLine(s.venue,s)),statsLine('Împreună',pairs.all),'',
    '[Jurnalul perechilor](nisa-istoric-perechi.csv)','',
    '## Pe competiții','',
    'Diviziile secunde includ Championship, 2. Bundesliga și LaLiga 2. Celelalte patru campionate reprezintă primul eșalon național. Aceste defalcări sunt descriptive.','',
    ...header,...divisions.map(s=>statsLine(s.name,s)),...leagues.map(s=>statsLine(leagueName(s.league),s)),'',
    '## Sensibilitate la intervalul de citire','',...header,...sensitivity.map(s=>statsLine(s.name,s)),'',
    'Variantele folosesc aceleași meciuri. Nu le adunăm și păstrăm ca rezultat principal prima configurație. La o rezervă suplimentară de 2 cenți per contract pe aceleași intrări, rezultatul ar fi '+fmt(all.extraCost)+' unități. Eliminarea celui mai bun meci exclude toate pozițiile acelui meci din grup.','',
    '## Cum citim testul','',
    'Simulăm ultimele 24 de ore înaintea orei programate sau a startului efectiv, oricare vine mai devreme. Pentru live folosim strict intervalul dintre începutul și sfârșitul efectiv. Excludem înregistrările cu fază incertă. Nu folosim actualizări din viitor. Pentru fiecare opțiune păstrăm ultima publicare cunoscută la citire, inclusiv suspendările.',
    '',
    'Comparația cere toate cele trei opțiuni active. Vechimea maximă pre-meci și live este 300 și 90 s pentru Unibet, respectiv 60 și 30 s pentru bursă. Eliminăm proporțional marja din 1X2. Cumpărăm ipotetic doar pe bursă, la o diferență brută de minimum 5 puncte procentuale și minimum 2 puncte rămase după costuri. Cerem o nouă publicare a celor trei cote Unibet după semnal și actualizarea selecției de pe bursă la cel puțin 5 s după semnal. Rezervăm cel mult 180 s pre-meci și 100 s live. O singură încercare pe meci, fază și bursă.',
    '',
    'Prețul este inversul cotei zecimale. Pentru 10 contracte, comisionul modelat este 10 × p × (1 − p) × 0,05 pe Polymarket și × 0,07 pe Kalshi. Rotunjim în sus la cent pe Kalshi și adăugăm un cent per contract pe ambele burse. Rezultatul net este încasarea la final minus costul intrării. Limita monetară trebuie să acopere prețul și rezerva de execuție. Nu avem cantitatea executabilă la vânzare, reguli individuale de decontare verificate sau ordine reale. Pozițiile din același meci sunt corelate. O singură casă poate afișa un preț întârziat. Rezultatele sunt exploratorii.','',
    '[Jurnal CSV](nisa-istoric.csv) · [Rezultate JSON](nisa-istoric.json) · [Scanner](scanner.html)',''
  ].join('\n'))
  return output
}