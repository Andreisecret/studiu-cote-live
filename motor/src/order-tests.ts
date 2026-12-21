// Historical backtest only. All rules are fixed across lots, with the same first
// trigger reused across execution scenarios regardless of downstream availability.
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readBooks,good,type Frame} from './depth.ts'

export type {Frame} from './depth.ts'
// Supply one selected contract per event, only within the pre-resolution window.
// Frames are UTC milliseconds. Increment epoch at each reseed and after any invalid
// book. Retain stale/withdrawn frames with size 0, do not forward-fill through gaps.
export type Book={
  sport:string; meci:string; start_utc:string; selectie:string; market_id:string
  frames:Frame[]
}
const rules=['A','B','C','D'] as const
type Rule=typeof rules[number]
export const scenarios=[
  {scenariu:'baza',cost:.02,slip:0,delay:5},
  {scenariu:'fara_cost',cost:0,slip:0,delay:5},
  {scenariu:'cost_4',cost:.04,slip:0,delay:5},
  {scenariu:'alunecare',cost:.02,slip:.01,delay:5},
  {scenariu:'intarziere',cost:.02,slip:0,delay:15},
  {scenariu:'sport',cost:.05,slip:0,delay:5}
] as const
const comparison={scenariu:'comparatie_60',cost:.02,slip:0,delay:60} as const
type Scenario=(Omit<typeof scenarios[number],'delay'>&{delay:number})|typeof comparison
const minuteScenarios=scenarios.map(s=>({...s,delay:s.scenariu==='intarziere'?120:60}))
const size=10,hold=180_000,tolerance=10_000,eps=1e-10
const mid=(f:Frame)=>(f.bid+f.ask)/2
const utc=(f?:Frame)=>f?new Date(f.at).toISOString():null
const round=(x:number)=>Number(x.toFixed(9))
const valid=(f:Frame)=>good(f)&&Number.isFinite(f.askSize)&&Number.isFinite(f.bidSize)
type Trigger={now:Frame; minute?:Frame; earlier?:Frame}

function triggers(frames:Frame[]){
  const found:Partial<Record<Rule,Trigger>>={}
  let one=-1,six=-1
  for(let i=0;i<frames.length;i++){
    const now=frames[i]
    if(!Number.isSafeInteger(now.at)||!Number.isSafeInteger(now.epoch)||
      (i&&(now.at<=frames[i-1].at||now.epoch<frames[i-1].epoch)))
      throw Error('Cadrele trebuie ordonate strict, cu epoci nedescrescătoare.')
    if(!valid(now))continue
    const cheap=now.ask-now.bid<=.02+eps
    const ratio=now.bidSize/now.askSize
    if(!found.C&&cheap&&ratio>=3-eps)found.C={now}
    const target=now.at-60_000
    while(one+1<i&&frames[one+1].at<=target)one++
    const minute=frames[one]
    if(!minute||!valid(minute)||minute.epoch!==now.epoch||target-minute.at>tolerance)continue
    const delta=mid(now)-mid(minute)
    if(!found.A&&delta<=-.03+eps)found.A={now,minute}
    if(!found.B&&cheap&&ratio>=1.5-eps&&delta>=.03-eps)found.B={now,minute}
    if(found.D||delta<.01-eps)continue
    // A five-minute decline ending at t−60s, then a one-minute recovery.
    const start=target-300_000
    while(six+1<i&&frames[six+1].at<=start)six++
    const earlier=frames[six]
    if(earlier&&valid(earlier)&&earlier.epoch===now.epoch&&start-earlier.at<=tolerance&&
      mid(earlier)-mid(minute)>=.05-eps)found.D={now,minute,earlier}
  }
  return found
}

// The first recorded frame after the target is binding, even if invalid.
function first(frames:Frame[],target:number):Frame|undefined{
  let l=0,r=frames.length
  while(l<r){
    const m=Math.floor((l+r)/2)
    if(frames[m].at<target)l=m+1
    else r=m
  }
  const f=frames[l]
  if(f&&f.at<=target+tolerance)return f
}

