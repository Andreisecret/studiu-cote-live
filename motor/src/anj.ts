// Referințe statice. ANJ poate înlocui PDF-urile. La actualizare se verifică
// deciziile din ambele anexe și eventualele restricții de fază ale competiției.
export const anjSources:string[]=[
  'https://ressources.anj.fr/sport/competitions_sportives_support_paris_autorises.pdf?_=2026-009',
  'https://ressources.anj.fr/sport/types_resultats_phases_jeux.pdf?_=2026-004',
  'https://ressources.anj.fr/sport/nomenclature_en_cours.zip?_=2026-008',
  'https://www.anj.fr/les-paris-sportifs'
]

type Reference={label:string;competitionPage:number;resultPage:number;market:string}
const refs=new Map<string,Map<string,Reference>>()
const normalize=(s:string)=>s.trim().toLowerCase().replace(/\s+/g,' ')
function add(sport:string,competitionPage:number,resultPage:number,market:string,label:string,...aliases:string[]){
  const leagues=refs.get(sport)??new Map<string,Reference>()
  for(const a of aliases) leagues.set(normalize(a),{label,competitionPage,resultPage,market})
  refs.set(sport,leagues)
}

// Anexa 1, decizia 2026-192. Pentru numele scurte presupunem convențiile din
// football.ts. Folosim numai denumiri întregi pentru a evita confuziile cu
// calificări, categorii de vârstă sau alte campionate cu nume parțial identice.
function soccer(page:number,label:string,...aliases:string[]){
  add('soccer',page,16,'1x2|reg',label,...aliases)
}
soccer(16,'Franța D1','Ligue 1','France Ligue 1','Ligue 1 McDonald’s',"Ligue 1 McDonald's",'soccer_france_ligue_one')
soccer(16,'Franța D2','Ligue 2','France Ligue 2','soccer_france_ligue_two')
soccer(16,'Anglia D1','Premier League','English Premier League','soccer_epl','soccer_england_epl')
soccer(16,'Anglia D2','Championship','EFL Championship','soccer_efl_champ')
soccer(16,'Germania D1','Bundesliga','soccer_germany_bundesliga')
soccer(16,'Germania D2','2. Bundesliga','Bundesliga 2','soccer_germany_bundesliga2')
soccer(16,'Italia D1','Serie A','soccer_italy_serie_a')
soccer(16,'Italia D2','Serie B','soccer_italy_serie_b')
soccer(16,'Spania D1','La Liga','LaLiga','soccer_spain_la_liga')
soccer(16,'Spania D2','La Liga 2','LaLiga 2','Liga 2','soccer_spain_la_liga2')
soccer(16,'Portugalia D1','Primeira Liga','soccer_portugal_primeira_liga')
soccer(16,'Scoția D1','Scottish Premiership','soccer_spl')
soccer(16,'Belgia D1','Jupiler Pro League','soccer_belgium_first_div')
soccer(16,'UEFA Champions League','UEFA Champions League','soccer_uefa_champs_league')
soccer(16,'UEFA Europa League','UEFA Europa League','soccer_uefa_europa_league')
soccer(17,'Grecia D1','Super League Greece','soccer_greece_super_league')
soccer(17,'Țările de Jos D1','Eredivisie','soccer_netherlands_eredivisie')
soccer(17,'Turcia D1','Süper Lig','Super Lig','soccer_turkey_super_league')
soccer(17,'România D1','Romania Liga I','soccer_romania_liga_1')
soccer(17,'MLS','MLS','Major League Soccer','soccer_usa_mls')
add('basketball',5,4,'h2h|incl_ot','NBA','NBA','basketball_nba')
add('basketball',5,4,'h2h|incl_ot','WNBA','WNBA','basketball_wnba')
add('icehockey',25,23,'h2h|incl_ot','NHL','NHL','icehockey_nhl')
add('baseball',4,6,'h2h|incl_ot','MLB','MLB','baseball_mlb')
add('americanfootball',19,18,'h2h|incl_ot','NFL','NFL','americanfootball_nfl')

// Anexa 2, decizia 2026-184, descrie categoria scorului. Codul 1N2MA
// (types_resultats.csv) descrie învingătorul sau 1/X/2 la nivel de meci.
// Nomenclatura este tehnică. Nu stabilește drepturi și nu validează decontarea.
export function anjReference(sport:string,league:string,market:string):string{
  const leagues=refs.get(normalize(sport))
  if(!leagues) return 'Necunoscut ANJ · sport neverificat'
  const ref=leagues.get(normalize(league))
  if(!ref) return 'Necunoscut ANJ · competiție sau fază neverificată'
  if(market!==ref.market) return 'Necunoscut ANJ · tip de rezultat sau perioadă neverificată'
  return 'Potrivire documentară ANJ · '+ref.label+' (competiție presupusă, anexa 1, p. '+ref.competitionPage+
    ') · scorul meciului (anexa 2, p. '+ref.resultPage+') · cod tehnic 1N2MA · fără validare juridică'
}
