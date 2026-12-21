// Local OddsPapi history. This file never requests an exchange, a bookmaker
// or an account. A published monetary limit is not order-book quantity.
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import * as sqlite from 'node:sqlite'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {cacheSeries,pilots} from './study-data.ts'
import {detect,feePerContract,size,slip,ttl} from './outlier.ts'
import type {Venue,Side,OutlierInput,RefLine} from './outlier-types.ts'
import type {Quote,Series} from './types.ts'

const venues=['polymarket','kalshi'] as const
const phases=['pre','live'] as const
const sides=['H','A'] as const
const lots=['extins','studiu'] as const
type Phase=OutlierInput['phase']
type Lot=typeof lots[number]|'pilot'
const isUnibet=(b:string)=>/^unibet(?:[._ -][a-z]{2,3})?$/.test(b)
type Line={H:Quote[],A:Quote[]}
type Reference=Map<string,Line>
type Hit=NonNullable<ReturnType<typeof detect>>
const grid=5000,delay=5000
const age=(p:Phase)=>ttl[p]
const stamp=(q:Quote)=>q.checkedAt??q.at
const price=(q:Quote)=>q.ask??1/q.odds
const iso=(t:number|null)=>t==null?'':new Date(t).toISOString()
const target=(q:Quote)=>q.book==='polymarket'&&q.role==='poly'||q.book==='kalshi'&&q.role==='kalshi'
const current=(q:Quote)=>q.active&&Number.isFinite(stamp(q))&&stamp(q)<=q.at&&
  (q.changed??q.at)<=q.at&&(q.limit==null||q.limit>0)
const usable=(q:Quote)=>current(q)&&price(q)>0&&price(q)<1&&
  (q.bid==null||q.bid>0&&q.bid<price(q))
const liquid=(q:Quote)=>(q.askSize==null||q.askSize>=size)&&
  (q.limit==null||q.limit+1e-10>=size*(price(q)+slip))

function upper(rows:Quote[],at:number){
  let l=0,r=rows.length
  while(l<r){
    const m=Math.floor((l+r)/2)
    if(rows[m].at<=at)l=m+1
    else r=m
  }
  return l
}
const last=(rows:Quote[],at:number):Quote|undefined=>rows[upper(rows,at)-1]

function lines(s:Series,phase:Phase,from:number,stop:number,book?:string){
  const refs:Reference=new Map(),markets=new Map<Venue,Line>()
  for(const q of s.quotes){
    if(q.phase!==phase||q.coarse||q.observed||q.scheduledOnly||!Number.isSafeInteger(q.at)||
      q.at<from||q.at>=stop||(q.outcome!=='H'&&q.outcome!=='A'))continue
    let row:Line|undefined
    if(target(q)){
      const venue=q.book as Venue
      row=markets.get(venue)??{H:[],A:[]}
      markets.set(venue,row)
    }else if((!book||q.book===book)&&(q.role==='fr'||q.role==='ref')&&q.book!=='kalshi'&&q.book!=='polymarket'){
      row=refs.get(q.book)??{H:[],A:[]}
      refs.set(q.book,row)
    }
    if(row)row[q.outcome].push(q)
  }
  for(const line of [...refs.values(),...markets.values()])for(const side of sides){
    // Within a millisecond a suspension overrides a price. Stable sorting
    // preserves provider order between valid corrections.
    const rows=line[side]
    rows.sort((a,b)=>a.at-b.at||Number(current(b))-Number(current(a)))
  }
  return {refs,markets}
}

function references(refs:Reference,at:number,phase:Phase){
  const reference:RefLine[]=[]
  let stale=false
  for(const [book,l] of refs){
    const h=last(l.H,at),a=last(l.A,at)
    if(!h||!a||!current(h)||!current(a)||!Number.isFinite(h.odds)||!Number.isFinite(a.odds)||
      h.odds<=1||a.odds<=1)continue
    const time=Math.min(stamp(h),stamp(a))
    if(at-time>age(phase)){stale=true;continue}
    reference.push({book,group:h.group??a.group,H:h.odds,A:a.odds,at:time})
  }
  return {reference,stale}
}

function testOffer(phase:Phase,venue:Venue,side:Side,at:number,q:Quote,reference:RefLine[],book?:string){
  return detect({phase,venue,side,at,reference,ask:price(q),bid:q.bid,askSize:q.askSize},
    book?'unibet':'consensus')
}

