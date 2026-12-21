import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import type {Experiment} from './experiments.ts'

const n=(x:number|null|undefined,d=0)=>x==null||!Number.isFinite(x)?'—':x.toLocaleString('ro-RO',{minimumFractionDigits:d,maximumFractionDigits:d}).replace('-','−')
const pct=(x:number|null|undefined)=>x==null?'—':n(x*100,2)+'%'
const signed=(x:number|null|undefined,d=2)=>x==null?'—':(x>0?'+':'')+n(x,d)
const esc=(x:unknown)=>String(x??'—').replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const interval=(a:number|null,b:number|null)=>a==null||b==null?'—':pct(a)+' … '+pct(b)
const label={M:'Continuarea mișcării',R:'Inversarea mișcării',L:'Preț rămas în urmă',D:'Revenire după scădere'}
function table(headers:string[],rows:unknown[][]){
  const cells=(items:unknown[],h=false)=>'<tr>'+items.map((s,i)=>h?'<th scope="col">'+esc(s)+'</th>':i===0?'<th scope="row">'+esc(s)+'</th>':'<td>'+esc(s)+'</td>').join('')+'</tr>'
  return '<div class="scroll" tabindex="0"><table><thead>'+cells(headers,true)+'</thead><tbody>'+rows.map(r=>cells(r)).join('')+'</tbody></table></div>'
}
function local(root:string,file:string){
  const path=join(root,file)
  if(existsSync(path))return JSON.parse(readFileSync(path,'utf8'))
}
const detail=(t:string,body:string)=>'<details><summary>'+esc(t)+'</summary>'+body+'</details>'
const ruleLabels={ecart:'Abatere față de trei case',impuls:'Continuarea mișcării',recul:'Inversarea mișcării'}
function football(utc:any,history:any){
  let part=''
  if(utc){
    type Rule=keyof typeof ruleLabels
    const subset=(lot:string,fee:number,mode='acoperire',delay=1)=>utc.summary.filter((x:any)=>x.lot===lot&&x.mode===mode&&x.delay===delay&&x.fee===fee)
    const control=subset('control',.02)
    const compare=(lot:string)=>table(['Regulă','0%','2%','4%','2% și 5 min','Păstrare la 2%'],subset(lot,.02).map((x:any,i:number)=>[ruleLabels[x.rule as Rule],
      pct(subset(lot,0)[i].roi),pct(x.roi),pct(subset(lot,.04)[i].roi),pct(subset(lot,.02,'acoperire',5)[i].roi),pct(subset(lot,.02,'păstrare')[i].roi)]))
    const mainly=control.map((x:any)=>x.roi).filter((x:any)=>x!=null)
    part+=`<section id="fotbal"><div class="eyebrow">01 &nbsp; / &nbsp; Fotbal · înainte de meci</div><h2>Ce rămâne după ce așteptăm o cotă nouă?</h2>
      <p>Am analizat ${n(utc.meta.updates)} actualizări 1X2 de la Bet365, Pinnacle, SBOBET și Singbet. Din ${n(utc.meta.games)} meciuri separate în timp, lotul final cuprinde ${n(control[0].games)} începând cu 30 martie 2024. Acestea sunt repere internaționale.</p>
      <p class="note">Randamentul după costuri pe lotul final · 2% din fiecare miză, inclusiv la acoperire · intervale de 95% pe meci</p>
      ${plot(control.map((x:any)=>({name:ruleLabels[x.rule as Rule],roi:x.roi,low:x.low,high:x.high})))}
      ${table(['Regulă','Semnale','Intrări','Acoperite','Expuse','Net în unități','Randament','Interval 95%'],control.map((x:any)=>[
        ruleLabels[x.rule as Rule],n(x.signals),n(x.entries),n(x.covered),n(x.exposed),signed(x.net),pct(x.roi),interval(x.low,x.high)]))}
      <p>${mainly.length&&Math.max(...mainly)<0?'Toate trei pierd în simulare. ':''}${subset('control',0).every((x:any)=>x.roi<0)?'Pierderile persistă și dacă eliminăm costul suplimentar. Prețurile includ deja marja caselor.':''}</p>
      ${detail('Cum schimbă rezultatul costurile și întârzierea',`<h3>Verificare cronologică</h3>${compare('control')}<h3>Explorare</h3>${compare('explorare')}<p class="note">Aceeași intrare este evaluată și fără acoperire. Întârzierea de 5 minute poate schimba cota și numărul intrărilor.</p>`)}
      ${detail('Cum am ales și decontat pozițiile',`<p>Folosim primul semnal din intervalul de la șase la două ore înainte de start. Luăm ultima modificare din 30 de minute, cu prioritate pentru ultima stare dintr-un minut. O cotație invalidă întrerupe confirmarea. La egalitate folosim ordinea 1, X, 2 și apoi ordinea caselor din protocol.</p>
      <p>Abaterea cere ca media probabilităților celorlalte trei case, normalizate separat pentru marjă, să depășească inversul cotei cu un punct procentual. Pentru continuare și inversare cerem o creștere sau o scădere de minimum 1,5 puncte la cel puțin două case în 45 de minute. Alegem mișcarea medie cea mai mare în sensul semnalului.</p>
      <p>Intrăm la prima schimbare publicată la casa aleasă la 1–11 minute de la semnal. După 60 de minute alegem casa la care acoperirea celor două rezultate rămase costă cel mai puțin și așteptăm din nou 1–11 minute pentru prima cotație nouă. Ambele cote de acoperire vin din aceeași actualizare. Fără ele, folosim scorul final. Prețurile sunt observații, fără dovadă că mizele ar fi fost acceptate.</p>
      <p>Plata brută țintită este de 10 unități pe oricare rezultat. Randamentul este profitul net împărțit la mize inclusiv costuri. Am lăsat o pauză de 12 ore înaintea datei de separare a loturilor, eliminând 20 de meciuri. ${n(utc.meta.games-utc.meta.seen)} evenimente nu au avut actualizări asociate. Intervalele folosesc 2.000 de reeșantionări pe intrări, câte una pe meci. Sunt descriptive și nu ajustează selecția dintre strategii.</p>`)}
      <p class="note sources"><a href="${esc(utc.meta.source)}">Arhiva archangel0x01 · MIT</a> · <a href="fotbal-utc.csv" download>Rezultate CSV</a> · <a href="jurnal-fotbal-utc.csv" download>Jurnal 1X2</a> · <a href="fotbal-utc.json">Protocol și rezultate</a></p></section>`
  }
  if(history){
    const labels:Record<string,string>={local:'Football-Data',europe:'Campionate europene',movements:'Pinnacle vs. trei case',hourly:'Case anonime'}
    const rows=history.sources.flatMap((s:any)=>s.variants.map((v:any)=>{
      const group=v.periods.find((p:any)=>p.part==='holdout')
      const find=(fee:number,strategy='hedge')=>group.results.find((x:any)=>x.fee===fee&&x.strategy===strategy)
      return [labels[s.id]+(s.id==='hourly'?' · '+v.id:''),n(s.total),n(group.matches),n(group.entries),pct(find(0).roi),pct(find(.02).roi),pct(find(.04).roi),pct(find(.02,'hold').roi)]
    }))
    part+=`<section id="durata"><div class="eyebrow">02 &nbsp; / &nbsp; Fotbal · orizont mai lung</div><h2>De la prima ofertă la ultima</h2>
      <p>Selectăm o singură cotă care pare favorabilă față de consensul celorlalte case. La ultima observație încercăm acoperirea celorlalte două rezultate. Coloanele arată randamentul pe ultimele aproximativ 30% din fiecare arhivă.</p>
      ${table(['Sursă','Meciuri','Lot final','Intrări','Cost 0%','Cost 2%','Cost 4%','Păstrare la 2%'],rows)}
      <p class="note">Aici profitul după costuri este raportat la mizele fără costuri. Aceeași arhivă de ${n(history.sources.find((s:any)=>s.id==='movements')?.total)} partide a alimentat și testul de mai sus. Ultimele două rânduri schimbă ora de intrare pe aceleași meciuri. Nu însumăm sursele. Unele ore sunt aproximative și disponibilitatea simultană a cotelor rămâne incertă.</p>
      <p class="note sources"><a href="istoric-lung.md">Metodă și licențe</a> · <a href="istoric-lung.csv" download>Rezultate CSV</a> · <a href="istoric-lung.json">Intervale și loturi</a></p></section>`
  }
  return part
}
type Point={name:string,roi:number|null,low:number|null,high:number|null}
function plot(rows:Point[]){
  const points=rows.flatMap(r=>[r.roi,r.low,r.high].map(x=>Math.abs(x??0)))
  const scale=Math.max(.02,Math.ceil(Math.max(...points)*100)/100)
  const pos=(x:number)=>50+48*x/scale
  const chart=rows.map(({name,roi,low,high})=>`<div class="row"><span>${esc(name)}</span><div class="axis">
    ${low==null||high==null?'':`<i style="left:${pos(low)}%;width:${pos(high)-pos(low)}%"></i>`}
    ${roi==null?'':`<b style="left:${pos(roi)}%;background:${roi>0?'#006a60':'#a7422a'}"></b>`}</div>
    <strong>${pct(roi)}</strong></div>`).join('')
  return `<div class="chart">${chart}<div class="row ticks"><span></span><div><span>${pct(-scale)}</span><span>0%</span><span>${pct(scale)}</span></div></div></div>`
}

