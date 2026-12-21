// Offline study of the CC BY 4.0 Marketlens samples. No exchange or account access.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'

// Deliberately narrow reader for the flat, Snappy-compressed, dictionary encoded
// Parquet v1 pages in these files. Reject other encodings instead of guessing.
function check(ok:unknown):asserts ok {
  if(!ok)throw Error('Fișier Marketlens incompatibil sau incomplet.')
}
class Reader {
  b:Buffer
  i=0
  constructor(b:Buffer){this.b=b}
  byte(){return this.b.readUInt8(this.i++)}
  take(n:number){
    check(n>=0 && this.i+n<=this.b.length)
    const b=this.b.subarray(this.i,this.i+n)
    this.i+=n
    return b
  }
  variable(){
    let n=0
    for(let shift=0;shift<=49;shift+=7){
      const b=this.byte()
      n+=(b&127)*2**shift
      if(b<128)return n
    }
    throw Error('Număr prea mare în Parquet.')
  }
  signed(){
    const n=this.variable()
    return n%2?-(n+1)/2:n/2
  }
  field(type:number):any{
    switch(type){
      case 1:return true
      case 2:return false
      case 3:return this.byte()
      case 4:case 5:case 6:return this.signed()
      case 7:return this.take(8).readDoubleLE()
      case 8:return this.take(this.variable()).toString()
      case 9:{
        const head=this.byte(),n=head>=240?this.variable():head>>4
        check(n<=this.b.length)
        return Array.from({length:n},()=>this.field(head&15))
      }
      case 12:return this.struct()
      default:throw Error('Tip Thrift necunoscut.')
    }
  }
  struct(){
    let id=0
    const result:Record<number,any>={}
    for(let head=this.byte();head;head=this.byte()){
      id=head>15?id+(head>>4):this.signed()
      result[id]=this.field(head&15)
    }
    return result
  }
}
function inflate(compressed:Buffer,len:number){
  const r=new Reader(compressed)
  check(r.variable()===len && len<=32_000_000)
  const out=Buffer.alloc(len)
  let k=0
  while(k<len){
    const tag=r.byte(),mode=tag&3,high=tag>>2
    if(!mode){
      const n=1+(high<60?high:r.take(high-59).readUIntLE(0,high-59))
      check(k+n<=len)
      r.take(n).copy(out,k)
      k+=n
    }else{
      const n=mode===1?4+(high&7):high+1
      const d=mode===1?((tag&224)<<3)+r.byte():r.take(mode===2?2:4).readUIntLE(0,mode===2?2:4)
      check(d>0&&d<=k&&k+n<=len)
      for(let j=0;j<n;j++,k++)out[k]=out[k-d]
    }
  }
  check(r.i===compressed.length)
  return out
}
function runs(r:Reader,width:number,count:number){
  check(width<=20 && count<=2_000_000)
  const result:number[]=[]
  while(result.length<count){
    const header=r.variable(),n=Math.floor(header/2)
    check(n>0)
    if(!(header&1)){
      const bytes=Math.ceil(width/8)
      const v=bytes?r.take(bytes).readUIntLE(0,bytes):0
      check(n<=count)
      for(let i=0;i<n;i++)result.push(v)
    }else{
      check(n*8<=count+7)
      let bits=0,pool=0
      for(let i=0;i<n*8;i++){
        while(bits<width){pool|=r.byte()<<bits;bits+=8}
        result.push(pool&((1<<width)-1))
        pool>>>=width
        bits-=width
      }
    }
  }
  return result.slice(0,count)
}
function column(data:Buffer,m:any){
  check(m[4]===1 && m[5]<=2_000_000)
  const r=new Reader(data.subarray(m[11]??m[9]))
  const plain=(page:Reader)=>{
    if(m[1]===2)return Number(page.take(8).readBigInt64LE())
    if(m[1]===5)return page.take(8).readDoubleLE()
    if(m[1]===6)return page.take(page.take(4).readUInt32LE()).toString()
    throw Error('Tip de coloană nesuportat.')
  }
  let dictionary:(number|string)[]=[]
  const out:any[]=[]
  while(out.length<m[5]){
    const h=r.struct()
    const page=new Reader(inflate(r.take(h[3]),h[2]))
    if(h[1]===2){
      check(h[7][1]<=m[5] && h[7][2]===0)
      dictionary=Array.from({length:h[7][1]},()=>plain(page))
      continue
    }
    check(h[1]===0 && h[5][3]===3)
    const def=runs(new Reader(page.take(page.take(4).readUInt32LE())),1,h[5][1])
    const n=def.reduce((a,b)=>a+b,0)
    const enc=h[5][2]
    check(enc===8||enc===0)
    const ids=enc===8?runs(page,page.byte(),n):[]
    const bool=m[1]===0?page.take(Math.ceil(n/8)):null
    let k=0
    for(const present of def){
      if(!present){out.push(null);continue}
      const value=bool?Boolean(bool[k>>3]&(1<<(k%8))):enc===8?dictionary[ids[k]]:plain(page)
      check(value!==undefined)
      out.push(value)
      k++
    }
  }
  check(out.length===m[5])
  return out
}
export function readHistory(data:Buffer){
  check(data.toString('ascii',0,4)==='PAR1'&&data.subarray(-4).toString()==='PAR1')
  const footer=new Reader(data.subarray(data.length-8-data.readUInt32LE(data.length-8)))
  const meta=footer.struct()
  check(meta[4].length===1)
  const result:Record<string,any[]>={}
  for(const entry of meta[4][0][1]){
    const m=entry[3],name=m[3][0]
    if(['event_type','t','side','price','size','bids','asks','is_reseed'].includes(name)){
      result[name]=column(data,m)
      check(result[name].length===meta[3])
    }
  }
  check(Object.keys(result).length===8)
  return result
}

