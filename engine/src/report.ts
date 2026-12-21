import {mkdirSync,readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import type {Store} from './store.ts'
import {analyze,defaults} from './analysis.ts'
import type {Analysis,AnalysisOptions} from './analysis-types.ts'
import {inspect} from './benchmark.ts'
import {casesHtml} from './cases.ts'
import {anjReference,anjSources} from './anj.ts'

const css=readFileSync(new URL('./report.css',import.meta.url),'utf8')

function html(b:Info,a:Analysis,id:string,counts:{matches:number;quotes:number;markets:number;live:number;fr:number},hasStudy:boolean){
  const kpis=[['Meciuri distincte',counts.matches],['Perechi meci–piață',counts.markets],['Observații de cote',counts.quotes],['Observații live',counts.live]]
  const missing=(['FR','POLY','KALSHI'] as const).filter(s=>!b.coverage.some(c=>c[s]>0))
  const names={FR:'casele franceze',POLY:'Polymarket',KALSHI:'Kalshi'}
  const links=[['strategii','Strategii'],['comparatii','Comparații pereche'],['detalii','Sporturi și piețe'],['decizii','Decizii'],['miscari','Ordinea modificărilor'],['acoperire','Acoperire'],['calibrare','Calibrare'],['repere','Case'],['ligi','Ligi'],['meciuri','Meciuri 1X2'],['surse','Importuri']]
  links.unshift(['cote','Cote comparate'])
  links.push(['sensibilitate','Metoda alternativă'],['cereri','Cereri API'],['observare','Frecvența observării'])
  return `<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"><title>Studiu de cote sportive · Franța</title><style>${css}</style></head>
  <body><header><div><div class="top"><span class="kicker">Analiză sportivă &nbsp; / &nbsp; Franța</span><span class="stamp">Studiu local &nbsp; · &nbsp; ${id}</span></div>
  <h1>Ce ne spun diferențele de cote?</h1>
  <p>${missing.length?'Analiza este parțială. Pentru comparația completă mai avem nevoie de cote de la '+new Intl.ListFormat('ro').format(missing.map(k=>names[k]))+'.':'Comparăm cotele caselor franceze cu Polymarket, Kalshi și repere internaționale. Rezultatele sunt simulări.'}</p>
  <div class="numbers">${kpis.map(([key,v])=>`<div><b>${num(Number(v))}</b><span>${key}</span></div>`).join('')}</div></div></header>
  <main><nav>${hasStudy?'<a href="./strategie.html">Strategia de trading</a>':''}${a.boards.length?'<a href="#cote">Cote comparate</a>':''}<a href="#rezultate">Profitabilitate</a><a href="#precizie">Precizie</a><a href="#surse">Acoperire</a><a href="#cazuri">Exemple publicate</a><a href="#export">Exporturi</a></nav>
  ${boardsHtml(a)}
  <section id="rezultate"><div class="eyebrow">01 &nbsp; / &nbsp; Simulări</div><h2>Arbitraj, pariuri de valoare și trading</h2>${strategies(a)}
  ${b.total.matches?`<h3>Unde apar diferențe între cotele internaționale?</h3>
  <p>La închidere, în <b>${num(b.total.indications.closing)} din ${num(b.total.matches)} meciuri</b> (${pct(b.total.indications.closing/b.total.matches)}), cele mai mari cote pentru 1, X și 2 de la cel puțin două case au avut suma inverselor sub 1. La observația anterioară am găsit ${num(b.total.indications.before)} cazuri. În ${num(b.total.indications.both)} meciuri condiția a apărut la ambele observații.</p>
  ${b.total.indications.paired?`<p>Am repetat calculul de închidere pe aceleași ${num(b.total.indications.paired)} meciuri pentru care rămân cel puțin două case și după eliminarea Pinnacle. Cu toate sursele apar <b>${num(b.total.indications.pairedAll)}</b> cazuri, iar fără Pinnacle apar <b>${num(b.total.indications.withoutPinnacle)}</b>. Diferența arată cât de mult depinde rezultatul de sursele folosite.</p>`:''}
  <p class="note">Aceste diferențe sunt un indiciu matematic de arbitraj. Arhiva nu arată dacă ofertele au fost disponibile simultan, cu ce limite sau dacă puteau fi accesate din Franța. Le-am exclus din profit. Poți verifica ofertele pentru fiecare meci în <a href="./meciuri.csv">tabelul 1X2</a>.</p>`:''}</section>
  <section id="precizie"><div class="eyebrow">02 &nbsp; / &nbsp; Reper statistic separat</div><h2>Cât de bine estimează casele rezultatul?</h2>${benchmarks(b)}</section>
  <section id="surse"><div class="eyebrow">03 &nbsp; / &nbsp; Calitatea datelor</div><h2>Acoperire pe competiții</h2>
  <p>Numărăm fiecare selecție și actualizare datată separat. Arhiva fără oră exactă rămâne distinctă de datele observate în timpul unei sesiuni. O competiție franceză poate avea doar cote internaționale.</p>
  ${b.coverage.length?table(['Competiție','Meciuri','Observații','FR','Polymarket','Kalshi','Live'],b.coverage.slice(0,60).map(r=>[r.league,...[r.matches,r.quotes,r.FR,r.POLY,r.KALSHI,r.live].map(x=>num(x))])):'<p>Nu există date importate.</p>'}
  ${Object.keys(a.exclusions).length?table(['Motivul excluderii','Observații'],Object.entries(a.exclusions).map(([k,v])=>[k,num(v)])):''}
  <p class="note">${num(b.coverage.reduce((s,c)=>s+c.coarse,0))} observații din fișiere fără ora exactă a cotării. Tabelul arată maximum 60 de competiții. Valorile complete sunt în export.</p>
  <details><summary>Ce înseamnă marcajul pentru Franța</summary>
  <p>FR indică o ofertă atribuită versiunii franceze a unei case. Coloana anj din tabelele Ligi și Sporturi și piețe compară denumirile cu o selecție de <a href="${anjSources[0]}">competiții</a> și <a href="${anjSources[1]}">tipuri de rezultate</a> din listele ANJ. Cazurile neverificate rămân marcate. Potrivirea nu atestă dreptul de a paria pe un eveniment la o anumită dată.</p>
  <p>Orice poziție pe Polymarket sau Kalshi este ipotetică. <a href="https://anj.fr/plateformes-de-marches-de-prediction-des-sites-illegaux-en-france-qui-peuvent-presenter-des-risques">ANJ explică restricțiile din Franța</a>.</p></details>
  </section>
  <section id="cazuri" class="examples"><div class="eyebrow">04 &nbsp; / &nbsp; Context extern</div><h2>Două comparații publicate de OddsPapi</h2><p class="note">Exemple independente de baza locală. Nu intră în calculele statistice sau în simulări.</p>${casesHtml()}</section>
  <section id="export"><div class="eyebrow">05 &nbsp; / &nbsp; Date verificabile</div><h2>Tabelele analizei</h2><div class="links">${links.map(([k,label])=>`<a href="./${k}.csv" download>${label} ↓</a>`).join('')}</div>
  <p class="note">Fișiere CSV în UTF-8. Celulele goale indică valori indisponibile. Datele de lucru și identificatorii observațiilor rămân în SQLite. <a href="./rezumat.json">Deschide rezumatul JSON</a>.</p>
  </section></main><footer><div>Raport pentru cercetare personală · Fără tranzacții reale · <a href="https://anj.fr/offre-de-jeu-et-marche/operateurs-agrees/">Operatori autorizați de ANJ</a></div></footer></body></html>`
}
const paris=new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZoneName:'shortOffset'})
const local=(t:unknown)=>t==null?'':paris.format(Number(t))