function exchange(tennis:any,orders:any){
  let part=''
  if(tennis){
    const groups=[tennis,...tennis.additional]
    const rows=groups.flatMap(l=>l.summary.filter((x:any)=>x.split==='holdout'&&x.fee==='sport').map((x:any)=>({...x,lot:l.lot})))
    const who=(x:any)=>x.lot+(x.strategy==='plus3'?' · +3 pp':' · −3 pp')
    const narrow=tennis.diagnostic?.summary.filter((x:any)=>x.split==='holdout')
    const line=(x:any)=>[who(x),n(x.matches),n(x.entries),n(x.complete),n(x.missingExits),pct(x.roi),signed(x.worstNet)+' … '+signed(x.bestNet)]
    const headers=['Lot și semnal','Meciuri finale','Intrări','Închise','Fără ieșire','ROI închise','Net total posibil ($)']
    part+=`<section id="tenis"><div class="eyebrow">03 &nbsp; / &nbsp; Polymarket · tenis</div>
      <h2>Cât costă o revânzare?</h2>
      <p>Am selectat meciuri cu prețuri în ambele sensuri, dintre care ${groups.map(l=>n(l.matches)+' '+esc(l.lot)).join(', ')}. Folosim cele 24 de ore anterioare zilei meciului din identificator. Nu cunoaștem ora exactă a startului și nici volumul oferit la prețul afișat.</p>
      <p>La prima creștere sau scădere de 3 puncte procentuale în circa două minute, simulăm cumpărarea unui contract după încă două minute la prețul cerut și revânzarea după șase minute la prețul oferit. Folosim formula de referință pentru sport. Pentru ieșirile lipsă calculăm rezultatele extreme cu încasări de 0 sau 1 USD.</p>
      ${table(headers,rows.map(line))}
      <p class="note">ROI se referă doar la pozițiile cu ieșire observată. Ultima coloană include și pozițiile fără ieșire. Loturile finale conțin ultimele aproximativ 30% dintre meciuri, separate pe zile.</p>
      ${narrow?detail('Ce se schimbă dacă diferența dintre cumpărare și vânzare e mică?',`<p>Am testat ulterior un filtru de cel mult 0,02 USD între prețuri, la semnal și la intrare. Nu am filtrat ieșirile. Se schimbă și selecția meciurilor, deci efectul diferenței de preț nu poate fi separat complet.</p>${table(headers,narrow.map(line))}`):''}
      ${detail('Prețuri, mișcare și randament la trei costuri',table(['Lot','Diferență la intrare','La ieșire','Mișcare medie*','0%','2%','4%'],rows.map((x:any)=>{
        const find=(fee:number)=>groups.find(g=>g.lot===x.lot).summary.find((v:any)=>v.strategy===x.strategy&&v.split==='holdout'&&v.fee===fee)
        return [who(x),pct(x.entrySpread),pct(x.exitSpread),pct(x.midpointChange),...[0,.02,.04].map(f=>pct(find(f).roi))]
      }))+'<p class="note">* Variația medie a mijlocului dintre cele două prețuri, în puncte procentuale. Prețurile de intrare și ieșire includ diferența dintre cumpărare și vânzare.</p>')}
      <p class="note sources">Date prelucrate din <a href="${esc(tennis.source)}">Polymarket Order Book Dataset · Dinesh Gopalakrishnan</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> · <a href="../date/depth-more/tenis.json">Rezultate complete</a> · <a href="../date/depth-more/tenis-jurnal.jsonl.gz" download>Jurnal comprimat</a></p></section>`
  }
  if(orders){
    const base=orders.rezumate.filter((x:any)=>x.scenariu==='baza')
    const pm=orders.rezumate.filter((x:any)=>x.lot==='PMXT'&&x.strategie==='B')
    const values=(x:any)=>[x.lot+' · '+x.strategie,n(x.intrari),n(x.inchise),n(x.deschise),signed(x.net_inchise_usd,3),x.net_usd==null?
      (x.intrari?signed(x.net_min_usd)+' … '+signed(x.net_max_usd):'—'):signed(x.net_usd,3),x.roi_pct==null?'—':pct(x.roi_pct/100)]
    const cols=['Lot și regulă','Intrări','Închise','Fără ieșire','Net închise ($)','Net total posibil ($)','ROI toate']
    const repeat=orders.rezumate.filter((x:any)=>x.scenariu==='comparatie_60')
    const cs=repeat.find((x:any)=>x.lot==='CS'&&x.strategie==='B')
    const ufc=repeat.find((x:any)=>x.lot==='UFC'&&x.strategie==='B')
    const pmBase=pm.find((x:any)=>x.scenariu==='baza')
    part+=`<section id="ordine"><div class="eyebrow">04 &nbsp; / &nbsp; Polymarket · cantități publicate</div><h2>Rezistă profitul unei întârzieri?</h2>
      <p>În acest test folosim 10 contracte, cu volum suficient la primul nivel pentru cumpărare și revânzare. Comparăm 23 de meciuri MLB, 6 NBA, 62 de partide Counter-Strike, 7 confruntări UFC și ${n(pmBase?.meciuri??0)} evenimente cu observații la un minut din PMXT, separat. Intrarea simulată este la circa 5 s în loturile Marketlens și 60 s în PMXT. Ieșirea e la circa trei minute după intrare. Costul este de 2% din valoare la cumpărare și la revânzare.</p>
      ${pmBase?`<div class="callout"><b>PMXT · continuarea mișcării cu volum favorabil</b><p>${n(pmBase.intrari)} intrări, ${n(pmBase.castiguri)} câștigătoare. Net de ${signed(pmBase.net_usd,3)} USD la 60 s și ${signed(pm.find((x:any)=>x.scenariu==='intarziere')?.net_usd,3)} USD la 120 s. Intervalul de 95% al randamentului de bază este ${interval(pmBase.bootstrap_min_pct/100,pmBase.bootstrap_max_pct/100)}. Eșantionul este prea mic pentru o concluzie.</p></div>`:''}
      ${cs&&ufc?`<h3>Verificarea pe două sporturi suplimentare</h3>
      <p>La 60 s, regula B a închis ${cs.inchise} din ${cs.intrari} intrări în Counter-Strike, cu un subtotal de ${signed(cs.net_inchise_usd,2)} USD. Cu ieșirile lipsă, totalul poate fi între ${signed(cs.net_min_usd)} și ${signed(cs.net_max_usd)} USD. În UFC am putut deschide ${ufc.intrari} din ${ufc.semnale} semnale. Acesta e un test de transfer între sporturi. Nouă piețe Counter-Strike fără prețuri verificabile în ambele sensuri au fost excluse.</p>
      ${detail('Toate regulile la 60 s în Counter-Strike și UFC',table(cols,repeat.map(values)))}`:''}
      ${table(cols,base.map(values))}
      <p class="note">A urmărește o revenire după scădere. B urmărește continuarea creșterii când volumul oferit la cumpărare îl depășește pe cel la vânzare. C urmărește dezechilibrul de volum, iar D caută o revenire după o scădere mai lungă. Datele acoperă ferestre diferite din meci. Numai pentru valorile cu ieșiri complete calculăm un randament total.</p>
      ${detail('Rezultate cu tariful de referință pentru sport',table(cols,orders.rezumate.filter((x:any)=>x.scenariu==='sport').map(values)))}
      <p class="note sources"><a href="carnet.md">Metodă și surse</a> · <a href="carnet.csv" download>Jurnal pe meci</a> · <a href="carnet.json">Toate scenariile</a></p></section>`
  }
  return part
}
function france(r:Experiment){
  const {info,c,fr,replica}=r
  const rows=(lot:string,phase='live',scenario='baza')=>fr.filter(x=>x.lot===lot&&x.phase===phase&&x.scenario===scenario)
  const control=rows('control')
  const drop=control.find(x=>x.rule==='R')
  const slow=rows('control','live','intarziere').find(x=>x.rule==='R')
  const board=(lot:string,phase='live')=>table(['Regulă','Semnale','Intrări','Acoperite','Expuse','Net în unități','Randament','Fără acoperire*'],rows(lot,phase).map(x=>
    [label[x.rule],x.signals,x.entries,x.closed,x.open,signed(x.net),pct(x.roi),pct(x.holdROI)]))
  const earlier=replica.filter(x=>x.lot==='împreună'&&x.scenario==='bază')
  const pair=(x:typeof earlier[number])=>[x.target==='FR'?'Cea mai bună cotă FR':x.target,x.phase==='pre'?'înainte de start':'live',x.overlap,x.signals,x.entries,x.covered,x.held,signed(x.net),pct(x.roi)]
  return `<section id="fr"><div class="eyebrow">05 &nbsp; / &nbsp; Franța · Bwin, PMU și Unibet prin OddsPapi</div>
    <h2>Mișcările cotelor live la casele franceze</h2>
    <p>${n(info.games)} meciuri (${Object.entries(info.leagues).map(([k,v])=>n(v)+' '+esc(k)).join(', ')}), cu ${n(info.fr)} înregistrări franceze. Avem prețuri de la Unibet.fr pentru ${n(info.unibet)} meciuri, de la Bwin.fr pentru ${n(info.bwin)} și de la PMU.fr pentru ${n(info.pmu)}. Folosim piața cu două rezultate, inclusiv prelungiri. ${n(info.explore)} meciuri sunt în lotul de explorare și ${n(info.control)} în cel de verificare din 15–17 decembrie 2026 UTC.</p>
    ${info.planned>info.games?'<p class="callout">Descărcare incompletă. Rezultate intermediare.</p>':''}
    <h3>Verificare · 2% din fiecare miză</h3>
    ${control.length?`<p>${control.filter(x=>(x.roi??0)>0).length} din cele patru reguli au un randament pozitiv în lotul final. Fiecare are între ${Math.min(...control.map(x=>x.entries))} și ${Math.max(...control.map(x=>x.entries))} intrări. ${control.every(x=>x.entries<20)?'Sunt prea puține pentru a estima aici un interval de încredere stabil.':''}</p>`:''}
    ${board('control')}
    <p class="note">* Aceleași intrări păstrate până la decontare. O linie fără randament indică lipsa intrărilor sau o decontare incertă. Nu aduna rezultatele regulilor, fiindcă ele pot folosi aceleași meciuri.</p>
    ${drop&&slow&&drop.holdROI!=null?`<div class="callout"><b>Verificare suplimentară · păstrarea după o scădere</b>
      <p>După o scădere medie de minimum 5 puncte procentuale în 60 s la cel puțin două case, păstrarea poziției până la final a dat ${pct(drop.holdROI)} pe ${drop.entries} intrări. Fără intrarea cu cel mai mare profit rămân ${pct(drop.holdWithoutBest)}. Cu o întârziere de 15 s, simularea dă ${pct(slow.holdROI)} pe ${slow.entries} intrări. Este o expunere la rezultat, fără revânzare. Am verificat influența celui mai bun meci după ce am văzut rezultatele.</p></div>`:''}
    ${detail('Păstrarea până la decontare · sensibilitatea pe lotul final',table(['Regulă','Intrări','2%','Fără cea mai bună intrare','Cost 4%','15 secunde'],control.map((x,i)=>[label[x.rule],x.entries,pct(x.holdROI),pct(x.holdWithoutBest),pct(rows('control','live','cost_4')[i].holdROI),pct(rows('control','live','intarziere')[i].holdROI)])))}
    ${detail('Compară costurile, execuția și acoperirea',table(['Regulă','0%','2%','4%','Preț +0,01','15 secunde','Net acoperite','Net expuse'],control.map((x,i)=>{
      const calc=(s:string)=>pct(rows('control','live',s)[i].roi)
      return [label[x.rule],calc('fara_cost'),pct(x.roi),calc('cost_4'),calc('alunecare'),calc('intarziere'),x.closed?signed(x.closedNet):'—',x.open?signed(x.openNet):'—']
    }))+'<p class="note">Ultimele două coloane descompun profitul net al scenariului de bază. Subtotalurile separate pot fi înșelătoare dacă șansele de acoperire depind de preț.</p>')}
    ${detail('Explorare live și verificare înainte de meci','<h3>Explorare live</h3>'+board('explorare')+'<h3>Ultima oră înainte de start · explorare</h3>'+board('explorare','pre')+'<h3>Înainte de start · verificare</h3>'+board('control','pre'))}
    ${detail('Definiția celor patru reguli și verificarea statistică',`<ul>${Object.entries(c.rules).map(([k,v])=>'<li><b>'+esc(label[k as keyof typeof label])+'</b> · '+esc(v)+'</li>').join('')}</ul>
    <p>„pp” înseamnă puncte procentuale. La fiecare 5 s folosim ambele selecții ale unei case, recente de cel mult 15 s live sau 120 s înainte de start. Normalizăm inversele celor două cote astfel încât suma să fie 1. Alegem prima ocazie pentru fiecare regulă și fază, la cea mai bună cotă eligibilă.</p>
    <p>La 5–15 s după semnal folosim prima cotație nouă la casa aleasă. O suspendare anulează operațiunea. După 180 s alegem cea mai mare cotă opusă afișată, apoi așteptăm încă 5–15 s la casa respectivă, chiar dacă prețul se schimbă. Înainte de start intervalul este de 5–65 s. Fiecare miză e 10 împărțit la cotă. Calculăm rezultatul net după costuri folosind decontarea confirmată, inclusiv când lipsește acoperirea.</p>
    <p>Intervale descriptive de 95% din 5.000 de reeșantionări pe meci la cel puțin 20 de intrări, cu ajustare Bonferroni pentru cele patru teste bilaterale live. În lipsa datelor suficiente lăsăm câmpurile goale. Mizele pot să nu fi fost disponibile. Nu avem dovada acceptării lor.</p>
    ${table(['Regulă','Intrări fără limite cunoscute','Interval ROI 95%','p ajustat','Declin maxim (unități)'],control.map(x=>[label[x.rule],x.noSize,interval(x.low,x.high),n(x.adjusted,3),n(x.drawdown,2)]))}`)}
    <p class="note sources"><a href="lot-extins.csv" download>Inventar pe meci</a> · <a href="reguli-fr.csv" download>Toate scenariile</a> · <a href="jurnal-fr.csv" download>Jurnal integral</a> · <a href="experimente.json">Protocol și rezultate</a></p>
    </section>
    <section id="burse"><div class="eyebrow">06 &nbsp; / &nbsp; Replicarea strategiei inițiale</div>
    <h2>Semnal comun de la Polymarket și Kalshi</h2>
    <p>Am căutat date la ambele burse pentru ${n(info.sample)} meciuri alese înaintea citirii prețurilor, câte unul din șase. ${n(info.both)} au înregistrări de la ambele. Coloana „Simultan” numără meciurile cu observații comparabile de la ambele burse și cel puțin o casă franceză.</p>
    ${table(['Țintă simulată','Fază','Simultan','Semnale','Intrări','Acoperite','Expuse','Net','Randament'],earlier.map(pair))}
    ${earlier.filter(x=>x.target==='FR'&&x.phase==='live').map(x=>`<p>La casele franceze, din ${x.signals} semnale live, ${x.notConfirmed} au rămas fără confirmarea intrării, iar la ${x.disappeared} avantajul a dispărut. ${x.entries===0?'Nu există intrări pentru care să putem estima un profit.':'Celelalte au fost simulate la prima cotație admisă.'}</p>`).join('')}
    <p class="note">Testul original folosește un semnal în 60 s și cumpără rezultatul opus pentru acoperire după 60 s. La țintele franceze folosește doar marja deja din cote, iar pentru țintele externe folosește 2% pe fiecare poziție. Pentru o țintă externă reperele sunt cealaltă bursă și media franceză. Aceste înregistrări nu conțin prețuri reale de revânzare. Unibet și cea mai bună cotă FR se pot suprapune.</p>
    <p class="note sources"><a href="replicare.csv" download>Loturi separate și stres</a> · <a href="jurnal-replicare.csv" download>Jurnal</a> · <a href="https://oddspapi.io/en/docs/get-historical-odds">Istoricul OddsPapi</a></p></section>`
}