export type Frame={at:number;bid:number;ask:number;bidSize:number;askSize:number;source:string;epoch:number}
export const good=(b:Frame)=>b.bid>0&&b.ask<1&&b.bid<b.ask&&b.bidSize>0&&b.askSize>0
const mid=(b:Frame)=>(b.ask+b.bid)/2
const iso=(t:number)=>new Date(t).toISOString()
const round=(x:number)=>Number(x.toFixed(7))

// A compact delta is not a tick. Use the book only at recorded trades and
// snapshots. A crossed or empty book provides no verified price.
export function reconstruct(c:ReturnType<typeof readHistory>,reference:Map<number,string[]>){
  const frames:Frame[]=[]
  const bids=new Map<number,number>(),asks=new Map<number,number>()
  let epoch=0,verified=0,lastFull=-Infinity
  function set(levels:Map<number,number>,p:number,size:number){
    check(p>0&&p<1&&size>=0&&Number.isFinite(size))
    if(!size)levels.delete(p)
    else levels.set(p,size)
  }
  function load(levels:Map<number,number>,json:string){
    levels.clear()
    for(const level of JSON.parse(json))set(levels,+level.price,+level.size)
  }
  for(let i=0;i<c.t.length;){
    const at=c.t[i]
    check(Number.isSafeInteger(at)&&(!i||at>c.t[i-1]))
    let source=''
    do{
      switch(c.event_type[i]){
        case 'snapshot':
          load(bids,c.bids[i]);load(asks,c.asks[i])
          if(c.is_reseed[i])epoch++
          source='snapshot'
          lastFull=at
          break
        case 'delta':
          check(c.side[i]==='BUY'||c.side[i]==='SELL')
          set(c.side[i]==='BUY'?bids:asks,c.price[i],c.size[i])
          break
        case 'trade':source='trade';break
        default:throw Error('Eveniment de carnet necunoscut.')
      }
      i++
    }while(i<c.t.length&&c.t[i]===at)
    if(!source)continue
    const bid=Math.max(...bids.keys()),ask=Math.min(...asks.keys())
    const row={at,bid,ask,bidSize:bids.get(bid)??0,askSize:asks.get(ask)??0,source,epoch}
    const ref=reference.get(at)
    if(ref&&source==='snapshot'&&good(row)&&ref[3]&&ref[4]){
      check(Math.abs(bid-Number(ref[3]))<0.000051&&Math.abs(ask-Number(ref[4]))<0.000051)
      verified++
    }
    if(at-lastFull>90_000)row.bidSize=0
    if(!good(row))epoch++
    frames.push(row)
  }
  check(verified>0)
  return {frames,verified}
}