export function report(db:Store,dir:string,settings:Partial<AnalysisOptions>={}){
  const b=inspect(db,settings.resamples??defaults.resamples)
  const a=analyze(b.measured,settings)
  if(b.unmatched){
    const reason='Reguli sau rezultate incompatibile'
    a.exclusions[reason]=(a.exclusions[reason]??0)+b.unmatched
  }
  const alternate=a.options.marginMethod==='power'?'proportional':'power'
  const sensitivity=a.decisions.length?analyze(b.measured,{...settings,marginMethod:alternate,resamples:0}).summary.map(row=>({method:alternate,...row})):[]
  const imports=db.db.prepare('select id,source,received,items,note from imports order by id').all().map(row=>({...row,paris:local(row.received)}))
  const requests=db.db.prepare('select * from requests order by id').all().map(row=>({...row,paris:local(row.started)}))
  const sampling=db.db.prepare(`WITH checks AS (
    SELECT DISTINCT book,role,phase,origin,market,at FROM quotes WHERE origin IN ('observed','archive')
  ), gaps AS (
    SELECT *,at-lag(at) OVER (PARTITION BY book,phase,origin,market ORDER BY at) AS gap FROM checks
  ) SELECT book,role,phase,origin,count(*) AS checks,count(distinct market) AS markets,
      min(at) AS first,max(at) AS last,round(avg(gap)/1000,3) AS averageGapSeconds,
      round(max(gap)/1000,3) AS maxGapSeconds
    FROM gaps GROUP BY book,role,phase,origin ORDER BY book,role,phase,origin`).all()
  const counts={
    matches:Number(db.db.prepare('select count(*) n from events').get()!.n),
    markets:Number(db.db.prepare('select count(*) n from markets').get()!.n),
    quotes:b.coverage.reduce((s,r)=>s+r.quotes,0),
    live:b.coverage.reduce((s,r)=>s+r.live,0),fr:b.coverage.reduce((s,r)=>s+r.FR,0)
  }
  const id=createHash('sha256').update(JSON.stringify([counts,imports,requests,a.options,a.summary,b.total])).digest('hex').slice(0,10)
  mkdirSync(dir,{recursive:true})
  const tables:[string,any[],string][]=[
    ['cote',a.boards.map(row=>({...row,paris:local(row.at),checkedParis:local(row.checkedAt),spreadSeconds:(row.newest-row.oldest)/1000})),'matchId sport league home away market origin phase at group outcome book role odds probability checkedAt oldest newest rowIds paris checkedParis spreadSeconds'],
    ['strategii',a.summary,summaryCols],['comparatii',a.comparisons,'strategy scope phase origin scenario variant book split baseline matches opportunities baselineProfit profit deltaPerMatch low high pAdjusted'],
    ['detalii',a.breakdown.map(r=>({...r,anj:anjReference(r.sport,r.league,r.market)})),summaryCols+' sport league market anj'],['miscari',a.leads,'origin phase a b aFirst bFirst uncertain'],
    ['decizii',a.decisions.map(row=>({...row,paris:local(row.at)})),'matchId league sport market at phase origin split strategy book variant outcome scenario scope status reason probability signalOdds result entryAt exitAt entryOdds edge profit brier rowIds detail paris'],
    ['acoperire',b.coverage,'sport league markets quotes FR POLY KALSHI live coarse matches'],['calibrare',b.calibration,'range n forecast actual'],
    ['repere',b.sources,'label matches open close delta move favorite from to'],['ligi',b.leagues.map(r=>({...r,anj:anjReference('soccer',r.label,'1x2|reg')})),'label matches open close delta move favorite from to anj'],
    ['meciuri',b.evidence.map(r=>({...r,paris:local(Date.parse(r.start))})),'match league start result books pre close home draw away powerPre powerClose sumPre sumClose flagPre flagClose offersPre offersClose sumWithoutPinnacle flagWithoutPinnacle offersWithoutPinnacle paris'],['surse',imports,'id source received items note paris'],
    ['sensibilitate',sensitivity,'method '+summaryCols],['cereri',requests,'id source endpoint started finished status credits remaining paris'],
    ['observare',sampling,'book role phase origin checks markets first last averageGapSeconds maxGapSeconds']
  ]
  for(const [name,rows,keys] of tables)csv(dir,name,rows,keys)
  const {decisions,boards,...stats}=a
  const meta={id,counts,benchmark:b.total,...stats,boardRows:boards.length,matchedAll:new Set(boards.filter(b=>b.group==='FR+POLY+KALSHI').map(b=>b.matchId)).size}
  db.record(id,a.options,meta,decisions)
  atomic(join(dir,'rezumat.json'),JSON.stringify(meta,null,2))
  atomic(join(dir,'index.html'),html(b,a,id,counts,existsSync(join(dir,'strategie.html'))))
  return num(counts.matches)+' meciuri · '+num(counts.quotes)+' observații · '+num(a.decisions.length)+' decizii simulate · '+join(dir,'index.html')
}
const esc=(x:unknown)=>String(x??'—').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const num=(n:number|null,d=0)=>n==null?'—':n.toLocaleString('ro-RO',{minimumFractionDigits:d,maximumFractionDigits:d})
const pct=(x:number|null)=>x==null?'—':num(x*100,2)+'%'
const date=(v:string)=>v.split('-').reverse().join('.')
const table=(cols:string[],rows:unknown[][])=>`<div class="scroll"><table><thead><tr>${cols.map(c=>'<th scope="col">'+esc(c)+'</th>').join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`
const textCell=(x:any)=>{
  if(x==null)return ''
  if(typeof x==='number')return String(x)
  const str=Array.isArray(x)?x.join(' '):String(x)
  return '"'+(/^[\s]*[=@+\-]/.test(str)?"'":'')+str.replaceAll('"','""')+'"'
}
function atomic(file:string,txt:string){
  writeFileSync(file+'.tmp',txt,'utf8')
  renameSync(file+'.tmp',file)
}
function csv(dir:string,name:string,rows:any[],emptyFields:string){
  const keys=rows.length?Object.keys(rows[0]):emptyFields.split(' ')
  atomic(join(dir,name+'.csv'),'\uFEFF'+keys.join(',')+'\r\n'+rows.map(r=>keys.map(k=>textCell(r[k])).join(',')).join('\r\n')+'\r\n')
}
type Info=ReturnType<typeof inspect>
function boardsHtml(a:Analysis){
  if(!a.boards.length)return ''
  const rows=a.boards.filter(r=>r.outcome==='H' && (r.market.startsWith('h2h|')||r.market==='1x2|reg'))
  const complete=a.boards.filter(r=>r.group==='FR+POLY+KALSHI')
  const n=new Set(complete.map(r=>r.matchId)).size
  const groups=new Map<string,typeof rows>()
  for(const r of rows){
    const key=JSON.stringify([r.matchId,r.market,r.origin,r.phase,r.at,r.group])
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(r)
  }
  const three=[...groups.values()].filter(rs=>rs[0].group==='FR+POLY+KALSHI')
  const shown=(three.length?three:[...groups.values()]).sort((a,b)=>a[0].at-b[0].at).slice(0,4)
  return `<section id="cote"><div class="eyebrow">Comparații din baza locală</div>
  <h2>Case franceze, Polymarket și Kalshi</h2>
  <p>Am identificat <b>${num(n)} evenimente</b> cu cel puțin o piață completă în toate cele trei grupuri de surse. Păstrăm prima observație comparabilă pentru fiecare combinație de surse, piață, fază și tip de colectare, indiferent de rezultat.</p>
  ${shown.map((rs,i)=>{
    const x=rs[0],phase=x.origin==='estimated'?'live estimat':x.phase==='pre'?'pre-meci':'live'
    const market=x.market==='h2h|incl_ot'?'inclusiv prelungiri':x.market==='1x2|reg'?'timp regulamentar':'câștigătorul meciului'
    const label=esc(x.home+' – '+x.away+' · '+x.league+' · '+phase)
    const ordered=rs.slice().sort((x,y)=>x.role.localeCompare(y.role)||x.book.localeCompare(y.book))
    const body=`<p>Victoria ${esc(x.home)} · ${market} · ${x.origin==='archive'?'istoric':'observație directă'} · ${local(x.at)}. Între cea mai veche și cea mai nouă verificare a selecțiilor sunt ${num((x.newest-x.oldest)/1000,1)} secunde.</p>`+
      table(['Sursă','Cotă','Probabilitate estimată','Ora verificării la Paris'],ordered.map(r=>[r.book==='polymarket'?'Polymarket':r.book==='kalshi'?'Kalshi':r.book,num(r.odds,3),pct(r.probability),local(r.checkedAt)]))
    return i?'<details><summary>'+label+'</summary>'+body+'</details>':'<h3>'+label+'</h3>'+body
  }).join('')}
  <p class="note">Estimăm probabilitățile din setul complet de rezultate al fiecărei surse. Prețurile verificate la momente diferite pot reflecta informații diferite. Nicio diferență din acest tabel nu confirmă un profit. <a href="./cote.csv">Vezi toate selecțiile și orele de verificare</a>.</p></section>`
}
const summaryCols='strategy scope phase origin scenario variant book split wins winRate matches bets abstentions unverified unsettled profit roi drawdown brier low high pAdjusted'
function calibration(b:Info){
  const line=[0,.25,.5,.75,1]
  const x=(p:number)=>44+p*375,y=(p:number)=>283-p*255
  return `<svg viewBox="0 0 460 338" role="img" aria-label="Probabilitatea de închidere estimată și frecvența reală pentru intervale de zece puncte procentuale">
  ${line.map(p=>`<path d="M44 ${y(p)}H419 M${x(p)} 28V283" fill="none" stroke="#d3dfdc"/><text x="35" y="${y(p)+5}" text-anchor="end">${p*100}%</text><text x="${x(p)}" y="305" text-anchor="middle">${p*100}%</text>`).join('')}
  <path d="M44 283L419 28" stroke="#889e96" stroke-width="2" stroke-dasharray="6 6" fill="none"/>
  ${b.calibration.map(z=>`<circle cx="${x(z.forecast)}" cy="${y(z.actual)}" r="${Math.min(11,2.7+Math.sqrt(z.n)/13)}" fill="#08745c" stroke="#fff" stroke-width="1.5"><title>${z.range} · ${num(z.n)} selecții · ${pct(z.actual)} realizat</title></circle>`).join('')}
  <text x="44" y="17">Frecvență observată</text><text x="232" y="331" text-anchor="middle">Probabilitate estimată</text></svg>`
}
function benchmarks(b:Info){
  const t=b.total
  if(!t.matches)return '<p>Arhiva încă nu conține perechi de cote 1X2 cu rezultate decontate.</p>'
  const prices=(label:string,rows:Info['sources'])=>table([label,'Meciuri','Anterior','Închidere','Diferență','Favorit câștigător'],rows.map(r=>[r.label,num(r.matches),num(r.open,4),num(r.close,4),num(r.delta,4),pct(r.favorite)]))
  return `<p>Am comparat două momente din arhiva de fotbal pentru aceleași <b>${num(t.matches)} meciuri</b> din ${b.leagues.length} competiții. Pentru fiecare meci am folosit aceleași case la ambele momente. Perioada acoperită este ${date(t.from)} – ${date(t.to)}.</p>
   <div class="split"><div><h3>Scorul Brier pentru 1X2</h3>
   <big>${num(t.open,4)} → ${num(t.close,4)}</big><p class="unit">Cotă anterioară închiderii → cotă de închidere</p>
   <p>Un scor mai mic indică probabilități mai apropiate de rezultatele meciurilor. Diferența medie este de <b>${num(t.delta,4)}</b>. ${t.low!==null?'Intervalul de încredere de 95% prin reeșantionarea meciurilor este ['+num(t.low,4)+', '+num(t.high,4)+']. ':''}Favorita la închidere a câștigat în <b>${pct(t.favorite)}</b> din cazuri.</p>
   <p class="note">Pe diagonală, estimările coincid cu frecvențele observate. Punctele mai mari reprezintă mai multe selecții. Precizia predicției nu stabilește profitul.</p></div>${calibration(b)}</div>
   <details><summary>Verifică frecvențele pentru fiecare interval de probabilitate</summary>${table(['Interval','Selecții','Medie estimată','Frecvență observată'],b.calibration.map(z=>[z.range,num(z.n),pct(z.forecast),pct(z.actual)]))}</details>
   <h3>Repere internaționale</h3><p class="note">Eșantionul fiecărei case include meciurile pentru care are toate cele trei cote la ambele momente. Eșantioanele pot diferi. Valorile sunt descriptive, fără ordonare după profit.</p>
   ${prices('Sursă',b.sources)}
   <details><summary>Vezi toate cele ${b.leagues.length} competiții</summary>${prices('Competiție',b.leagues)}</details>
   <details><summary>Metodă și limite ale arhivei</summary><p>Împărțim fiecare probabilitate implicită 1/cotă la suma celor trei probabilități implicite și folosim media simplă a caselor cu date complete. Pentru fiecare meci însumăm erorile pătratice pentru 1, X și 2, apoi facem media pe meciuri. Nu folosim cotele agregate Max și Avg sau prețurile bursei Betfair.</p>
   <p>Am repetat calculul prin metoda puterii. Ridicăm probabilitățile implicite ale fiecărei case la același exponent, ales astfel încât suma să fie 1. Scorurile alternative sunt ${num(t.power.open,4)} înainte de închidere și ${num(t.power.close,4)} la închidere. Intervalul pentru diferența inițială presupune că meciurile sunt independente.</p>
   <p>${num(b.bad)} meciuri au fost omise din comparația agregată. Cerem un rezultat cunoscut și minimum două case cu observații complete înainte de închidere și la închidere. Arhiva nu precizează ora exactă a acestor oferte. În caz de egalitate între favorite luăm prima selecție în ordinea 1, X, 2.</p>
   <p>Datele provin din <a href="https://football-data.co.uk/downloadm.php">Football-Data</a>. Eticheta internațională a unei case nu indică prețul oferit clienților săi din Franța. <a href="https://www.football-data.co.uk/notes.txt">Legenda coloanelor</a>.</p></details>`
}

