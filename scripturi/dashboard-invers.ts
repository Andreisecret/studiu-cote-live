import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {read,verify} from './verifica-invers.mjs'

const direct=`<section id="iesiri">
<div class="eyebrow">04 · Polymarket și Kalshi</div>
<h2>Intrarea la 0,5 s și vânzarea înainte de final</h2>
<p>Am urmărit fiecare actualizare de preț din cele 500 de partide. Din 897 de semnale, 217 au permis o intrare simulată în 178 de meciuri. Cele 217 poziții au costat 597,09 USD. Păstrate până la final, ar fi pierdut 107,09 USD.</p>
<div class="scroll"><table><thead><tr><th>Ipoteza de vânzare</th><th>Țintă de 5%</th><th>Țintă de 10%</th></tr></thead>
<tbody><tr><td>La prima cotație indicativă peste țintă</td><td>+66,37 USD</td><td>+64,66 USD</td></tr>
<tr><td>Profit plafonat la țintă</td><td>−61,94 USD</td><td>−67,86 USD</td></tr>
<tr><td>Cu filtrul de lichiditate 1X2</td><td>−93,07 USD</td><td>−76,00 USD</td></tr></tbody></table></div>
<p class="note">Am inclus costurile în fiecare scenariu. Istoricul cotelor 1X2 nu arată cât ofereau cumpărătorii sau pentru ce volum. La 108 din cele 176 de atingeri ale țintei de 5%, suma probabilităților implicite depășea 110%.</p>
<p>Cu filtrul 1X2, toate cele 80 de combinații cu stop au pierdut bani. Pierderea minimă a fost de 117,36 USD, la o țintă de 10%, stop de 20% și fără limită de timp. În testul separat cu ordine limită maker pe selecția inițială, toate cele 300 de combinații de bază au încheiat pe minus.</p>
<div class="links"><a href="direct/iesire-500ms.csv" download>Ieșiri la țintă</a><a href="direct/stop-500ms.csv" download>Reguli cu și fără stop</a><a href="direct/maker.csv" download>Ordine maker</a><a href="direct/README.md">Ghidul tabelelor</a></div>
</section>`

const styles=`
#reguli{display:flex;flex-wrap:wrap;gap:12px 18px;margin:14px 0}
#reguli label{display:grid;gap:4px;margin:0;font-size:14px}
#reguli select{font-weight:400}
#comparatie td{width:32%;white-space:normal}
#comparatie td:nth-child(2){width:auto}
#comparatie th{white-space:normal}
#comparatie .tardiv{color:#80450d}
@media(max-width:550px){#reguli{display:grid;grid-template-columns:1fr 1fr}#reguli label:first-child{grid-column:1/-1}}
@media print{#reguli,#comparatie{display:none}}`

