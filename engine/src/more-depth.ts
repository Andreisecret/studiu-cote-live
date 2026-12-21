// Separate research samples. All inputs are local exports from CC BY 4.0
// archives. No platform access, accounts, API credentials or order placement.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gunzipSync,gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import type {Book} from './order-tests.ts'
import {readHistory,reconstruct,good} from './depth.ts'

const dir=fileURLToPath(new URL('../date/depth-more/',import.meta.url))
const licence='https://creativecommons.org/licenses/by/4.0/'
const source='https://github.com/DineshKumar8399/polymarket-orderbook-dataset/releases/tag/data-2026-09-13'
const attribution='Polymarket Order Book Dataset (2026), Dinesh Gopalakrishnan. CC BY 4.0. https://github.com/DineshKumar8399/polymarket-orderbook-dataset'
// Marketlens CC BY 4.0 https://github.com/marketlenstrade/polymarket-historical-data
// Each folder holds markets.csv, snapshots.csv and the compact Parquet for
// every moneyline row. UFC event names contain quoted commas.
const samples={
  cs:{folder:'counter-strike-2026-09-10',sport:'Counter-Strike',digest:'d879652254851c4896eb65d1beff1caf823bf987c91911039289f2a98ccefece'},
  ufc:{folder:'ufc-330-2026-08-16',sport:'UFC',digest:'301de4fbb8123adde85bd73b316b4defa89a20c7a3feecc701f285cc2a75b1ae'}
}
export function sampleBooks(tag:keyof typeof samples):(Book&{reconciliate:number})[]{
  const {sport,digest}=samples[tag]
  const files=new Map<string,Buffer>()
  function get(name:string){
    const data=readFileSync(join(dir,tag,name))
    files.set(name,data)
    return data
  }
  const rows=get('markets.csv').toString().split(/\r?\n/).filter(s=>s.includes(',moneyline,'))
  const markets=rows.map(s=>{
    const rec=s.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(v=>v.replace(/^"|"$/g,'').replaceAll('""','"'))
    const [id,,,event,,,outcomes,,from,,until,,,,name]=rec
    if(rec.length!==15||rec[4]!=='moneyline'||!/^[a-f0-9-]{36}$/.test(id)||
      name!=='history-'+id+'-compact.parquet'||outcomes.split('|').length!==2||!(Date.parse(from)<Date.parse(until)))
      throw Error('Contract Marketlens incompatibil.')
    return {id,event,from,until,team:outcomes.split('|')[0],data:get(name),refs:new Map<number,string[]>()}
  })
  const byId=new Map(markets.map(m=>[m.id,m]))
  if(byId.size!==markets.length||new Set(markets.map(x=>x.event+x.from)).size!==markets.length)
    throw Error('Contract Marketlens duplicat.')
  for(const s of lines(get('snapshots.csv').toString())){
    const m=byId.get(s.slice(0,36))
    if(!m)continue
    const fields=s.split(',')
    m.refs.set(+fields[2],fields)
  }
  const hash=createHash('sha256')
  for(const name of [...files.keys()].sort())hash.update(name).update(files.get(name)!)
  if(hash.digest('hex')!==digest)throw Error('Fișiere Marketlens modificate.')
  return markets.flatMap(({id,event,from,until,team,data,refs})=>{
    // Exclude markets with no two-sided uncrossed price for reconciliation.
    if(![...refs.values()].some(x=>+x[3]>0&&+x[4]<1&&+x[3]<+x[4]))return []
    const replay=reconstruct(readHistory(data),refs)
    const start=Date.parse(from),end=Date.parse(until)
    const frames=replay.frames.filter(f=>f.at>=start&&f.at<end)
    if(!frames.some(good))return []
    return [{sport,meci:event,start_utc:from,selectie:team,market_id:id,frames,reconciliate:replay.verified}]
  })
}
// pmxt via Joseph3222, 2026-06-27, CC BY 4.0. Times rounded UP to minute end.
// https://huggingface.co/datasets/Joseph3222/polymarket-orderbook
// Marketlens CC BY 4.0, used solely for identifiers, opening and resolution.
// https://huggingface.co/datasets/marketlens/polymarket-resolved-markets
export const pmxtSQL=`
SET TimeZone='UTC';
SET threads=3;
SET memory_limit='600MB';
SET temp_directory='tmp';
CREATE TEMP TABLE ids AS SELECT market_id,token_ids[1] AS token,series_slug,question,open_time_ms,resolved_at_ms,outcome_names[1] AS selection FROM 'resolved.parquet' WHERE category='Sports' AND subtype='moneyline' AND len(outcome_names)=2 AND len(token_ids)=2 AND outcome_names[1] NOT IN ('Yes','No') AND resolved_at_ms>1782518400000 AND open_time_ms IS NOT NULL AND series_slug IN ('atp','wta','mlb','ufc') QUALIFY count(*) OVER(PARTITION BY question,open_time_ms)=1;
INSERT INTO ids SELECT x.market_id,x.token_ids[1],x.series_slug,substr(d.question,6,length(d.question)-20),x.open_time_ms,x.resolved_at_ms,split_part(substr(d.question,6),' vs. ',1) FROM 'resolved.parquet' x JOIN 'resolved.parquet' d USING(series_slug,open_time_ms) WHERE d.question LIKE 'Will % vs. % end in a draw?' AND x.series_slug='soccer-fifwc' AND starts_with(x.question,'Will ' || split_part(substr(d.question,6),' vs. ',1) || ' win on ') AND x.outcome_names[1]='Yes' AND x.resolved_at_ms>1782518400000 QUALIFY count(*) OVER(PARTITION BY x.market_id)=1;
CREATE TEMP TABLE fit AS SELECT series_slug,question,market_id,open_time_ms,selection,resolved_at_ms,(minute_ts+60)*1000 AS observed,best_bid,best_ask,CAST(json_extract(bids_json,'$[0][1]') AS DOUBLE) AS bid_size,CAST(json_extract(asks_json,'$[0][1]') AS DOUBLE) AS ask_size,CAST(json_extract(bids_json,'$[0][0]') AS DOUBLE) AS bid,CAST(json_extract(asks_json,'$[0][0]') AS DOUBLE) AS ask FROM 'pmxt.parquet' p JOIN ids i ON p.asset_id=i.token AND p.condition_id=i.market_id WHERE (minute_ts+60)*1000 < i.resolved_at_ms;
COPY (SELECT * FROM fit ORDER BY market_id,observed) TO 'pmxt60.csv.gz' (DELIMITER '|', HEADER false, COMPRESSION gzip);
`
export function moreBooks():Book[]{
  const books=new Map<string,Book>()
  const csv=input('pmxt60.csv.gz','158013d95ee4baa75a3c1e6558d6f64d333d175346f587c25379877049afae18')
  for(const s of lines(csv)){
    const [series,meci,id,start,selectie,resolution,time,b,a,bs,as,p,q]=s.split('|')
    if(!books.has(id))books.set(id,{
      sport:series==='soccer-fifwc'?'Fotbal':'UFC',meci,market_id:id,start_utc:new Date(+start).toISOString(),
      selectie,frames:[]
    })
    const frames=books.get(id)!.frames,prev=frames.at(-1),at=+time
    if(at>=+resolution||!Number.isSafeInteger(at)||at%60000!==0||prev&&prev.at>=at||+p!==+b||+q!==+a)
      throw Error('Cotații PMXT neconforme.')
    const ok=+b>0&&+a<1&&+b<+a&&+bs>0&&+as>0
    const epoch=(prev?.epoch??0)+Number(!ok||!!prev&&at-prev.at>90000)
    frames.push({at,bid:+b,ask:+a,bidSize:ok?+bs:0,askSize:ok?+as:0,epoch,source:'pmxt60'})
  }
  return [...books.values()].sort((a,b)=>a.start_utc.localeCompare(b.start_utc)||a.market_id.localeCompare(b.market_id))
}
// Extraction with DuckDB 2.0.1. Only the catalog and date partitions are used.
// The archive's quotes/dt=YYYY-MM-DD/data_0.parquet files were renamed by day.
export const tennisSQL=`
SET TimeZone='UTC';
SET threads=4;
SET memory_limit='600MB';
SET temp_directory='tmp';
CREATE TEMP TABLE ids AS SELECT slug,question FROM 'dinesh/markets.parquet' WHERE regexp_matches(slug,'^aec-(atp|wta|atpcq|itfme|itfwo)-[a-z0-9]+-[a-z0-9]+-2026-[0-9]{2}-[0-9]{2}$') AND (question LIKE '% vs. %' OR question LIKE 'Who will win in the upcoming tennis event % vs %') AND category='sports' AND right(slug,10)<='2026-09-13';
COPY (SELECT slug,question FROM ids ORDER BY slug) TO 'tennis.csv' (DELIMITER '|', HEADER false);
COPY (SELECT q.slug,epoch_ms(ts),bid,ask,segment FROM 'dinesh/2026-*.parquet' q SEMI JOIN ids USING(slug) WHERE ts<try_cast(right(q.slug,10) AS TIMESTAMP) AND ts>=try_cast(right(q.slug,10) AS TIMESTAMP)-INTERVAL 24 HOUR ORDER BY q.slug,ts) TO 'tennis-data.csv.gz' (DELIMITER '|', HEADER false, COMPRESSION gzip);
`

