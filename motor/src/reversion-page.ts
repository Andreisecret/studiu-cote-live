import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import type {StudyInfo,Dashboard,Group} from './reversion-study.ts'
import type {ReversionSummary} from './reversion-stats.ts'

const css=readFileSync(new URL('./reversion.css',import.meta.url),'utf8')
const script=readFileSync(new URL('./reversion-client.js',import.meta.url),'utf8').replaceAll('\r\n','\n')
const signature=createHash('sha256').update(script).digest('base64')
const esc=(x:unknown)=>String(x??'—').replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const n=(x:number|null,d=0)=>x==null?'—':x.toLocaleString('ro-RO',{minimumFractionDigits:d,maximumFractionDigits:d}).replace('-','−')
const pct=(x:number|null)=>x==null?'—':n(100*x,2)+'%'
const pp=(x:number|null)=>x==null?'—':n(100*x,2)+' pp'
const signed=(x:number|null)=>x==null?'—':(x>0?'+':'')+n(x,2)
const band=(x:ReversionSummary)=>x.ciLow==null?'—':pct(x.ciLow)+' … '+pct(x.ciHigh)
const names:Record<string,string>={reversie:'Trei ligi · lot principal','reversie-nba':'NBA · lot suplimentar',noi:'Toate meciurile noi','nba-total':'NBA · ambele loturi noi',explorare:'Inițial · explorare',control:'Inițial · verificare'}
const scenarios:Record<string,string>={baza:'2% · 5 secunde',fara_cost:'0% · 5 secunde',cost_4:'4% · 5 secunde',alunecare:'2% · preț mai slab cu 0,01',intarziere:'2% · 15 secunde'}
function table(headers:string[],rows:unknown[][]){
  const cells=(r:unknown[],h=false)=>'<tr>'+r.map((v,i)=>h?'<th scope="col">'+esc(v)+'</th>':i===0?'<th scope="row">'+esc(v)+'</th>':'<td>'+esc(v)+'</td>').join('')+'</tr>'
  return '<div class="scroll" tabindex="0"><table><thead>'+cells(headers,true)+'</thead><tbody>'+rows.map(r=>cells(r)).join('')+'</tbody></table></div>'
}
function options(labels:Record<string,string>){
  return Object.entries(labels).map(([v,k])=>`<option value="${esc(v)}">${esc(k)}</option>`).join('')
}
const get=(g:Group,scenario='baza',mode='hold')=>g.stats.find(x=>x.scenario===scenario&&x.mode===mode)!
const comparison=(groups:Group[])=>table(['Lot','Meciuri','Semnale','Intrări','Câștiguri','Costuri','Net','ROI','Interval 95%'],groups.filter(g=>g.games).map(g=>{
  const x=get(g)
  return [names[g.name]??g.name,n(g.games),n(x.signals),n(x.entries),x.wins,n(x.fees,2),signed(x.net),pct(x.roi),band(x)]
}))
function assessment(x:ReversionSummary,ready:boolean){
  if(!ready)return 'Lotul principal e încă incomplet. Rezultatele afișate sunt provizorii.'
  if(x.unknown)return 'Lipsesc decontări. Rezultatul tuturor intrărilor poate fi între '+pct(x.roiMin)+' și '+pct(x.roiMax)+'.'
  if(x.roi==null)return 'Nu au existat intrări confirmate în simulare.'
  const conclusion=x.roi>0?'Strategia a încheiat pe plus în lotul principal.':x.roi<0?'Strategia a încheiat pe minus în lotul principal.':'Rezultatul a fost zero.'
  const uncertain=x.ciLow==null||x.dayLow==null?'Avem prea puține date pentru ambele intervale de încredere.':
    (x.ciLow<=0&&x.ciHigh!>=0||x.dayLow<=0&&x.dayHigh!>=0)?'Incertitudinea este suficient de mare încât nu putem confirma un avantaj.':
      x.roi>0?'Intervalele sunt pozitive, dar execuția reală rămâne neverificată.':'Ambele intervale estimate sunt sub zero.'
  return conclusion+' '+uncertain
}
function sensitivity(g:Group){
  return table(['Cost și ipoteză','Intrări','Mize','Costuri','Net păstrat','ROI păstrat','Acoperite','ROI cu acoperire'],
    Object.entries(scenarios).map(([key,title])=>{
      const h=get(g,key),a=get(g,key,'hedge')
      return [title,h.entries,n(h.principal,2),n(h.fees,2),signed(h.net),pct(h.roi),a.hedged,pct(a.roi)]
    }))
}

