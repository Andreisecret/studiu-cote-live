import {existsSync} from 'node:fs'
import {join} from 'node:path'
import * as sqlite from 'node:sqlite'
import type {Market,Match} from './types.ts'

const Database=(sqlite as typeof sqlite & {Database?:typeof sqlite.DatabaseSync}).Database??sqlite.DatabaseSync
type Final={winner:'H'|'D'|'A';id:string}
type League={name:string;prefix:string;division:string;teams:Map<string,string>}
const leagues=new Map<string,League>()
const name=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/ı/g,'i').replace(/[^a-z0-9]/g,'')
function register(prefix:string,division:string,league:string,provider:string,clubs:Record<string,string[]>){
  const teams=new Map<string,string>()
  for(const [club,aliases] of Object.entries(clubs)){
    for(const alias of aliases)teams.set(name(alias),name(club))
  }
  const item={prefix,division,name:league,teams}
  leagues.set(name(league),item)
  leagues.set(name(provider),item)
}

// Aliasuri explicite, valabile exclusiv în competiția respectivă.
register('id10000018','E1','Championship','Championship',{
  Blackburn:['Blackburn Rovers'],Norwich:['Norwich City'],Millwall:['Millwall FC'],
  QPR:['Queens Park Rangers'],Wolves:['Wolverhampton Wanderers'],Swansea:['Swansea City'],
  Bolton:['Bolton Wanderers'],'West Brom':['West Bromwich Albion'],Cardiff:['Cardiff City'],
  Wrexham:['Wrexham AFC'],Charlton:['Charlton Athletic'],Birmingham:['Birmingham City'],
  Burnley:['Burnley FC'],Derby:['Derby County'],Lincoln:['Lincoln City'],Middlesbrough:['Middlesbrough FC'],
  Portsmouth:['Portsmouth FC'],Preston:['Preston North End'],Southampton:['Southampton FC'],
  Stoke:['Stoke City'],Watford:['Watford FC'],WestHam:['West Ham United']
})
register('id10000044','D2','2. Bundesliga','2. Bundesliga',{
  Bielefeld:['Arminia Bielefeld'],Kaiserslautern:['1 FC Kaiserslautern'],
  Magdeburg:['1 FC Magdeburg'],Nurnberg:['1 FC Nuremberg','1 FC Nürnberg'],
  Braunschweig:['Eintracht Braunschweig'],Karlsruhe:['Karlsruher SC'],
  Hertha:['Hertha BSC','Hertha BSC Berlin'],Darmstadt:['SV Darmstadt 98'],Hannover:['Hannover 96'],
  Heidenheim:['1. FC Heidenheim'],Dresden:['Dynamo Dresden'],Cottbus:['Energie Cottbus'],
  StPauli:['FC St. Pauli'],Wolfsburg:['VFL Wolfsburg'],Osnabruck:['VfL 1899 Osnabruck'],Bochum:['VfL Bochum']
})
register('id10000185','G1','Super League Greece','Super League',{
  Kalamata:['PAE PS Kalamata'],Panetolikos:['Panaitolikos Agrinio'],Iraklis:['POT Iraklis'],
  Aris:['Aris Thessaloniki'],Levadeiakos:['APO Levadiakos FC'],AsterasTripolis:['Asteras Tripolis FC'],
  Atromitos:['Atromitos Athinon'],Olympiakos:['Olympiacos Piraeus'],AEK:['AEK Athens'],VolosNFC:['Volos NPS'],
  Kifisia:['AE Kifisia FC'],PAOK:['PAOK Thessaloniki'],Panathinaikos:['Panathinaikos Athens']
})
register('id10000036','SC0','Scottish Premiership','Premiership',{
  DundeeUnited:['Dundee United FC'],StMirren:['St Mirren FC'],Falkirk:['Falkirk FC'],
  Aberdeen:['Aberdeen FC'],Kilmarnock:['Kilmarnock FC'],Dundee:['Dundee FC'],
  Hearts:['Heart of Midlothian','Heart of Midlothian FC'],Motherwell:['Motherwell FC'],
  Hibernian:['Hibernian FC'],Rangers:['Glasgow Rangers'],Celtic:['Celtic Glasgow'],StJohnstone:['St. Johnstone FC']
})
register('id10000054','SP2','La Liga 2','LaLiga 2',{
  Andorra:['FC Andorra'],Mallorca:['RCD Mallorca'],Castellon:['CD Castellon'],Eibar:['SD Eibar'],
  Granada:['Granada CF'],Tenerife:['CD Tenerife','Tenerife CD'],Almeria:['UD Almeria'],
  Albacete:['Albacete Balompie'],Leganes:['CD Leganes'],Ceuta:['AD Ceuta','AD Ceuta FC'],
  Burgos:['Burgos CF'],Sabadell:['CE Sabadell FC'],Cadiz:['Cadiz CF'],Eldense:['Club Deportivo Eldense'],
  Cordoba:['Cordoba CF'],Girona:['Girona FC'],CeltaB:['RC Celta Fortuna'],Oviedo:['Real Oviedo'],
  SociedadB:['Real Sociedad San Sebastian B'],Valladolid:['Real Valladolid'],
  SpGijon:['Sporting Gijon'],LasPalmas:['UD Las Palmas']
})
register('id10000038','B1','Jupiler Pro League','Pro League',{
  Genk:['KRC Genk'],Kortrijk:['KV Kortrijk'],Antwerp:['Royal Antwerp FC'],
  Beveren:['SK Beveren'],CercleBrugge:['Cercle Brugge KSV'],
  Waregem:['SV Zulte Waregem'],Standard:['Standard Liege'],Gent:['KAA Gent'],
  Westerlo:['KVC Westerlo'],Anderlecht:['RSC Anderlecht'],Charleroi:['Royal Charleroi SC'],
  StTruiden:['St. Truidense VV'],StGilloise:['Union Saint-Gilloise'],Mechelen:['Yellow-Red KV Mechelen']
})
register('id10000052','T1','Süper Lig','Super Lig',{
  Corum:['Corum FK'],Amedspor:['Amed Sportif Faaliyetler'],Erzurumspor:['Erzurumspor FK'],
  Kasimpasa:['Kasimpasa Istanbul'],Eyupspor:['Eyupspor Istanbul'],Galatasaray:['Galatasaray Istanbul'],
  Genclerbirligi:['Genclerbirligi SK','Genclerbirligi Ankara'],Besiktas:['Besiktas Istanbul'],
  Rizespor:['Caykur Rizespor'],Fenerbahce:['Fenerbahce Istanbul'],Gaziantep:['Gaziantep FK'],
  Goztep:['Goztepe Izmir'],Buyuksehyr:['Istanbul Basaksehir']
})