function initial(s:Series,lot:Lot,venue:Venue,phase:Phase){
  const m=s.match
  return {lot,venue,phase,id:m.id,league:m.league,match:m.home+' – '+m.away,
    start:m.actualStart!,end:m.end!,ticks:0,common:0,staleTarget:0,staleRefs:0,
    signal:null as number|null,side:'' as Side|'',signalQuote:null as number|null,
    signalPrice:null as number|null,signalProb:null as number|null,signalEdge:null as number|null,
    signalThreshold:null as number|null,signalMad:null as number|null,signalBooks:'',
    checked:null as number|null,entry:null as number|null,entryPrice:null as number|null,
    entryProb:null as number|null,entryEdge:null as number|null,entryBooks:'',
    entryExpected:null as number|null,source:'',ask:null as number|null,bid:null as number|null,
    askSize:null as number|null,bidSize:null as number|null,limit:null as number|null,
    principal:0,fees:0,slippage:0,turnover:0,net:null as number|null,
    result:'',status:'absent',reason:'Fără semnal',hypothetical:true}
}
export type HistoryRow=ReturnType<typeof initial>&{book?:string}
function fill(row:HistoryRow,s:Series,side:Side,q:Quote,hit:Hit){
  row.entry=q.at
  row.entryPrice=price(q)
  row.entryProb=hit.prob
  row.entryEdge=hit.edge
  row.entryExpected=hit.net
  row.entryBooks=hit.books.join('+')
  row.source=q.ask==null?'1/odds':'ask'
  row.ask=q.ask??null
  row.bid=q.bid??null
  row.askSize=q.askSize??null
  row.bidSize=q.bidSize??null
  row.limit=q.limit??null
  row.principal=size*price(q)
  row.fees=size*feePerContract(row.venue,price(q))
  row.slippage=size*slip
  row.turnover=row.principal+row.fees+row.slippage
  const result=s.market.results?.[side],opposite=s.market.results?.[side==='H'?'A':'H']
  row.result=result??'UNDECIDED'
  if(result==='WIN'&&opposite==='LOSE'||result==='LOSE'&&opposite==='WIN')
    row.net=(result==='WIN'?size:0)-row.turnover
  row.status='entered'
  row.reason=row.net==null?'Decontare necunoscută':'Decontare ipotetică'
  return row
}

// The decision is irrevocable. A withdrawn price, a broken consensus or a
// failed first confirmation cannot be replaced with a later, more favorable one.
function confirm(row:HistoryRow,s:Series,side:Side,offers:Quote[],refs:Reference,stop:number){
  const t=row.signal!,start=t+delay,until=Math.min(stop-1,start+(row.phase==='live'?10000:60000))
  const fail=(status:string,reason:string)=>Object.assign(row,{status,reason})
  const checks=new Set<number>()
  if(start<=until)checks.add(start)
  for(const line of [offers,...Array.from(refs.values()).flatMap(l=>[l.H,l.A])]){
    const begin=upper(line,t)
    for(let i=Math.max(0,begin-1);i<line.length&&line[i].at<=until;i++){
      const q=line[i]
      if(q.at>t)checks.add(q.at)
      // A stale reference may temporarily disappear even without an update.
      const expiry=stamp(q)+age(row.phase)+1
      if(expiry>t&&expiry<=until)checks.add(expiry)
    }
  }
  for(const at of [...checks].sort((a,b)=>a-b)){
    const q=last(offers,at)
    row.checked=at
    if(!q||!usable(q))return fail('withdrawn','Cotă retrasă sau invalidă')
    if(at-stamp(q)>age(row.phase))return fail('unconfirmed','Cotă expirată')
    if(!liquid(q))return fail('insufficient','Limită sau cantitate insuficientă')
    const hit=testOffer(row.phase,row.venue,side,at,q,references(refs,at,row.phase).reference,row.book)
    if(!hit?.outlier)return fail('disappeared',hit?'Diferența nu mai trece pragul':'Referințe insuficiente')
    if(q.at===at&&stamp(q)>=start)return fill(row,s,side,q,hit)
  }
  return fail('unconfirmed','Lipsește o publicare nouă în fereastra de reverificare')
}

function replayVenue(s:Series,lot:Lot,phase:Phase,venue:Venue,offers:Line|undefined,refs:Reference,stop:number,book?:string){
  const row:HistoryRow=initial(s,lot,venue,phase)
  if(book)row.book=book
  const minimum=book?1:2
  if(!offers){row.reason='Fără cotații ale bursei';return row}
  const referenceLines=[...refs.values()].filter(l=>l.H.length&&l.A.length)
  if(referenceLines.length<minimum){row.reason='Prea puține perechi de referință';return row}
  const firstRef=referenceLines.map(l=>Math.max(l.H[0].at,l.A[0].at)).sort((a,b)=>a-b)[minimum-1]
  const firstOffer=Math.min(offers.H[0]?.at??Infinity,offers.A[0]?.at??Infinity)
  const start=Math.ceil(Math.max(firstOffer,firstRef)/grid)*grid
  // A 5-second grid can change state only after publication or expiry.
  // Never reuse this de-duplication at confirmation, where a new quote
  // with an unchanged price counts as a fresh observation.
  const source=[offers.H,offers.A,...referenceLines.flatMap(l=>[l.H,l.A])]
  const previous=new Map<Side,{state:string;hit:Hit|undefined}>()
  let next:number
  for(let at=start;at<stop;at=next){
    let event=Infinity
    for(const line of source){
      const i=upper(line,at)
      if(i<line.length)event=Math.min(event,line[i].at)
      if(i){
        const expiry=stamp(line[i-1])+age(phase)+1
        if(expiry>at)event=Math.min(event,expiry)
      }
    }
    next=Math.ceil(event/grid)*grid
    row.ticks++
    const {reference,stale}=references(refs,at,phase)
    if(stale)row.staleRefs++
    if(reference.length<minimum)continue
    let compared=false
    for(const side of sides){
      const quote=last(offers[side],at)
      if(!quote||!usable(quote))continue
      if(at-stamp(quote)>age(phase)){row.staleTarget++;continue}
      const state=JSON.stringify([reference,price(quote),quote.bid,quote.askSize])
      const prior=previous.get(side)
      const hit=prior?.state===state?prior.hit:testOffer(phase,venue,side,at,quote,reference,book)
      previous.set(side,{state,hit})
      if(!hit)continue
      if(!compared)row.common++
      compared=true
      if(!hit.outlier)continue
      Object.assign(row,{signal:at,side,signalQuote:stamp(quote),signalPrice:price(quote),
        signalProb:hit.prob,signalEdge:hit.edge,signalThreshold:hit.threshold,
        signalMad:hit.mad,signalBooks:hit.books.join('+')})
      if(!liquid(quote))return Object.assign(row,{status:'insufficient',reason:'Limită sau cantitate insuficientă la semnal'})
      return confirm(row,s,side,offers[side],refs,stop)
    }
  }
  if(!row.common)row.reason='Fără referințe și cotații simultane eligibile'
  return row
}

