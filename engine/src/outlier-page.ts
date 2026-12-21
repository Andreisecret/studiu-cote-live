import {createHash} from 'node:crypto'

import {mkdirSync,readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {atomic,csv} from './study.ts'
import type {Monitor,Observation} from './outlier-engine.ts'
import {leagueName,niche} from './niche.ts'

const iso=(x:number)=>new Date(x).toISOString()
const minor=(l:string)=>Object.hasOwn(niche,l)
const venue=(v:string)=>v==='polymarket'?'Polymarket':'Kalshi'
const game=(r:Observation)=>r.match.home+' – '+r.match.away
const choice=(r:Observation)=>r.side==='D'?'Egal':r.side==='A'?r.match.away:r.match.home
export function writePage(root:string,m:Monitor,at:number,running:boolean,available=m.last?.available,pairs?:Monitor){
  const dir=join(root,'rapoarte')
  mkdirSync(dir,{recursive:true})
  const tickets=[...m.tickets.values()],paired=[...(pairs?.tickets.values()??[])]
  const coverage=[...m.coverage.values()].map(s=>({league:s.league,niche:minor(s.league),rounds:s.rounds,games:s.games.size,
    unibet:s.books.size,poly:s.poly.size,kalshi:s.kalshi.size,compared:s.both.size,live:s.live.size,
    alerts:tickets.filter(t=>t.signal.match.league===s.league).length}))
    .sort((a,b)=>Number(b.niche)-Number(a.niche)||b.compared-a.compared||b.games-a.games)
  const rows=m.rows
  atomic(join(dir,'scanner.json'),JSON.stringify({at,running,available,rounds:m.rounds,coverage,tickets,rows,paired}))
  csv(join(dir,'scanner-ligi.csv'),coverage)
  csv(join(dir,'scanner.csv'),rows.map(r=>({UTC:iso(r.at),id:r.match.id,startUTC:iso(r.match.start),liga:r.match.league,nisa:minor(r.match.league),meci:game(r),
    faza:r.phase,bursa:r.venue,selectie:choice(r),unibet_fr:r.decimal,unibetUTC:iso(r.referenceAt),pretUTC:iso(r.quoteAt),sursa:r.source,
    pret:r.price,fara_marja:r.prob,abatere_pp:r.edge*100,comision:r.fee,rezerva:0.01,net_pp:r.net*100,limita:r.limit,volum:r.volume,
    candidat:r.candidate,motiv_blocare:r.block})))

  const h=(input:unknown)=>String(input).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
  const fmt=(n:number,d=2)=>n.toLocaleString('ro-RO',{minimumFractionDigits:d,maximumFractionDigits:d})
  const sign=(n:number)=>(n>0?'+':'')+fmt(n)
  const pp=(n:number)=>sign(100*n)+' pp'
  const stamp=(n:number)=>new Date(n).toLocaleString('ro-RO',{timeZone:'Europe/Paris',year:'numeric',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'})
  const phase=(p:string)=>p==='pre'?'Înainte de start':'După ora de start'
  const signed=(n:number)=>'<b class="'+(n>0?'plus':'minus')+'">'+pp(n)+'</b>'
  const table=(headers:string[],body:string)=>'<div class="scroll"><table><thead><tr>'+headers.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>'
  const tr=(cols:(string|number)[],attrs='')=>'<tr '+attrs+'>'+cols.map(x=>'<td>'+x+'</td>').join('')+'</tr>'
  const info=(r:Observation)=>'<b>'+h(game(r))+'</b><small>'+h(leagueName(r.match.league))+' · '+stamp(r.at)+'</small>'
  const small=coverage.filter(c=>c.niche)
  const sum=(k:'compared'|'games'|'poly'|'kalshi'|'live'|'alerts'|'unibet')=>small.reduce((n,r)=>n+r[k],0)
  const unique=new Map<string,Observation>()
  for(const r of rows)unique.set([r.match.id,r.venue,r.side,r.phase].join('|'),r)
  const top=[...unique.values()].sort((a,b)=>b.net-a.net)
  const list=top.map(r=>{
    const refAge=Math.round((r.at-r.referenceAt)/1000),priceAge=Math.round((r.at-r.quoteAt)/1000)
    const note=r.candidate?(r.block?'Blocat':'Peste prag'):r.edge<=-.05?'Scump':r.net>0?'Sub prag':'Fără avantaj'
    return tr([info(r),'<b>'+h(choice(r))+'</b><small>'+phase(r.phase)+'</small>',
      venue(r.venue)+'<small>'+r.source+'</small>',fmt(r.decimal)+'<small>'+fmt(100*r.prob)+'%</small>',
      fmt(100*r.price)+'%<small>'+refAge+' s / '+priceAge+' s</small>',pp(r.edge),
      signed(r.net)+'<small title="'+h(r.block??note)+'">'+note+'</small>'],
      `data-phase="${r.phase}" data-venue="${r.venue}" data-minor="${minor(r.match.league)?'yes':'no'}" data-type="${r.candidate?'cheap':r.edge<=-.05?'dear':r.net>0?'positive':'rest'}" data-net="${r.net}" data-gap="${Math.abs(r.edge)}" data-time="${r.at}" data-until="${Math.min(r.quoteAt+(r.phase==='live'?30000:60000),r.referenceAt+(r.phase==='live'?90000:300000),r.phase==='pre'?r.match.start:Infinity)}"`)
  }).join('')
  const comboRows=(pairs?.rows??[]).filter(r=>r.candidate)
  const combo=paired.length?table(['Meci · semnal','Bursă','Selecție exclusă','Cumpărări','Brut','Net estimat','Decizie','Rezultat'],
    paired.slice().reverse().map(t=>{
      const r=t.entry??t.signal
      return tr([info(t.signal),venue(r.venue),h(choice(r)),h(r.basket!.map(l=>({H:'1',D:'X',A:'2'}[l.side])).join(' + ')),pp(r.edge),signed(r.net),
        h(t.reason)+(t.checked?'<small>'+stamp(t.checked)+'</small>':''),t.net==null?'—':sign(t.net)])
    }).join('')):'<p>Nu există semnale pentru perechi.</p>'
  if(comboRows.length)csv(join(dir,'scanner-perechi.csv'),comboRows.map(r=>({UTC:iso(r.at),meci:game(r),bursa:r.venue,exclus:choice(r),
    prima:r.basket![0].side,pret1:r.basket![0].price,limita1:r.basket![0].limit,a_doua:r.basket![1].side,pret2:r.basket![1].price,limita2:r.basket![1].limit,
    reper:r.prob,cost_inainte_de_comision:r.price,comisioane:r.fee,rezerva:0.02,diferenta_neta_pp:r.net*100,blocaj:r.block})))
  const profile=table(['Competiție','Citiri','Meciuri','Unibet FR','+ Polymarket','+ Kalshi','Comune','Începute*','Semnale'],
    small.map(c=>tr([h(leagueName(c.league)),c.rounds,c.games,c.unibet,c.poly,c.kalshi,c.compared,c.live,c.alerts])).join(''))
  const journal=tickets.length?table(['Meci și detecție','Bursă','Selecție','Net estimat','Decizie','Cost','Rezultat'],
    tickets.slice().reverse().map(t=>tr([info(t.signal),venue(t.signal.venue),h(choice(t.signal)),pp((t.entry??t.signal).net),
      h(t.reason)+(t.checked?'<small>'+stamp(t.checked)+'</small>':''),t.cost==null?'—':fmt(t.cost),t.net==null?'—':sign(t.net)])).join('')):'<p class="callout">Nicio selecție nu a depășit ambele praguri de cumpărare. Toate diferențele rămân vizibile în tabel.</p>'
  function historic(file:string,title:string){
    const path=join(dir,file+'.json')
    if(!existsSync(path))return ''
    type Stat={venue:string;phase:string;entries:number;wins:number;signals:number;turnover:number;net:number|null;unknown:number}
    const data=JSON.parse(readFileSync(path,'utf8'))
    const stats:Stat[]=data.summaries
    const total=(a:Stat[],k:'entries'|'wins'|'signals'|'turnover'|'net'|'unknown')=>a.reduce((n,r)=>n+(r[k]??0),0)
    const hist=table(['Bursă','Fază','Semnale','Intrări','Pe plus','Cost','Net','Randament'],
      ['polymarket','kalshi'].flatMap(v=>['pre','live'].map(p=>{
        const sub=stats.filter(r=>r.phase===p&&r.venue===v)
        const n=total(sub,'entries'),cost=total(sub,'turnover'),net=total(sub,'net')
        const done=n&&!total(sub,'unknown')&&cost
        return tr([venue(v),p==='pre'?'Pre-meci':'Live',total(sub,'signals'),n,total(sub,'wins'),fmt(cost),done?sign(net):'—',done?sign(net*100/cost)+'%':'—'])
      })).join(''))
    const entries=total(stats,'entries'),unknown=total(stats,'unknown'),turnover=total(stats,'turnover')
    const unit=(x:number|null)=>x==null?'—':sign(x)
    type Latency={withoutTwo:number|null;seconds:number;entries:number;games:number;updated:number;wins:number;turnover:number;net:number|null;roi:number|null}
    const extra=file==='nisa-istoric'&&data.latency?
      '<details open><summary>Test separat · cât contează întârzierea</summary>'+
      '<p class="note">Aceleași semnale inițiale, o singură reverificare la fiecare interval. Cerem un preț nou la bursă, dar admitem că Unibet poate avea încă vechea cotă. Coloana „Unibet nou” arată în câte cazuri a fost reînnoită toată linia. Rezultatele se suprapun și nu se adună.</p>'+
      table(['Întârziere','Intrări','Meciuri','Unibet nou','Pe plus','Cost','Net','Randament','Fără top 2¹'],
        data.latency.map((x:Latency)=>tr([x.seconds+' s',x.entries,x.games,x.updated,x.wins,fmt(x.turnover),unit(x.net),x.roi==null?'—':sign(100*x.roi)+'%',unit(x.withoutTwo)])).join(''))+
      '<p class="note">¹ Ultima coloană elimină toate pozițiile din cele mai profitabile două meciuri ale variantei. Timpii sunt simulați din arhivă. Prețurile ferme și cantitățile disponibile la aceste momente nu sunt cunoscute.</p>'+
      '<div class="links"><a download href="nisa-istoric-intarzieri.csv">Jurnal pe întârzieri</a></div></details>'+
      '<details><summary>Rezultatele testului principal pe ligi</summary>'+
      table(['Ligă','Comparabile','Semnale','Intrări','Pe plus','Net'],[...(data.divisions??[]),...data.leagues].map((x:Stat&{league:string;name?:string;comparable:number;games:number})=>
        tr([h(x.name??leagueName(x.league)), x.comparable+' / '+x.games,x.signals,x.entries,x.wins,unit(x.net)])).join(''))+'</details>':''
    const result=entries&&!unknown?sign(total(stats,'net'))+' unități nete · '+sign(total(stats,'net')*100/turnover)+'% din cost':'Rezultat nedeterminat'
    const combined=data.pairs?.all
    const studyPairs=combined?'<h3>Ipoteză separată · celelalte două rezultate</h3><p>'+
      combined.signals+' semnale · '+combined.entries+' intrări în '+combined.enteredGames+' meciuri · '+combined.wins+' pe plus · <b>'+
      (combined.net==null?'fără rezultat':sign(combined.net)+' unități nete')+'</b>. Am inclus costurile ambelor selecții. Această variantă a fost definită după primele observații.</p>'+
      table(['Bursă','Semnale','Intrări','Pe plus','Cost','Net','Fără cel mai bun meci'],data.pairs.byVenue.map((s:Stat&{exBest:number|null})=>
        tr([venue(s.venue),s.signals,s.entries,s.wins,fmt(s.turnover),unit(s.net),unit(s.exBest)])).join(''))+
      '<div class="links"><a download href="nisa-istoric-perechi.csv">Jurnalul perechilor</a></div>':''
    return '<h3>'+title+'</h3><p>'+h(data.note??'Arhivele anterioare folosesc o reverificare după minimum 5 secunde. Rezultatul pozitiv Polymarket live devine negativ fără cel mai bun meci.')+'</p>'+
      '<p><b>'+entries+' intrări simulate · '+unknown+' nedecontate · '+result+'</b></p>'+hist+extra+
      '<div class="links"><a download href="'+file+'.csv">Jurnal CSV</a><a href="'+file+'.md">Metodă și rezultate</a><a download href="'+file+'.json">Date JSON</a></div>'+studyPairs
  }
  const last=m.last
  const css=readFileSync(new URL('./report.css',import.meta.url),'utf8')
  const script=`
  const filters=Array.from(document.querySelectorAll('select,input'));
  const box=document.querySelector('#quotes tbody');
  const trs=box?Array.from(box.rows):[];
  const v=id=>document.getElementById(id).value;
  function show(){
    let n=0;
    for(const row of trs){
      const d=row.dataset;
      const ok=(v('age')!=='fresh'||Date.now()<=Number(d.until))&&['phase','venue','minor','type'].every(k=>!v(k)||v(k)===d[k])&&row.textContent.toLowerCase().includes(v('search').trim().toLowerCase());
      row.hidden=!ok;if(ok)n++;
    }
    const key=v('sort');
    if(box)trs.sort((a,b)=>Number(b.dataset[key])-Number(a.dataset[key])).forEach(r=>box.append(r));
    document.getElementById('count').textContent=n+' din '+trs.length+' selecții';
    try{sessionStorage.setItem('cote-unibet-1',JSON.stringify(filters.map(x=>x.value)))}catch{}
  }
  try{const values=JSON.parse(sessionStorage.getItem('cote-unibet-1')||'[]');filters.forEach((f,i)=>{if(values[i]!=null)f.value=values[i]})}catch{}
  filters.forEach(x=>x.addEventListener('input',show));show();
  function age(){
    const a=Date.now()-${last?.at??0};
    const tag=document.querySelector('#state');
    if(a>=120000||!${running})tag.textContent='Arhivă locală';
    else tag.textContent='Scanare pornită · ultima citire acum '+Math.max(0,Math.floor(a/1000))+' s';
  }
  age();setInterval(()=>{age();if(v('age')==='fresh')show()},3000);
  if(${running}&&Date.now()-${at}<120000)setTimeout(()=>location.reload(),12000);
  `
  const best=top.find(r=>minor(r.match.league))
  const highlight=best?`<div class="callout"><p><b>Cea mai mare diferență netă din grupul de nișă</b><br>${h(game(best))} · ${h(choice(best))} la ${venue(best.venue)} · ${pp(best.edge)} brut și <b>${pp(best.net)} net estimat</b>. ${best.candidate?'Prag de preț atins. Vezi jurnalul.':'Sub pragul de cumpărare.'} <small>Citire din ${stamp(best.at)}.</small></p></div>`:''
  const metric=(n:number,s:string)=>'<div><b>'+n+'</b><span>'+s+'</span></div>'
  const select=(key:string,name:string,opts:Record<string,string>)=>'<label>'+name+'<select id="'+key+'">'+Object.entries(opts).map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select></label>'

  atomic(join(dir,'scanner.html'),`<!doctype html>
<html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${createHash('sha256').update(script.replaceAll('\r\n','\n')).digest('base64')}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Unibet FR · Scanner de abateri</title><style>${css}
main,header>div,footer>div{max-width:1230px}
header{padding:30px 0 24px}h1{font-size:clamp(34px,4.6vw,52px);margin:18px 0 10px}
.numbers{margin-top:22px}.controls{display:flex;align-items:end;gap:10px;flex-wrap:wrap;margin:20px 0 8px}
label{font-size:12px;color:#425b5f;font-weight:600;flex:1}
input,select{width:100%;margin-top:4px;padding:8px 7px;border:1px solid #b1c6bf;border-radius:4px;color:#12383a;background:white;font:14px "Segoe UI",sans-serif;min-height:38px;min-width:122px}
#search{min-width:135px}.plus{color:var(--teal)}.minus{color:#924506}td small{display:block;font-size:12px}
#quotes .scroll{max-height:520px}.scroll{border-bottom:1px solid var(--line);margin:12px 0}
th{position:sticky;top:0;background:#e8efeb}table{margin:0}td,th{white-space:nowrap}td:first-child{max-width:320px;white-space:normal;min-width:150px}
#quotes td:nth-child(2){text-align:left}#quotes tr[data-type=cheap]{background:#e2f4ea}
section{padding:26px 0}.links{margin-bottom:14px}details{margin-bottom:14px}details[open] summary{margin-bottom:10px}#count{font-size:14px;color:var(--teal)}h2{margin-bottom:12px}
@media(max-width:720px){.controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}#search{min-width:0}td:first-child{min-width:128px}.numbers{gap:14px}}
</style></head>
<body><header><div><div class="top"><span class="kicker">Unibet FR &nbsp; / &nbsp; Cercetare sportivă</span><span class="stamp" id="state">Arhivă locală</span></div>
<h1>Abateri pe Polymarket și Kalshi</h1>
<p>Comparăm probabilitatea fără marja Unibet cu prețul de pe fiecare bursă. Toate intrările sunt simulate.</p>
<div class="numbers">${metric(small.length,'competiții de nișă verificate')+metric(sum('games'),'meciuri în grupul de nișă')+metric(sum('compared'),'cu prețuri comparabile')+metric(sum('alerts'),'semnale de cumpărare')}</div></div></header>
<main><nav><a href="#preturi">Cotații</a><a href="#jurnal">Jurnal</a><a href="#ligi">Acoperire</a><a href="#test">Teste istorice</a><a href="#regula">Metodă</a><a href="scanner.csv" download>Descarcă CSV ↓</a></nav>
<section id="preturi"><div class="eyebrow">${m.rounds} capturi · ora Parisului · ${last?stamp(last.at):'fără date'}</div>
<h2>Ultima observație pentru fiecare selecție și fază</h2>
<p class="note">Citirile sunt din momente diferite. Valorile în pp reprezintă puncte procentuale. Prețurile agregate sunt orientative. Diferența netă este o estimare față de Unibet, fără garanția unui profit.</p>
${highlight}
<div class="controls">
${select('minor','Grup',small.length&&(!running||last?.scope!=='upcoming')?{'yes':'Ligi de nișă','':'Toate ligile','no':'Alte ligi'}:{'':'Toate ligile','yes':'Ligi de nișă','no':'Alte ligi'})}
${select('phase','Fază',{'':'Toate fazele',pre:'Pre-meci',live:'După start*'})}
${select('venue','Bursă',{'':'Ambele burse',polymarket:'Polymarket',kalshi:'Kalshi'})}
${select('type','Diferență',{'':'Toate',cheap:'Peste prag',dear:'Scump ≥ 5 pp',positive:'Net pozitiv sub prag',rest:'Altele'})}
${select('sort','Ordonare',{net:'Net descrescător',gap:'Abatere absolută',time:'Cele mai recente'})}
${select('age','Valabilitate',{'':'Toate citirile','fresh':'Doar recente'})}
<label>Caută<input id="search" type="search" placeholder="Echipă sau ligă"></label></div>
<span id="count"></span><div id="quotes">${table(['Meci · ora citirii','Selecție','Bursă','Unibet · fără marjă','Preț · vârste¹','Brut','Net estimat'],list)}</div>
<p class="note">„Doar recente” păstrează cotațiile aflate încă în fereastra de prospețime, conform ceasului local. O selecție poate fi retrasă între citiri.</p>
<p class="note">¹ Vechimea la citire în secunde, întâi Unibet și apoi bursa. * Faza curentă se deduce din ora programată. O suspendare sau o amânare poate schimba interpretarea.</p></section>
<section id="jurnal"><div class="eyebrow">Intrări ipotetice · toate ligile</div><h2>Jurnalul semnalelor</h2>${journal}
<p class="note">O singură încercare pe meci, bursă și fază. O poziție deschisă rămâne fără rezultat până la confirmarea scorului final.</p>
<h3>Ipoteză separată · două rezultate pe aceeași bursă</h3>
<p>La fotbal, când un rezultat este cu cel puțin 5 pp mai scump decât reperul, testăm cumpărarea celorlalte două. Aplicăm pragurile de 5 pp brut și 2 pp net pe pereche. Fiecare poziție are propriul comision și propria rezervă de execuție. Cerem trei prețuri actualizate, inclusiv cel al selecției excluse.</p>
${combo}${comboRows.length?'<div class="links"><a href="scanner-perechi.csv" download>Toate semnalele pe perechi</a></div>':''}
</section>
<section id="ligi"><div class="eyebrow">Grupul de nișă · acoperire cumulată</div><h2>Unde există prețuri de comparat</h2>
<p>${sum('unibet')} meciuri au avut o linie completă Unibet FR. Dintre ele, ${sum('poly')} au putut fi comparate cu Polymarket și ${sum('kalshi')} cu Kalshi. În ${sum('live')} meciuri am avut comparații după ora programată de start.</p>
${profile}<p class="note">Numărăm fiecare meci o singură dată pe coloană. Rubrica „Comune” cere Unibet și cel puțin o bursă în aceeași captură, cu prețuri recente. Grupul include și competiții regionale și universitare. Eticheta de nișă nu măsoară lichiditatea.</p>
<div class="links"><a href="scanner-ligi.csv" download>Acoperire CSV</a><a href="scanner.json" download>Observații și jurnal JSON</a></div></section>
<section id="test"><div class="eyebrow">Arhive OddsPapi · reper Unibet FR</div><h2>Ce s-a întâmplat după costuri</h2>
<p>Testele istorice sunt separate de capturile noi. Prețul aproximat prin inversul cotei și limita monetară nu pot confirma executarea ordinelor.</p>
${historic('nisa-istoric','Fotbal · grupul de nișă')}
${historic('unibet-istoric','Loturile anterioare · inclusiv pilotul')}</section>
<section id="regula"><div class="eyebrow">Metodă · exclusiv simulare</div><h2>De la diferență la semnal</h2>
<p>Folosim piața câștigătorului și, pentru fotbal, 1X2 în timpul regulamentar. Împărțim inversul fiecărei cote Unibet la suma inverselor tuturor cotelor din aceeași piață. Un singur reper poate fi greșit sau întârziat.</p>
<p>Testăm o cumpărare de 10 contracte dacă prețul este cu cel puțin 5 pp sub reper, cu minimum 2 pp rămași după costuri. Estimăm comisionul per contract cu p × (1 − p) înmulțit cu 0,05 pe Polymarket sau 0,07 pe Kalshi. Pe Kalshi rotunjim în sus la cent pe ordin. Adăugăm un cent per contract pentru execuție nefavorabilă. Marcăm și prețurile prea mari, fără vânzări în lipsă.</p>
<p>Cerem două surse actualizate după semnal, cu o nouă cotație a bursei după cel puțin 5 secunde. Așteptarea expiră după 100 s în joc și 180 s înainte de start. Pentru date agregate verificăm limita monetară. Pentru registre directe verificăm și volumul, comisionul și diferența dintre prețurile de cumpărare și de vânzare.</p>
<p class="note">Cotele Unibet.fr, Kalshi și Polymarket sunt furnizate prin The Odds API. ${rows.some(r=>r.source==='registru')?'Unele prețuri Polymarket includ date directe.':'Nicio observație cu registru direct confirmat.'} ${h(last?.notes.join(' ')??'')} ${available==null?'':'Buget utilizabil la ultima verificare · '+available+' credite.'}</p>
<div class="links"><a href="https://the-odds-api.com/sports-odds-data/bookmaker-apis.html">Operatori</a><a href="https://the-odds-api.com/sports-odds-data/update-intervals.html">Intervale de actualizare</a><a href="https://docs.polymarket.com/trading/fees">Comisioane Polymarket</a><a href="https://kalshi.com/docs/kalshi-fee-schedule.pdf">Comisioane Kalshi</a></div></section>
</main><footer><div>Raport local · ${stamp(at)} · Fără ordine sau fonduri reale</div></footer><script>${script}</script></body></html>`)
}