function input(name:string,digest:string){
  const b=readFileSync(join(dir,name))
  if(createHash('sha256').update(b).digest('hex')!==digest)throw Error('Fișier de studiu modificat: '+name)
  return (name.endsWith('.gz')?gunzipSync(b):b).toString('utf8')
}
function *lines(s:string){
  let start=0
  for(let i=s.indexOf('\n');i>=0;i=s.indexOf('\n',start)){
    if(i>start)yield s.slice(start,i)
    start=i+1
  }
  if(start<s.length)yield s.slice(start)
}
const round=(v:number)=>Number(v.toFixed(8))
type Tick={t:number,bid:number,ask:number,segment:number}
const valid=(x:Tick|undefined):x is Tick=>!!x&&x.bid>0&&x.ask<1&&x.bid<x.ask
type Strategy='plus3'|'minus3'
type Fee=0|.02|.04|'sport'
const strategies:Strategy[]=['plus3','minus3']
const fees:Fee[]=[.02,0,.04,'sport']
const charges=(fee:Fee,p:number)=>fee==='sport'?.05*p*(1-p):fee*p
type Signal={strategy:Strategy,ref:Tick,signal:Tick,entry?:Tick,exit?:Tick,wideEntry?:Tick}
type Game={slug:string,match:string,day:string,lot:string,quotes:number,usable:number,signals:Signal[],narrow:Signal[]}

