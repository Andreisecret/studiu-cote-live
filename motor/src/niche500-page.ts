import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {atomic} from './study.ts'
import {runStudy500,type Output500,type Summary500,type Scenario} from './niche500-study.ts'

type Stat=Summary500['primary'][number]
const h=(s:unknown)=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const num=(n:number|null,d=2)=>n==null?'—':n.toLocaleString('ro-RO',{minimumFractionDigits:d,maximumFractionDigits:d})
const money=(n:number|null)=>n==null?'—':(n>0?'+':'')+num(n)
const pct=(n:number|null)=>n==null?'—':money(100*n)+'%'
const val=(n:number|null,percent=false)=>'<strong class="'+(n==null?'':n<0?'negative':'positive')+'">'+(percent?pct(n):money(n))+'</strong>'
const dt=(s:string)=>new Date(s).toLocaleDateString('ro-RO',{timeZone:'UTC'})
const tr=(a:(number|string)[])=>'<tr>'+a.map(x=>'<td>'+x+'</td>').join('')+'</tr>'
const tbl=(heads:string[],r:string)=>'<div class="scroll"><table><thead><tr>'+heads.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+r+'</tbody></table></div>'
const interval=(r:Stat)=>r.interval?r.interval.map(x=>num(x*100,1)+'%').join(' … '):'—'
const metrics=(n:string|number,s:string)=>'<div><b>'+n+'</b><span>'+s+'</span></div>'
const adjustments:Record<Scenario,[string,string]>={
  base:['10 contracte','Verificăm suma publicată la detecție și la momentul cumpărării. Bugetăm 1 cent în plus per contract pentru execuție.'],
  size50:['50 de contracte','Păstrăm semnalele inițiale și verificăm dacă limita la ambele citiri acoperă 50 de contracte. Recalculăm comisionul.'],
  size100:['100 de contracte','Simulăm o poziție de zece ori mai mare. Excludem intrările care depășesc suma disponibilă la una dintre cele două citiri.'],
  quarter:['25% din limită','Simulăm concurența pentru lichiditate. Putem folosi cel mult un sfert din suma afișată la fiecare citire, pentru 10 contracte.'],
  stable:['Preț stabil 2 s','În ultimele două secunde până la intrare, fiecare actualizare a selecției trebuie să permită cumpărarea a 10 contracte la prețul estimat plus cel mult un cent. O suspendare invalidează intrarea.'],
  fresh:['Unibet actualizat','În plus față de actualizarea bursei, toate cele trei cote Unibet trebuie să fi fost republicate după semnal.'],
  slip3:['Cost de execuție 3 cenți','Adăugăm câte 3 cenți per contract în loc de unul, fără modificarea semnalelor. Cerem acoperirea sumei mărite la ambele citiri.'],
  strict:['Condiții combinate','Suprapunem linia Unibet nouă, prețul stabil în marja de un cent timp de 2 s, 25% din suma publicată și 3 cenți de cost de execuție.'],
  first:['O intrare pe meci','Păstrăm prima intrare eligibilă în fiecare meci. La egalitate de timp alegem cea mai mare abatere inițială, apoi ordinea alfabetică a burselor.']
}
const heads=['Întârziere','Meciuri','Intrări','Pe plus','Cost total','Rezultat net','Randament','Fără cele mai bune 2¹']
const line=(r:Stat)=>tr([r.seconds+' s',r.games,r.entries,r.wins,num(r.turnover),val(r.net),val(r.roi,true),money(r.noTwo)])
const grouped=(a:Stat[])=>tbl(heads,a.map(line).join(''))
const three=(label:string,x:Stat[])=>tr([h(label),...x.map(r=>val(r.net)+'<small>'+r.entries+' intrări</small>')])
const comparison=(p:Summary500)=>tbl(['Întârziere','Semnale','Limite insuficiente²','Alte respingeri','Intrări','Unibet nou','Capacitate P10³','Mediană³'],
  p.primary.map(r=>tr([r.seconds+' s',r.signals,r.blocked,r.other,r.entries,r.updated,num(r.capacityP10,0),num(r.capacityMedian,0)])).join(''))
