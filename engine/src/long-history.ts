import {createReadStream,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {createGunzip} from 'node:zlib'
import * as sqlite from 'node:sqlite'
import {parseCSV} from './football.ts'

const dir='date/long-history/'
const out='rapoarte/istoric-lung'
const sides=['H','D','A']
const fees=[.02,0,.04]
const bootstrap=2000
export type Board=Map<string,number[]>
type Entry={book:string;side:number;price:number;edge:number;others:number;consensus:number}
type Trade=Entry & {covered:boolean;stake:number;paid:number;held:number}
export type Row={id:string;start:number;both:boolean;trade?:Trade}
type Source={id:string;title:string;url:string;scope:string;license:string}
const good=(o:number)=>Number.isFinite(o)&&o>1
const complete=(p:number[])=>p.length===3&&good(p[0])&&good(p[1])&&good(p[2])
const decimal=(x:number)=>Number(x.toFixed(8))

/** Un singur semnal pe meci. Funcția nu primește scorul sau cotele viitoare. */
export function pick(open:Board,pinnacleEntry=false):Entry|undefined{
  const books=[...open].filter(([,p])=>complete(p)).sort(([a],[b])=>a.localeCompare(b))
  const others=books.filter(([name])=>name!=='pinnacle')
  if(others.length<(pinnacleEntry?3:4))return
  const probs=others.map(([book,p])=>{
    const weights=p.map(v=>1/v),sum=weights[0]+weights[1]+weights[2]
    return {book,q:weights.map(v=>v/sum)}
  })
  let best:Entry|undefined
  for(const [book,p] of books){
    if((book==='pinnacle')!==pinnacleEntry)continue
    const n=others.length-(pinnacleEntry?0:1)
    if(n<3)continue
    for(let i=0;i<3;i++){
      let sum=0
      for(const row of probs)if(row.book!==book)sum+=row.q[i]
      const consensus=sum/n,edge=p[i]*consensus-1
      if(edge>(best?.edge??0)+1e-12)best={book,side:i,price:p[i],edge,others:n,consensus}
    }
  }
  return best
}

/** Dacă lipsește o contraparte, nu acoperim parțial și nu ștergem meciul. */
export function settle(entry:Entry,close:Board,winner:number):Trade{
  if(![0,1,2].includes(winner))throw Error('Rezultat invalid.')
  const held=entry.side===winner?entry.price:0
  let stake=1
  for(let i=0;i<3;i++){
    if(i===entry.side)continue
    let best=0
    for(const [book,p] of close)if(book!=='pinnacle'&&good(p[i]))best=Math.max(best,p[i])
    if(!best)return {...entry,held,stake:1,paid:held,covered:false}
    stake+=entry.price/best
  }
  return {...entry,held,stake,paid:entry.price,covered:true}
}

function row(id:string,start:number,winner:number,open:Board,close:Board,pinnacle=false):Row{
  const entry=pick(open,pinnacle)
  const both=[open,close].every(board=>[...board.values()].some(complete))
  return {id,start,both,trade:entry&&settle(entry,close,winner)}
}
function winner(home:string,away:string){
  if(!/^\d+$/.test(home)||!/^\d+$/.test(away))return -1
  return +home>+away?0:+home===+away?1:2
}
function local(){
  const Database=(sqlite as typeof sqlite & {Database?:typeof sqlite.DatabaseSync}).Database??sqlite.DatabaseSync
  const db=new Database('date/cote.sqlite',{readOnly:true})
  const rows:Row[]=[]
  try{
    const games=db.prepare(`SELECT e.id,e.start,m.id AS mid,m.meta FROM events e JOIN markets m
      ON m.event=e.id WHERE e.id GLOB 'fd:*' AND m.name='1x2|reg' ORDER BY e.start,e.id`)
    const odds=db.prepare(`SELECT book,origin,outcome,odds FROM quotes WHERE market=?
      AND role='ref' AND book!='pinnacle' AND active=1 AND origin IN ('open','close')`)
    for(const game of games.iterate()){
      const market=JSON.parse(String(game.meta))
      const results=sides.map(s=>market.results?.[s])
      if(market.comparable===false||results.filter(x=>x==='WIN').length!==1||
         results.filter(x=>x==='LOSE').length!==2)continue
      const open:Board=new Map(),close:Board=new Map()
      for(const q of odds.all(game.mid)){
        const board=q.origin==='open'?open:close,book=String(q.book)
        if(!board.has(book))board.set(book,[0,0,0])
        board.get(book)![sides.indexOf(String(q.outcome))]=Number(q.odds)
      }
      rows.push(row(String(game.id),Number(game.start),results.indexOf('WIN'),open,close))
    }
  }finally{db.close()}
  return rows
}
const lines=(name:string)=>createInterface({input:createReadStream(dir+name+'.csv.gz')
  .pipe(createGunzip({chunkSize:131072})),crlfDelay:Infinity})
async function europe(){
  const entries=new Map<string,Row>()
  const books=['B365','BW','IW','WH','VC']
  let h:string[]=[]
  for await(const line of lines('all_euro_data')){
    if(!h.length){h=line.split(',');continue}
    if(!/^\w+,20(19|2\d)-/.test(line))continue
    const fields=line.includes('"')?parseCSV(line)[0]:line.split(',')
    // Înainte de 2019 structura rândurilor și numărul de coloane diferă.
    // În anumite ligi există și coloana Referee după HTR.
    if(fields.length===h.length+1&&/^[A-Z]/i.test(fields[10]))fields.splice(11,1)
    if(fields.length!==h.length||!/^\d\d:\d\d/.test(fields[2]))continue
    const start=Date.parse(fields[1]+'T'+fields[2]+'Z'),w=winner(fields[5],fields[6])
    if(!Number.isFinite(start)||w<0||fields[7]!==sides[w])continue
    const id=[fields[0],fields[1],fields[3],fields[4]].join('|')
    if(entries.has(id))continue
    function board(tag:string):Board{
      return new Map(books.map(b=>[b.toLowerCase(),sides.map(s=>+fields[h.indexOf(b+tag+s)])]))
    }
    entries.set(id,row(id,start,w,board(''),board('C')))
  }
  return [...entries.values()]
}

// 32 case anonime × trei rezultate × 72 de momente. Indicele zero este
// capătul cu puține prețuri, iar 71 este ultimul instantaneu din serie.
export function hourlyBoard(fields:string[],hour:number):Board{
  const board:Board=new Map()
  for(let b=0;b<32;b++){
    const j=5+b*216+hour
    const p=[+fields[j],+fields[j+72],+fields[j+144]]
    if(p.some(good))board.set('b'+String(b+1).padStart(2,'0'),p)
  }
  return board
}
async function hourly(){
  const variants=[0,48].map(hour=>({hour,rows:[] as Row[]}))
  const seen=new Set<string>()
  for(const file of ['odds_series','odds_series_b']){
    let header=true
    for await(const line of lines(file)){
      const f=line.split(',')
      if(header){
        if(f[5]!=='home_b1_0'||f[77]!=='draw_b1_0'||f[6916]!=='away_b32_71')throw Error('Format orar necunoscut.')
        header=false
        continue
      }
      const start=Date.parse(f[1]+'T'+f[2]+'Z'),w=winner(f[3],f[4])
      if(f.length!==6917||!Number.isFinite(start)||w<0||seen.has(f[0]))continue
      seen.add(f[0])
      const close=hourlyBoard(f,71)
      for(const v of variants)v.rows.push(row(f[0],start,w,hourlyBoard(f,v.hour),close))
    }
  }
  return variants
}

type Update={book:string;time:number;prices:number[]}
export function synchronized(updates:Update[],start:number){
  const open:Board=new Map(),close:Board=new Map()
  let first=0
  for(const u of updates.slice().sort((a,b)=>a.time-b.time)){
    if(!(u.time>0&&u.time<start)||!['pinnacle','bet365','singbet','sbobet'].includes(u.book))continue
    if(first&&u.time>first&&!open.size)for(const [b,p] of close)open.set(b,p)
    close.set(u.book,u.prices)
    if(!first&&close.size===4&&[...close.values()].every(complete))first=u.time
  }
  // Absența unei modificări după prima cotație comună nu exclude meciul.
  if(first&&!open.size)for(const [b,p] of close)open.set(b,p)
  return {open,close,first}
}

async function movements(){
  const games=new Map<string,{start:number;winner:number}>()
  for(const line of readFileSync(dir+'matches.csv','utf8').split(/\r?\n/)){
    if(!/^\d+,/.test(line))continue
    const f=line.includes('"')?parseCSV(line)[0]:line.split(',')
    const start=Date.parse(f[1]),w=winner(f[5],f[6])
    if(Number.isFinite(start)&&w>=0)games.set(f[0],{start,winner:w})
  }
  const done=new Set<string>(),rows:Row[]=[]
  let id='',updates:Update[]=[]
  const flush=()=>{
    const g=games.get(id)
    if(!g)return
    if(done.has(id))throw Error('Istoric în blocuri neconsecutive pentru '+id)
    done.add(id)
    const {open,close}=synchronized(updates,g.start)
    rows.push(row(id,g.start,g.winner,open,close,true))
  }
  for await(const line of lines('odds_1x2')){
    if(!/^\d+,/.test(line))continue
    const f=line.split(',')
    if(f[0]!==id){flush();updates=[];id=f[0]}
    updates.push({book:f[1].toLowerCase(),time:Date.parse(f[2]),prices:[+f[4],+f[5],+f[6]]})
  }
  flush()
  for(const [key,g] of games)if(!done.has(key))rows.push({id:key,start:g.start,both:false})
  return rows
}

export async function collectHistory(){
  return {local:local(),europe:await europe(),movements:await movements(),hourly:await hourly()}
}

export function splitRows(input:Row[]){
  const rows=input.slice().sort((a,b)=>a.start-b.start||a.id.localeCompare(b.id))
  let at=Math.floor(rows.length*.7)
  // Nu separăm două evenimente programate pentru aceeași oră.
  while(at>0&&rows[at-1].start===rows[at].start)at--
  return [rows.slice(0,at),rows.slice(at)]
}
function intervals(rows:Row[],runs:number){
  const n=rows.length
  const stake=new Float64Array(n),paid=new Float64Array(n),held=new Float64Array(n)
  for(let i=0;i<n;i++){
    const t=rows[i].trade
    if(t){stake[i]=t.stake;paid[i]=t.paid;held[i]=t.held}
  }
  const hedge:number[]=[],hold:number[]=[],gap:number[]=[]
  let seed=1536521
  for(let b=0;b<runs;b++){
    let gross=0,cost=0,wins=0,entries=0
    // Aceleași meciuri pentru ambele strategii, inclusiv meciuri fără semnal.
    for(let i=0;i<n;i++){
      seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5
      const j=Math.floor((seed>>>0)/4294967296*n)
      gross+=paid[j];cost+=stake[j];wins+=held[j];entries+=Number(stake[j]>0)
    }
    if(entries){
      hedge.push(gross/cost-1);hold.push(wins/entries-1);gap.push(gross/cost-wins/entries)
    }
  }
  const ci=(v:number[])=>{
    v.sort((a,b)=>a-b)
    return v.length?[v[Math.floor(.025*(v.length-1))],v[Math.ceil(.975*(v.length-1))]]:null
  }
  return {hedge:ci(hedge),hold:ci(hold),gap:ci(gap)}
}
export function summarize(rows:Row[],part:string,runs=bootstrap){
  const trades=rows.flatMap(r=>r.trade?[r.trade]:[])
  const entries=trades.length,covered=trades.filter(t=>t.covered).length
  const values=intervals(rows,runs)
  const results=fees.flatMap(fee=>(['hedge','hold'] as const).map(strategy=>{
    const hedge=strategy==='hedge'
    let exposure=0,paid=0,maxExposure=0
    for(const t of trades){
      const stake=hedge?t.stake:1
      exposure+=stake
      maxExposure=Math.max(maxExposure,stake)
      paid+=hedge?t.paid:t.held
    }
    const pnl=paid-exposure*(1+fee)
    return {strategy,fee,exposure:decimal(exposure),maxExposure:decimal(maxExposure),
      costs:decimal(exposure*fee),pnl:decimal(pnl),roi:exposure?decimal(pnl/exposure):null,
      ci:values[strategy]?.map(v=>decimal(v-fee))??null}
  }))
  const date=(v:Row|undefined)=>v?new Date(v.start).toISOString().slice(0,10):null
  return {part,from:date(rows[0]),to:date(rows.at(-1)),matches:rows.length,entries,covered,
    uncovered:entries-covered,withBoth:rows.filter(r=>r.both).length,
    maxOdds:trades.reduce((v,t)=>Math.max(v,t.price),0),gapCI:values.gap?.map(decimal)??null,results}
}

const kaggle='https://www.kaggle.com/datasets/'
const definitions:Source[]=[
  {id:'local',title:'Arhiva locală Football-Data',license:'Uz personal, date deja descărcate',
    url:'https://www.football-data.co.uk/',scope:'Test principal fără Pinnacle. Datele locale se citesc din SQLite. Sunt incluse exclusiv cotele de referință de tip open și close.'},
  {id:'europe',title:'Campionate europene · ycliffd',license:'CC BY-SA 4.0',
    url:kaggle+'ycliffd/football-soccer-league-odds-and-results',scope:'Test separat fără Pinnacle, pe rândurile cu structură completă de deschidere și închidere. Se folosesc Bet365, bwin, Interwetten, William Hill și BetVictor.'},
  {id:'movements',title:'Schimbări de cote · archangel0x01',license:'MIT',
    url:kaggle+'archangel0x01/football-odds-movements-2018-2026',scope:'Test alternativ. Intrarea se face exclusiv la Pinnacle, comparată cu Bet365, Singbet și SBOBET. Intrăm când toate patru au publicat prima cotă completă. Folosim ultimele cotații cunoscute atunci, apoi ultima cotație strict anterioară startului la fiecare dintre celelalte trei case. Actualizările au ore UTC. Persistența prețului până la actualizarea următoare este o ipoteză.'},
  {id:'hourly',title:'Beat the Bookie · Kaunitz, Zhong și Kreiner',license:'CC BY-SA 4.0',
    url:kaggle+'austro/beat-the-bookie-worldwide-football-dataset',scope:'Test exploratoriu. Cele 32 de coloane de case sunt anonime, deci nu putem exclude Pinnacle și nu cunoaștem disponibilitatea în Franța. Interpretăm seriile orare ca fiind în ordine crescătoare de la indicele 0 la 71, pe baza structurii și acoperirii datelor. Nu există ore UTC verificabile pentru aceste instantanee. Ambele orizonturi folosesc aceleași meciuri.'}
]
type History=Awaited<ReturnType<typeof collectHistory>>
export function historySummary(input:History){
  return {bootstrap,fee:.02,roiDenominator:'stakesBeforeFees',sources:definitions.map(source=>{
    const variants=source.id==='hourly'?input.hourly.map(v=>({id:'h'+v.hour+'→71',rows:v.rows})):
      [{id:source.id==='movements'?'common→last':'open→close',rows:input[source.id as 'local'|'europe'|'movements']}]
    return {...source,total:variants[0].rows.length,
      withBoth:variants[0].rows.filter(r=>r.both).length,
      variants:variants.map(v=>({id:v.id,withBoth:v.rows.filter(r=>r.both).length,
        periods:splitRows(v.rows).map((part,i)=>summarize(part,i?'holdout':'train'))}))}
  })}
}

type Summary=ReturnType<typeof historySummary>
function pct(x:number|null){
  return x===null?'n/d':(100*x).toFixed(2).replace('.',',')+'%'
}
const money=(n:number)=>n.toLocaleString('ro-RO',{maximumFractionDigits:2,minimumFractionDigits:2})
export function writeHistory(data:Summary){
  const csv=['source,variant,part,from,to,matches,withBoth,entries,covered,uncovered,strategy,fee,exposure,maxExposure,costs,pnl,roi,ciLow,ciHigh']
  const md=[
    '# Deschidere și închidere la case internaționale',
    '',
    'Studiu retrospectiv orientativ de fotbal 1X2 în timp regulamentar. Cotele provin de la case internaționale și nu dovedesc accesul din Franța. Competițiile pot include campionate franceze. Analiza nu conține Polymarket sau Kalshi.',
    '',
    '## Ultimele 30% din fiecare arhivă',
    '',
    'În tabel, costul suplimentar este de 2% din fiecare miză. Intervalele dintre paranteze arată incertitudinea statistică a ROI la nivelul de 95%.',
    '',
    '| Arhivă și momente | Meciuri | Intrări | Fără acoperire | ROI cu acoperire | ROI la rezultat |',
    '|---|---:|---:|---:|---:|---:|'
  ]
  const holdouts=data.sources.flatMap(s=>s.variants.map(v=>({s,v,p:v.periods[1]})))
  const rates=(r:typeof holdouts[number]['p']['results'][number])=>
    pct(r.roi)+(r.ci?' ('+pct(r.ci[0])+' … '+pct(r.ci[1])+')':'')
  for(const {s,v,p} of holdouts){
    const [hedge,hold]=p.results
    md.push('| '+[s.title+' · '+v.id,p.matches,p.entries,p.uncovered,rates(hedge),rates(hold)].join(' | ')+' |')
  }
  const allNegative=holdouts.every(({p})=>p.results.every(r=>r.roi!==null&&r.roi<0))
  md.push('',
    allNegative
      ? '**Nicio variantă nu a avut ROI pozitiv în lotul final, nici la cost suplimentar zero.**'
      : 'Rezultatele descriu strict eșantioanele și ipotezele de mai jos.',
    '',
    'O pierdere procentuală mai mică după acoperire poate ascunde o pierdere mai mare în unități. Pentru acoperirea unui pariu inițial de o unitate la cotă mare, egalizarea încasărilor poate necesita mize suplimentare de multe ori mai mari. Comparați profitul și volumul mizat în tabelele următoare.',
    '',
    '## Reguli de calcul',
    '',
    '1. Ordonăm separat fiecare arhivă după start. Rezervăm ultimele 30% dintre toate meciurile, inclusiv cele fără semnal, și păstrăm împreună orele identice la granița loturilor. Este o separare retrospectivă. Nu ajustăm parametrii după rezultate.',
    '2. La primul moment luăm doar case cu toate cele trei cote. Pentru fiecare casă împărțim fiecare inversă de cotă la suma celor trei inverse. Consensul pentru un rezultat este media probabilităților astfel obținute de la cel puțin trei alte case complete. Excludem casa de intrare și Pinnacle din consens, sub rezerva anonimizării precizate mai jos.',
    '3. Alegem o singură ofertă cu avantaj pozitiv maxim, calculat ca probabilitatea de consens înmulțită cu cota, minus 1. La egalitate folosim ordinea alfabetică a caselor, apoi gazde, egal, oaspeți. Semnalul este identic în toate scenariile de cost. Scorul și informațiile de închidere nu intervin în selecție.',
    '4. Mizăm o unitate. La rezultat păstrăm acel pariu până la decontare. La acoperire cumpărăm ambele rezultate opuse la cele mai bune cote finale observate, cu câte o miză egală cu cota inițială împărțită la cota finală respectivă. Dacă lipsește o contraparte, păstrăm poziția inițială la rezultat. Nu condiționăm acoperirea de profit.',
    '5. Profitul net este încasarea minus totalul mizelor și costul aplicat fiecărei mize. ROI este profitul net împărțit la totalul mizelor înainte de costuri. Marja casei este deja în preț. Volumul reprezintă mize cumulate, iar maximul este expunerea pe un singur meci. Nu estimăm capitalul necesar pentru meciuri simultane.',
    '6. Pentru fiecare lot extragem cu revenire tot atâtea meciuri câte conține, de '+data.bootstrap+' de ori cu aceeași sămânță numerică. Recalculăm ROI pe fiecare eșantion și afișăm percentilele 2,5 și 97,5. Dependențele între echipe, zile și competiții pot face intervalele prea înguste.',
    '',
    'Datele de deschidere și închidere fără oră exactă indică doar ordinea prețurilor. Primele observații nu sunt neapărat cotele de lansare sau simultane între case. Nu există garanții de executare, disponibilitate, limite, lichiditate sau corectitudine a valorilor extreme. Datele pot include cote expirate și erori de atribuire.',
    '',
    'Fiecare sursă are propriul eșantion. Nu însumăm meciurile sau randamentele între surse și orizonturi, deoarece se pot suprapune.',
    '',
    '## Expunere, costuri și rezultate detaliate')
  for(const s of data.sources){
    md.push('','### '+s.title,'',
      '['+s.title+']('+s.url+') · '+s.license+' · '+s.total+' meciuri cu rezultat. '+s.scope)
    for(const v of s.variants){
      md.push('','#### '+v.id+' · '+v.withBoth+' meciuri cu prețuri în ambele momente','')
      for(const p of v.periods){
        const period=p.part==='holdout'?'Verificare finală':'Perioada inițială'
        md.push('**'+period+'** · '+p.from+' – '+p.to+' · '+p.entries+' intrări din '+p.matches+
          ' meciuri · '+p.uncovered+' poziții rămase la rezultat din lipsă de acoperire.',
          '','| Strategie | Cost | Mize totale | Maxim pe meci | Costuri totale | Profit net | ROI și IC 95% |',
          '|---|---:|---:|---:|---:|---:|---:|')
        for(const r of p.results){
          const label=r.strategy==='hedge'?'Acoperire':'La rezultat'
          md.push('| '+[label,pct(r.fee),money(r.exposure),money(r.maxExposure),money(r.costs),
            money(r.pnl),rates(r)].join(' | ')+' |')
          csv.push([s.id,v.id,p.part,p.from,p.to,p.matches,p.withBoth,p.entries,p.covered,p.uncovered,
            r.strategy,r.fee,r.exposure,r.maxExposure,r.costs,r.pnl,r.roi,r.ci?.[0],r.ci?.[1]].join(','))
        }
        md.push('')
      }
    }
  }
  md.push('## Reproducere','','Rulați local `node src/long-history.ts` din directorul proiectului. Scriptul deschide baza numai pentru citire și folosește [arhivele locale și lista surselor](../date/long-history/surse.json). Regenerează [tabelul CSV](istoric-lung.csv) și [rezumatul JSON](istoric-lung.json). În fișierele de date, ROI și costul sunt fracții zecimale. Datele Kaggle au fost transformate prin filtrare, alinierea cotațiilor și agregare. Pentru sursele sub [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), datele adaptate păstrează licența originală.','')
  mkdirSync('rapoarte',{recursive:true})
  writeFileSync(out+'.json',JSON.stringify(data,null,2)+'\n')
  writeFileSync(out+'.csv',csv.join('\r\n')+'\r\n')
  writeFileSync(out+'.md',md.join('\n'))
}
if(import.meta.main)writeHistory(historySummary(await collectHistory()))