export function simulate(frames:Frame[]){
  let ref=-1
  for(let i=0;i<frames.length;i++){
    const signal=frames[i],target=signal.at-60000
    while(ref+1<i&&frames[ref+1].at<=target)ref++
    const prior=frames[ref]
    if(!prior||!good(signal)||!good(prior)||prior.epoch!==signal.epoch||target-prior.at>10000)continue
    if(mid(signal)-mid(prior)<.03-1e-10)continue
    const setup={ref_utc:iso(prior.at),mid_ref:round(mid(prior)),semnal_utc:iso(signal.at),
      mid_semnal:round(mid(signal)),variatie_pp:round(100*(mid(signal)-mid(prior)))}
    const entry=frames.find(f=>f.at>=signal.at+5000)
    if(!entry||entry.at>signal.at+15000||entry.epoch!==signal.epoch||!good(entry))
      return {...setup,stare:'intrare neverificată'}
    const opened={...setup,intrare_utc:iso(entry.at),sursa_intrare:entry.source,ask:entry.ask,volum_ask:entry.askSize}
    if(entry.askSize<10)return {...opened,stare:'volum ask insuficient'}
    const paid={...opened,cost_intrare_usd:round(10*entry.ask*1.02)}
    const exit=frames.find(f=>f.at>=entry.at+60000)
    if(!exit||exit.at>entry.at+70000||!good(exit))return {...paid,stare:'ieșire neverificată'}
    const closed={...paid,iesire_utc:iso(exit.at),sursa_iesire:exit.source,bid:exit.bid,volum_bid:exit.bidSize}
    if(exit.bidSize<10)return {...closed,stare:'volum bid insuficient'}
    const gross=10*(exit.bid-entry.ask),fee=.2*(exit.bid+entry.ask)
    return {...closed,brut_usd:round(gross),costuri_usd:round(fee),net_usd:round(gross-fee),stare:'simulare completă'}
  }
  return {stare:'fără semnal'}
}

const root=fileURLToPath(new URL('../',import.meta.url))
const cache=join(root,'date','depth')
const sets=['mlb','nba']
const digest='4b2a8f8a343bae5902333fc2bceb09f13d2ec7692b484249d7ee9e0094e29ecb'
export function readBooks(){
  const files=new Map<string,Buffer>()
  function file(name:string){
    const bytes=readFileSync(join(cache,name))
    files.set(name,bytes)
    return bytes
  }
  const jobs=sets.flatMap(s=>{
    const sport=s.toUpperCase()
    const refs=new Map<string,Map<number,string[]>>()
    for(const row of file(s+'-snapshots.csv').toString().split(/\r?\n/).slice(1)){
      const rec=row.split(',')
      if(!refs.has(rec[0]))refs.set(rec[0],new Map())
      refs.get(rec[0])!.set(Number(rec[2]),rec)
    }
    return file(s+'-markets.csv').toString().split(/\r?\n/).filter(x=>x.includes(',moneyline,')).map(row=>{
      // These particular moneyline rows have no quoted commas.
      const rec=row.split(',')
      check(rec.length===15 && rec[4]==='moneyline' && /^[a-f0-9-]{36}$/.test(rec[0]))
      const [id,,,event,,,outcomes,,from,,until,,,,name]=rec
      check(name==='history-'+id+'-compact.parquet'&&outcomes.split('|').length===2)
      return {id,event,sport,team:outcomes.split('|')[0],from,until,bytes:file(name),ref:refs.get(id)!}
    })
  })
  const hash=createHash('sha256')
  for(const name of [...files.keys()].sort())hash.update(name).update(files.get(name)!)
  check(hash.digest('hex')===digest)
  check(new Set(jobs.map(x=>x.event+x.from)).size===jobs.length)
  return jobs.map(({id,event,sport,team,from,until,bytes,ref})=>{
    const {frames,verified}=reconstruct(readHistory(bytes),ref)
    const data=frames.filter(f=>f.at>=Date.parse(from)&&f.at<Date.parse(until))
    return {sport,meci:event,start_utc:from,selectie:team,market_id:id,reconciliate:verified,
      observatii:data.length,excluse:data.filter(f=>!good(f)).length,frames:data}
  })
}

export function study(){
  return readBooks().map(({frames,...info})=>({...info,...simulate(frames)}))
}

const columns=['sport','meci','start_utc','selectie','market_id','stare','ref_utc','mid_ref','semnal_utc',
  'mid_semnal','variatie_pp','intrare_utc','sursa_intrare','ask','volum_ask','cost_intrare_usd',
  'iesire_utc','sursa_iesire','bid','volum_bid','brut_usd','costuri_usd','net_usd','observatii','excluse','reconciliate']