export function page(root:string,r:Experiment):string{
  const {info}=r
  const css=readFileSync(new URL('./report.css',import.meta.url),'utf8')
  const history=local(root,'rapoarte/istoric-lung.json'),utc=local(root,'rapoarte/fotbal-utc.json')
  const tennis=local(root,'date/depth-more/tenis.json'),orders=local(root,'rapoarte/carnet.json')
  const headline=[
    ['meciuri de fotbal cu oră de start¹',utc?.meta.games],['meciuri de tenis analizate',tennis?[tennis,...tennis.additional].reduce((a,b)=>a+b.matches,0):null],
    ['meciuri din lotul francez',info.games],['actualizări din lotul francez',info.observations]
  ]
  const has=(f:string)=>existsSync(join(root,'rapoarte',f))
  return `<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
    <title>Trading sportiv după costuri · Studii istorice</title><style>${css}
    h1{max-width:980px}.sources{margin-top:20px;line-height:2}.numbers b{font-size:clamp(23px,3vw,32px)}.numbers span{display:block}
    .chart{margin:18px 0;padding:16px 18px 3px;border:1px solid #d6dfda;background:#fff;border-radius:10px}
    .row{display:grid;grid-template-columns:215px 1fr 85px;align-items:center;font-size:15px;min-height:40px}
    .axis{position:relative;height:100%;background:linear-gradient(90deg,transparent 0 49.85%,#92a7a5 49.85% 50.15%,transparent 50.15% 100%)}
    .axis:before{content:'';position:absolute;top:50%;height:1px;left:2%;right:2%;background:#dfebe4}
    .axis i,.axis b{position:absolute;top:50%;border-radius:8px;display:block}
    .axis i{background:#78918e;height:5px;transform:translateY(-50%)}
    .axis b{height:14px;width:14px;transform:translate(-50%,-50%);border:2px solid white;box-shadow:0 0 0 1px #172e3630}
    .row strong{text-align:right}.ticks>div{display:flex;justify-content:space-between;font-size:13px;color:var(--muted)}
    .ticks span{flex:1}.ticks span:nth-child(2){text-align:center}.ticks span:last-child{text-align:right}
    th,td{white-space:nowrap}tbody th{font-weight:500}.scroll:focus-visible,summary:focus-visible{outline:2px solid var(--teal);outline-offset:3px}
    details{padding:10px 0;border-top:1px solid var(--line);margin:0}details[open] summary{margin-bottom:13px}
    .muted{color:#c1d5da;font-size:13px;margin:12px 0 0}.bottom{margin-top:24px}.callout{margin:14px 0 18px}
    @media(max-width:740px){.row{grid-template-columns:105px 1fr 70px;font-size:13px;min-height:50px}.chart{padding:8px}.ticks>div{font-size:10px}.ticks{min-height:28px}.row span{line-height:1.2}.numbers{gap:12px}.scroll{border-right:1px solid var(--line)}.numbers span{font-size:13px}header p{font-size:16px}}
    @media print{table{font-size:8pt}td,th{padding:4px}.chart{break-inside:avoid;print-color-adjust:exact}}
    </style></head>
    <body><header><div><div class="top"><span class="kicker">Franța &nbsp; / &nbsp; Studiu de cote</span><span class="stamp">Simulare istorică · fără bani reali</span></div>
    <h1>Rămâne profit după costuri?</h1>
    <p>${utc&&orders&&history?'Nu am găsit un avantaj confirmat pe date independente. În fotbal, pierderile persistă și fără costul suplimentar. La revânzare, întârzierea poate transforma câștigul în pierdere.':'Verificăm ce rămâne din diferențele de cote după întârziere, marjă și costurile simulate. Rezultatele se referă doar la loturile disponibile local.'}</p>
    <div class="numbers">${headline.filter(x=>x[1]!=null).map(([k,v])=>'<div><b>'+n(Number(v))+'</b><span>'+k+'</span></div>').join('')}</div>
    <p class="muted">${utc?'¹ Testul cu actualizări datate. ':''}${history?'Alte arhive au până la '+n(Math.max(...history.sources.map((s:any)=>s.total)))+' de meciuri. ':''}Sursele se pot suprapune.</p>
    </div></header>
    <main><nav>${utc?'<a href="#fotbal">Fotbal 1X2</a>':''}${history?'<a href="#durata">Arhive lungi</a>':''}${tennis?'<a href="#tenis">Tenis</a>':''}${orders?'<a href="#ordine">Revânzare</a>':''}<a href="#fr">Case franceze</a><a href="#burse">Semnal comun</a><a href="#metoda">Costuri și limite</a></nav>
    ${football(utc,history)}${exchange(tennis,orders)}${france(r)}
    <section id="metoda"><div class="eyebrow">Interpretare</div><h2>Ce includ costurile</h2>
    <p>Cotele zecimale includ marja casei. La revânzare suportăm diferența dintre prețul cerut și cel oferit. Pentru a testa robustețea aplicăm separat costuri suplimentare de 0%, 2% sau 4% din valoarea fiecărei operațiuni. Aceste procente sunt ipoteze.</p>
    <p>Pentru contractele sportive am calculat și un scenariu cu <a href="https://docs.polymarket.com/trading/fees">formula publicată de Polymarket</a>, 0,05 × p × (1 − p) pe contract la fiecare execuție, unde p este prețul. Nu avem grila istorică pentru fiecare piață. Nu am inclus impozite personale, schimb valutar, costul capitalului sau limite de cont.</p>
    <p>Nu am combinat profitul între strategii. O cotă apărută în istoric nu garantează execuția. Lipsa unui rezultat într-un tabel înseamnă că nu avem informație suficientă. Verificarea istorică rămâne exploratorie, chiar și când lotul final a fost separat cronologic.</p>
    <p class="callout"><b>Franța</b> · <a href="https://anj.fr/plateformes-de-marches-de-prediction-des-sites-illegaux-en-france-qui-peuvent-presenter-des-risques">Autoritatea Națională pentru Jocuri din Franța</a> indică faptul că Polymarket și Kalshi nu sunt autorizate. Le folosim exclusiv pentru analiză istorică. Simulările nu plasează ordine.</p>
    <div class="links bottom"><a href="../README.md">Ghid de rulare</a>${has('strategie.html')?'<a href="strategie.html">Strategia inițială</a>':''}${has('index.html')?'<a href="index.html">Raportul general</a>':''}<a href="experimente.json">Parametri și rezultate FR</a></div>
    </section></main><footer><div>Studiu local · versiunea rezultatelor franceze ${esc(info.version)}</div></footer></body></html>`
}