export function replayOutlier(s:Series,lot:Lot,book?:string):HistoryRow[]{
  if(book!==undefined&&book!=='unibet.fr')throw Error('Referința unică pentru acest test trebuie să fie unibet.fr.')
  const {match:m,market:k}=s
  if(k.id!=='h2h|incl_ot'||!k.comparable||k.outcomes.slice().sort().join(',')!=='A,H'||
    !m.actualStart||!m.end||m.end<=m.actualStart)throw Error('Meci sau piață incompatibilă '+m.id)
  return phases.flatMap(phase=>{
    const from=phase==='live'?m.actualStart!:-Infinity
    const stop=phase==='live'?m.end!:Math.min(m.start,m.actualStart!)
    const {refs,markets}=lines(s,phase,from,stop,book)
    return venues.map(v=>replayVenue(s,lot,phase,v,markets.get(v),refs,stop,book))
  })
}

export function summarizeHistory(rows:HistoryRow[]){
  const groups=new Map<string,{lot:Lot,book?:string}>()
  if(rows.some(r=>!r.book))for(const lot of lots)groups.set(lot,{lot})
  for(const r of rows)if(r.book||r.lot==='pilot')groups.set(r.lot+'|'+r.book,{lot:r.lot,book:r.book})
  return [...groups.values()].flatMap(({lot,book})=>venues.flatMap(venue=>phases.map(phase=>{
    const candidates=rows.filter(r=>r.phase===phase&&r.venue===venue&&r.lot===lot&&r.book===book)
    if(new Set(candidates.map(r=>r.id)).size!==candidates.length)throw Error('Meci repetat în același lot')
    const signals=candidates.filter(r=>r.signal!=null)
    const entries=signals.filter(r=>r.entry!=null)
    const known=entries.filter(r=>r.net!=null)
    const unknown=entries.filter(r=>r.net==null)
    const count=(status:string)=>signals.filter(r=>r.status===status).length
    const sum=(group:HistoryRow[],fn:(r:HistoryRow)=>number)=>group.reduce((n,r)=>n+fn(r),0)
    const turnover=sum(entries,r=>r.turnover)
    const knownNet=sum(known,r=>r.net!)
    const net=entries.length&&!unknown.length?knownNet:null
    const netMin=entries.length?knownNet-sum(unknown,r=>r.turnover):null
    return {lot,...(book?{book}:{}),venue,phase,games:candidates.length,comparable:candidates.filter(r=>r.common>0).length,
      staleRefs:candidates.filter(r=>r.staleRefs>0).length,staleTarget:candidates.filter(r=>r.staleTarget>0).length,
      signals:signals.length,withdrawn:count('withdrawn'),unconfirmed:count('unconfirmed'),
      disappeared:count('disappeared'),insufficient:count('insufficient'),entries:entries.length,
      withAsk:entries.filter(r=>r.ask!=null).length,withBid:entries.filter(r=>r.bid!=null).length,
      withSize:entries.filter(r=>r.askSize!=null).length,unknown:unknown.length,
      wins:known.filter(r=>r.net!>1e-10).length,losses:known.filter(r=>r.net!< -1e-10).length,
      avgGap:signals.length?sum(signals,r=>r.signalEdge!)/signals.length:null,
      avgEntryGap:entries.length?sum(entries,r=>r.entryEdge!)/entries.length:null,
      turnover,fees:sum(entries,r=>r.fees),slippage:sum(entries,r=>r.slippage),net,
      netMin,netMax:netMin==null?null:netMin+unknown.length*size,roi:net==null?null:net/turnover}
  })))
}