const cell=(v:unknown)=>v==null?'':typeof v==='string'?'"'+v.replaceAll('"','""')+'"':String(v)
function report(rows:Record<string,any>[]){
  const completed=rows.filter(r=>r.net_usd!=null)
  const pending=rows.filter(r=>r.cost_intrare_usd!=null&&r.net_usd==null)
  const sum=(field:string,list=completed)=>list.reduce((s,x)=>s+x[field],0)
  const fmt=(n:number,d=3)=>n.toFixed(d).replace('.',',')
  const roi=100*sum('net_usd')/sum('cost_intrare_usd')
  check(completed.length>0)
  const csv=[columns.join(','),...rows.map(r=>columns.map(c=>cell(r[c])).join(','))].join('\r\n')
  const win=completed.filter(r=>r.net_usd>0).length,loss=completed.filter(r=>r.net_usd<0).length
  const md=`# Polymarket · Revânzare după o creștere de preț

**Rezultatul simulat a fost ${fmt(sum('net_usd'))} USD pentru cele ${completed.length} poziții cu intrare și ieșire observabile.** Cele ${pending.length} intrări fără ieșire verificabilă au costat ipotetic ${fmt(sum('cost_intrare_usd',pending))} USD. Rezultatul tuturor intrărilor rămâne necunoscut.

| Eșantion istoric demonstrativ | Număr |
|---|---:|
| Meciuri cu o piață pentru câștigător | ${rows.length} |
| Meciuri cu semnal | ${rows.filter(r=>r.semnal_utc).length} |
| Intrare neverificată | ${rows.filter(r=>r.stare==='intrare neverificată').length} |
| Volum insuficient la cumpărare | ${rows.filter(r=>r.stare==='volum ask insuficient').length} |
| Intrări fără ieșire verificabilă | ${pending.length} |
| Simulări complete | ${completed.length} |

Pentru pozițiile complete, câștigul brut a fost de ${fmt(sum('brut_usd'))} USD. Costurile ipotetice au fost ${fmt(sum('costuri_usd'))} USD. Randamentul simulat de ${fmt(roi,2)}% folosește ca numitor suma costurilor de intrare de ${fmt(sum('cost_intrare_usd'),2)} USD. Dintre pozițiile închise, ${win} au ieșit pe plus, ${loss} pe minus și ${completed.length-win-loss} la zero. Selecția după disponibilitatea ieșirii poate distorsiona rezultatul. Eșantionul este prea mic pentru o concluzie de profitabilitate.

## Regula și verificările

Am urmărit prima echipă din fiecare contract binar pentru câștigătoarea meciului, de la ora de deschidere publicată până înainte de rezoluție. Am păstrat primul semnal pe meci, chiar dacă ulterior au lipsit cotele. Semnalul cere ca media dintre bid și ask să crească cu cel puțin 3 puncte procentuale față de acum 60 de secunde. Reperul este ultima observație la acel moment sau cu maximum 10 secunde înainte.

Am folosit prima observație între 5 și 15 secunde după semnal pentru cumpărarea a 10 contracte la ask. Revânzarea folosește primul bid observat între 60 și 70 de secunde după intrare. Cerem cel puțin 10 contracte la cel mai bun preț pe fiecare sens și presupunem un cost de 2% din valoarea fiecărei operațiuni. Adâncimea afișată nu garantează executarea. Nu s-au efectuat tranzacții.

Am reconstruit carnetul din fișierele compacte numai la instantanee și tranzacții înregistrate. Am exclus ${sum('excluse',rows)} din ${sum('observatii',rows)} observații din intervalul studiat din cauza carnetelor incomplete, a prețurilor bid ≥ ask sau a lipsei unui instantaneu complet în ultimele 90 de secunde. O reconectare sau o observație invalidă întrerupe secvența până la intrare. Au coincis ${sum('reconciliate',rows)} perechi bid/ask care apar și în fișierele CSV ale editorului. Verificarea folosește aceeași sursă. Actualizările compacte pot omite retrageri de ordine.

[Jurnalul complet, cu ore UTC și volume la primul nivel](./profunzime.csv) păstrează rezultatele necunoscute necompletate. Acesta este un test separat, fără comparație cu Kalshi sau casele franceze.

## Sursa datelor

Date istorice reale din eșantioanele demonstrative [Marketlens](https://marketlens.trade), [MLB din 5 iulie 2026](https://github.com/marketlenstrade/polymarket-historical-data/tree/main/mlb-2026-07-05) și [NBA din 12 decembrie 2026](https://github.com/marketlenstrade/polymarket-historical-data/tree/main/nba-2026-12-12), publicate sub [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Am selectat contractele pentru câștigător, reconstruit cotele și calculat semnalele și rezultatele. [Metoda de înregistrare și limitele datelor](https://github.com/marketlenstrade/polymarket-historical-data#data-format).
`
  const dir=join(root,'rapoarte')
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,'profunzime.csv'),'\uFEFF'+csv+'\r\n')
  writeFileSync(join(dir,'profunzime.md'),md)
}

if(import.meta.main)report(study())
