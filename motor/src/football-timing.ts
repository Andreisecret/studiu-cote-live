import {createReadStream,readFileSync,mkdirSync} from 'node:fs'
import {createGunzip} from 'node:zlib'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseCSV} from './football.ts'
import {uncertainty} from './stats.ts'
import {atomic,csv} from './study.ts'

const raw=readFileSync(new URL('../fotbal-utc.json',import.meta.url),'utf8').replaceAll('\r\n','\n')
const hash=createHash('sha256').update(raw).digest('hex')
if(hash!=='7ea38ea6cc9ef0e6e98bdd30881431014273a96a18fa7e182b5a24c74c2ed316')throw Error('Protocol fotbal-utc-1 modificat.')
const c=JSON.parse(raw)
const minute=60000,books:string[]=c.books
const rules=['ecart','impuls','recul'] as const
const sides=['1','X','2']
const iso=(n:number|null)=>n==null?null:new Date(n).toISOString()
const split=Date.parse(c.splitUTC)
type Rule=typeof rules[number]
export type Update={at:number,book:string,prices:number[]}
type Line=Update&{p:number[]}
type Signal={at:number,book:string,shown:number,side:number,value:number}
type Game={id:string,start:number,winner:number}
const valid=(x:Line)=>x.p.length===3
const cost=(x:Line,k:number)=>1/x.prices[(k+1)%3]+1/x.prices[(k+2)%3]
function group(updates:Update[],start:number){
  const byBook=new Map<string,Line[]>(books.map(b=>[b,[]]))
  for(const u of updates){
    if(!(u.at<start&&u.at>=start-(c.from+c.lookback+c.fresh)*minute)||!byBook.has(u.book))continue
    const w=u.prices.map(o=>1/o),total=w.reduce((x,y)=>x+y,0)
    const p=w.length===3&&w.every(x=>x>0&&x<1)&&total>=.98&&total<=1.35?w.map(v=>v/total):[]
    byBook.get(u.book)!.push({...u,p})
  }
  for(const [b,rows] of byBook){
    // Within a minute-level tie keep only the last state in source sequence.
    const distinct=new Map<number,Line>()
    for(const row of rows)distinct.set(row.at,row)
    byBook.set(b,[...distinct.values()].sort((a,b)=>a.at-b.at))
  }
  return byBook
}
type BookMap=ReturnType<typeof group>
function recent(rows:Line[],t:number){
  let i=rows.length-1
  while(i>=0&&rows[i].at>t)i--
  return i>=0&&rows[i].at>=t-c.fresh*minute&&valid(rows[i])?rows[i]:undefined
}
const board=(m:BookMap,t:number)=>[...m.values()].map(l=>recent(l,t)).filter((v):v is Line=>!!v)
function triggers(start:number,series:BookMap){
  const found=new Map<Rule,Signal>()
  const times=new Set<number>()
  for(const rows of series.values())for(const x of rows){
    if(x.at>=start-c.from*minute&&x.at<=start-c.to*minute)times.add(x.at)
  }
  for(const at of [...times].sort((a,b)=>a-b)){
    const now=board(series,at)
    if(now.length<2)continue
    const before=board(series,at-c.lookback*minute)
    for(const rule of rules){
      if(found.has(rule))continue
      let best:Signal|undefined
      for(let side=0;side<3;side++){
        if(rule==='ecart'){
          if(now.length!==4)continue
          for(const row of now){
            const value=now.reduce((n,x)=>n+(x===row?0:x.p[side]/3),0)-1/row.prices[side]
            if(value>=c.edge-1e-10&&(!best||value>best.value))best={at,book:row.book,side,shown:row.prices[side],value}
          }
        }else{
          const moves:number[]=[]
          for(const x of now){
            const previous=before.find(y=>y.book===x.book)
            if(!previous)continue
            const move=(x.p[side]-previous.p[side])*(rule==='impuls'?1:-1)
            if(move>=c.movement-1e-10)moves.push(move)
          }
          if(moves.length<2)continue
          const value=moves.reduce((x,y)=>x+y,0)/moves.length
          const row=now.reduce((a,b)=>a.prices[side]>=b.prices[side]?a:b)
          if(!best||value>best.value)best={at,book:row.book,side,shown:row.prices[side],value}
        }
      }
      if(best)found.set(rule,best)
    }
    if(found.size===rules.length)break
  }
  return found
}
function fill(rows:Line[],t:number,delay:number){
  for(const row of rows){
    if(row.at<=t)continue
    if(!valid(row)||row.at>t+(delay+c.window)*minute)return
    if(row.at>=t+delay*minute)return row
  }
}
function order(game:Game,series:BookMap,rule:Rule,signal:Signal,delay:number){
  const {start,id,winner}=game,{at,book,side,shown,value}=signal
  const by=series.get(book)!
  const buy=fill(by,at,delay)
  const out={id,start:iso(start),lot:start>=split?'control':'explorare',rule,delay,side:sides[side],
    at:iso(at),book,shown,value,entry:iso(buy?.at??null),price:buy?.prices[side]??null,
    target:null as string|null,coverBook:'',exit:null as string|null,price2:null as number|null,price3:null as number|null,
    first:0,second:0,holdReturn:0,paid:0,reason:'Lipsește reconfirmarea'}
  if(!buy)return out
  out.first=c.payout/buy.prices[side]
  out.holdReturn=out.paid=winner===side?c.payout:0
  const target=buy.at+c.hedge*minute
  out.target=iso(target)
  const markets=board(series,target).sort((a,b)=>cost(a,side)-cost(b,side))
  out.reason='Expus'
  if(!markets.length)return out
  out.coverBook=markets[0].book
  const cover=fill(series.get(out.coverBook)!,target,delay)
  if(!cover||cover.at>=start)return out
  out.exit=iso(cover.at)
  out.price2=cover.prices[(side+1)%3]
  out.price3=cover.prices[(side+2)%3]
  out.second=c.payout*cost(cover,side)
  out.paid=c.payout
  out.reason='Acoperit'
  return out
}
type Order=ReturnType<typeof order>
export function timeGame(game:Game,updates:Update[]){
  const series=group(updates,game.start),signals=triggers(game.start,series)
  return [...signals].flatMap(([rule,signal])=>[c.delay,c.longDelay].map(delay=>order(game,series,rule,signal,delay)))
}