function key(m:Match){
  if(m.sport!=='soccer'||!Number.isSafeInteger(m.start)||m.start<=0||!m.id||!m.league||!m.home||!m.away)return
  const league=leagues.get(name(m.league))
  if(!league)return
  const external=m.id.replace(/^papi:/,'')
  if((m.id.startsWith('papi:')||/^id\d+$/.test(external))&&!external.startsWith(league.prefix))return
  if(m.id.startsWith('fd:')&&m.id.split(':')[2]!==league.division)return
  const club=(s:string)=>league.teams.get(name(s))??name(s)
  const home=club(m.home),away=club(m.away)
  if(home&&away&&home!==away)return JSON.stringify([league.name,m.start,home,away])
}

/** Un singur candidat după liga, ora UTC programată și ordinea echipelor.
 * Nu citim decontarea până la identificarea unică a meciului. */
export function indexFinals(db:InstanceType<typeof Database>){
  const rows=db.prepare(`SELECT e.id,e.meta AS game,m.meta AS market FROM events e
    LEFT JOIN markets m ON m.event=e.id AND m.name='1x2|reg' WHERE e.id GLOB 'fd:*'`)
  const index=new Map<string,{id:string;data:string}|undefined>()
  for(const r of rows.iterate()){
    const m:Match=JSON.parse(String(r.game))
    const k=key(m)
    if(!k)continue
    const eligible=m.id===r.id&&m.finished===true&&typeof r.market==='string'
    index.set(k,eligible&&!index.has(k)?{id:m.id,data:String(r.market)}:undefined)
  }
  return (m:Match):Final|undefined=>{
    if(m.finished!==true)return
    const k=key(m)
    if(!k)return
    const candidate=index.get(k)
    if(!candidate)return
    const market:Market=JSON.parse(candidate.data)
    if(market.id!=='1x2|reg'||market.comparable===false||!market.results||
      !Array.isArray(market.outcomes)||market.outcomes.slice().sort().join(',')!=='A,D,H')return
    const sides=['H','D','A'] as const
    const win=sides.find(s=>market.results![s]==='WIN')
    if(win&&sides.every(s=>s===win||market.results![s]==='LOSE'))return {winner:win,id:candidate.id}
  }
}

export function nicheFinals(root:string):(m:Match)=>Final|undefined{
  const path=join(root,'date','cote.sqlite')
  if(!existsSync(path))return ()=>undefined
  const db=new Database(path,{readOnly:true})
  try{return indexFinals(db)}finally{db.close()}
}