function simulate(book:Book,lot:string,strategie:Rule,t:Trigger|undefined,s:Scenario){
  const {sport,meci,start_utc,selectie,market_id,frames}=book
  const {now,minute,earlier}=t??{}
  const entry=now&&first(frames,now.at+1000*s.delay)
  const ready=entry&&entry.epoch===now?.epoch&&valid(entry)
  const ask=ready&&entry.askSize>=size?Math.min(1,entry.ask+s.slip):null
  const fee=(p:number)=>size*s.cost*p*(s.scenariu==='sport'?1-p:1)
  const paid=ask==null?null:size*ask+fee(ask)
  const exit=entry&&paid!=null?first(frames,entry.at+hold):undefined
  // As in depth.ts, a later fresh, valid book is sufficient for a timed sale.
  // Never infer that a standing order survived a reconnect.
  const available=exit&&valid(exit)
  const bid=available&&exit.bidSize>=size?Math.max(0,exit.bid-s.slip):null
  const complete=ask!=null&&bid!=null
  const gross=complete?size*(bid-ask):null
  const fees=complete?fee(bid)+fee(ask):null
  const net=gross!=null&&fees!=null?round(gross-fees):null
  const stare=!now?'fără semnal'
    :!entry?'intrare fără observație'
    :entry.epoch!==now.epoch?'secvență întreruptă'
    :!ready?'intrare invalidă'
    :ask==null?'volum ask insuficient'
    :!exit?'ieșire fără observație'
    :!available?'ieșire invalidă'
    :bid==null?'volum bid insuficient':'simulare completă'
  return {lot,sport,meci,start_utc,selectie,market_id,strategie,scenariu:s.scenariu,stare,
    contracte:size,cost_pct:s.scenariu==='sport'?null:s.cost*100,
    coef_sport:s.scenariu==='sport'?s.cost:null,alunecare_usd:s.slip,intarziere_s:s.delay,
    reper_360_utc:utc(earlier),mid_360:earlier?round(mid(earlier)):null,
    reper_60_utc:utc(minute),mid_60:minute?round(mid(minute)):null,
    semnal_utc:utc(now),mid_semnal:now?round(mid(now)):null,
    spread:now?round(now.ask-now.bid):null,raport_volum:now?round(now.bidSize/now.askSize):null,
    epoca_semnal:now?.epoch??null,observatie_intrare_utc:utc(entry),epoca_intrare:entry?.epoch??null,
    sursa_intrare:entry?.source??null,ask:ready?entry.ask:null,volum_ask:ready?entry.askSize:null,
    intrare_utc:paid!=null?utc(entry):null,pret_intrare:ask==null?null:round(ask),
    cost_intrare_usd:paid==null?null:round(paid),observatie_iesire_utc:utc(exit),
    epoca_iesire:exit?.epoch??null,sursa_iesire:exit?.source??null,
    bid:available?exit.bid:null,volum_bid:available?exit.bidSize:null,
    iesire_utc:net!=null?utc(exit):null,pret_iesire:bid==null?null:round(bid),
    brut_usd:gross==null?null:round(gross),costuri_usd:fees==null?null:round(fees),net_usd:net,
    net_min_usd:net??(paid==null?null:round(-paid)),net_max_usd:net??(paid==null?null:round(size-paid))}
}
export type OrderRow=ReturnType<typeof simulate>

function evaluate(books:Book[],lot:string,variants:readonly Scenario[]):OrderRow[]{
  const ids=new Set<string>(),events=new Set<string>()
  return books.flatMap(book=>{
    const key=JSON.stringify([book.sport,book.meci,Date.parse(book.start_utc)])
    if(ids.has(book.market_id)||events.has(key)||!Number.isFinite(Date.parse(book.start_utc)))
      throw Error('Se cere o singură selecție pe meci, cu dată validă.')
    ids.add(book.market_id)
    events.add(key)
    const signals=triggers(book.frames)
    return rules.flatMap(r=>variants.map(s=>simulate(book,lot,r,signals[r],s)))
  })
}

export function evaluateBooks(books:Book[],lot:string){
  return evaluate(books,lot,scenarios)
}

// Separate coarse-sampling experiment. Never infer a quote between minute stamps.
export function evaluateMinuteBooks(books:Book[],lot:string){
  return evaluate(books,lot,minuteScenarios)
}

