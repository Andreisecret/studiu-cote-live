// Protocol stabilit înainte de consultarea cotelor sau rezultatelor.
// Interval UTC [8 decembrie, 16 decembrie 2026), doar fotbal, meci încheiat
// și ore de început efectiv și final verificate. Identificăm ligile prin nume
// ȘI prefixul catalogului local OddsPapi. Evităm omonimele din alte țări.
// În interiorul fiecărei ligi ordonăm după ora programată, apoi după ID.
// Alegem câte un meci din fiecare ligă în ordinea de mai jos, repetând până
// la 35 de partide sau epuizare. Fără condiții pe cotă, acoperire sau rezultat.
// Lista se scrie înaintea istoricului. Păstrăm inclusiv arhivele fără cote.
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {api,definitions} from './oddspapi.ts'
import {collectFootball} from './football.ts'
import {papiMatch,papiSeries} from './papiModel.ts'
import {definitionFor,type Candidate} from './sampling.ts'
import type {Context,Quote,Series,Match} from './types.ts'
import type {Store} from './store.ts'

const from='2026-12-08T00:00:00Z',to='2026-12-16T00:00:00Z'
export const leagues=[
  ['id10000018','Championship'],       // Anglia
  ['id10000044','2. Bundesliga'],      // Germania
  ['id10000185','Super League'],       // Grecia
  ['id10000036','Premiership'],        // Scoția
  ['id10000054','LaLiga 2'],           // Spania
  ['id10000038','Pro League'],         // Belgia
  ['id10000052','Super Lig']           // Turcia
] as const
const books=['unibet.fr','kalshi','polymarket']
const safe=(s:string)=>/^id10\d+$/.test(s)
const slot=(fixtureId:string,m:Match)=>leagues.findIndex(([prefix,name])=>
  fixtureId.startsWith(prefix)&&m.league===name)
const valid=(id:string,m:Match)=>safe(id)&&m.id==='papi:'+id&&m.sport==='soccer'&&m.finished===true&&
  m.start>=Date.parse(from)&&m.start<Date.parse(to)&&Number.isSafeInteger(m.actualStart)&&
  Number.isSafeInteger(m.end)&&m.end!>m.actualStart!&&m.actualStart!>0&&slot(id,m)>=0
type Item={fixtureId:string;sportId:number;match:Match}
function save(path:string,b:Buffer|string){
  writeFileSync(path+'.tmp',b)
  renameSync(path+'.tmp',path)
}

export function nicheDefinition(db:Store){
  const catalog=db.get('papi:catalog')?.markets
  const def=Array.isArray(catalog)&&definitionFor(catalog,10)
  if(!def||def.market!=='1x2|reg'||def.marketId!=='101'||def.outcomeIds.join(',')!=='101,102,103')
    throw Error('Lipsește definiția 1X2 regulamentară 101 (101, 102, 103). Verifică sursa și rulează niche-prepare.')
  return def
}
export function selectNiche(items:Item[],db:Store):Candidate[]{
  const def=nicheDefinition(db)
  const pool=leagues.map(()=>[] as Candidate[])
  const seen=new Set<string>()
  for(const {fixtureId,sportId,match} of items){
    if(sportId!==10||!valid(fixtureId,match)||seen.has(fixtureId))continue
    seen.add(fixtureId)
    pool[slot(fixtureId,match)].push({fixtureId,sportId,match,...def})
  }
  for(const list of pool)list.sort((a,b)=>a.match.start-b.match.start||a.fixtureId.localeCompare(b.fixtureId))
  const out:Candidate[]=[]
  for(let i=0;i<Math.max(...pool.map(l=>l.length));i++)for(const list of pool){
    if(list[i])out.push(list[i])
    if(out.length===35)return out
  }
  return out
}

type Client=ReturnType<typeof api>
async function plan(ctx:Context,db:Store,client:Client,path:string):Promise<Candidate[]>{
  if(existsSync(path))return JSON.parse(readFileSync(path,'utf8'))
  nicheDefinition(db)
  const key='papi:fixtures:archive:lot-nisa-'+from+'-10'
  let items:Item[]|undefined=ctx.get(key)?.items
  if(!items){
    if(!client.canCharge())throw Error('Rezerva de cereri nu permite încărcarea catalogului.')
    const raw=await client.request('fixtures',{sportId:'10',from,to,statusId:'2',language:'en'})
    if(!Array.isArray(raw))throw Error('Catalog de meciuri indisponibil.')
    items=[]
    for(const f of raw){
      const match=papiMatch(f)
      if(match&&Number(f.sportId)===10&&match.finished&&match.start>=Date.parse(from)&&match.start<Date.parse(to))
        items.push({fixtureId:String(f.fixtureId),sportId:10,match})
    }
    ctx.set(key,{at:ctx.now(),items})
  }
  const list=selectNiche(items,db)
  ctx.log(items.length+' partide de fotbal în catalog, '+list.length+' selectate.')
  if(list.length<35)throw Error('Mai puțin de 35 de meciuri eligibile. Catalogul rămâne salvat local.')
  save(path,JSON.stringify(list,null,2))
  return list
}