const root=fileURLToPath(new URL('../',import.meta.url))
export function outlierHistory(dir=root){
  const rows:HistoryRow[]=[],seen=new Set<string>()
  const coverage=lots.map(lot=>{
    const stat={lot,games:0,withExchange:0,exchangeRows:0,ask:0,bid:0,askSize:0,bidSize:0,limit:0,
      unknownPhase:0,checked:0,changed:0,withdrawals:0}
    for(const s of cacheSeries(join(dir,'date',lot))){
      if(seen.has(s.match.id))throw Error('Suprapunere de meciuri între loturi '+s.match.id)
      seen.add(s.match.id)
      stat.games++
      let hasExchange=false
      for(const q of s.quotes){
        if(!target(q))continue
        stat.exchangeRows++
        hasExchange=true
        if(q.ask!=null)stat.ask++
        if(q.bid!=null)stat.bid++
        if(q.askSize!=null)stat.askSize++
        if(q.bidSize!=null)stat.bidSize++
        if(q.limit!=null)stat.limit++
        if(q.checkedAt!=null)stat.checked++
        if(q.changed!=null)stat.changed++
        if(!q.active)stat.withdrawals++
        if(q.phase==='unknown')stat.unknownPhase++
      }
      if(!hasExchange)continue
      stat.withExchange++
      rows.push(...replayOutlier(s,lot))
    }
    return stat
  })
  return {coverage,summaries:summarizeHistory(rows),rows}
}

// Decimal odds and settlement are from the same feed. Never combine these
// venue results into a portfolio, since the same match can occur on both.
type History=ReturnType<typeof outlierHistory>
const fmt=(x:number|null,d=4)=>x==null?'—':x.toFixed(d).replace('.',',')
const pct=(x:number|null)=>x==null?'—':fmt(100*x,2)+'%'
const gap=(x:number|null)=>x==null?'—':fmt(100*x,2)
const table=(heads:string[],data:(string|number)[][])=>[
  '| '+heads.join(' | ')+' |','|---'+'|---:'.repeat(heads.length-1)+'|',
  ...data.map(r=>'| '+r.join(' | ')+' |')
].join('\n')
const title=(r:Pick<HistoryRow,'lot'|'venue'|'phase'>)=>r.lot+' · '+
  (r.venue==='kalshi'?'Kalshi':'Polymarket')+' · '+(r.phase==='live'?'live':'pre')
