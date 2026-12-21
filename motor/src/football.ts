import {inflateRawSync,crc32} from 'node:zlib'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync,existsSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import type {Context,Market,Match,Quote,OutcomeResult,Series} from './types.ts'

export const week=7*86400000
// Only read small CSV members of the publisher's ordinary ZIP. Never extract paths.
export function readZip(buf:Buffer){
  const pos=buf.lastIndexOf(Buffer.from([80,75,5,6]))
  if(pos<0||pos+22>buf.length) throw Error('Fișierul nu este o arhivă ZIP validă.')
  const count=buf.readUInt16LE(pos+10)
  let offset=buf.readUInt32LE(pos+16),total=0
  if(count>150) throw Error('Prea multe fișiere în arhivă.')
  const items=new Map<string,Buffer>()
  for(let n=0;n<count;n++){
    if(buf.readUInt32LE(offset)!==0x02014b50) throw Error('Director ZIP invalid.')
    const u=(i:number)=>buf.readUInt16LE(offset+i), v=(i:number)=>buf.readUInt32LE(offset+i)
    const size=v(24), packed=v(20), method=u(10), start=v(42),crc=v(16)
    const name=buf.toString('utf8',offset+46,offset+46+u(28)).split('/').pop()!
    offset+=46+u(28)+u(30)+u(32)
    if(!/^[A-Za-z0-9]{1,6}\.csv$/i.test(name)) continue
    if(size>4e6||(total+=size)>40e6||buf.readUInt32LE(start)!==0x04034b50) throw Error('Membru ZIP invalid.')
    const dataPos=start+30+buf.readUInt16LE(start+26)+buf.readUInt16LE(start+28)
    const compressed=buf.subarray(dataPos,dataPos+packed)
    const data=method===8?inflateRawSync(compressed,{maxOutputLength:4000000}):method===0?compressed:null
    if(!data||data.length!==size||crc32(data)!==crc) throw Error('Date corupte în '+name)
    if(items.has(name))throw Error('Fișier CSV duplicat în arhivă.')
    items.set(name,data)
  }
  if(!items.size) throw Error('Arhiva nu conține fișiere CSV.')
  return items
}

export function parseCSV(input:string) {
  const rows:string[][]=[]
  let field='',row:string[]=[],quoted=false
  for(let i=0;i<input.length;i++){
    const c=input[i]
    if(c==='"'){
      if(quoted && input[i+1]==='"'){field+='"';i++}else quoted=!quoted
    }else if(!quoted && (c===','||c==='\n'||c==='\r')){
      row.push(field.trim());field=''
      if(c!==','){if(row.some(Boolean))rows.push(row);row=[];if(c==='\r'&&input[i+1]==='\n')i++}
    }else field+=c
  }
  if(quoted)throw Error('Ghilimele CSV neînchise.')
  if(row.length||field)rows.push([...row,field.trim()])
  return rows
}
export function archiveUrl(season:string){
  if(!/^\d{4}$/.test(season)||(+season.slice(0,2)+1)%100!==+season.slice(2))throw Error('Sezon invalid.')
  return 'https://www.football-data.co.uk/mmz4281/'+season+'/data.zip'
}
export async function download(ctx:Context,dir:string,season:string){
  const url=archiveUrl(season)
  mkdirSync(dir,{recursive:true})
  const file=join(dir,season+'.zip'),ledger=join(dir,'requests.json')
  // Quota is persistent across sessions and import retries. Fail closed if damaged.
  let attempts:number[]=existsSync(ledger)?JSON.parse(readFileSync(ledger,'utf8')):[]
  if(!Array.isArray(attempts)||!attempts.every(v=>Number.isSafeInteger(v)&&v>=0))throw Error('Registru de descărcări deteriorat.')
  const now=ctx.now()
  attempts=attempts.filter(t=>now-t<week)
  if(attempts.length>=2){ctx.log('Football-Data · limita de două descărcări în șapte zile.');return null}
  writeFileSync(ledger+'.tmp',JSON.stringify([...attempts,now]));renameSync(ledger+'.tmp',ledger)
  const reply=await ctx.fetch(url)
  if(!reply.ok)throw Error('Football-Data · HTTP '+reply.status)
  if(Number(reply.headers.get('content-length'))>20000000)throw Error('Fișier prea mare.')
  const buf=Buffer.from(await reply.arrayBuffer())
  const files=readZip(buf)
  const hash=createHash('sha256').update(buf).digest('hex')
  writeFileSync(file+'.tmp',buf);renameSync(file+'.tmp',file)
  ctx.log('Football-Data · '+season+' · '+files.size+' fișiere CSV · '+buf.length+' octeți')
  return {files,hash}
}