export function parseNiche(c:Candidate,data:any,outcomeId:string,requested:string[]){
  if(data===undefined)throw Error('Istoric indisponibil.')
  const raw=data?.[c.fixtureId]??data
  if(raw&&(!raw.bookmakers||String(raw.fixtureId??c.fixtureId)!==c.fixtureId))throw Error('Meci sau istoric OddsPapi neconform.')
  const filtered=Object.fromEntries(Object.entries(raw?.bookmakers??{}).filter(([b])=>books.includes(b)&&requested.includes(b)))
  const parsed=papiSeries(c.match,new Map([[c.marketId,c.definition]]),{bookmakers:filtered},null)
  const side=['H','D','A'][c.outcomeIds.indexOf(outcomeId)]
  const rows=parsed.series.filter(s=>s.market.id==='1x2|reg'&&s.market.comparable).flatMap(s=>s.quotes)
  return rows.filter(q=>q.outcome===side&&requested.includes(q.book))
}

function validatePilot(all:Candidate[]){
  if(!Array.isArray(all)||all.length!==35||new Set(all.map(c=>c.fixtureId)).size!==35||
    all.some(c=>c.sportId!==10||!valid(c.fixtureId,c.match)||c.market!=='1x2|reg'||
      c.marketId!=='101'||c.outcomeIds.join(',')!=='101,102,103'))
    throw Error('Lotul pilot trebuie să conțină exact 35 de partide distincte pe piața 1X2 regulamentară.')
}

export function readPilot(root:string):Candidate[]{
  const dir=join(root,'date','nisa'),path=join(dir,'lot.json')
  if(!existsSync(path))throw Error('Lipsește lotul pilot. Rulează mai întâi niche-prepare.')
  const pilot:Candidate[]=JSON.parse(readFileSync(path,'utf8'))
  validatePilot(pilot)
  if(pilot.some(c=>!existsSync(join(dir,c.fixtureId,'series.gz'))))
    throw Error('Arhiva pilot este incompletă. Reia niche-prepare înainte de lotul extins.')
  return pilot
}

export async function prepareNiche(ctx:Context,db:Store,key:string,root:string,reserve:number){
  if(!key.trim())throw Error('Lipsește ODDSPAPI_KEY.')
  const imported=()=>db.get('fd:2627')?.hash&&db.db.prepare(
    "SELECT 1 FROM markets WHERE name='1x2|reg' AND event GLOB 'fd:2627:*' LIMIT 1").get()
  if(!imported())await collectFootball(ctx,join(root,'date','cache'),['2627'])
  ctx.signal.throwIfAborted()
  if(!imported())throw Error('Lipsesc rezultatele Football-Data 2026/27. Reia niche-prepare după disponibilitatea arhivei.')
  await fetchNiche(ctx,db,key,root,reserve,35,true)
  readPilot(root)
  ctx.log('Pilot complet · 35 de arhive. Urmează niche500-fetch 530.')
}

export async function fetchNiche(ctx:Context,db:Store,key:string,root:string,reserve:number,max:number,prepare=false){
  if(!Number.isInteger(max)||max<1||max>35)throw Error('Selectează între 1 și 35 de meciuri.')
  const dir=join(root,'date','nisa')
  mkdirSync(dir,{recursive:true})
  const path=join(dir,'lot.json')
  const client=api(ctx,key,reserve,{fixtures:1,markets:prepare?1:0})
  const available=await client.account()
  if(!books.every(b=>available.includes(b)))throw Error('Nu este confirmat accesul gratuit la cele trei surse.')
  if(prepare&&!db.get('papi:catalog'))await definitions(ctx,client)
  if(prepare)nicheDefinition(db)
  const all=await plan(ctx,db,client,path)
  validatePilot(all)
  const pending=all.filter(c=>!existsSync(join(dir,c.fixtureId,'series.gz'))).slice(0,max)
  ctx.log('Ligi în lot · '+leagues.map(([,name])=>name+' '+all.filter(c=>c.match.league===name).length).join(' · '))
  ctx.log('Istoric gratuit · '+pending.length+' de meciuri rămase pentru această rulare.')
  let single=false
  for(const [i,c] of pending.entries()){
    ctx.signal.throwIfAborted()
    const base=join(dir,c.fixtureId)
    mkdirSync(base,{recursive:true})
    const quotes:Quote[]=[]
    for(const outcomeId of c.outcomeIds){
      const pull=async (group:string[])=>{
        const data=await client.request('historical-odds',{fixtureId:c.fixtureId,outcomeId,bookmakers:group.join(',')})
        return parseNiche(c,data,outcomeId,group)
      }
      if(!single){
        try{
          const batch=await pull(books)
          quotes.push(...batch)
          continue
        }catch(e){
          if(!/HTTP (400|413|422) pentru historical-odds/.test(String(e)))throw e
          single=true
          ctx.log('Furnizorul cere cereri de istoric separate pe sursă.')
        }
      }
      for(const b of books)quotes.push(...await pull([b]))
    }
    quotes.sort((a,b)=>a.at-b.at||Number(b.active)-Number(a.active))
    const s:Series={match:c.match,market:{id:'1x2|reg',comparable:true,outcomes:['H','D','A']},quotes}
    save(join(base,'series.gz'),gzipSync(JSON.stringify(s),{level:2}))
    ctx.log((i+1)+'/'+pending.length+' · '+c.match.league+' · '+c.match.home+' – '+c.match.away+' · '+
      books.map(b=>b+' '+quotes.filter(q=>q.book===b).length).join(' · '))
  }
}
