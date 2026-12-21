import * as sqlite from 'node:sqlite'
import type {Batch,Match,Market,Series,Quote} from './types.ts'

function clean(s:string) { return s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^a-z0-9]/g,'') }
const aliases:Record<string,string>={psg:'parissaintgermain',parissg:'parissaintgermain',olympiquedemarseille:'marseille',olympiquelyonnais:'lyon',asmonaco:'monaco',staderennais:'rennes',lilleosc:'lille',fcnantes:'nantes',rcstrasbourg:'strasbourg',rclens:'lens',ogcnice:'nice'}
function eventKey(m:Match){
  const n=(v:string)=>{const s=clean(v);return Object.hasOwn(aliases,s)?aliases[s]:s||v.trim().toLowerCase()}
  return JSON.stringify([clean(m.sport)||m.sport,n(m.home),n(m.away)])
}
function leagueKey(s:string){
  const k=clean(s)
  const equivalents:Record<string,string>={
    soccerfranceligueone:'ligue1',franceligue1:'ligue1',ligue1mcdonalds:'ligue1',
    soccerfranceliguetwo:'ligue2',franceligue2:'ligue2',soccerenglandepl:'premierleague',
    soccerepl:'premierleague',basketballnba:'nba',icehockeynhl:'nhl',americanfootballnfl:'nfl',
    soccergermanybundesliga:'bundesliga',socceritalyseriea:'seriea',soccerspainlaliga:'laliga'
  }
  return Object.hasOwn(equivalents,k)?equivalents[k]:k||s
}
function joinMarket(old:Market|undefined,next:Market):Market{
  if(!old)return next
  const updated:Market={...old,...next}
  if(old.comparable===false||next.comparable===false||[...old.outcomes].sort().join(';')!==[...next.outcomes].sort().join(';'))updated.comparable=false
  const results={...old.results}
  if(next.results) for(const [k,v] of Object.entries(next.results)){
    if(v==='UNDECIDED')continue
    if(results[k]&&results[k]!=='UNDECIDED'&&results[k]!==v)updated.comparable=false
    results[k]=v
  }
  if(Object.keys(results).length)updated.results=results
  return updated
}
function reasonable(m:Match){
  return m&&m.id&&m.sport&&m.home&&m.away&&Number.isSafeInteger(m.start)&&m.start>0
}
// Node 26 renamed DatabaseSync. The alias keeps earlier v26 releases usable.
const Database=(sqlite as typeof sqlite & {Database?:typeof sqlite.DatabaseSync}).Database??sqlite.DatabaseSync
export class Store{
  db:InstanceType<typeof Database>
  constructor(path:string){
    this.db=new Database(path)
    this.db.exec('PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;')
    this.db.exec([
      'CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, k TEXT, start INTEGER, meta TEXT)',
      'CREATE INDEX IF NOT EXISTS event_lookup ON events(k,start)',
      'CREATE TABLE IF NOT EXISTS links (external TEXT PRIMARY KEY, event TEXT REFERENCES events)',
      'CREATE INDEX IF NOT EXISTS links_event ON links(event)',
      'CREATE TABLE IF NOT EXISTS markets (id INTEGER PRIMARY KEY, event TEXT REFERENCES events, name TEXT, meta TEXT, UNIQUE(event,name))',
      'CREATE TABLE IF NOT EXISTS imports (id INTEGER PRIMARY KEY, source TEXT, received INTEGER, note TEXT, items INTEGER DEFAULT 0)',
      'CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY, source TEXT, endpoint TEXT, started INTEGER, finished INTEGER, status TEXT, credits INTEGER, remaining INTEGER)',
      'CREATE TABLE IF NOT EXISTS quotes (id INTEGER PRIMARY KEY, market INTEGER REFERENCES markets, book TEXT, role TEXT, outcome TEXT, at INTEGER, odds REAL, active INTEGER, phase TEXT, origin TEXT, extra TEXT, batch INTEGER REFERENCES imports, UNIQUE(market,book,outcome,at,origin))',
      'CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, created INTEGER, settings TEXT, summary TEXT)',
      'CREATE TABLE IF NOT EXISTS decisions (run TEXT REFERENCES reports ON DELETE CASCADE, idx INTEGER, detail TEXT, PRIMARY KEY(run,idx))'
    ].join(';'))
  }
  get=(key:string):any=>{
    const row=this.db.prepare('SELECT value FROM state WHERE key=?').get(key)
    return row?JSON.parse(String(row.value)):undefined
  }
  set=(key:string,value:any)=>{
    if(value===undefined){this.db.prepare('DELETE FROM state WHERE key=?').run(key);return}
    this.db.prepare('INSERT OR REPLACE INTO state(key,value) VALUES (?,?)').run(key,JSON.stringify(value))
  }
  tx<T>(fn:()=>T){
    this.db.exec('BEGIN IMMEDIATE')
    try{const r=fn();this.db.exec('COMMIT');return r}
    catch(e){this.db.exec('ROLLBACK');throw e}
  }
  save=(batch:Batch)=>{
    if(!batch.series.length&&!batch.note)return
    const db=this.db
    const find=db.prepare('SELECT event FROM links WHERE external=?')
    const candidates=db.prepare('SELECT id,meta FROM events WHERE k=? AND start BETWEEN ? AND ?')
    const linked=db.prepare('SELECT external FROM links WHERE event=?')
    const insertLink=db.prepare('INSERT OR IGNORE INTO links VALUES (?,?)')
    const findMatch=db.prepare('SELECT meta FROM events WHERE id=?')
    const saveMatch=db.prepare('INSERT INTO events VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET start=excluded.start,meta=excluded.meta')
    const findMarket=db.prepare('SELECT id,meta FROM markets WHERE event=? AND name=?')
    const saveMarket=db.prepare('INSERT INTO markets(event,name,meta) VALUES(?,?,?) ON CONFLICT(event,name) DO UPDATE SET meta=excluded.meta RETURNING id')
    const saveQuote=db.prepare('INSERT INTO quotes(market,book,role,outcome,at,odds,active,phase,origin,extra,batch) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(market,book,outcome,at,origin) DO UPDATE SET active=excluded.active, odds=excluded.odds, extra=excluded.extra, batch=excluded.batch,phase=excluded.phase WHERE active<>excluded.active OR odds<>excluded.odds OR extra<>excluded.extra OR phase<>excluded.phase')
    this.tx(()=>{
      const run=db.prepare('INSERT INTO imports(source,received,note) VALUES(?,?,?)').run(batch.source,Date.now(),batch.note??'').lastInsertRowid
      const seen=new Map<string,string>()
      let changes=0
      for(const {match:m,market,quotes} of batch.series){
        if(!reasonable(m)||!market.id||!market.outcomes.length)throw Error('Eveniment sau piață invalidă, import anulat.')
        let event=seen.get(m.id)
        if(!event){
          const existing=find.get(m.id)
          const k=eventKey(m)
          const nearby=existing?[]:candidates.all(k,m.start-10*60000,m.start+10*60000).filter(c=>{
            const prev:Match=JSON.parse(String(c.meta))
            return leagueKey(prev.league)===leagueKey(m.league)
              && !linked.all(c.id).some(r=>String(r.external).split(':')[0]===m.id.split(':')[0])
          })
          event=String(existing?.event??(nearby.length===1?nearby[0].id:m.id))
          const previous=findMatch.get(event)
          const old=previous?JSON.parse(String(previous.meta)):undefined
          const meta={...old,...m,id:event,finished:!!(old?.finished||m.finished)}
          if(old&&event!==m.id)Object.assign(meta,{start:old.start,league:old.league,home:old.home,away:old.away})
          saveMatch.run(event,k,meta.start,JSON.stringify(meta));insertLink.run(m.id,event)
          seen.set(m.id,event)
        }
        const prev=findMarket.get(event,market.id)
        const merged=joinMarket(prev?JSON.parse(String(prev.meta)):undefined,market)
        const id=saveMarket.get(event,market.id,JSON.stringify(merged))!.id
        for(const q of quotes){
          const {book,role,outcome,at,odds,active,phase,observed,coarse,rowId,...extra}=q
          if(!book||!market.outcomes.includes(outcome)||!Number.isSafeInteger(at)||!Number.isFinite(odds)||active&&odds<=1) throw Error('Cota nu corespunde pieței '+market.id)
          changes+=Number(saveQuote.run(id,book,role,outcome,at,odds,+!!active,phase,coarse??(observed?'observed':'archive'),JSON.stringify(extra),run).changes)
        }
      }
      db.prepare('UPDATE imports SET items=? WHERE id=?').run(changes,run)
    })
  };
  *series():Generator<Series>{
    const rows=this.db.prepare('SELECT m.id,m.meta, e.meta AS event FROM markets m JOIN events e ON e.id=m.event ORDER BY e.start,e.id,m.name')
    const lookup=this.db.prepare('SELECT * FROM quotes WHERE market=? ORDER BY at,id')
    for(const row of rows.iterate()){
      const match:Match=JSON.parse(String(row.event)),market:Market=JSON.parse(String(row.meta))
      const quotes:Quote[]=lookup.all(row.id).map((q:any)=>({
        ...JSON.parse(q.extra),book:q.book,role:q.role,outcome:q.outcome,at:q.at,odds:q.odds,active:!!q.active,phase:q.phase,
        observed:q.origin==='observed',coarse:['open','close'].includes(q.origin)?q.origin:undefined,rowId:q.id
      }))
      yield {match,market,quotes}
    }
  }
  record(id:string,settings:unknown,summary:unknown,decisions:unknown[]){
    this.tx(()=>{
      this.db.prepare('INSERT OR REPLACE INTO reports VALUES(?,?,?,?)').run(id,Date.now(),JSON.stringify(settings),JSON.stringify(summary))
      const insert=this.db.prepare('INSERT INTO decisions VALUES(?,?,?)')
      decisions.forEach((v,i)=>insert.run(id,i,JSON.stringify(v)))
    })
  }
  close(){this.db.close()}
}