// Rândurile fără intrări au aceleași semnale pentru toate regulile de ieșire.
// Păstrăm datele necesare în pagină, astfel încât să funcționeze și prin file://.
export function withInverse(html:string){
  const data=Object.fromEntries(['maker','taker','acoperire','sensibilitate','exemple'].map(k=>[k,read(k)]))
  verify(data)
  const signals:Record<string,number>={}
  const entries:Record<string,number[]>={}
  for(const method of ['maker','taker']){
    for(const r of data[method]){
      const gap=[r.prag_pp,r.intarziere_ms].join('/')
      signals[gap]??=r.semnale
      assert.equal(signals[gap],r.semnale)
      if(!r.intrari)continue
      const key=[method,r.filtru,r.prag_pp,r.tinta_pct,r.stop_pct,r.detinere_max_s,r.intarziere_ms].join('/')
      entries[key]=[r.intrari,r.iesiri_tardive,r.decontari,r.net_usd]
    }
  }
  const coverage=data.acoperire.map(r=>`<tr><td>${(r.intarziere_ms/1000).toLocaleString('ro-RO')} s</td>
<td>${r.semnale_reconfirmate}</td><td>${r.maker_ordine}</td><td>${r.maker_intrari}</td><td>${r.taker_intrari}</td></tr>`).join('')
  const choices=(options:number[],suffix:string,zero='',selected=options[0])=>options.map(n=>
    `<option value="${n}"${n===selected?' selected':''}>${n?n+suffix:zero}</option>`).join('')
  const section=`<section id="invers">
<div class="eyebrow">05 · Polymarket · Strategia inversă</div>
<h2>Se putea cumpăra contractul „Nu”?</h2>
<p>În aceleași 500 de meciuri, am identificat 316 semnale în 143 de partide. Am urmărit prima diferență de cel puțin 10, 15 sau 20 de puncte procentuale pe meci, pentru fiecare prag. Când Unibet evalua rezultatul „Da” peste prețul Polymarket, am căutat oferte direct pe contractul „Nu”.</p>
<p>Am simulat câte 10 contracte. Un ordin <b>maker</b> aștepta cel mult 30 s la un preț limită. Un ordin <b>taker</b> cumpăra din ofertele deja afișate dacă exista volum suficient. Tabelul reunește cele trei praguri, cu intervalul de 0,40–0,80 USD aplicat selecției „Da”.</p>
<div class="scroll"><table><thead><tr><th>Decizie după</th><th>Semnale reconfirmate</th><th>Ordine maker</th><th>Intrări maker</th><th>Intrări taker</th></tr></thead>
<tbody>${coverage}</tbody></table></div>
<p class="note">La 0,5 s și la 1 s, simularea maker folosește aceeași vânzare observată în piață. Cele patru intrări taker provin din două registre distincte. O tranzacție observată nu garantează că ordinul nostru s-ar fi executat.</p>
<div class="callout"><p>Din 1.500 de combinații taker, 300 au avut intrări. Toate cele 208 rezultate pozitive depind de cel puțin o ieșire tardivă. La maker, toate cele 200 de combinații cu intrări au pierdut bani.</p></div>
<h3>Rezultatul net pe regulă, în USD</h3>
<p class="note">Poți cere ca și limita maker sau prețul mediu taker pentru „Nu” să fie între 0,40 și 0,80 USD. În acest caz rămâne o singură intrare taker și nicio intrare maker. Durata începe la cumpărare.</p>
<div id="reguli">
<label>Interval de 0,40–0,80 USD<select id="interval"><option value="initial">Doar „Da”</option><option value="initial_si_nu">„Da” și „Nu”</option></select></label>
<label>Diferență minimă<select id="prag">${choices([10,15,20],' pp')}</select></label>
<label>Țintă netă<select id="tinta">${choices([5,10],'%')}</select></label>
<label>Stop<select id="stop">${choices([0,5,10,15,20],'%','Fără stop')}</select></label>
<label>Durată maximă<select id="durata">${choices([0,5,10,20,30,60,120,300,600,900],' s','Fără limită',120)}</select></label>
</div>
<noscript>Activează JavaScript pentru comparația dintre reguli sau descarcă tabelele de mai jos.</noscript>
<div id="comparatie" hidden><table><thead><tr><th>Decizie</th><th>Semnale</th><th>Maker</th><th>Taker</th></tr></thead>
<tbody id="simulare" aria-live="polite"></tbody></table>
<p class="note">„—” înseamnă că nu am găsit o intrare. Un rezultat tardiv include o ieșire după termenul permis. Decontarea folosește scorul final. Niciuna dintre aceste situații nu confirmă vânzarea întregii poziții la timp. Aceleași meciuri se repetă între rânduri.</p></div>
<details><summary>Ce se schimbă dacă relaxăm condițiile de execuție?</summary>
<p>Cu un ordin maker valabil 120 s, o singură partidă a adus 0,60 USD la o țintă de 10%. Când am permis folosirea a doar 25% din volum, ordinul nu s-a mai executat.</p>
<p>La taker, o vânzare imediată a dat 0,3597 USD într-un singur meci. Cu 0,5 s pentru reacție, următorul registru cu volum suficient a sosit după termen. Nicio variantă cu toate pozițiile vândute la timp nu a rămas profitabilă după excluderea celui mai bun meci.</p></details>
<div class="links"><a href="invers/acoperire.csv" download>Acoperire</a><a href="invers/maker.csv" download>Maker</a><a href="invers/taker.csv" download>Taker</a><a href="invers/sensibilitate.csv" download>Sensibilitate</a><a href="invers/exemple.csv" download>Exemple</a><a href="invers/README.md">Ghidul tabelelor</a></div>
</section>`

  const script=`(()=>{
    const signals=${JSON.stringify(signals)}, entries=${JSON.stringify(entries)}
    const delays=${JSON.stringify(data.acoperire.map(r=>r.intarziere_ms))}
    const field=id=>document.getElementById(id)
    const money=new Intl.NumberFormat('ro-RO',{minimumFractionDigits:2,maximumFractionDigits:5,signDisplay:'exceptZero'})
    function show(row){
      if(!row)return '<td>—</td>'
      const [n,late,settled,net]=row
      const status=(n===1?'1 intrare':n+' intrări')+(late?' · tardiv':'')+(settled?' · decontare':'')
      return '<td><strong class="'+(late?'tardiv':net<0?'negative':'positive')+'">'+money.format(net)+'</strong><small>'+status+'</small></td>'
    }
    function refresh(){
      const rule=['interval','prag','tinta','stop','durata'].map(id=>field(id).value).join('/')
      field('simulare').innerHTML=delays.map(ms=>{
        const n=signals[field('prag').value+'/'+ms], key=rule+'/'+ms
        return '<tr><td>'+(ms/1000).toLocaleString('ro-RO')+' s</td><td>'+n+'</td>'+show(entries['maker/'+key])+show(entries['taker/'+key])+'</tr>'
      }).join('')
      field('comparatie').hidden=false
    }
    field('reguli').addEventListener('change',refresh)
    refresh()
  })()`.replaceAll('\r\n','\n')
  const hash=createHash('sha256').update(script).digest('base64')
  assert(html.includes('<section id="metoda">'))
  return html.replace('script-src ',`script-src 'sha256-${hash}' `)
    .replace('</style>',styles+'</style>')
    .replace('<a href="#metoda">','<a href="#iesiri">Intrare la 0,5 s</a><a href="#invers">Contracte „Nu”</a><a href="#metoda">')
    .replace('04 · Protocol','06 · Protocolul testului la 5, 10 și 20 s')
    .replace('05 · Exporturi','07 · Exporturi')
    .replace('<section id="metoda">',direct+section+'<section id="metoda">')
    .replace('</body>',`<script>${script}</script></body>`)
}