// Bound each wait to the nominal horizon + 30s. Never skip over the first
// observation to choose a better price. A withdrawal cancels an unfilled entry.
function next(ticks:Tick[],i:number,wait:number){
  const current=ticks[i],target=current.t+wait
  for(let j=i+1;j<ticks.length;j++){
    const x=ticks[j]
    if(x.segment!==current.segment||x.t>target+30_000)return -1
    if(x.t>=target)return valid(x)?j:-1
    if(wait===120_000&&!valid(x))return -1
  }
  return -1
}
export function tennisSignals(ticks:Tick[],maxSpread=Infinity){
  const found:Signal[]=[]
  let ref=-1,lastInvalid=-1
  for(let i=0;i<ticks.length;i++){
    const x=ticks[i]
    if(i&&x.t<=ticks[i-1].t)throw Error('Timpi de observare neordonați.')
    if(!valid(x)){lastInvalid=i;continue}
    while(ref+1<i&&ticks[ref+1].t<=x.t-120000)ref++
    if(ref<=lastInvalid)continue
    const pre=ticks[ref]
    if(x.t-pre.t>150000||pre.segment!==x.segment)continue
    const delta=(x.ask+x.bid-pre.ask-pre.bid)/2
    if(Math.abs(delta)<.03-1e-10||x.ask-x.bid>maxSpread+1e-10)continue
    const strategy=delta>0?'plus3':'minus3'
    if(found.some(f=>f.strategy===strategy))continue
    const buy=next(ticks,i,120000)
    if(buy>=0&&ticks[buy].ask-ticks[buy].bid>maxSpread+1e-10){
      found.push({strategy,ref:pre,signal:x,wideEntry:ticks[buy]})
      continue
    }
    const sell=buy<0?-1:next(ticks,buy,360000)
    found.push({strategy,ref:pre,signal:x,entry:ticks[buy],exit:ticks[sell]})
  }
  return found
}

