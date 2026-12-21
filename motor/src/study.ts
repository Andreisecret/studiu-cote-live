import {readFileSync,writeFileSync,renameSync,mkdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {studySeries,pilots} from './study-data.ts'
import {replay,targets} from './strategy.ts'
import type {Decision,Rules} from './strategy.ts'
import type {Store} from './store.ts'
import {parseCSV} from './football.ts'
import {uncertainty} from './stats.ts'

const n=(x:number|null,digits=0)=>x==null?'—':x.toLocaleString('ro-RO',{minimumFractionDigits:digits,maximumFractionDigits:digits})
const pct=(x:number|null)=>x==null?'—':n(100*x,2)+'%'
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0)
const esc=(x:unknown)=>String(x??'—').replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const iso=(t:number|null)=>t==null?null:new Date(t).toISOString()
const table=(cols:string[],items:unknown[][])=>'<div class="scroll"><table><thead><tr>'+cols.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+items.map(r=>'<tr>'+r.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
const title={FR:'Cea mai bună cotă FR','unibet.fr':'Unibet.fr',kalshi:'Kalshi',polymarket:'Polymarket'}
export function atomic(file:string,s:string){
  writeFileSync(file+'.tmp',s,'utf8')
  renameSync(file+'.tmp',file)
}
export function csv(file:string,rows:Record<string,unknown>[]){
  const cell=(x:unknown)=>x==null?'':typeof x==='number'?String(x):'"'+(/^\s*[=+@-]/.test(String(x))?"'":'')+String(x).replaceAll('"','""')+'"'
  const headers=Object.keys(rows[0]??{})
  atomic(file,'\uFEFF'+headers.join(',')+'\r\n'+rows.map(row=>headers.map(k=>cell(row[k])).join(',')).join('\r\n')+'\r\n')
}
export function summarizeStudy(rows:Decision[]){
  const entered=rows.filter(r=>r.entry!=null)
  const settled=entered.filter(r=>r.net!==null)
  const missing=entered.length-settled.length
  const pnl=sum(settled.map(r=>r.net!))
  const paid=sum(settled.map(r=>r.stake))
  const hold=sum(settled.map(r=>r.hold!))
  const covered=entered.filter(r=>r.state==='acoperit')
  const complete=settled.length>0&&missing===0
  const {low,high}=uncertainty(settled.map(q=>({profit:q.net!,bets:q.stake})),1000,false)
  return {games:rows.length,overlap:rows.filter(r=>r.common>0).length,signals:rows.filter(r=>r.signal!=null).length,
    disappeared:rows.filter(r=>r.state==='abținere').length,notConfirmed:rows.filter(r=>r.state==='neconfirmat').length,
    entries:entered.length,covered:covered.length,held:entered.length-covered.length,unknown:missing,
    noSize:entered.filter(r=>r.volume==='necunoscut').length,
    positive:settled.filter(r=>r.net!>1e-8).length,negative:settled.filter(r=>r.net!< -1e-8).length,
    turnover:complete?paid:null,costs:complete?sum(settled.map(q=>q.costs)):null,
    net:complete?pnl:null,roi:complete?pnl/paid:null,hold:complete?hold:null,delta:complete?pnl-hold:null,
    low:complete?low:null,high:complete?high:null}
}
function describe(rows:Decision[]){
  return (['nou','pilot'] as const).flatMap(lot=>targets.flatMap(target=>(['pre','live'] as const).flatMap(phase=>
    ['bază','stres'].map(scenario=>({lot,target,phase,scenario,...summarizeStudy(rows.filter(r=>r.lot===lot&&r.target===target&&r.phase===phase&&r.scenario===scenario))})))))
}
type Results=ReturnType<typeof describe>
function external(dir:string){
  const load=(file:string)=>parseCSV(readFileSync(join(dir,file),'utf8').replace(/^\uFEFF/,''))
  let block=''
  if(existsSync(join(dir,'profunzime.csv'))){
    const [heads,...raw]=load('profunzime.csv')
    const rows=raw.map(r=>Object.fromEntries(heads.map((h,i)=>[h,r[i]])))
    const done=rows.filter(r=>r.stare==='simulare completă')
    const net=sum(done.map(r=>Number(r.net_usd))),base=sum(done.map(r=>Number(r.cost_intrare_usd)))
    const missing=rows.filter(r=>r.cost_intrare_usd&&r.stare!=='simulare completă')
    block+=`<section><div class="eyebrow">Test independent · Polymarket</div><h2>O revânzare la prețul de piață</h2>
      <p>Într-un eșantion separat de ${rows.length} meciuri MLB și NBA am testat cumpărarea a 10 contracte la primul preț cerut după 5–15 secunde și vânzarea la primul preț oferit după alte 60–70 de secunde. Semnalul este o creștere cu minimum 3 puncte procentuale a prețului mediu dintre cumpărare și vânzare în 60 de secunde. Acest test folosește exclusiv date Polymarket.</p>
      <div class="callout"><b>${done.length} simulări închise · ${n(net,3)} USD net · ${pct(base?net/base:null)}</b>
      <p>${n(sum(done.map(r=>Number(r.brut_usd))),3)} USD brut, din care scădem ${n(sum(done.map(r=>Number(r.costuri_usd))),3)} USD în costuri presupuse, câte 2% din valoare la intrare și ieșire. Alte ${missing.length} intrări nu au un preț de ieșire verificabil. Randamentul tuturor intrărilor rămâne necunoscut.</p></div>
      <p class="note">Date demonstrative istorice <a href="https://github.com/marketlenstrade/polymarket-historical-data">Marketlens</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Am reconstruit starea carnetului la momentele documentate și am verificat volumele. <a href="profunzime.md">Metodă și limite</a> · <a href="profunzime.csv">Jurnal</a></p></section>`
  }
  if(existsSync(join(dir,'verificare.csv'))){
    const [, ...rows]=load('verificare.csv')
    block+=`<section><div class="eyebrow">Verificarea sursei · 19 decembrie 2026</div><h2>Fiorentina – Bologna · 1X2</h2>
    <p>Prima linie este o observație directă din oferta pentru punctele de vânzare FDJ. Cotele online provin prin OddsPapi. Orele diferă, iar comparația nu intră în simulare.</p>
    ${table(['Operator','Sursă','Oră UTC','1','X','2','Șansă 1'],rows.map(([src,b,t,h,d,a,p])=>[b,src,t.slice(11,19),n(+h,3),n(+d,3),n(+a,3),pct(+p)]))}
    <p class="note"><a href="direct.md">Observația FDJ</a> · <a href="verificare.csv">Tabel complet</a> · <a href="https://xauth.unibet.fr/fr/document/1/sport/pdf?operateur=34">Condițiile Unibet.fr, articolele 7 și 18</a>. Nu extragem automat paginile Unibet.fr.</p></section>`
  }else if(existsSync(join(dir,'direct.md')))block+='<p><a href="direct.md">Vezi oferta verificată direct la FDJ</a></p>'
  return block
}

function html(result:Results,rows:Decision[],r:Rules,info:{games:number,quotes:number,unibet:number,hash:string},dir:string){
  const base=result.filter(x=>x.lot==='nou'&&x.scenario==='bază')
  const fr=base.find(x=>x.target==='FR'&&x.phase==='live')!
  const main=(rs:Results)=>table(['Sursă testată','Moment','Semnale','Intrări','Acoperite','Rămase deschise','Net (u.)','Randament'],rs.map(d=>[title[d.target],d.phase==='live'?'Live':'Pre-meci',d.signals,d.entries,d.covered,d.held,n(d.net,2),pct(d.roi)]))
  const unibet=base.find(x=>x.target==='unibet.fr'&&x.phase==='live')!
  const list=rows.filter(x=>x.lot==='nou'&&x.scenario==='bază'&&x.target==='FR'&&x.signal!=null)
  const css=readFileSync(new URL('./report.css',import.meta.url),'utf8')
  const times=(t:number|null)=>iso(t)?.slice(11,19)??'—'
  return `<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none'"><title>Strategia de reacție a cotelor</title><style>${css}
    .steps{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:22px}.steps article{border-top:3px solid var(--teal);padding-top:10px}.steps b{color:var(--teal)}.steps p{margin-top:5px}.note{margin-top:14px}.callout{margin:18px 0}tr td:first-child{min-width:106px}summary{margin-bottom:10px}@media(max-width:740px){.steps{grid-template-columns:1fr}}</style></head>
    <body><header><div><div class="top"><span class="kicker">Franța &nbsp; / &nbsp; Studiu de trading sportiv</span><span class="stamp">${esc(r.version)} · ${info.hash}</span></div>
    <h1>Cine își schimbă cota primul?</h1>
    <p>Două surse se mișcă în aceeași direcție. Testăm dacă mai găsim un preț favorabil la a treia și putem acoperi poziția după ${r.exit} de secunde.</p>
    <div class="numbers">${[[fr.games,'Meciuri noi'],[info.games-fr.games,'Meciuri pilot'],[info.quotes,'Actualizări de cote'],[info.unibet,'Dintre care Unibet.fr']].map(([v,label])=>'<div><b>'+n(Number(v))+'</b><span>'+label+'</span></div>').join('')}</div></div></header>
    <main>
    <section><div class="eyebrow">Test principal / Live · Franța</div><h2>${fr.entries?(fr.entries===1?'O singură intrare simulată':fr.entries+' intrări simulate')+' din '+fr.signals+' semnale':'Nicio intrare simulată după reverificare'}</h2>
    <div class="callout"><b>Profitabilitate nedemonstrată</b>
    <p>${fr.entries?(fr.entries===1?(fr.held?'Nu am putut confirma cota opusă la timp. Poziția a rămas expusă până la finalul meciului. ':'A fost posibilă simularea ambelor poziții. '):'Poziții acoperite în simulare · '+fr.covered+'. Poziții păstrate până la decontare · '+fr.held+'. ')+(fr.net!=null?'Rezultatul teoretic este '+n(fr.net,2)+' unități.':'Lipsesc decontări.'):'Am identificat '+fr.signals+' semnale, din care '+fr.disappeared+' cu avantaj dispărut și '+fr.notConfirmed+' fără intrare verificabilă.'} Lotul este mic, iar acceptarea mizelor de către casele franceze nu este verificată. Rezultatele sunt ipotetice.</p></div>
    ${fr.signals?`<h3>Ce s-a întâmplat la reverificare?</h3>
    <div style="display:flex;height:12px;gap:2px" aria-hidden="true">${[fr.disappeared,fr.notConfirmed,fr.entries].map((v,i)=>'<div style="flex:'+v+';background:'+['#916128','#80979e','#076c56'][i]+'"></div>').join('')}</div>
    <div style="display:flex;flex-wrap:wrap;gap:8px 26px;margin-top:8px;font-size:14px"><span><b>${fr.disappeared}</b> · avantaj dispărut</span><span><b>${fr.notConfirmed}</b> · fără confirmarea prețului</span><span><b>${fr.entries}</b> · intrare în simulare</span></div>`:''}
    <p class="note"><b>Unibet.fr, analizat separat.</b> Din ${unibet.signals} semnale live, ${unibet.disappeared} au pierdut avantajul, iar ${unibet.notConfirmed} au rămas fără un preț de intrare verificabil. Numărul intrărilor simulate este ${unibet.entries}. Datele vin prin OddsPapi.</p>
    <div class="steps"><article><b>01 · Semnal</b><p>Probabilitățile normalizate cresc fiecare cu minimum ${n(r.move*100)} puncte în ${r.lookback} s. Ele trebuie să fie la cel mult ${n(r.agreement*100)} puncte una de alta.</p></article>
    <article><b>02 · Intrare</b><p>Media celor două depășește probabilitatea brută a ofertei cu cel puțin ${n(r.edge*100)} puncte. Păstrăm semnalul dacă primul preț actualizat după ${r.delay} s respectă în continuare pragul față de media inițială.</p></article>
    <article><b>03 · Acoperire</b><p>După ${r.exit} s căutăm la aceeași sursă rezultatul opus, pentru aceeași plată brută de ${r.nominal} unități. Dacă lipsește, păstrăm poziția până la decontare.</p></article></div></section>
    <section><div class="eyebrow">Rezultate / Lot nou</div><h2>Ce rămâne după întârzieri și costuri?</h2>
    <p>Pentru Franța, semnalul vine de la Polymarket și Kalshi. Pentru fiecare bursă folosim cealaltă bursă și media caselor franceze prezente în ambele momente. Unibet.fr este analizat separat și poate apărea și în selecția celei mai bune cote. Rândurile se suprapun.</p>
    ${main(base)}
    <p class="note">FR include Bwin.fr, PMU.fr și Unibet.fr când ofertele lor sunt comparabile. „—” indică lipsa intrărilor ori a unei decontări. Netul include și pozițiile neacoperite, decontate conform rezultatului. Un procent poate proveni dintr-un singur meci.</p>
    <details open><summary>Control pe aceleași intrări · fără acoperire</summary>${table(['Sursă · live','Profit cu acoperire','Profit la decontare','Diferență','Intrări fără limite cunoscute'],base.filter(x=>x.phase==='live').map(d=>[title[d.target],n(d.net,2),n(d.hold,2),n(d.delta,2),d.noSize]))}</details>
    <details><summary>Condiții nefavorabile · întârziere de ${r.stressDelay} s și ${n(r.stressPenalty,2)} în plus la fiecare preț unitar</summary>${main(result.filter(x=>x.lot==='nou'&&x.scenario==='stres'))}</details>
    <details><summary>Lot pilot · exclus din rezultatele principale</summary>${main(result.filter(x=>x.lot==='pilot'&&x.scenario==='bază'))}</details>
    ${list.length?'<h3>Semnalele de la casele franceze</h3>'+table(['Meci','Operator','Semnal UTC','Cotă inițială','Cotă reverificată','Cotă opusă','Stare','Motiv','Net (u.)'],list.map(x=>[x.home+' – '+x.away,x.book,times(x.signal),n(x.odds,3),n(x.entryOdds,3),n(x.exitOdds,3),x.state,x.reason,n(x.net,2)])):''}</section>
    ${external(dir)}
    <section><h2>Metodă și fișiere</h2>
    <p>Analizăm piața câștigătorului cu prelungiri, exact două rezultate, în NBA, NHL și NFL. Am ales lotul inițial dintr-o singură zi de catalog, înaintea calculului rezultatelor. Loturile suplimentare se adaugă la următoarea rulare. Nu este validare prospectivă. Aceeași partidă contribuie cel mult o dată pe sursă și fază, indiferent de câte actualizări primește.</p>
    <details><summary>Reguli de timp, mize și limite</summary>
    <p>Verificăm la fiecare ${r.grid} secunde în ultimele ${r.preWindow/60} de minute pre-meci și după startul efectiv. Păstrăm doar perechi complete, active, cu suma inverselor între 0,98 și 1,30. Normalizăm inversele la suma lor. Vechimea maximă este ${r.freshPre} s înainte de meci și ${r.freshLive} s live. O suspendare observată până la intrare invalidează semnalul. După întârziere, așteptăm prima actualizare cel mult ${r.windowPre} s pre-meci sau ${r.windowLive} s live.</p>
    <p>Prima miză este ${r.nominal} împărțit la cota verificată. A doua folosește plata identică la cota opusă, chiar dacă ar fixa o pierdere. Profitul perechii este plata minus cele două mize și costurile. Randamentul folosește capitalul total angajat, inclusiv costurile. Presupunem ${pct(r.costFrance)} cost suplimentar la case și ${pct(r.costExchange)} din fiecare miză pe burse. Aceste ipoteze nu reproduc grilele exacte. Nu includem fiscalitate, rotunjiri, schimb valutar sau limite individuale de cont.</p>
    <p>Pentru burse cerem limita publicată cel puțin egală cu valoarea estimată a fiecărei poziții. Acoperirea cumpără selecția opusă și păstrează ambele poziții până la decontare. Nu presupunem răscumpărare imediată. Semnalele pornesc de la cote brute înainte de costuri. Intervalele bootstrap sunt omise sub 20 de meciuri decontate pe variantă.</p></details>
    <div class="links"><a download href="reactie.csv">Rezultate CSV</a><a href="tranzactii.csv">Jurnal CSV</a><a href="esantion.csv">Meciuri și surse</a><a href="strategie.json">Parametri și rezultate</a>${existsSync(join(dir,'index.html'))?'<a href="index.html">Raportul general</a>':''}</div>
    <p class="note">Sursă de istoric · <a href="https://oddspapi.io/en/docs/get-historical-odds">OddsPapi</a>. Variația prețului într-un interval nu dovedește o oportunitate executabilă. Pot exista întârzieri între furnizori, diferențe de decontare și suspendări neobservate.</p></section>
    </main><footer><div>Simulare statistică fără bani reali · <a href="https://anj.fr/plateformes-de-marches-de-prediction-des-sites-illegaux-en-france-qui-peuvent-presenter-des-risques">Restricțiile ANJ pentru Franța</a></div></footer></body></html>`
}
export function runStudy(db:Store,root:string){
  const dir=join(root,'rapoarte')
  mkdirSync(dir,{recursive:true})
  const rules:Rules=JSON.parse(readFileSync(join(root,'strategie.json'),'utf8'))
  const rows:Decision[]=[],coverage=[]
  for(const s of studySeries(db,join(root,'date','studiu'))){
    const evaluated=replay(s,rules,pilots.includes(s.match.id.slice(5))?'pilot':'nou')
    rows.push(...evaluated.rows)
    coverage.push(evaluated.coverage)
  }
  if(!coverage.length)throw Error('Nu există încă meciuri complete. Folosește întâi comanda sample.')
  const result=describe(rows)
  const hash=createHash('sha256').update(JSON.stringify([rules,coverage,rows])).digest('hex').slice(0,12)
  const info={games:coverage.length,quotes:sum(coverage.map(r=>r.quotes)),unibet:sum(coverage.map(r=>r.unibet)),hash}
  csv(join(dir,'reactie.csv'),result)
  csv(join(dir,'tranzactii.csv'),rows.map(x=>({...x,start:iso(x.start),signal:iso(x.signal),entry:iso(x.entry),exit:iso(x.exit),signalChecked:iso(x.signalChecked)})))
  csv(join(dir,'esantion.csv'),coverage.map(x=>({...x,start:iso(x.start)})))
  atomic(join(dir,'strategie.json'),JSON.stringify({info,rules,result},null,2))
  atomic(join(dir,'strategie.html'),html(result,rows,rules,info,dir))
  return info
}