// Keep the full-frequency signal sequence unchanged and change only entry time.
export function evaluateValidationBooks(books:Book[],lot:'CS'|'UFC'){
  return evaluate(books,lot,[...scenarios,comparison])
}

// One-sided exact binomial test of P(positive P&L | entry) > 1/2. Unresolved
// positions are counted as failures. Use log summation for large external samples.
function signP(wins:number,n:number){
  if(!n)return null
  if(!wins)return 1
  let logP=-n*Math.LN2,tail=0
  for(let k=0;k<=n;k++){
    if(k>=wins)tail+=Math.exp(logP)
    if(k<n)logP+=Math.log((n-k)/(k+1))
  }
  return Math.min(1,tail)
}

const draws=5000
function bootstrap(rows:OrderRow[]){
  // Draw events, never individual quotes. Each resample gives two ROI bounds.
  // If no entry was made ROI is undefined; expose how often this happens.
  let seed=0x5EED
  const lows:number[]=[],highs:number[]=[]
  if(rows.some(r=>r.cost_intrare_usd!=null)){
    for(let b=0;b<draws;b++){
      let total=0,lo=0,hi=0
      for(let j=0;j<rows.length;j++){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0
        const r=rows[Math.floor(rows.length*seed/4294967296)]
        total+=r.cost_intrare_usd??0
        lo+=r.net_min_usd??0
        hi+=r.net_max_usd??0
      }
      if(total>0){
        lows.push(100*lo/total)
        highs.push(100*hi/total)
      }
    }
  }
  const quantile=(x:number[],q:number)=>x.length
    ?round(x.sort((a,b)=>a-b)[Math.floor(q*(x.length-1))]):null
  return {bootstrap_valide:lows.length,bootstrap_total:draws,
    bootstrap_min_pct:quantile(lows,.025),bootstrap_max_pct:quantile(highs,.975)}
}
function summarize(rows:OrderRow[]){
  const {lot,strategie,scenariu}=rows[0]
  if(new Set(rows.map(r=>r.market_id)).size!==rows.length)
    throw Error('Același meci apare de două ori în aceeași variantă.')
  const sum=(field:'cost_intrare_usd'|'net_usd'|'net_min_usd'|'net_max_usd')=>
    round(rows.reduce((total,row)=>total+(row[field]??0),0))
  const intrari=rows.filter(r=>r.cost_intrare_usd!=null).length
  const inchise=rows.filter(r=>r.net_usd!=null).length
  const castiguri=rows.filter(r=>r.net_usd!=null&&r.net_usd>0).length
  const pierderi=rows.filter(r=>r.net_usd!=null&&r.net_usd<0).length
  const paid=sum('cost_intrare_usd')
  const min=intrari?sum('net_min_usd'):null,max=intrari?sum('net_max_usd'):null
  const net=intrari&&inchise===intrari?sum('net_usd'):null
  const roi=(x:number|null)=>x==null||!paid?null:round(100*x/paid)
  const p=scenariu==='baza'||scenariu===comparison.scenariu?signP(castiguri,intrari):null
  const family=rules.length*(lot==='CS'||lot==='UFC'?2:1)
  return {lot,strategie,scenariu,meciuri:rows.length,semnale:rows.filter(r=>r.semnal_utc).length,
    intrari,inchise,deschise:intrari-inchise,castiguri,pierderi,zero:inchise-castiguri-pierderi,
    cost_intrari_usd:paid,net_inchise_usd:inchise?sum('net_usd'):null,
    net_min_usd:min,net_max_usd:max,net_usd:net,roi_min_pct:roi(min),roi_max_pct:roi(max),
    roi_pct:roi(net),...bootstrap(rows),p_brut:p,p_bonferroni:p==null?null:Math.min(1,family*p)}
}
export type OrderSummary=ReturnType<typeof summarize>
export function summarizeOrders(rows:OrderRow[]):OrderSummary[]{
  const groups=new Map<string,OrderRow[]>()
  for(const r of rows){
    const key=JSON.stringify([r.lot,r.strategie,r.scenariu])
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(r)
  }
  return Array.from(groups.values(),summarize)
}