function tennisData(){
  const games=new Map<string,Game>()
  for(const s of lines(input('tennis.csv','c0e847485035b4ca1fe3b329f746296ad3c8f2071f63d8ed67e8d2a583ae09b3'))){
    const [slug,match]=s.split('|'),code=slug.split('-')[1]
    const lot=code.startsWith('itf')?'ITF':code==='atpcq'?'ATP-Q':'ATP-WTA'
    const day=slug.slice(-10)
    if(!match||games.has(slug)||!Number.isFinite(Date.parse(day)))throw Error('Identificator de tenis ambiguu.')
    games.set(slug,{slug,match,day,lot,quotes:0,usable:0,signals:[],narrow:[]})
  }
  let group:Game|undefined,ticks:Tick[]=[]
  function finish(){
    if(!group)return
    group.quotes=ticks.length
    group.usable=ticks.filter(valid).length
    group.signals=tennisSignals(ticks)
    group.narrow=tennisSignals(ticks,.02)
    ticks=[]
  }
  for(const line of lines(input('tennis-data.csv.gz','e708c85485b48316467b707e0ad96ac732cf8a4a538ebb1022855d6fa066df96'))){
    const [slug,when,bid,ask,seg]=line.split('|')
    if(group?.slug!==slug){finish();group=games.get(slug)}
    if(!group||group.quotes)throw Error('Eșantion de tenis inconsistent.')
    const t=Number(when),end=Date.parse(group.day)
    if(!Number.isSafeInteger(t)||t<end-86400000||t>=end)throw Error('Observație în afara ferestrei.')
    ticks.push({t,bid:+bid,ask:+ask,segment:+seg})
  }
  finish()
  return [...games.values()].sort((a,b)=>a.day.localeCompare(b.day)||a.slug.localeCompare(b.slug))
}