function report({coverage,summaries,rows}:History){
  const entered=rows.filter(r=>r.entry!=null)
  const unique=new Set(entered.map(r=>r.id)).size
  const won=entered.filter(r=>r.net!=null&&r.net>0).length
  const unchanged=entered.filter(r=>r.signalPrice===r.entryPrice).length
  const missingRefs=rows.filter(r=>r.reason==='Referințe insuficiente').length
  const limitAtSignal=rows.filter(r=>r.status==='insufficient'&&r.checked==null).length
  const sum=(f:(r:History['summaries'][number])=>number)=>summaries.reduce((n,r)=>n+f(r),0)
  const total=(f:(r:History['coverage'][number])=>number)=>coverage.reduce((n,r)=>n+f(r),0)
  const pre=sum(r=>r.phase==='pre'?r.signals:0),live=sum(r=>r.phase==='live'?r.signals:0)
  return [
    '# Diferențe de preț între burse și case de pariuri · simulare pe istoric',
    '**Au rămas '+entered.length+' intrări ipotetice în '+unique+' meciuri distincte, '+won+
      ' pe plus.** În cele '+total(r=>r.withExchange)+' de meciuri cu date de bursă am observat '+
      pre+' semnale înainte de start și '+live+' în timpul jocului. Semnalele se numără separat pe bursă și fază. '+
      'Aceeași partidă poate produce rezultate dependente. Tabelele nu reprezintă un portofoliu.',
    'Istoricul OddsPapi furnizează cote zecimale și limite. Din '+total(r=>r.exchangeRows).toLocaleString('ro-RO')+
      ' înregistrări de bursă, '+total(r=>r.ask)+' conțin un ask explicit și '+total(r=>r.askSize)+
      ' indică volumul disponibil la ask. O limită monetară nu dovedește disponibilitatea contractelor la prețul afișat. '+
      'Nu putem confirma execuții sau profitabilitate reală.',
    '## Rezultatele pe fiecare bursă',
    table(['Lot · bursă · fază','Comparabile','Semnale','Intrări','Pe plus','Pe minus','Nedecontate','Cost intrări','Net','ROI'],
      summaries.map(r=>[title(r),r.comparable+'/'+r.games,r.signals,r.entries,r.wins,r.losses,r.unknown,
        fmt(r.turnover),fmt(r.net),pct(r.roi)])),
    '„Comparabile” numără partidele cu cel puțin o comparație validă simultană. Sumele sunt în unități nominale. '+
      'Costul intrărilor include prețul, comisionul și rezerva de execuție. ROI împarte netul la acest cost. '+
      'Fără intrări sau cu decontări incerte, netul și ROI rămân necompletate. Pentru fiecare rezultat incert, '+
      'JSON păstrează limitele date de încasări între 0 și '+size+' unități.',
    '## Motivele renunțării',
    'În '+(sum(r=>r.disappeared)-missingRefs)+' de cazuri diferența a coborât sub prag, iar în '+
      missingRefs+' au rămas prea puține case de referință. Limita sau cantitatea a fost insuficientă pentru '+
      limitAtSignal+' semnale inițiale și pentru încă '+(sum(r=>r.insufficient)-limitAtSignal)+' în timpul așteptării.',
    table(['Lot · bursă · fază','Retragere','Fără reverificare','Prag sau referințe pierdute','Limită sau volum','Diferență la semnal (pp)','La intrare (pp)'],
      summaries.map(r=>[title(r),r.withdrawn,r.unconfirmed,r.disappeared,r.insufficient,gap(r.avgGap),gap(r.avgEntryGap)])),
    'Diferența medie în puncte procentuale este probabilitatea de referință minus prețul indicativ. Mediile la semnal și la intrare folosesc loturi diferite. '+
      'La primul obstacol oprim încercarea pentru acea bursă, fază și partidă. Nu reluăm un semnal pierdut.',
    '## Jurnalul intrărilor ipotetice',
    'În '+unchanged+' din '+entered.length+' cazuri prețul de la reverificare a fost identic cu cel de la semnal. O nouă publicare poate reflecta doar actualizarea limitei.',
    table(['Lot · bursă · fază','Meci','Selecție','Intrare UTC','Preț','Referință','Comision','Net'],
      entered.map(r=>[title(r),r.match.replaceAll('|','/'),r.side,iso(r.entry),fmt(r.entryPrice),pct(r.entryProb),fmt(r.fees),fmt(r.net)])),
    'H indică gazdele, A oaspeții. Se păstrează poziția până la decontarea binară, inclusiv prelungiri. '+
      'Am cerut simultan o victorie și o înfrângere pe selecțiile opuse. Eșantionul conține prea puține încercări pentru o estimare precisă.',
    '## Protocol',
    'Am comparat numai cotele Polymarket și Kalshi cu reperele caselor tradiționale. Pentru fiecare casă am cerut cote active pentru ambele echipe și am normalizat inversele cotelor. '+
      'Am păstrat o singură referință per grup de furnizori. Mediana a cel puțin două grupuri dă probabilitatea de referință. '+
      'Pragul este maximul dintre 5 puncte procentuale și 3 × 1,4826 × abaterea absolută mediană. Cerem și o diferență netă de minimum 2 puncte după costuri.',
    'Am folosit o grilă UTC de 5 secunde pe intervalele publicate ale fiecărei faze. La egalitate verificăm H înainte de A. '+
      'Pre-meci se oprește la prima dintre ora programată și ora efectivă de start. Live începe la startul efectiv și se termină înainte de finalul înregistrat. '+
      'Fiecare referință are vârsta celei mai vechi dintre cele două cote. Limita este '+ttl.live/1000+
      ' s live și '+ttl.pre/1000+' s pre-meci, inclusiv pentru oferta bursei. Omitem pașii fără schimbări sau expirări.',
    'Reverificarea cere prima cotație nouă a aceleiași burse pentru aceeași selecție, de la 5 la 15 s după semnal în live și de la 5 la 65 s pre-meci. '+
      'O retragere, expirarea unei cotații necesare, pierderea avantajului sau o limită insuficientă întrerup așteptarea. '+
      'Verificăm pragul la actualizări și la expirări. '+
      'Rezultatul folosește numai prețul reverificat, fără a căuta o cotație mai bună ulterior.',
    'Prețul este ask dacă există, altfel 1 / cota zecimală. Pentru '+size+' contracte adăugăm '+fmt(slip,2)+
      ' unități pe contract pentru o posibilă execuție nefavorabilă. Limita publicată trebuie să acopere prețul inclusiv această rezervă. '+
      'La un preț p, comisionul ipotetic este '+size+' × c × p × (1 − p), cu c = 0,05 pentru Polymarket și c = 0,07 pentru Kalshi. '+
      'Rotunjim prudent în sus la un cent comisionul total Kalshi. Nu am verificat tarifele istorice specifice fiecărui contract.',
    '## Acoperire și limite',
    table(['Lot','Arhive','Cu bursă','Actualizări bursă','Fază incertă','Inactivă','Limită','Ask','Bid','Volum ask','Volum bid'],
      coverage.map(r=>[r.lot,r.games,r.withExchange,r.exchangeRows,r.unknownPhase,r.withdrawals,r.limit,r.ask,r.bid,r.askSize,r.bidSize])),
    'Loturile locale date/extins și date/studiu sunt disjuncte. Am omis partidele fără actualizări de bursă și observațiile cu fază incertă. '+
      'Raportul folosește exclusiv arhivele locale, fără cele două meciuri-pilot stocate separat. Sunt date consultate anterior, '+
      'deci rezultatul este exploratoriu. Nu verifică accesul din Franța, termenii contractelor, întârzierile reale de publicare sau disponibilitatea efectivă.',
    'Arhivele de bursă au '+total(r=>r.checked)+' marcaje separate ale reverificării și '+total(r=>r.changed)+
      ' ore distincte ale schimbării prețului. Folosim timpul de publicare disponibil. Unele cotații pot fi mai vechi decât par. '+
      'În jurnal, staleTarget și staleRefs semnalează verificări cu date expirate înaintea primei decizii. '+
      'Cotațiile prea vechi sunt excluse din comparație.',
    'Comanda locală `node src/outlier-history.ts` regenerează [jurnalul CSV](./outlier-istoric.csv) și [rezultatele JSON](./outlier-istoric.json).'
  ].join('\n\n')+'\n'
}
function writeHistory(result:History|UnibetHistory){
  if(!result.rows.length)throw Error('Nu există arhive locale compatibile cu bursele.')
  const dir=join(root,'rapoarte')
  mkdirSync(dir,{recursive:true})
  const keys=Object.keys(result.rows[0]) as (keyof HistoryRow)[]
  const time=new Set<string>(['start','end','signal','signalQuote','checked','entry'])
  const cell=(x:unknown)=>x==null?'':typeof x==='string'?'"'+x.replaceAll('"','""')+'"':String(x)
  const csv=[keys.join(','),...result.rows.map(r=>keys.map(k=>
    cell(time.has(k)?iso(r[k] as number|null):r[k])).join(','))]
  const name='snapshots' in result?'unibet-istoric':'outlier-istoric'
  writeFileSync(join(dir,name+'.csv'),'\uFEFF'+csv.join('\r\n')+'\r\n')
  writeFileSync(join(dir,name+'.json'),JSON.stringify(result,null,2)+'\n')
  writeFileSync(join(dir,name+'.md'),'snapshots' in result?unibetReport(result):report(result))
}