// Separate cohorts, with no ranking or tuning between them.
function coverage(lot:string,books:Book[]){
  const stamps=books.map(b=>Date.parse(b.start_utc)).sort((a,b)=>a-b)
  const first=books.flatMap(b=>b.frames.length?[b.frames[0].at]:[])
  const last=books.flatMap(b=>b.frames.length?[b.frames.at(-1)!.at]:[])
  return {lot,meciuri:books.length,prima_deschidere_utc:new Date(stamps[0]).toISOString(),
    ultima_deschidere_utc:new Date(stamps.at(-1)!).toISOString(),
    prima_observatie_utc:first.length?new Date(Math.min(...first)).toISOString():null,
    ultima_observatie_utc:last.length?new Date(Math.max(...last)).toISOString():null,
    observatii:books.reduce((n,b)=>n+b.frames.length,0),
    excluse:books.reduce((n,b)=>n+b.frames.reduce((m,f)=>m+Number(!valid(f)),0),0)}
}
export function orderStudy(extra:Book[]=[],validation:Partial<Record<'CS'|'UFC',Book[]>>={}){
  const books=readBooks()
  const mlb=books.filter(b=>b.sport==='MLB'),nba=books.filter(b=>b.sport==='NBA')
  if(mlb.length!==23||nba.length!==6||Math.max(...mlb.map(b=>Date.parse(b.start_utc)))>=
    Math.min(...nba.map(b=>Date.parse(b.start_utc))))throw Error('Loturile istorice s-au schimbat.')
  const jurnal=[...evaluateBooks(mlb,'MLB'),...evaluateBooks(nba,'NBA')]
  const loturi=[coverage('MLB',mlb),coverage('NBA',nba)]
  if(extra.length){
    jurnal.push(...evaluateMinuteBooks(extra,'PMXT'))
    loturi.push(coverage('PMXT',extra))
  }
  const eventKey=(b:Book)=>JSON.stringify([Date.parse(b.start_utc),b.meci.toLowerCase().trim()])
  const known=[...books,...extra]
  const ids=new Set(known.map(b=>b.market_id)),events=new Set(known.map(eventKey))
  for(const lot of ['CS','UFC'] as const){
    const sample=validation[lot]
    if(!sample)continue
    const independent=sample.filter(b=>!ids.has(b.market_id)&&!events.has(eventKey(b)))
    if(!independent.length)throw Error('Nu există meciuri noi pentru '+lot+'.')
    for(const b of independent){ids.add(b.market_id);events.add(eventKey(b))}
    jurnal.push(...evaluateValidationBooks(independent,lot))
    loturi.push(coverage(lot,independent))
  }
  return {loturi,rezumate:summarizeOrders(jurnal),jurnal}
}

const fmt=(x:number|null,d=2)=>x==null?'—':x.toFixed(d).replace('.',',')
const interval=(lo:number|null,hi:number|null,d=2)=>lo==null||hi==null?'—'
  :lo===hi?fmt(lo,d):'['+fmt(lo,d)+' … '+fmt(hi,d)+']'
const table=(header:string[],fields:(string|number)[][])=>[
  '| '+header.join(' | ')+' |','|---'+'|---:'.repeat(header.length-1)+'|',
  ...fields.map(row=>'| '+row.join(' | ')+' |')
].join('\n')
const scenarioName={baza:'Bază',comparatie_60:'60 s',fara_cost:'0%',cost_4:'4%',alunecare:'1 cent',intarziere:'Întârziere',sport:'Sport'}