const fact=(r:Stat)=>tr([r.seconds+' s',money(r.gross),num(r.fees),num(r.slippage),num(r.turnover),val(r.net),interval(r)])
const section=(label:string,title:string)=>'<div class="eyebrow">'+label+'</div><h2>'+title+'</h2>'
const subtitles=(a:Stat[])=>tbl(['Verificare','Brut','Comision','Execuție','Cost total','Net','Interval 95% · randament'],a.map(fact).join(''))
const labels=['Rezultat net','5 secunde','10 secunde','20 secunde']
function graph(rows:Stat[]){
  const scale=Math.max(.01,...rows.map(r=>Math.abs(r.net??0)))
  return '<div class="bars" aria-label="Rezultatul net pe întârziere">'+rows.map(r=>{
    const v=r.net??0,w=49*Math.abs(v)/scale
    return '<div class="bar"><span>'+r.seconds+' s</span><div class="axis"><i style="left:'+(v<0?50-w:50)+'%;width:'+w+'%;background:'+(v<0?'#ab522e':'#167158')+'"></i></div>'+val(r.net)+'</div>'
  }).join('')+'</div>'
}
export function page500(root:string,data:Output500){
  const m=data.main,i=m.inventory,ready=i.total>=data.target,folder=join(root,'rapoarte')
  const scenarios=Object.entries(adjustments).map(([k,[name,text]])=>{
    const rows=m.liquidity.filter(r=>r.scenario===k)
    return '<div class="scenario" id="view-'+k+'" '+(k==='base'?'':'hidden')+'><h3>'+h(name)+'</h3><p class="note">'+h(text)+'</p>'+graph(rows)+grouped(rows)+'</div>'
  }).join('')
  const controls=Object.entries(adjustments).map(([key,[label]])=>'<option value="'+key+'">'+h(label)+'</option>').join('')
  const tiers=tbl(labels,m.divisions.map(d=>three((d.division===2?'Divizii secunde':'Prime divizii')+' · '+d.games,d.stats)).join(''))
  const comps=tbl(labels,m.leagues.map(l=>three(l.label+' · '+l.comparable+'/'+l.games,l.stats)).join(''))
  const periods=tbl(labels,m.months.map(p=>three(p.month+' · '+p.games,p.stats)).join(''))
  const extra=data.all.inventory.total>i.total?
    '<details open><summary>Verificare pe meciuri cu date live comune</summary><p>Am păstrat lotul inițial. După extindere avem '+data.all.inventory.total+
    ' meciuri noi. Tabelul include primele '+data.first500Both.inventory.total+
    ' care au simultan date comparabile live între Unibet și fiecare bursă în cursul meciului. Momentele pot fi diferite pe cele două burse. Loturile se suprapun.</p>'+
    grouped(data.first500Both.primary)+'</details>':''
  const css=readFileSync(new URL('./report.css',import.meta.url),'utf8')
  const js=`const sel=document.getElementById('variant');
    function update(){for(const panel of document.querySelectorAll('.scenario'))panel.hidden=panel.id!=='view-'+sel.value}
    sel.addEventListener('change',update);update();`
  const hash=createHash('sha256').update(js.replaceAll('\r\n','\n')).digest('base64')
  const markdownRows=(rows:Stat[])=>['| Întârziere | Meciuri | Intrări | Pe plus | Cost | Net | Randament | Net fără primele 2 meciuri |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...rows.map(r=>'| '+[r.seconds+' s',r.games,r.entries,r.wins,num(r.turnover),money(r.net),pct(r.roi),money(r.noTwo)].join(' | ')+' |')].join('\n')
  atomic(join(folder,'nisa-500.md'),[
    '# Test live · Unibet FR și două burse','',
    (ready?'Lot închis':'Rezultat parțial')+' · '+i.total+' meciuri noi, '+i.both+' cu comparații live pe ambele burse, '+num(Number(i.quotes),0)+' actualizări. Lotul de 35 de partide folosit la alegerea regulii este exclus.',
    '',markdownRows(m.primary),'',
    'Verificăm primul semnal pe combinația de meci, fază și bursă. Recalculăm probabilitățile și prețurile la fiecare întârziere, cu o nouă publicare a bursei. Cerem 5 pp brut și 2 pp net după comision și 1 cent pe contract. Plafonul monetar de la primul nivel trebuie să acopere 10 contracte la preț plus rezerva de execuție, atât la semnal cât și la intrare. Nu avem dovada execuției reale. Nu însumăm scenariile.',
    '',...m.venue.flatMap(v=>['## '+v.venue,'',markdownRows(v.stats),'']),
    ...Object.entries(adjustments).slice(1).flatMap(([k,[label,why]])=>['## '+label,'',why,'',markdownRows(m.liquidity.filter(r=>r.scenario===k)),'']),
    '## Verificarea pe date comune','',data.all.inventory.total+' meciuri verificate în total, inclusiv cele pentru completarea acoperirii. Primele '+data.first500Both.inventory.total+' cu comparații pe ambele burse sunt prezentate separat.','',markdownRows(data.first500Both.primary),'',
    '[Raport complet](nisa-500.html) · [Jurnal](nisa-500-executii.csv) · [Meciuri](nisa-500-meciuri.csv) · [JSON](nisa-500.json)',''
  ].join('\n'))

  atomic(join(folder,'nisa-500.html'),`<!doctype html><html lang="ro"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Ligi de nișă · Unibet FR și bursele</title>
<style>${css}
main,header>div,footer>div{max-width:1180px}header{padding:30px 0}header p{max-width:930px}
th,td{white-space:nowrap}td small{display:block;color:var(--muted);font-size:12px}.positive{color:var(--teal)}.negative{color:#9e421d}
.scenario{margin:14px 0 0}.bars{margin:22px 0 14px;max-width:940px}.bar{display:grid;align-items:center;gap:14px;grid-template-columns:45px 1fr 104px;margin:9px 0}.bar strong{text-align:right;font-size:18px}
.axis{height:21px;background:#e8ede8;position:relative}.axis::after{position:absolute;height:34px;background:#546567;width:1px;left:50%;top:-6px;content:""}.axis i{position:absolute;height:100%}
select{max-width:100%;font:inherit;background:white;border:1px solid #55786e;padding:8px 12px;color:#073b37;border-radius:4px}label{margin-right:12px;font-weight:600}
section{padding:28px 0}h3{margin-top:16px}.links{padding:8px 0}.scroll{margin-bottom:5px}
details{margin:20px 0}summary{margin-bottom:10px}p{max-width:940px}.note{line-height:1.55}.stamp{font-size:11px}.numbers{margin-top:24px}
@media print{select,label,script{display:none}.scenario[hidden]{display:block}td,th{white-space:normal}}
</style></head>
<body><header><div>
<div class="top"><div class="kicker">Unibet FR &nbsp; / &nbsp; Polymarket + Kalshi</div><div class="stamp">${ready?'Lot închis':'Analiză parțială'} · ${dt(i.first)} – ${dt(i.last)} UTC</div></div>
<h1>Rezistă avantajul după costuri?</h1>
<p>Fotbal live în șapte campionate. Verificăm aceleași semnale la 5, 10 și 20 de secunde, separat de cele 35 de partide pe care am ales regula.</p>
<div class="numbers">${metrics(i.total,'meciuri noi în lotul principal')+metrics(i.both,'comparabile pe ambele burse')+metrics(num(Number(i.quotes),0),'actualizări de cote')+metrics(m.primary[0].signals,'semnale live înainte de filtre')}</div>
</div></header>
<main><nav><a href="#principal">Rezultate</a><a href="#lichiditate">Lichiditate</a><a href="#burse">Burse și ligi</a><a href="#metoda">Metodă</a><a href="#date">Date ↓</a></nav>
<section id="principal">${section('01 · Lotul principal','Cât rămâne din fiecare intrare')}
<p>Simulăm achiziția a 10 contracte, cu decontare la finalul meciului. Valorile sunt în unități de plată de 1 USD. Randamentul se raportează la suma cheltuită, inclusiv comisionul și rezerva de execuție.</p>
${graph(m.primary)}${grouped(m.primary)}
<p class="note">¹ Pentru fiecare variantă eliminăm toate intrările din cele mai profitabile două meciuri. Aceeași partidă poate produce poziții pe ambele burse. Rezultatele pe întârzieri se suprapun și nu se adună.</p>
<div class="callout"><p>${m.primary.every(r=>(r.net??0)<=0)?'Nicio întârziere nu a produs profit net în lotul principal.':m.primary.some(r=>(r.net??0)>0&&r.interval&&r.interval[0]>0)?'Unele rezultate au rămas pozitive la reeșantionare. Analiza presupune însă o execuție la prețul modelat.':'Estimarea pozitivă nu este suficientă pentru a demonstra profitabilitatea. Intervalele includ rezultate nule sau negative.'} Limita disponibilă la primul nivel nu garantează că ordinul ar fi fost executat.</p></div>
<h3>Probabilitatea de referință și rezultatele efective</h3>
${tbl(['Întârziere','Unibet fără marjă','Preț bursă','Frecvență câștig','Vechime medie Unibet'],m.primary.map(r=>tr([r.seconds+' s',r.meanRef==null?'—':num(r.meanRef*100)+'%',r.meanPrice==null?'—':num(r.meanPrice*100)+'%',r.winRate==null?'—':num(r.winRate*100)+'%',r.meanAge==null?'—':num(r.meanAge,1)+' s'])).join(''))}
<p class="note">Mediile folosesc numai intrările acceptate la fiecare întârziere. Vechimea se măsoară de la cea mai veche dintre cele trei cote Unibet. O diferență față de această referință nu este în sine o dovadă că bursa a greșit prețul.</p>
<h3>Costuri și incertitudine</h3>${subtitles(m.primary)}
<p class="note">Brutul păstrează aceleași intrări și exclude comisionul și rezerva de execuție. Intervalul de 95% folosește 5.000 de reeșantionări ale meciurilor cu intrări. Ținem împreună pozițiile pe același meci. Intervalele sunt descriptive și nu corectează selecția dintre cele trei întârzieri.</p>
${extra}
</section>
<section id="lichiditate">${section('02 · Capacitate și sensibilitate','Ce se schimbă la lichiditate mai mică')}
${comparison(m)}
<p class="note">² Numărăm respingerile pentru plafon monetar insuficient sau necunoscut la semnal ori la reverificare. Celelalte includ suspendări, dispariția diferenței sau o cotație care nu s-a actualizat. „Unibet nou” cere republicarea tuturor cotelor 1X2 după semnal. ³ Capacitatea în contracte este minimul calculat la cele două citiri pentru intrările acceptate. P10 este percentila 10.</p>
<label for="variant">Condițiile simulării</label><select id="variant">${controls}</select>
${scenarios}
<details><summary>Compară toate scenariile</summary>
${tbl(labels,Object.entries(adjustments).map(([k,[label]])=>three(label,m.liquidity.filter(r=>r.scenario===k))).join(''))}
</details></section>
<section id="burse">${section('03 · Rezultate separate','Burse, campionate și luni')}
${m.venue.map(v=>'<h3>'+(v.venue==='kalshi'?'Kalshi':'Polymarket')+'</h3>'+grouped(v.stats)).join('')}
<h3>Pe niveluri de competiție</h3>${tiers}
<h3>Pe competiții</h3><p class="note">Lângă numele ligii apar meciurile comparabile în joc din totalul verificat.</p>${comps}
<h3>Pe lună de start</h3>${periods}
<details><summary>Lotul inițial de 35 de meciuri · exclus din rezultatul principal</summary>${grouped(data.pilot.primary)}</details>
<details><summary>Test suplimentar înainte de start</summary>${grouped(m.pre)}</details></section>
<section id="metoda">${section('04 · Protocol','Ce am verificat')}
<p>Am selectat din catalog meciurile încheiate cu ore efective cunoscute, în ordine descrescătoare a orei programate, cu departajare după ID. Nu am selectat după scor sau profit. Pentru rezultatul principal păstrăm inclusiv meciurile fără date comune. Verificarea suplimentară cere prețuri comparabile pe ambele burse. Nicio partidă din pilot nu intră în lotul nou.</p>
<p>Din ${i.total} meciuri, ${i.poly} au comparații live cu Polymarket, ${i.kalshi} cu Kalshi și ${i.live} cu cel puțin una dintre ele. Am exclus din calcul ${num(Number(i.unknownPhase),0)} actualizări cu fază incertă. Verificăm rezultatul 1X2 la finalul timpului regulamentar prin Football-Data, cu aceeași ligă, echipe în aceeași ordine și oră programată UTC identică.</p>
<p>Pornim grila de 40 s la startul efectiv. Păstrăm ultima cotă publicată până la momentul citirii și retragerile de preț. Pentru fiecare opțiune normalizăm inversul cotei Unibet la suma celor trei inverse. Cerem un avantaj de minimum 5 puncte procentuale înainte de costuri și 2 după costuri. Păstrăm primul semnal pe meci, fază și bursă. La fiecare întârziere, cerem o publicare nouă la bursă și refacem calculul. O actualizare poate schimba numai limita. O nouă publicare Unibet este obligatorie doar în testele specificate.</p>
<p>Cerem toate cele trei opțiuni active. În joc, vechimea maximă este de 90 s pentru Unibet și 30 s pentru bursă. Decalajul dintre cea mai veche cotă Unibet și prețul țintă este de cel mult 40 s. Nu folosim date publicate în viitor.</p>
<p>Prețul p se aproximează prin 1 / cota bursei. Pentru N contracte, comisionul estimat este N × p × (1 − p) × coeficientul bursei. Folosim <a href="https://docs.polymarket.com/trading/fees">0,05 pentru Polymarket</a> și <a href="https://kalshi.com/docs/kalshi-fee-schedule.pdf">0,07 pentru Kalshi</a>, multiplicatorul de bază 1 și rotunjire conservatoare la cent la Kalshi. Adăugăm un cent pe contract în scenariul de bază. Nu includem transferuri, impozite sau conversie valutară.</p>
<p>Din ${num(Number(i.exchange),0)} cotații ale burselor, ${num(Number(i.withLimit),0)} au <a href="https://oddspapi.io/blog/betting-limits-api-stake-sizing/">limită monetară la primul nivel</a>, ${num(Number(i.ask),0)} au un preț ask explicit și ${num(Number(i.askSize),0)} au cantitate explicită la ask. Estimăm câte contracte încap în limita publicată împărțind-o la suma dintre preț și rezerva de execuție, apoi rotunjim în jos. Nu presupunem lichiditate la nivelurile următoare sau umpleri parțiale. <a href="https://oddspapi.io/en/docs/get-historical-odds">Istoricul OddsPapi</a> permite simulări. Nu dovedește ce ordin ar fi intrat efectiv. O singură casă poate afișa un preț întârziat.</p></section>
<section id="date">${section('05 · Exporturi','Datele verificării')}
<div class="links"><a download href="nisa-500-meciuri.csv">Meciuri și acoperire</a><a download href="nisa-500-executii.csv">Decizii și prețuri</a><a download href="nisa-500-lichiditate.csv">Scenarii de lichiditate</a><a download href="nisa-500-ligi.csv">Rezultate pe ligi</a><a download href="nisa-500.json">Raport JSON</a><a href="nisa-500.md">Rezumat</a></div>
<p class="note">Lista și jurnalul conțin și eventualele partide suplimentare, marcate separat. Câmpurile temporale sunt UTC. Fiecare variantă este o simulare independentă.</p></section>
</main><footer><div>Raport local · ${h(data.at)} · Fără ordine sau fonduri reale</div></footer><script>${js}</script></body></html>`)
}
export function generate500(root:string){
  const result=runStudy500(root)
  page500(root,result)
  console.log(JSON.stringify({primary:result.main.primary.map(r=>[r.seconds,r.games,r.entries,r.net,r.roi,r.interval]),coverage:result.all.inventory}))
}
if(process.argv[1]===fileURLToPath(import.meta.url))generate500(fileURLToPath(new URL('../',import.meta.url)))