const Database=(sqlite as typeof sqlite & {Database?:typeof sqlite.DatabaseSync}).Database??sqlite.DatabaseSync
type Reader=InstanceType<typeof Database>
type Observed={source:string;book:string;games:number;captures:number;polymarket:number;kalshi:number;quotes:number}

// The observed OddsPapi and The Odds API batches have separate clocks.
// Count exact same-batch intersections only. These are an inventory, not bets.
function snapshotInventory(db:Reader):Observed[]{
  return db.prepare(`
    with u as (
      select q.market,q.batch,q.book,q.at,q.phase,count(*) n
      from quotes q where q.origin='observed' and q.book like 'unibet%'
      group by q.market,q.batch,q.book,q.at,q.phase
    ), coverage as (
      select u.market,u.batch,u.book,u.at,u.n,
       max(case when x.book='kalshi' then 1 else 0 end) k,
       max(case when x.book='polymarket' then 1 else 0 end) p
      from u left join quotes x on x.market=u.market and x.batch=u.batch and x.phase=u.phase
       and x.at=u.at and x.origin='observed' and x.book in ('kalshi','polymarket')
      group by u.market,u.batch,u.book,u.at,u.phase
    )
    select i.source,c.book,count(distinct m.event) games,count(distinct c.at) captures,
      count(distinct case when c.p then m.event end) polymarket,
      count(distinct case when c.k then m.event end) kalshi,sum(c.n) quotes
    from coverage c join imports i on c.batch=i.id join markets m on c.market=m.id
    where i.source in ('theodds','oddspapi')
    group by i.source,c.book order by i.source,c.book`).all().filter(r=>isUnibet(String(r.book))) as Observed[]
}

function* pilotArchive(db:Reader):Generator<Series>{
  for(const id of pilots){
    const row=db.prepare(`select e.meta game,m.meta market,m.id id from markets m
      join events e on e.id=m.event where m.event=? and m.name='h2h|incl_ot'`).get('papi:'+id)
    if(!row)continue
    const quotes:Quote[]=[]
    for(const q of db.prepare(`select q.book,q.role,q.outcome,q.at,q.odds,q.active,q.phase,q.extra
      from quotes q join imports i on q.batch=i.id where q.market=? and q.origin='archive'
      and i.source='oddspapi' and (q.book like 'unibet%' or q.book in ('kalshi','polymarket'))
      order by q.at,q.id`).iterate(row.id)){
      quotes.push({...JSON.parse(String(q.extra)),book:q.book,role:q.role,outcome:q.outcome,
        at:q.at,odds:q.odds,active:!!q.active,phase:q.phase})
    }
    yield {match:JSON.parse(String(row.game)),market:JSON.parse(String(row.market)),quotes}
  }
}