const books:Record<string,string>={B365:'bet365',BFD:'betfred',BMGM:'betmgm',BV:'betvictor',BW:'bwin',CL:'coral',LB:'ladbrokes',PS:'pinnacle',WH:'williamhill',IW:'interwetten',VC:'betvictor','1XB':'1xbet',BF:'betfair',BFE:'betfair-ex'}
const leagueNames:Record<string,string>={F1:'Ligue 1',F2:'Ligue 2',E0:'Premier League',E1:'Championship',E2:'League One',E3:'League Two',EC:'National League',D1:'Bundesliga',D2:'2. Bundesliga',I1:'Serie A',I2:'Serie B',SP1:'La Liga',SP2:'La Liga 2',N1:'Eredivisie',P1:'Primeira Liga',B1:'Jupiler Pro League',G1:'Super League Greece',T1:'Süper Lig',SC0:'Scottish Premiership',SC1:'Scottish Championship',SC2:'Scottish League One',SC3:'Scottish League Two'}
function matchTime(date:string,time:string){
  const [day,month,y]=date.split('/').map(Number),year=y<100?2000+y:y
  const [h,m]=(time||'12:00').split(':').map(Number)
  const instant=Date.UTC(year,month-1,day,h,m)
  const valid=new Date(instant)
  if(valid.getUTCDate()!==day||valid.getUTCMonth()!==month-1||valid.getUTCHours()!==h||valid.getUTCMinutes()!==m)return NaN
  // Published kick-offs are UK local times for the European leagues.
  const summer=(month:number)=>{let d=new Date(Date.UTC(year,month,31,1));return +d-86400000*d.getUTCDay()}
  return instant-(instant>=summer(2)&&instant<summer(9)?3600000:0)
}
export function ahResult(diff:number):OutcomeResult{
  if(diff===0)return 'PUSH'
  if(diff===0.25)return 'HALFWIN'
  if(diff===-0.25)return 'HALFLOSS'
  return diff>0?'WIN':'LOSE'
}
export function footballSeries(bytes:Buffer,season:string):Series[]{
  let input=bytes.toString('utf8')
  if(input.includes('\uFFFD')) input=new TextDecoder('windows-1252').decode(bytes)
  const [headers,...rows]=parseCSV(input.replace(/^\uFEFF/,''))
  if(!headers?.includes('FTHG')||!headers.includes('HomeTeam'))throw Error('Format CSV Football-Data nerecunoscut.')
  const output:Series[]=[]
  for(const row of rows){
    const d:Record<string,string>=Object.fromEntries(headers.map((h,k)=>[h,row[k]??'']))
    const start=matchTime(d.Date,d.Time)
    if(!d.HomeTeam||!d.AwayTeam||!Number.isFinite(start)||!/^\d+$/.test(d.FTHG)||!/^\d+$/.test(d.FTAG))continue
    const match:Match={id:['fd',season,d.Div,d.Date,d.HomeTeam,d.AwayTeam].join(':'),sport:'soccer',league:leagueNames[d.Div]||d.Div,home:d.HomeTeam,away:d.AwayTeam,start,finished:true}
    const diff=+d.FTHG-Number(d.FTAG),goals=+d.FTHG+Number(d.FTAG)
    const series=new Map<string,Series>()
    for(const c of ['','C']){
      function put(market:Market,book:string,columns:string[]){
        const prices=columns.map(col=>Number(d[col]))
        if(!prices.some(v=>Number.isFinite(v)&&v>1))return
        if(!series.has(market.id))series.set(market.id,{match,market,quotes:[]})
        prices.forEach((odds,i)=>{
          if(odds>1&&Number.isFinite(odds)) series.get(market.id)!.quotes.push({
            book,role:book==='betfair-ex'?'other':'ref',outcome:market.outcomes[i],at:start-(c?1:2),
            odds,active:true,phase:'pre',coarse:c?'close':'open'
          })
        })
      }
      const winner=diff>0?'H':diff===0?'D':'A'
      const one:Market={id:'1x2|reg',outcomes:['H','D','A'],results:{H:'LOSE',D:'LOSE',A:'LOSE',[winner]:'WIN'}}
      for(const [key,book] of Object.entries(books)){
        put(one,book,one.outcomes.map(k=>key+c+k))
      }
      for(const [key,book] of [['B365','bet365'],['P','pinnacle'],['BFE','betfair-ex']]){
        put({id:'total|reg|2.5',outcomes:['O','U'],results:{O:goals>2?'WIN':'LOSE',U:goals>2?'LOSE':'WIN'}},book,['>2.5','<2.5'].map(k=>key+c+k))
        const line=d[c?'AHCh':'AHh']
        if(line&&Number.isFinite(+line)){
          const v=diff+Number(line)
          put({id:'ah|reg|'+Number(line),outcomes:['H','A'],results:{H:ahResult(v),A:ahResult(-v)}},book,['AHH','AHA'].map(k=>key+c+k))
        }
      }
    }
    output.push(...series.values())
  }
  return output
}

export async function collectFootball(ctx:Context,dir:string,seasons:string[]){
  for(const season of seasons){
    if(ctx.signal.aborted)break
    const file=join(dir,season+'.zip'), key='fd:'+season
    let files:Map<string,Buffer>|undefined,hash=''
    if(existsSync(file)){
      const buf=readFileSync(file)
      hash=createHash('sha256').update(buf).digest('hex')
      if(hash!==ctx.get(key)?.hash)files=readZip(buf)
    }
    const last=ctx.get(key)?.time??0
    const stillCurrent=ctx.now()<Date.UTC(2000+Number(season.slice(-2)),7,1)
    if(!files&&(!existsSync(file)||stillCurrent&&ctx.now()-last>=week/2)){
      const data=await download(ctx,dir,season)
      if(!data)continue
      files=data.files;hash=data.hash
    }
    if(!files)continue
    let count=0
    for(const [name,bytes] of files){
      if(ctx.signal.aborted)return
      const series=footballSeries(bytes,season)
      count+=series.length
      ctx.save({source:'football-data:'+season+'/'+name,series,note:hash})
      await new Promise(resolve=>setImmediate(resolve))
    }
    ctx.set(key,{hash,time:ctx.now(),url:archiveUrl(season)})
    ctx.log('Football-Data · '+count+' piețe din sezonul '+season+' · cote de referință fără ore exacte')
  }
}