function markdown({loturi,rezumate,jurnal}:ReturnType<typeof orderStudy>){
  const base=rezumate.filter(r=>r.scenariu==='baza'||r.scenariu===comparison.scenariu)
  const extended=base.some(r=>r.scenariu===comparison.scenariu)
  const label=(r:OrderSummary)=>r.lot+(r.scenariu===comparison.scenariu||r.lot==='PMXT'?' 60 s':' 5 s')
  const pmxt=loturi.find(d=>d.lot==='PMXT')
  const summary=table(['Lot','Regulă','Semnale','Intrări','Închise','Fără ieșire','Pe plus','Cost intrări $',
    'Net închise $','Net toate $','ROI toate %'],base.map(r=>[
    label(r),r.strategie,r.semnale,r.intrari,r.inchise,r.deschise,r.castiguri,fmt(r.cost_intrari_usd),
    fmt(r.net_inchise_usd,4),interval(r.net_min_usd,r.net_max_usd,4),interval(r.roi_min_pct,r.roi_max_pct)]))
  const uncertainty=table(['Lot','Regulă','Bootstrap ROI %','Replici cu intrări','p brut','p corectat'],
    base.map(r=>[label(r),r.strategie,interval(r.bootstrap_min_pct,r.bootstrap_max_pct),
      r.bootstrap_valide,fmt(r.p_brut,4),fmt(r.p_bonferroni,4)]))
  const sensitivity=table(['Lot','Regulă','Schimbare','Intrări','Închise','Net închise $','Net toate $','ROI toate %'],
    rezumate.filter(r=>r.scenariu!=='baza'&&r.scenariu!==comparison.scenariu).map(r=>[
      r.lot,r.strategie,scenarioName[r.scenariu],r.intrari,r.inchise,fmt(r.net_inchise_usd,4),
      interval(r.net_min_usd,r.net_max_usd,4),interval(r.roi_min_pct,r.roi_max_pct)]))
  const losses=table(['Lot','Regulă','Intrare lipsă sau invalidă','Volum ask mic','Ieșire lipsă sau invalidă','Volum bid mic'],
    base.map(r=>{
      const v=jurnal.filter(j=>j.lot===r.lot&&j.strategie===r.strategie&&j.scenariu===r.scenariu)
      const a=v.filter(j=>j.stare==='volum ask insuficient').length
      const b=v.filter(j=>j.stare==='volum bid insuficient').length
      return [label(r),r.strategie,r.semnale-r.intrari-a,a,r.deschise-b,b]
    }))
  const observations=table(['Lot','Meciuri','Observații','Invalide','Prima observație UTC','Ultima observație UTC'],
    loturi.map(r=>[r.lot,r.meciuri,r.observatii,r.excluse,r.prima_observatie_utc??'—',r.ultima_observatie_utc??'—']))
  const nbaB=(scenario:OrderRow['scenariu'])=>rezumate.find(r=>
    r.lot==='NBA'&&r.strategie==='B'&&r.scenariu===scenario)!
  const b=nbaB('baza')
  const minuteB=(scenario:OrderRow['scenariu'])=>rezumate.find(r=>
    r.lot==='PMXT'&&r.strategie==='B'&&r.scenariu===scenario)!
  const pmxtNote=()=>{
    const r=minuteB('baza')
    const trades=jurnal.filter(j=>j.lot==='PMXT'&&j.scenariu==='baza'&&j.strategie==='B'&&j.net_usd!=null)
    return '**În experimentul separat PMXT**, regula B însumează '+fmt(r.net_usd,4)+' USD pe '+r.inchise+
      ' poziții închise. Rezultatul provine din '+trades.map(j=>j.meci+' ('+fmt(j.net_usd,3)+' USD)').join(', ')+
      '. Când întârziem cumpărarea de la 60 la 120 de secunde, netul ajunge la '+
      fmt(minuteB('intarziere').net_usd,4)+' USD. Eșantionul este prea mic pentru o concluzie de profitabilitate.'
  }
  const validationCount=loturi.reduce((n,r)=>n+r.meciuri,0)
  return [
    '# Polymarket · Patru reguli de tranzacționare pe carnetul de ordine',
    '**Niciuna dintre cele patru reguli nu demonstrează un avantaj reproductibil în loturile analizate.** Am evaluat în total '+validationCount+(validationCount%100>=20?' de':'')+' meciuri. În MLB, fiecare regulă cu intrări pierde pe pozițiile închise. În NBA, regula B însumează '+fmt(b.net_inchise_usd,4)+' USD pe '+b.inchise+' poziții închise din '+b.intrari+' intrări. Netul tuturor intrărilor rămâne în intervalul '+interval(b.net_min_usd,b.net_max_usd)+' USD. Aceleași închideri cumulează '+fmt(nbaB('sport').net_inchise_usd,4)+' USD cu tariful de referință pentru sport și '+fmt(nbaB('cost_4').net_inchise_usd,4)+' USD la 4% pe sens.',
    'Am separat 23 de meciuri MLB pentru explorare și 6 meciuri NBA ulterioare pentru o verificare slabă. Trecerea de la baseball la baschet schimbă condițiile de piață. Aceleași meciuri au fost utilizate și în alte analize, deci lotul NBA nu reprezintă o validare independentă.'+
      (pmxt?' PMXT este un experiment separat, cu alt interval de observare și alte întârzieri.':''),
    ...(pmxt?[pmxtNote()]:[]),
    ...(extended?[
      '## Verificare separată pe Counter-Strike și UFC',
      'Regulile A–D au fost fixate înainte de consultarea acestor două eșantioane Marketlens. Am inclus 62 din 71 de meciuri Counter-Strike și toate cele 7 lupte UFC. Pentru 9 meciuri Counter-Strike a lipsit un instantaneu valid cu bid și ask pentru reconciliere. Excluderea lor poate favoriza piețele lichide.',
      'Fiecare meci aparține unui singur lot. Comparăm pe aceleași semnale intrarea la 5–15 s cu intrarea la 60–70 s, apoi vindem la 180–190 s după cumpărare. Întârzierea de 60 s reproduce orizontul PMXT. Frecvența observațiilor, calendarul și sporturile diferă. Testăm transferul între sporturi. Ambele loturi preced în calendar lotul NBA.',
      ...base.filter(r=>r.scenariu===comparison.scenariu&&r.strategie==='B').map(r=>
        '**'+r.lot+' · regula B la 60 s** a avut '+r.semnale+' semnale, '+r.intrari+' intrări și '+
        r.inchise+' ieșiri verificabile. '+(r.intrari?'Pozițiile închise însumează '+fmt(r.net_inchise_usd,4)+
        ' USD. Netul tuturor intrărilor rămâne în intervalul '+interval(r.net_min_usd,r.net_max_usd,4)+
        ' USD.':'Secvența carnetului s-a întrerupt înaintea fiecărei intrări. Nu putem estima rezultatul.')),
      'În UFC, regula C a ieșit pe plus la ambele întârzieri. A avut o singură tranzacție câștigătoare din două la 5 s și una din trei la 60 s. Ambele intervale bootstrap includ pierderi. Cele două întârzieri folosesc aceleași meciuri.'
    ]:[]),
    '## Rezultatul la costul de 2% pe sens',
    summary,
    'Sumele sunt în USD. „Net închise” include numai tranzacțiile cu ambele prețuri verificabile. Pentru fiecare intrare fără ieșire, am păstrat costul integral și am permis încasări de la zero până la valoarea nominală de 10 USD. Limita superioară presupune o plată integrală fără cost suplimentar. Intervalele acoperă toate intrările și nu sunt estimări ale rezultatului probabil. Un singur număr indică un rezultat complet pentru intrările respective. Linia „—” indică lipsa unei estimări. ROI este netul împărțit la suma costurilor de intrare, inclusiv costul cumpărării. Regulile pot tranzacționa același meci și nu se însumează.',
    '## Cum s-au stabilit semnalele',
    'Am urmărit prima selecție a contractului binar pentru câștigătorul fiecărui meci. Fiecare regulă păstrează primul semnal, inclusiv când nu se poate cumpăra. Toate scenariile folosesc exact același semnal. Midpoint înseamnă media dintre cel mai bun bid și cel mai bun ask, iar spread este diferența ask minus bid. Volumele se referă la primul nivel.',
    '- **A · Revenire după scădere.** Cumpărăm după ce midpoint a scăzut cu minimum 3 puncte procentuale în ultimul minut. Nu cerem o revenire deja vizibilă.\n'+
    '- **B · Continuarea creșterii.** Midpoint a crescut cu minimum 3 puncte procentuale în ultimul minut, spread ≤ 0,02 USD și volumul bid este de cel puțin 1,5 ori volumul ask.\n'+
    '- **C · Dezechilibru de volum.** Volumul bid este de cel puțin trei ori volumul ask și spread ≤ 0,02 USD.\n'+
    '- **D · Revenire observată.** Midpoint a scăzut cu minimum 5 puncte procentuale între momentele t−360 s și t−60 s, apoi a recuperat cel puțin 1 punct procentual în ultimul minut.',
    'Pentru fiecare reper istoric am folosit ultima observație la momentul cerut sau cu cel mult 10 s înainte. O observație invalidă ori o reconectare întrerupe secvența până la intrare. În MLB și NBA, simularea cumpără 10 contracte la primul ask observat la 5–15 s de la semnal. Vânzarea folosește primul bid observat la 180–190 s de la intrarea efectivă. O reconectare după intrare permite vânzarea doar dacă la termen există un carnet valid și proaspăt. Verificăm prima observație de la termen, chiar dacă volumul este insuficient, fără a căuta alta. Cerem cel puțin 10 contracte disponibile la prețul relevant pe fiecare sens. Nu simulăm execuții parțiale.',
    'Costul de 2% pe sens este ipotetic. Netul pentru o poziție completă este 10 × (bid × 0,98 − ask × 1,02). Un volum afișat nu garantează execuția. Studiul folosește numai cotații istorice și nu efectuează tranzacții.',
    '## Unde s-au pierdut observații',
    losses,
    observations,
    'În Marketlens, cotele provin din istoricul compact reconstruit la instantanee și tranzacții, între deschiderea publicată și rezoluție. Fereastra poate include momente de după finalul sportiv. Am invalidat carnetul incomplet sau încrucișat, prețurile în afara intervalului (0, 1) și observațiile la mai mult de 90 s de ultimul instantaneu complet. Actualizările compacte pot omite retrageri de ordine. Reconcilierea prețurilor folosește aceleași fișiere ale editorului.',
    'Eșantioanele demonstrative acoperă puține zile și ore. Meciurile active generează mai multe observații și au o probabilitate mai mare să satisfacă simultan limita de timp și criteriul de volum. Filtrarea după posibilitatea ieșirii poate supraestima sau subestima rezultatul. Nu extrapolăm la orele lipsă ori la piețe mai puțin lichide.',
    ...(pmxt?[pmxtDescription,'În PMXT, cele 10 meciuri de fotbal și meciul UFC au fost selectate fără prag de lichiditate. Am inclus atât observații dinaintea orei publicate de start, cât și observații ulterioare. Meciul UFC din 11 iulie apare numai înainte de start. Nu avem o sincronizare independentă cu minutul efectiv de joc.']:[]),
    '## Incertitudine și teste multiple',
    uncertainty,
    'Am reeșantionat cu înlocuire meciurile, inclusiv cele fără semnal, de 5.000 de ori în fiecare lot. Pentru fiecare replică am recalculat limitele ROI. Tabelul arată percentila 2,5 a limitelor inferioare și percentila 97,5 a celor superioare. Replicile fără intrări au ROI nedefinit. Acest interval descriptiv îmbină două surse de incertitudine și nu garantează o acoperire statistică de 95%. Un rezultat repetat dintr-o singură intrare nu măsoară variabilitatea viitoare.',
    'Testul binomial exact unilateral verifică dacă probabilitatea de profit pe intrare depășește 50%. Pozițiile fără ieșire și cele la zero sunt tratate conservator ca nereușite. Corecția Bonferroni include cele patru reguli de bază în interiorul fiecărui lot, inclusiv când o regulă nu generează semnale.'+(extended?' În CS și UFC, am inclus 8 teste per lot, cu cele patru reguli la ambele întârzieri.':'')+' Testul privește frecvența câștigurilor și nu profitul mediu. Independența meciurilor poate fi afectată de factori comuni aceleiași zile. Alte strategii studiate în proiect nu intră în această corecție.',
    '## Sensibilitate',
    'Schimbăm câte o singură ipoteză. Costul este 0% sau 4% pe sens, ori prețurile devin nefavorabile cu 0,01 USD la cumpărare și la vânzare, limitate la [0, 1]. Scenariul „Întârziere” amână intrarea până la prima observație la 15–25 s'+(pmxt?' în Marketlens și 120–130 s în PMXT':'')+'. Păstrăm costul de 2% pentru alunecare și întârziere.',
    'Scenariul „Sport” aplică separat fiecărei operațiuni formula de referință din [documentația Polymarket](https://docs.polymarket.com/trading/fees), 10 × 0,05 × p × (1 − p) USD, unde p este prețul de cumpărare sau de vânzare. Tariful efectiv aplicabil fiecărui contract la data istorică rămâne neverificat. Aceste verificări descriptive nu aleg o regulă câștigătoare.',
    sensitivity,
    '## Reproducere și surse',
    ...(extended?['Date suplimentare Marketlens pentru [Counter-Strike, 10 septembrie 2026](https://github.com/marketlenstrade/polymarket-historical-data/tree/main/counter-strike-2026-09-10) și [UFC 330, 16 august 2026](https://github.com/marketlenstrade/polymarket-historical-data/tree/main/ufc-330-2026-08-16), sub [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Am aplicat aceleași transformări ca în MLB și NBA.']:[]),
    'Comanda locală `node src/order-tests.ts` regenerează [jurnalul CSV](./carnet.csv) și [rezumatele și jurnalul JSON](./carnet.json). Jurnalul include semnalele, orele UTC, prețurile, volumele, epocile de conexiune, motivele de neexecutare și limitele rezultatului. Câmpurile de net final rămân goale când lipsesc intrări ori ieșiri verificabile.',
    'Date [Marketlens](https://marketlens.trade) pentru [MLB, 5 iulie 2026](https://github.com/marketlenstrade/polymarket-historical-data/tree/main/mlb-2026-07-05) și [NBA, 12 decembrie 2026](https://github.com/marketlenstrade/polymarket-historical-data/tree/main/nba-2026-12-12), sub [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Am selectat piețele pentru câștigător, reconstruit cotele și calculat semnalele și rezultatele. [Metoda de înregistrare](https://github.com/marketlenstrade/polymarket-historical-data#data-format).'
  ].join('\n\n')+'\n'
}