function breakdown(g:Group){
  const s=get(g),d=g.diagnostics
  return `<p>Am găsit ${s.signals} semnale în ${g.games} meciuri. Am putut simula ${s.entries} intrări. ${d.withdrawals} semnale au fost anulate prin retragerea cotei, ${d.timeouts} nu au avut actualizare în fereastra permisă și ${d.priceLimit} nu au respectat prețul sau limita de miză.</p>
    <p>La prima cotație nouă am obținut un preț mai slab în ${d.worse} cazuri, mai bun în ${d.better} și neschimbat în ${d.same}. Întârzierea observată a fost în medie ${n(d.averageDelay,2)} s. Dacă am folosi cota de la semnal pentru aceleași meciuri, randamentul ipotetic ar fi ${pct(d.atSignalRoi)}, față de ${pct(s.roi)} la cota ulterioară.</p>
    <p>${d.common} meciuri au permis intrarea la ambele întârzieri. Pentru acest grup, randamentul a fost ${pct(d.fast)} la 5 s și ${pct(d.slow)} la 15 s. Alte ${d.onlyFast} meciuri au permis numai prima variantă, iar ${d.onlySlow} numai a doua. Comparația pe setul comun este retrospectivă.</p>`
}
function paths(g:Group){
  return table(['După intrare','Perechi disponibile','Revenire parțială sau totală','Revenire totală','Variație față de semnal','Variație față de intrare'],g.diagnostics.path.map(p=>[
    (p.seconds/60)+' min',p.available+' / '+p.total,p.improved,p.full,pp(p.mean),pp(p.meanSinceBuy)+' ('+p.paired+')'
  ]))
}