function strategies(a:Analysis){
  const o=a.options
  const label={value:'Pariuri de valoare',arbitrage:'Arbitraj',trading:'Revânzare ipotetică'}
  const labels={observed:'direct',estimated:'estimat',archive:'arhivă',open:'indicativ',close:'închidere'}
  const list=a.summary.filter(d=>d.split==='holdout'&&d.scenario==='realistic'&&d.scope==='fr'&&d.origin!=='estimated')
  const complete=list.filter(d=>d.bets>0)
  return `<p>Scenariul de bază compară aceleași meciuri și aceleași momente. Pentru Franța simulăm plasarea la case franceze. Analizăm separat tranzacțiile ipotetice pe piețele de predicții.</p>
  ${!complete.length?`<div class="callout"><b>Profitabilitate încă nedeterminată</b><p>${a.decisions.length?'Nu avem încă simulări decontate cu preț și volum reverificate pe meciurile rezervate confirmării pentru Franța.':'Lipsesc cote comparabile cu ore de observare. Pentru a completa arhiva, introdu cheile API gratuite în Configurare.cmd, rulează Un-ciclu.cmd și apoi Raport.cmd.'}</p></div>`:
  table(['Strategie','Moment','Surse','Casă','Meciuri','Mize','Net (u.)','ROI simulat','IC 95%'],complete.slice(0,40).map(d=>[label[d.strategy],d.phase+' · '+labels[d.origin],d.variant,d.book,d.matches,d.bets,num(d.profit,2),pct(d.roi),d.low!=null?pct(d.low)+' … '+pct(d.high):'—']))}
  ${a.summary.length?`<h3>Ce s-a putut testa</h3>${table(['Strategie','Cadru','Variante evaluate','Variante cu decontări'],(['value','arbitrage','trading'] as const).flatMap(s=>['fr','hypothetical'].flatMap(scope=>{const rows=a.summary.filter(r=>r.strategy===s&&r.scope===scope&&r.split==='all');return rows.length?[[label[s],scope==='fr'?'Franța':'Ipotetic',num(rows.length),num(rows.filter(r=>r.bets).length)]]:[]})))}
  <p class="note">Totalurile includ scenariul ideal, fără reverificarea prețului și a mizelor la case. Fiecare combinație de surse, casă, perioadă și scenariu este evaluată separat. Variantele se suprapun și nu se adună. În tabelul de confirmare apar cel mult 40 de rânduri. Toate variantele sunt în fișierele CSV.</p>`:''}
  ${a.decisions.length?'<p class="note">'+esc(a.warnings.join(' '))+'</p>':''}
  <details><summary>Ipoteze de execuție și criterii statistice</summary>
  <p>Miza totală pe oportunitate este o unitate. Comparăm prețul inițial cu primele oferte verificabile după ${num(o.delayMs/1000,1)} și ${num(o.stressDelayMs/1000,1)} secunde. Pentru testul pesimist, reducem partea de câștig din cotă cu ${pct(o.stressSlippage)}. Acceptăm cote vechi de cel mult ${num(o.preFreshMs/1000)} s înainte de meci și ${num(o.liveFreshMs/1000)} s live.</p>
  <p>Metoda principală de eliminare a marjei este ${o.marginMethod==='power'?'metoda puterii':'normalizarea proporțională'}. Fișierul sensibilitate.csv arată rezultatele descriptive după schimbarea metodei.</p>
  <p>Pentru burse presupunem un cost de ${pct(o.fee)} pe fiecare sens și o ieșire după ${num(o.exitMs/1000)} s. Sunt ipoteze configurabile, nu tarifele efective. Simularea nu garantează acceptarea mizelor. Un arbitraj se poate transforma în pierdere dacă una dintre poziții nu se execută.</p>
  <p>Rezervăm cronologic ultimele ${pct(o.holdout)} din meciurile eligibile pentru confirmare. ${a.cutoff?'Data separării în UTC este '+date(new Date(a.cutoff).toISOString().slice(0,10))+'.':''} Recalculăm incertitudinea pe meciuri, cu ${num(o.resamples)} reeșantionări. Intervalele de 95% sunt individuale, iar testele pe lotul final au corecție Bonferroni. Nu afișăm intervale pentru loturi prea mici sau fără variație.</p>
  <p>În CSV, FR reprezintă cotele franceze, REF reperele internaționale, POLY Polymarket și KALSHI Kalshi. BEST e oferta cea mai bună la momentul evaluării. O abținere contează cu zero, o observație lipsă rămâne necunoscută. Scorurile Brier binare pe selecție diferă de scorul 1X2 pe meci.</p></details>`
}
