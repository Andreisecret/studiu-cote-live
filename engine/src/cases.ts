// Fixed examples from published studies, intentionally independent of the local store.
// Only constants defined here are interpolated in the markup.
function prices(teams:string[], rows:[string, number[]][]) {
  const decimal=(x:number,n:number)=>x.toFixed(n).replace('.',',')
  const headers=teams.map(t=>`<th scope="col">${t}</th>`).join('')
  const body=rows.map(([name,odds])=>{
    const implied=odds.map(o=>1/o)
    const normalized=implied[0]/implied.reduce((sum,p)=>sum+p,0)
    return `<tr><th scope="row">${name}</th>${odds.map(o=>`<td>${decimal(o,3)}</td>`).join('')}<td>${decimal(100*normalized,2)}%</td></tr>`
  }).join('')
  return `<table><thead><tr><th scope="col">Sursă</th>${headers}<th scope="col">Șansa normalizată pentru ${teams[0]}</th></tr></thead><tbody>${body}</tbody></table>`
}

export function casesHtml():string {
  return `<h3>Marseille – Strasbourg · Ligue 1</h3>
<p>Pe 19 august 2026, <a href="https://oddspapi.io/blog/ligue-1-odds-api/">OddsPapi a comparat cotele 1X2</a> înaintea meciului. Tabelul publicat pentru această partidă nu identifică o ofertă franceză.</p>
${prices(['Marseille','Egal','Strasbourg'],[
    ['Kalshi',[1.786,4.348,4.762]],
    ['Polymarket',[1.786,4.167,4.545]],
    ['Pinnacle',[1.735,4.230,4.460]]
  ])}
<p>Kalshi și Polymarket afișau aceeași cotă pentru Marseille. Procentele diferă fiindcă împărțim inversul cotei gazdelor la suma inverselor tuturor cotelor de pe același rând.</p>
<h3>Seattle Seahawks – New England Patriots · NFL</h3>
<p>Pe 1 septembrie 2026, <a href="https://oddspapi.io/blog/nfl-sportsbook-margins/">OddsPapi a observat cotele pentru câștigător, inclusiv prelungiri</a>. Procentul pentru Seattle folosește ambele cote. Oferta Kalshi era suspendată.</p>
${prices(['Seattle','New England'],[
    ['Polymarket',[1.562,2.632]],
    ['Pinnacle',[1.552,2.580]],
    ['fdj și zebet.fr',[1.440,2.300]]
  ])}
<p>OddsPapi a identificat etichetele fdj și zebet.fr ca duplicări ale aceleiași surse, unibet.fr. Perechea de cote apare o singură dată. Studiul nu precizează ora exactă a observării.</p>`
}