type BrandCoverage={book:string;games:number;quotes:number;polymarket:number;kalshi:number}
export function unibetHistory(dir=root){
  const rows:HistoryRow[]=[],seen=new Set<string>()
  const consume=(lot:Lot,data:Iterable<Series>)=>{
    const brands=new Map<string,BrandCoverage>()
    const stat={lot,games:0,withExchange:0,exchangeRows:0,ask:0,bid:0,askSize:0,bidSize:0,limit:0,
      unknownPhase:0,checked:0,changed:0,withdrawals:0}
    for(const s of data){
      if(seen.has(s.match.id))throw Error('Meci duplicat între loturi '+s.match.id)
      seen.add(s.match.id)
      stat.games++
      const present=new Set<string>(),sources=new Map<string,number>()
      for(const q of s.quotes){
        if(target(q)){
          present.add(q.book)
          stat.exchangeRows++
          if(q.ask!=null)stat.ask++
          if(q.bid!=null)stat.bid++
          if(q.askSize!=null)stat.askSize++
          if(q.bidSize!=null)stat.bidSize++
          if(q.limit!=null)stat.limit++
          if(q.checkedAt!=null)stat.checked++
          if(q.changed!=null)stat.changed++
          if(!q.active)stat.withdrawals++
          if(q.phase==='unknown')stat.unknownPhase++
        }else if(isUnibet(q.book)&&(q.role==='ref'||q.role==='fr')){
          sources.set(q.book,(sources.get(q.book)??0)+1)
        }
      }
      if(!present.size)continue
      stat.withExchange++
      for(const [book,n] of sources){
        const x=brands.get(book)??{book,games:0,quotes:0,polymarket:0,kalshi:0}
        x.games++
        x.quotes+=n
        for(const v of venues)if(present.has(v))x[v]++
        brands.set(book,x)
        if(book==='unibet.fr')rows.push(...replayOutlier(s,lot,book))
      }
    }
    return {...stat,brands:[...brands.values()]}
  }
  const coverage=lots.map(lot=>consume(lot,cacheSeries(join(dir,'date',lot))))
  const file=join(dir,'date','cote.sqlite')
  let snapshots:Observed[]=[]
  if(existsSync(file)){
    const db=new Database(file,{readOnly:true})
    try{
      snapshots=snapshotInventory(db)
      coverage.push(consume('pilot',pilotArchive(db)))
    }finally{db.close()}
  }
  const overview=venues.flatMap(venue=>phases.map(phase=>{
    const entered=rows.filter(r=>r.phase===phase&&r.venue===venue&&r.entry!=null)
    const turnover=entered.reduce((n,r)=>n+r.turnover,0)
    const net=entered.length&&entered.every(r=>r.net!=null)?entered.reduce((n,r)=>n+r.net!,0):null
    const best=net==null?null:entered.reduce((a,b)=>a.net!>=b.net!?a:b)
    return {venue,phase,entries:entered.length,wins:entered.filter(r=>r.net!=null&&r.net>0).length,
      turnover,net,roi:net==null?null:net/turnover,best:best?.id??null,
      withoutBest:net!=null&&best&&entered.length>1?net-best.net!:null}
  }))
  return {coverage,snapshots,overview,summaries:summarizeHistory(rows),rows}
}
type UnibetHistory=ReturnType<typeof unibetHistory>