// Every strategy has at most one entry per match. Resample complete matches
// only. The unresolved-exit bounds below account for a different uncertainty.
function interval(pairs:number[][]){
  if(pairs.length<30)return {low:null,high:null}
  let seed=91087
  const samples=Array.from({length:2000},()=>{
    let net=0,cost=0
    for(let i=0;i<pairs.length;i++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      const pair=pairs[Math.floor(seed/4294967296*pairs.length)]
      net+=pair[0];cost+=pair[1]
    }
    return net/cost
  }).sort((a,b)=>a-b)
  return {low:round(samples[49]),high:round(samples[1949])}
}
function summarize(matches:Game[],strategy:Strategy,fee:Fee,split:string,narrow=false){
  const pairs:number[][]=[]
  let signals=0,entries=0,gross=0,net=0,cost=0,missing=0,wins=0,abstainWide=0
  let spreadIn=0,spreadOut=0,midMove=0
  for(const game of matches){
    const s=(narrow?game.narrow:game.signals).find(x=>x.strategy===strategy)
    if(!s)continue
    signals++
    if(s.wideEntry)abstainWide++
    if(!s.entry)continue
    entries++
    const ask=s.entry.ask,paid=ask+charges(fee,ask)
    if(!s.exit){missing+=paid;continue}
    const bid=s.exit.bid,delta=bid-charges(fee,bid)-paid
    spreadIn+=ask-s.entry.bid
    spreadOut+=s.exit.ask-bid
    midMove+=(s.exit.ask+bid-s.entry.bid-ask)/2
    if(delta>1e-10)wins++
    pairs.push([delta,paid])
    net+=delta;cost+=paid;gross+=bid-ask
  }
  const complete=pairs.length,missingExits=entries-complete
  return {strategy,split,fee,matches:matches.length,signals,entries,complete,wins,missingExits,
    entrySpread:complete?round(spreadIn/complete):null,exitSpread:complete?round(spreadOut/complete):null,
    midpointChange:complete?round(midMove/complete):null,
    missingEntry:signals-entries-abstainWide,abstainWide,gross:complete?round(gross):null,net:complete?round(net):null,
    cost:round(cost),roi:cost?round(net/cost):null,...(narrow?{low:null,high:null}:interval(pairs)),pendingCost:round(missing),
    worstNet:entries?round(net-missing):null,bestNet:entries?round(net-missing+missingExits*(1-charges(fee,1))):null}
}
function tennisLot(lot:string,games:Game[]){
  const usable=games.filter(g=>g.usable)
  const cutoff=usable[Math.floor(usable.length*.7)]?.day
  if(!cutoff)throw Error('Eșantion de tenis fără cotații valide.')
  const groups={all:usable,explore:usable.filter(g=>g.day<cutoff),holdout:usable.filter(g=>g.day>=cutoff)}
  const summary=Object.entries(groups).flatMap(([split,rows])=>strategies.flatMap(s=>fees.map(f=>summarize(rows,s,f,split))))
  return {lot,catalog:games.length,matches:usable.length,quotes:games.reduce((s,x)=>s+x.quotes,0),
    validQuotes:games.reduce((s,x)=>s+x.usable,0),cutoff,summary}
}
export function tennisStudy(){
  const games=tennisData()
  const [main,...additional]=['ATP-WTA','ITF','ATP-Q'].map(lot=>tennisLot(lot,games.filter(g=>g.lot===lot)))
  const diagnostic={
    method:'Diagnostic ales după analiza inițială, strict descriptiv. Primul semnal cu spread ≤ 0,02. Abținere dacă spreadul depășește 0,02 la prima intrare. Fără filtru de spread la ieșire. Tarif sport de referință.',
    summary:[main,...additional].flatMap(({lot,cutoff})=>{
      const usable=games.filter(g=>g.lot===lot&&g.usable)
      const groups={all:usable,explore:usable.filter(g=>g.day<cutoff),holdout:usable.filter(g=>g.day>=cutoff)}
      return Object.entries(groups).flatMap(([split,rows])=>strategies.map(s=>({lot,...summarize(rows,s,'sport',split,true)})))
    })
  }
  const method=[
    'Studiu orientativ pe cotația publicată a contractului, un contract per semnal. Partea afișată nu identifică sigur jucătorul. Fără volume la primul nivel sau execuții confirmate.',
    'Am interpretat marcajele orare fără fus ca UTC. Folosim cele 24 h dinaintea zilei din identificator, fără ora exactă a partidei. Excludem încrucișările, cotele pe un singur sens și trecerile dintre segmente.',
    'Separat pentru fiecare strategie, primul semnal de cel puțin +3 sau cel mult −3 puncte procentuale la midpoint față de ultima observație de acum 120–150 s. Prima observație la 120–150 s pentru intrare la ask, apoi la 360–390 s pentru ieșire la bid.',
    'Costuri pe sens din valoarea cotată, sau referință sport de 0,05 × p × (1 − p) per contract, fără garanția aplicării la data respectivă. ROI este net împărțit la costul intrărilor complete, inclusiv comisionul de cumpărare.',
    'Împărțire cronologică aproximativ 70/30 pe zile, fără împărțirea unei zile. IC 95% pe ROI pentru cel puțin 30 de poziții complete, 2.000 de reeșantionări pe meci, fără corecție pentru teste multiple. Limitele nete includ ieșirile lipsă la prețul 0 sau 1.',
    'Loturile și strategiile nu se însumează. Identificatorul de piață și data disting partidele. Date și arhivă prelucrate local. Rezultatele rămân exploratorii.'
  ]
  return {result:{source,attribution,licence,method,feesSource:'https://docs.polymarket.com/trading/fees',...main,additional,diagnostic},games}
}
if(import.meta.main){
  const {result,games}=tennisStudy()
  writeFileSync(join(dir,'tenis.json'),JSON.stringify(result,null,2))
  writeFileSync(join(dir,'tenis-jurnal.jsonl.gz'),gzipSync(games.map(g=>JSON.stringify(g)).join('\n')+'\n'))
}