export function timeSummary(rows:Order[],fee:number,hold=false){
  const entries=rows.filter(x=>x.entry)
  const pairs=entries.map(x=>{
    const amount=x.first+(hold?0:x.second)
    const bets=amount*(1+fee),profit=(hold?x.holdReturn:x.paid)-bets
    return {profit,bets}
  })
  const num=pairs.length,cost=pairs.reduce((s,x)=>s+x.bets,0)
  const net=pairs.reduce((s,x)=>s+x.profit,0)
  const covered=hold?0:entries.filter(x=>x.exit).length
  const {low,high}=uncertainty(pairs,c.bootstrap,false)
  return {fee,mode:hold?'păstrare':'acoperire',signals:rows.length,entries:num,covered,exposed:num-covered,
    paid:cost,charges:cost*fee/(1+fee),net:num?net:null,roi:cost?net/cost:null,low,high}
}
export async function timing(root:string){
  const dir=join(root,'date','long-history'),out=join(root,'rapoarte')
  const games=new Map<string,Game>(),done=new Set<string>(),journal:Order[]=[]
  for(const row of readFileSync(join(dir,'matches.csv'),'utf8').split(/\r?\n/)){
    if(!/^\d+,/.test(row))continue
    const cells=row.includes('"')?parseCSV(row)[0]:row.split(',')
    const [id,ts,,,,h,a]=cells,start=Date.parse(ts)
    if(!Number.isFinite(start)||!/^\d+$/.test(h)||!/^\d+$/.test(a))continue
    // Keep an embargo between the last exploratory settlement and first validation signal.
    if(start>=split-12*3600000&&start<split)continue
    if(games.has(id))throw Error('ID duplicat')
    games.set(id,{id,start,winner:+h>+a?0:+h===+a?1:2})
  }
  let id='',n=0,updates:Update[]=[]
  function flush(){
    const game=games.get(id)
    if(!game)return
    if(done.has(id))throw Error('Meci duplicat în arhivă')
    done.add(id);journal.push(...timeGame(game,updates))
  }
  for await(const row of createInterface({input:createReadStream(join(dir,'odds_1x2.csv.gz')).pipe(createGunzip({chunkSize:131072})),crlfDelay:Infinity})){
    if(!/^\d+,/.test(row))continue
    const f=row.split(',')
    if(f[0]!==id){flush();updates=[];id=f[0]}
    n++
    const game=games.get(id)
    if(!game||!['open','prematch','close'].includes(f[7]))continue
    const at=Date.parse(f[2])
    if(at>=game.start-(c.from+c.lookback+c.fresh)*minute&&at<game.start)
      updates.push({at,book:f[1].toLowerCase(),prices:[+f[4],+f[5],+f[6]]})
  }
  flush()
  const summary=[]
  for(const lot of ['explorare','control']){
    const count=[...games.values()].filter(x=>(x.start<split)===(lot==='explorare')).length
    for(const rule of rules)for(const delay of [c.delay,c.longDelay]){
      const group=journal.filter(x=>x.lot===lot&&x.rule===rule&&x.delay===delay)
      for(const fee of [c.fee,0,c.stress])for(const hold of [false,true])summary.push({lot,rule,delay,games:count,...timeSummary(group,fee,hold)})
    }
  }
  mkdirSync(out,{recursive:true})
  const meta={source:'https://www.kaggle.com/datasets/archangel0x01/football-odds-movements-2018-2026',
    license:'MIT',author:'archangel0x01',protocol:hash,config:c,games:games.size,updates:n,seen:done.size}
  atomic(join(out,'fotbal-utc.json'),JSON.stringify({meta,summary},null,2))
  csv(join(out,'fotbal-utc.csv'),summary)
  csv(join(out,'jurnal-fotbal-utc.csv'),journal)
  return {games:games.size,updates:n}
}
if(import.meta.main)console.log(await timing(fileURLToPath(new URL('../',import.meta.url))))