const pmxtDescription='În [PMXT prin Joseph3222](https://huggingface.co/datasets/Joseph3222/polymarket-orderbook), folosim instantanee de un minut din 27 iunie 2026 UTC, asociate prin identificatorii de piață și de token cu [Marketlens](https://huggingface.co/datasets/marketlens/polymarket-resolved-markets). Ambele surse sunt sub [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Pentru Cupa Mondială urmărim contractul YES pe victoria primei echipe din afișaj. La UFC folosim prima selecție. Lotul combină sporturi cu reguli diferite. Am datat observațiile la capătul minutului, anterior rezoluției. Lipsa unui minut întrerupe secvența. Intrarea folosește prima observație la 60–70 s de la semnal. Fereastra de ieșire rămâne 180–190 s de la intrare. Frecvența redusă poate ascunde modificări intermediare. Selecția pe o singură zi UTC și necesitatea unei piețe identificabile în ambele surse pot favoriza anumite ore și piețe active.'
const cell=(v:unknown)=>v==null?'':typeof v==='string'?'"'+v.replaceAll('"','""')+'"':String(v)
export function writeOrderReport(result:ReturnType<typeof orderStudy>){
  const dir=fileURLToPath(new URL('../rapoarte/',import.meta.url))
  const keys=Object.keys(result.jurnal[0]) as (keyof OrderRow)[]
  const csv=[keys.join(','),...result.jurnal.map(r=>keys.map(k=>cell(r[k])).join(','))]
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,'carnet.csv'),'\uFEFF'+csv.join('\r\n')+'\r\n')
  writeFileSync(join(dir,'carnet.json'),JSON.stringify(result,null,2)+'\n')
  writeFileSync(join(dir,'carnet.md'),markdown(result))
}
if(import.meta.main){
  const hasExtra=existsSync(new URL('../date/depth-more/pmxt60.csv.gz',import.meta.url))
  const extra=hasExtra?await (await import('./more-depth.ts')).moreBooks():[]
  const ready=existsSync(new URL('../date/depth-more/extra.ready',import.meta.url))
  const validation:Partial<Record<'CS'|'UFC',Book[]>>={}
  if(ready){
    const {sampleBooks}=await import('./more-depth.ts')
    validation.CS=sampleBooks('cs')
    validation.UFC=sampleBooks('ufc')
  }
  writeOrderReport(orderStudy(extra,validation))
}