export function reversionPage(info:StudyInfo,data:Dashboard){
  const [main,extra,fresh,explore,prior,nbaTotal]=data.groups
  const x=get(main),y=get(extra),z=get(main,'baza','hedge'),slower=get(main,'intarziere')
  const complete=info.primaryComplete&&info.extraComplete
  const optionsAvailable=Object.fromEntries(data.groups.filter(g=>g.games).map(g=>[g.name,names[g.name]]))
  const priorText=get(prior).roi==null?'':`În testul inițial, ${get(prior).entries} intrări au produs ${pct(get(prior).roi)}. `
  const compare=[prior,main,extra,explore]
  const stable=info.primaryComplete&&x.roi!=null&&x.roi>0&&(x.ciLow??0)>0&&(x.dayLow??0)>0&&(x.withoutBestRoi??0)>0&&(slower.roi??0)>0
  const slug=stable?'Un rezultat pozitiv de verificat prospectiv':'Rezultatul și limitele lui'
  const keys=[['ROI după costuri',pct(x.roi)],['Net în unități',signed(x.net)],['Intrări din '+n(x.signals)+' semnale',n(x.entries)],['Meciuri în lotul principal',n(main.games)]]
  return `<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${signature}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>Revenirea cotelor live · Verificare după costuri</title><style>${css}</style></head>
    <body><header><div>
    <div class="top"><span class="kicker">Mean reversion live &nbsp; / &nbsp; Regula R</span><span class="stamp">Simulare istorică · ${complete?'loturi complete':'rezultate parțiale'}</span></div>
    <h1>Se repetă câștigul după costuri?</h1>
    <p>${priorText}${assessment(x,info.primaryComplete)}</p>
    <div class="headlines">${keys.map(([label,value])=>'<div><strong>'+esc(value)+'</strong><span>'+esc(label)+'</span></div>').join('')}</div>
    </div></header>
    <main>
    <nav><a href="#simulare">Simulare</a><a href="#loturi">Loturi</a><a href="#costuri">Costuri și întârziere</a><a href="#pret">Evoluția prețului</a><a href="#jurnal">Jurnal</a><a href="#date">Date și metodă</a></nav>
    <section id="simulare"><div class="over">01 &nbsp; / &nbsp; Rezultate interactive</div>
    <h2>Cât ar fi câștigat strategia?</h2>
    <p>Regula urmărește echipa a cărei probabilitate scade în medie cu cel puțin 5 puncte procentuale în 60 s la minimum două case. Încercăm o singură intrare pe meci, la prima cotă nouă de la casa aleasă. Testul principal păstrează poziția până la rezultat.</p>
    <div class="range">
      <label>Lot<select id="sample">${options(optionsAvailable)}</select></label>
      <label>Ieșire<select id="mode"><option value="hold">Păstrare până la final</option><option value="hedge">Încercare de acoperire la 3 min</option></select></label>
      <label>Cost și execuție<select id="scenario">${options(scenarios)}</select></label>
    </div>
    <div class="card">
      <div class="plot">
        <figure><figcaption>Profit net cumulat · unități, în ordinea decontărilor</figcaption><div id="chart"></div><p id="caption" class="note"></p></figure>
        <div class="facts"><span class="over">Randament și profit</span><strong id="profit" aria-live="polite"></strong><div id="facts"></div></div>
      </div>
      <div class="cost">
        <div><label for="rate">Cost ipotetic pe miză &nbsp; <output id="rateValue"></output></label><input type="range" id="rate" min="0" max="10" value="2" step="0.1"></div>
        <p id="custom" aria-live="polite"></p>
      </div>
      <small>Glisorul recalculează numai linia de cost ipotetic de mai sus, folosind prețurile și intrările din scenariul selectat.</small>
    </div><p id="band" class="note hint"></p>
    <noscript>Rezultatele implicite se află în tabelele următoare. Controalele interactive necesită JavaScript local.</noscript>
    </section>
    <section id="loturi"><div class="over">02 &nbsp; / &nbsp; Loturi separate</div>
    <h2>${slug}</h2>
    <p>Am păstrat regulile din primul studiu. Lotul principal cuprinde ${main.nba} meciuri NBA, ${main.nhl} NHL și ${main.nfl} NFL, între 24 noiembrie și 9 decembrie 2026 UTC. Lotul suplimentar urmărește numai NBA, între 8 și 23 noiembrie 2026 UTC. Cele șapte intrări ale verificării inițiale au fost toate în NBA.</p>
    ${comparison(compare)}
    <p class="note">Cost suplimentar de 2% din miză. Lotul inițial de explorare este din 10–14 decembrie, iar cel de verificare din 15–17 decembrie. Datele noi provin din trecut și au fost ținute separat de cele folosite la alegerea regulii. Nu sunt rezultate obținute în timp real.</p>
    <div class="callout"><b>Influența unui singur meci</b><p>În lotul principal, fără poziția cu cel mai mare profit rămân ${pct(x.withoutBestRoi)}. Cu o întârziere de 15 s în loc de 5 s rezultatul este ${pct(slower.roi)} pe ${slower.entries} intrări. Niciuna dintre cele două verificări nu garantează profitul viitor.</p></div>
    <h3>Lotul principal, pe ligi</h3>${comparison(data.leagues)}
    <p>${extra.games?`Pentru NBA, testul suplimentar a avut ${y.entries} intrări, cu un randament de ${pct(y.roi)}. `:''}${complete?`Privite împreună, cele ${fresh.games} de meciuri noi au dat ${get(fresh).entries} intrări și un randament de ${pct(get(fresh).roi)}. Acest total acordă NBA o pondere mai mare și este doar orientativ.`:''}</p>
    ${complete?`<details><summary>NBA în ambele perioade noi</summary>
      <p>Am grupat numai meciurile NBA din cele două loturi noi, fără cele șapte intrări din primul test. Rândul final le conține pe primele două. Analiza este descriptivă.</p>
      ${comparison([data.leagues[0],extra,nbaTotal])}
      ${sensitivity(nbaTotal)}</details>`:''}
    <details><summary>La ce casă a apărut cea mai bună cotă?</summary>
      <p>Numai semnalele din lotul principal, grupate după casa aleasă înainte de reverificarea cotei. Prima coloană numerică arată meciurile cu semnal la respectiva casă.</p>
      ${comparison(data.venues)}</details>
    </section>
    <section id="costuri"><div class="over">03 &nbsp; / &nbsp; Execuția simulată</div>
    <h2>Ce schimbă prețul și întârzierea?</h2>
    ${x.net!=null?`<h3>${x.wins} câștiguri din ${x.entries} intrări</h3>
    <p>Pentru o plată brută de ${n(info.plan.nominal)} unități la fiecare câștig, am încasat ${n(x.payout,2)} unități. Mizele și costurile au totalizat ${n(x.turnover,2)} unități. La aceleași prețuri și mize, aveam nevoie de ${Math.ceil(x.turnover/info.plan.nominal-1e-10)} câștiguri pentru a acoperi suma investită.</p>`:''}
    <p>În lotul principal, la păstrare până la decontare, rezultatul brut este ${signed(x.gross)} unități. Costul suplimentar este ${n(x.fees,2)} unități. Marja caselor este deja inclusă în cote. Când încercăm acoperirea după 180 s reușim în ${z.hedged} cazuri, iar ${z.exposed} poziții rămân expuse până la rezultat.</p>
    ${sensitivity(main)}
    ${breakdown(main)}
    <p class="note">Varianta cu preț mai slab adaugă 0,01 la inversul cotei pentru fiecare unitate de plată, plus costul de 2%. Acoperirea cumpără rezultatul opus la aceeași plată brută, folosind cea mai bună casă disponibilă în acel moment și o nouă reverificare. Nu presupunem că există o funcție de încasare anticipată.</p>
    ${extra.games?`<details><summary>Costuri și execuție în lotul NBA suplimentar</summary>${sensitivity(extra)}${breakdown(extra)}</details>`:''}
    </section>
    <section id="pret"><div class="over">04 &nbsp; / &nbsp; Verificarea mecanismului</div>
    <h2>Și-a revenit probabilitatea după scădere?</h2>
    <p>Un câștig la decontare nu arată singur dacă prețul a revenit. Pentru fiecare intrare din lotul principal am căutat exact aceleași case ca la semnal, la 1, 3 și 5 minute după cumpărare. La fiecare moment cerem ambele cote active și observate în ultimele 15 secunde.</p>
    ${paths(main)}
    <p class="note">O creștere după semnal contează drept revenire parțială. Revenirea totală cere cel puțin nivelul de cu un minut înainte de semnal. „pp” înseamnă puncte procentuale. Ultima coloană folosește doar observațiile comparabile cu momentul intrării, în numărul indicat între paranteze. Nu completăm prețurile lipsă și nu deducem o posibilitate de vânzare din aceste variații.</p>
    ${extra.games?`<details><summary>Evoluția prețurilor în lotul NBA suplimentar</summary>${paths(extra)}</details>`:''}
    </section>

    <section id="jurnal"><div class="over">05 &nbsp; / &nbsp; Jurnal interactiv</div>
    <h2>Cum s-a încheiat fiecare poziție?</h2>
    <p>Jurnalul urmează <a href="#simulare">selecția din simulator</a>. „Mișcare” este variația în puncte procentuale la semnal. „Total” include toate mizele și costurile strategiei afișate.</p>
    <label for="search">Caută o echipă, o ligă sau o casă</label><input id="search" type="search" autocomplete="off" placeholder="De exemplu, Unibet">
    <p class="note hint" id="entries"></p>
    <div class="scroll wrap" tabindex="0"><table><thead><tr>${['Intrare UTC','Meci','Selecție','Casă','Mișcare','Cotă semnal','Cotă intrare','Total','Poziție','Rezultat din','Net'].map(k=>'<th scope="col">'+k+'</th>').join('')}</tr></thead><tbody id="trades"></tbody></table></div>
    <p class="note hint"><a href="reversie-jurnal.csv" download>Descarcă jurnalul complet</a> cu toate scenariile, inclusiv oportunitățile fără confirmare și meciurile fără semnal.</p>
    </section>
    <section id="date"><div class="over">06 &nbsp; / &nbsp; Date și verificări</div>
    <h2>De la cote la un rezultat verificabil</h2>
    <p>${n(fresh.prices)} observații de cote, dintre care ${n(fresh.live)} live. Din ${fresh.games} meciuri noi, ${fresh.noLive} nu au avut observații live. O partidă fără intrare nu contribuie cu miză sau profit. Un meci nu poate genera două intrări în același scenariu.</p>
    ${table(['Lot','Complete / plan','PMU.fr','Bwin.fr','Unibet.fr','Intrări OddsPapi','Doar scor','Verificate dublu'],[main,extra].filter(g=>g.games).map(g=>[
      names[g.name],g.games+' / '+(g===main?info.expected:info.extraExpected),g.pmu,g.bwin,g.unibet,g.official,g.scoreOnly,g.checked
    ]))}
    <p class="note">Coloanele cu operatori numără partidele cu date de la fiecare casă. Ultimele trei coloane se referă doar la intrările cu 2% cost și 5 secunde întârziere. Verificarea dublă este inclusă în decontările OddsPapi.</p>
    <h3>Câte meciuri puteau produce un semnal?</h3>
    ${table(['Lot','Meciuri','Două case active','Perechi comparabile','Semnale','Intrări'],[...data.leagues,extra].filter(g=>g.games).map(g=>[
        g.name==='reversie-nba'?'NBA suplimentar':g.name,g.games,g.twoActive,g.comparable,get(g).signals,get(g).entries
    ]))}
    <p class="note">„Două case active” cere cel puțin două case cu prețuri active pe parcursul partidei. Pentru „perechi comparabile” trebuie să putem compara aceleași două sau trei case la două momente aflate la 60 s distanță, cu observații suficient de recente pentru ambele rezultate. Fără acestea, strategia nu poate declanșa o intrare.</p>
    <p>Cotele franceze provin din <a href="https://oddspapi.io/en/docs/get-historical-odds">arhiva OddsPapi</a>. Folosim <a href="https://oddspapi.io/en/docs/get-settlements">decontările furnizorului</a> și rezultatele finale publicate de <a href="https://fixturedownload.com/">Fixture Download</a>, pentru <a href="https://fixturedownload.com/terms">uz personal necomercial</a>. Am cerut concordanță exactă între ligă, echipe, ordine și ora programată UTC. O decontare anulată sau incertă nu este înlocuită cu un scor. Partidele includ prelungirile și departajările.</p>
    <details><summary>Regula, ordinea deciziilor și plata</summary>
      <p>La fiecare 5 s între startul și sfârșitul efectiv, transformăm ambele cote în probabilități prin inversare și împărțire la suma inverselor. Folosim perechi proaspete cu suma între 0,98 și 1,30. Măsurăm scăderea medie pe aceleași case cu observații și acum, și în urmă cu 60 s. Un prag de 5 pp în medie nu impune scăderi identice la fiecare casă.</p>
      <p>Alegem prima ocazie, apoi cea mai bună cotă eligibilă la semnal. Executăm la prima actualizare validă la aceeași casă în fereastra 5–15 s, respectiv 15–25 s în scenariul întârziat. O retragere anulează operațiunea. Nu căutăm altă intrare după un eșec. La un preț zecimal de 2,00, miza este 10 / 2 = 5 unități. Cu cost 2% se plătesc 5,10 unități și se încasează fie 10, fie zero.</p>
      <p>ROI este profitul net împărțit la totalul mizelor și costurilor. Declinul maxim măsoară scăderea de la un vârf al profitului cumulat la un minim ulterior, în ordinea decontărilor. Nu modelăm blocarea capitalului, taxe personale, limite individuale de cont sau schimb valutar.</p>
    </details>
    <details><summary>Incertitudine statistică și limitele execuției</summary>
      <p>Am refăcut calculul de ${n(info.plan.bootstrap)} de ori, reeșantionând întâi meciuri, apoi zile UTC întregi pentru a păstra dependențele din aceeași zi. Intervalele sunt percentilele de 2,5% și 97,5%. Le omitem dacă există mai puțin de 10 intrări, variație insuficientă, rezultate necunoscute ori prea multe replici fără intrări. Intervalul pe zile cere cel puțin 5 zile cu intrări.</p>
      <p>Comparațiile pe ligi, case, costuri, acoperire și lotul NBA sunt descriptive. Evaluarea principală rămâne cea pe trei ligi cu păstrare până la final și cost de 2%. Acesta este un scenariu de analiză, nu un comision oficial. ${x.limitsUnknown} din ${x.entries} intrări principale nu au limite de miză documentate pentru toate operațiunile observate. Nu s-au plasat pariuri și nu putem confirma acceptarea unei mize.</p>
    </details>
    <details><summary>Control independent și reproducere</summary>
      <p>Un al doilea calcul a verificat ${info.audit.completed} partide noi. Diferențe de decizie sau rezultat în scenariul principal între implementări · ${info.audit.differences.length}. Întârzierea, retragerea cotei, casa și profitul din păstrarea poziției au fost verificate pe baza acelorași arhive.</p>
      ${info.parity?`<p>Am comparat <a href="reversie-comparatie.json">cele două metode de descărcare</a> pe ${info.parity.total} meciuri din studiul inițial. Am găsit ${info.parity.prices} serii identice până la ultima cotație și ${info.parity.decisions} seturi identice de decizii. Aceste meciuri rămân separate de noile loturi.</p>`:''}
      <p>Versiunea regulii este ${esc(info.plan.version)}. Amprenta datelor este ${esc(info.hash.slice(0,16))}. Poți reface analiza offline prin Reversie.cmd. <a href="reversie.json">Parametri și audit complet</a>.</p>
    </details>
    <div class="links hint"><a href="reversie-scenarii.csv" download>Rezultate pe scenariu</a><a href="reversie-meciuri.csv" download>Meciuri și surse</a><a href="reversie-preturi.csv" download>Evoluția prețurilor</a><a href="../reversie.json">Protocol principal</a><a href="../reversie-nba.json">Protocol NBA</a></div>
    </section></main>
    <footer><div><div class="links"><a href="experimente.html">Studiul inițial</a><a href="../README.md">Ghid de rulare</a><a href="#simulare">Înapoi la simulator</a></div><p>Analiză locală pentru Franța · fără pariuri sau ordine reale</p></div></footer>
    <script type="application/json" id="data">${JSON.stringify({groups:data.groups,rows:data.rows.filter(t=>t.buy!=null)}).replaceAll('<','\\u003c')}</script>
    <script>${script}</script></body></html>`
}