function unibetReport({coverage,snapshots,overview,summaries,rows}:UnibetHistory){
  const entered=rows.filter(r=>r.entry!=null)
  const amount=(phase:Phase)=>summaries.filter(s=>s.phase===phase).reduce((a,r)=>a+r.signals,0)
  const common=new Set(rows.map(r=>r.id)).size
  const won=entered.filter(r=>r.net!=null&&r.net>0).length
  const sum=(fn:(r:UnibetHistory['coverage'][number])=>number)=>coverage.reduce((a,r)=>a+fn(r),0)
  const direct=coverage.some(r=>r.brands.some(b=>b.book==='unibet.com'))||snapshots.some(r=>r.book==='unibet.com')
  return [
    '# Unibet.fr ca referință pentru Polymarket și Kalshi',
    '**Nicio tranzacție reală nu este confirmată.** Din '+common+' de meciuri cu date comune am identificat '+
      amount('pre')+' semnale înainte de start și '+amount('live')+' în timpul jocului. Au rămas '+
      entered.length+' de intrări ipotetice în '+new Set(entered.map(r=>r.id)).size+' meciuri distincte, '+won+
      ' pe plus. Același meci poate apărea la ambele burse sau în ambele faze.',
    'Unibet.fr este singura referință a acestui test. Simulăm doar cumpărarea pe burse. '+
      (direct?'Am menținut separat identificatorul Unibet.com, exclus din această simulare.':
      'În datele comune examinate nu apare un flux identificat drept Unibet.com. Cotele franceze nu permit o concluzie despre oferta internațională.'),
    '## Toate loturile, inclusiv meciurile pilot',
    table(['Bursă','Fază','Intrări','Pe plus','Cost intrări','Net','ROI','Net fără cel mai bun meci'],
      overview.map(r=>[r.venue,r.phase,r.entries,r.wins,fmt(r.turnover),fmt(r.net),pct(r.roi),fmt(r.withoutBest)])),
    'Ultima coloană elimină partida cu cel mai mare net din fiecare combinație de bursă și fază. Este o verificare a sensibilității la un singur rezultat, fără schimbarea regulii de selecție.',
    '## Rezultate pe loturi separate',
    table(['Lot · bursă · fază','Comparabile','Semnale','Intrări','Pe plus','Pe minus','Nedecontate','Cost intrări','Net','ROI'],
      summaries.map(r=>[title(r),r.comparable+'/'+r.games,r.signals,r.entries,r.wins,r.losses,r.unknown,
        fmt(r.turnover),fmt(r.net),pct(r.roi)])),
    '„Comparabile” numără partidele cu cel puțin o comparație simultană validă. ROI este netul împărțit la suma costurilor de intrare. Valorile sunt în unități nominale. Lipsa intrărilor sau o decontare incertă lasă netul și ROI necompletate. Pentru fiecare decontare lipsă, JSON păstrează limitele date de încasări între 0 și '+size+' unități.',
    'Aceste arhive au fost analizate anterior. Meciurile pilot sunt prezentate separat. Rezultatele pe puține intrări sunt sensibile la un singur meci, iar loturile și bursele nu constituie confirmări independente ale profitabilității.',
    '## Filtrarea semnalelor',
    table(['Lot · bursă · fază','Retragere','Fără reverificare','Prag sau reper pierdut','Limită sau volum','Diferență la semnal (pp)','La intrare (pp)'],
      summaries.map(r=>[title(r),r.withdrawn,r.unconfirmed,r.disappeared,r.insufficient,gap(r.avgGap),gap(r.avgEntryGap)])),
    'Diferențele sunt medii ale probabilității normalizate Unibet.fr minus prețul de bursă, în puncte procentuale. Mediile la semnal și la intrare au numitori diferiți.',
    '## Disponibilitatea istorică',
    table(['Arhivă OddsPapi','Meciuri','Cu bursă','Marcă','Meciuri comune','Polymarket','Kalshi','Cote Unibet'],
      coverage.flatMap(r=>r.brands.map(b=>[r.lot,r.games,r.withExchange,b.book,b.games,b.polymarket,b.kalshi,b.quotes]))),
    'Am examinat contractele pentru câștigător inclusiv prelungiri din date/extins, date/studiu și cele două meciuri pilot păstrate în SQLite. Meciurile comune au cel puțin o înregistrare de la Unibet și una de bursă. Tabelul de rezultate aplică suplimentar sincronizarea, prospețimea și pragurile de preț.',
    'În cele '+sum(r=>r.withExchange)+' de arhive cu bursă am găsit '+sum(r=>r.exchangeRows).toLocaleString('ro-RO')+
      ' înregistrări de bursă, dintre care '+sum(r=>r.ask)+' cu ask explicit, '+sum(r=>r.bid)+
      ' cu bid, '+sum(r=>r.askSize)+' cu volum la ask și '+sum(r=>r.limit).toLocaleString('ro-RO')+
      ' cu limită monetară. Limita nu dovedește că prețul era executabil. O nouă publicare poate reflecta doar o schimbare a limitei.',
    '## Instantanee observate separat în SQLite',
    table(['Furnizor','Marcă','Momente','Meciuri','Meciuri cu Polymarket','Meciuri cu Kalshi','Cote Unibet'],
      snapshots.map(r=>[r.source==='theodds'?'The Odds API':'OddsPapi',r.book,r.captures,r.games,r.polymarket,r.kalshi,r.quotes])),
    'Identificatorul unibet_fr din The Odds API este stocat ca unibet.fr. Disponibilitatea cere aceeași piață, fază, oră, sursă și rundă de colectare. Aceste numere includ și piețe cu trei rezultate. Un singur instantaneu nu permite reverificarea după cinci secunde. Nu am inclus instantaneele ori capturile din date/scanner în rezultatele istorice.',
    '## Metoda',
    'Pentru fiecare selecție, împărțim inversa cotei Unibet.fr la suma inverselor celor două cote active. Cerem o diferență față de bursă de minimum 5 puncte procentuale înainte de costuri și minimum 2 după costuri. O singură referință nu poate măsura acordul între surse. Diferența poate proveni și dintr-o cotă de referință întârziată.',
    'La fiecare 5 s pe grila UTC căutăm prima abatere pe meci, bursă și fază. H are prioritate la semnale simultane. Reperul are vechimea celei mai vechi dintre cele două cote. Limita de vârstă pentru reper și bursă este de '+ttl.live/1000+' s live și '+ttl.pre/1000+
      ' s pre-meci. Înainte de meci ne oprim la prima dintre ora programată și cea efectivă. Live folosim doar intervalul dintre începutul efectiv și finalul înregistrat. Nu folosim cotele cu fază incertă.',
    'Reverificăm prima publicare nouă pentru aceeași selecție pe aceeași bursă între 5 și 15 s după semnal în live ori între 5 și 65 s pre-meci. Verificăm avantajul și disponibilitatea inclusiv la actualizările intermediare și la expirări. La prima problemă oprim încercarea. Tranzacțiile ipotetice sunt păstrate până la decontarea binară confirmată de arhivă.',
    'Prețul p este ask dacă există, altfel 1 / cota zecimală indicativă. Adăugăm '+fmt(slip,2)+' unități pe contract pentru o posibilă execuție nefavorabilă. Limita trebuie să acopere prețul și această rezervă. Comisionul modelat pentru '+size+' contracte este '+size+' × c × p × (1 − p). Folosim c = 0,05 pentru Polymarket și c = 0,07 pentru Kalshi, cu rotunjire prudentă în sus la un cent a totalului Kalshi. Tarifele fiecărui contract la data istorică rămân neverificate.',
    '## Jurnalul intrărilor',
    table(['Lot · bursă · fază','Meci','Selecție','Intrare UTC','Preț','Unibet.fr','Comision','Net'],
      entered.map(r=>[title(r),r.match.replaceAll('|','/'),r.side,iso(r.entry),fmt(r.entryPrice),pct(r.entryProb),fmt(r.fees),fmt(r.net)])),
    'H indică gazdele, A oaspeții. Comanda locală `node src/outlier-history.ts --unibet` regenerează [jurnalul CSV](./unibet-istoric.csv) și [rezultatele JSON](./unibet-istoric.json).'
  ].join('\n\n')+'\n'
}
if(import.meta.main)writeHistory(process.argv.includes('--unibet')?unibetHistory():outlierHistory())
