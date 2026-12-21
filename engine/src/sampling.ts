import type {PapiDefinition} from './papiModel.ts'
import type {Store} from './store.ts'
import type {Match} from './types.ts'

type Fixture={fixtureId:string;sportId:number;match:Match}
export type Candidate=Fixture & {
  marketId:string; outcomeIds:string[]; market:string; definition:PapiDefinition
}

// Excluderi fixe, definite înaintea extinderii eșantionului. O reluare trebuie
// să dea aceiași candidați chiar dacă între timp au fost descărcate cotele.
const pilot=new Set(['id1100013273719948','id1500023472909962'])
const priorities=[
  {sportId:11,sport:'basketball',league:'NBA'},
  {sportId:15,sport:'icehockey',league:'NHL'},
  {sportId:14,sport:'americanfootball',league:'NFL'},
  {sportId:10,sport:'soccer',league:''}
]
const clean=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]/g,'')
const leagues=new Set(['Premier League','Bundesliga','Serie A','Ligue 1','La Liga',
  'Eredivisie','Primeira Liga','Süper Lig','Jupiler Pro League'].map(clean))
const aliases=new Map(Object.entries({
  parissaintgermain:'parissg',psg:'parissg',olympiquedemarseille:'marseille',
  olympiquelyonnais:'lyon',asmonaco:'monaco',ogcnice:'nice',fcnantes:'nantes',
  manchesterunited:'manunited',manchestercity:'mancity',tottenhamhotspur:'tottenham',
  frosinonecalcio:'frosinone',laziorome:'lazio',uslecce:'lecce',intermilano:'inter',
  sctelstar:'telstar',willemiitilburg:'willemii',
  amedsportiffaaliyetler:'amedspor',goztepeizmir:'goztep',kasimpasaistanbul:'kasimpasa',
  fenerbahceistanbul:'fenerbahce'
}))
function club(s:string){
  const k=clean(s)
  return aliases.get(k)??k
}

// Mai multe țări folosesc aceeași denumire de campionat în catalog.
// Verificăm ambele cluburi în metadatele Football-Data, fără scoruri sau cote.
function clubIndex(db:Store){
  const clubs=new Map<string,Set<string>>()
  const rows=db.db.prepare(`SELECT DISTINCT json_extract(meta,'$.league') AS league,
    json_extract(meta,'$.home') AS home, json_extract(meta,'$.away') AS away
    FROM events WHERE id GLOB 'fd:*' AND json_extract(meta,'$.sport')='soccer'`)
  for(const row of rows.iterate()){
    const league=clean(String(row.league))
    if(!leagues.has(league))continue
    if(!clubs.has(league))clubs.set(league,new Set())
    clubs.get(league)!.add(club(String(row.home))).add(club(String(row.away)))
  }
  return clubs
}

export function definitionFor(markets:PapiDefinition[],sportId:number){
  const soccer=sportId===10
  const names=soccer?['1','X','2']:['1','2']
  const eligible=markets.filter(d=>d?.sportId===sportId && d.playerProp===false
    && (d.handicap??0)===0 && Number.isSafeInteger(d.marketId) && d.marketId>0
    && d.marketLength===names.length && d.outcomes?.length===names.length
    && names.every(name=>d.outcomes.some(o=>o.outcomeName===name))
    && (soccer
      ? d.period==='fulltime' && d.marketType==='1x2' && clean(d.marketName)==='fulltimeresult'
      : d.period==='result' && d.marketType==='moneyline' && /^winnerinclovertime(andpenalties)?$/.test(clean(d.marketName))))
  if(eligible.length!==1)return
  const definition=eligible[0]
  const ids=names.map(name=>definition.outcomes.find(o=>o.outcomeName===name)!.outcomeId)
  if(new Set(ids).size!==names.length || !ids.every(id=>Number.isSafeInteger(id)&&id>0))return
  return {definition,marketId:String(definition.marketId),outcomeIds:ids.map(String),
    market:soccer?'1x2|reg':'h2h|incl_ot'}
}

/** Un singur candidat per meci. Citim exclusiv catalogul, arhiva și identitatea echipelor. */
export function candidates(db:Store,bulk=false):Candidate[]{
  const markets=db.get('papi:catalog')?.markets
  if(!Array.isArray(markets))return []
  const definitions=new Map(priorities.map(p=>[p.sportId,definitionFor(markets,p.sportId)]))
  const clubs=clubIndex(db)
  const seen=new Set(pilot)
  const selected:Candidate[]=[]
  const archives=db.db.prepare("SELECT key,value FROM state WHERE key GLOB 'papi:fixtures:archive:*' ORDER BY key")
  for(const row of archives.iterate()){
    if(!bulk && String(row.key).startsWith('papi:fixtures:archive:lot-'))continue
    const fixtures=JSON.parse(String(row.value))?.items
    if(!Array.isArray(fixtures))continue
    for(const {fixtureId,sportId,match} of fixtures as Fixture[]){
      const def=definitions.get(sportId)
      if(!def||!fixtureId||seen.has(fixtureId)||match?.id!=='papi:'+fixtureId||match.finished!==true)continue
      if(![match.start,match.actualStart,match.end].every(v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0)
        || match.end!<=match.actualStart! || !match.home || !match.away || !match.league)continue
      const category=priorities.find(p=>p.sportId===sportId && p.sport===match.sport)
      if(!category)continue
      if(category.league){
        if(match.league!==category.league)continue
      }else{
        const teams=clubs.get(clean(match.league))
        if(!teams?.has(club(match.home))||!teams.has(club(match.away)))continue
      }
      seen.add(fixtureId)
      selected.push({fixtureId,sportId,match,...def})
    }
  }
  // La aceeași oră programată alternăm sporturile în ordinea NBA, NHL, NFL,
  // fotbal. ID-ul departajează meciurile fără să depindă de ordinea importului.
  selected.sort((a,b)=>a.match.start-b.match.start||a.fixtureId.localeCompare(b.fixtureId))
  const counts=new Map<string,number>()
  return selected.map(c=>{
    const key=c.match.start+'|'+c.sportId
    const round=counts.get(key)??0
    counts.set(key,round+1)
    return {c,round,priority:priorities.findIndex(p=>p.sportId===c.sportId)}
  }).sort((a,b)=>a.c.match.start-b.c.match.start||a.round-b.round||a.priority-b.priority).map(x=>x.c)
}
