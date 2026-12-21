import type {Quote,Series,Match} from './types.ts'
import {pair,confirm} from './strategy.ts'

type Side='H'|'A'
type Phase='pre'|'live'
type Line={H:Quote[],A:Quote[]}
type View={book:string,H:Quote,A:Quote,p:number,old?:number,far?:number}
type Entry={time:number,side:Side,quote:Quote,move:number,refs:string}
export type Plan={
  version:string,controlFromUTC:string,untilUTC:string,books:string[],phases:Phase[],
  grid:number,freshPre:number,freshLive:number,preWindow:number,windowPre:number,windowLive:number,
  delay:number,stressDelay:number,exit:number,nominal:number,cost:number,stressCost:number,stressPenalty:number,
  rules:Record<string,string>,bootstrap:number,seed:number
}
export const rules=['M','R','L','D'] as const
export const scenarios=['baza','fara_cost','cost_4','alunecare','intarziere'] as const
type Strategy=typeof rules[number]
type Scenario=typeof scenarios[number]
const orient=(side:Side,p:number)=>side==='H'?p:1-p
const other=(side:Side):Side=>side==='H'?'A':'H'
const sorted=(rows:View[],s:Side)=>rows.slice().sort((x,y)=>y[s].odds-x[s].odds||x.book.localeCompare(y.book))
const mean=(rows:View[],fn:(v:View)=>number)=>rows.reduce((total,x)=>total+fn(x),0)/rows.length
export function partition(m:Match,c:Plan){
  const split=Date.parse(c.controlFromUTC)
  if(m.start>=Date.parse(c.untilUTC))return 'ulterioare'
  if(m.start>=split && m.actualStart!>=split)return 'control'
  if(m.start<split && m.end!<split-c.preWindow*1000)return 'explorare'
  return 'separat'
}

function entry(rule:Strategy,now:View[],time:number):Entry|undefined{
  for(const side of ['H','A'] as const){
    const select=(v:View,refs:View[],move:number)=>({time,side,quote:v[side],move,refs:refs.map(r=>r.book).join('+')})
    if(rule==='L'){
      for(const v of sorted(now,side)){
        const refs=now.filter(r=>r.book!==v.book)
        if(refs.length!==2||Math.abs(refs[0].p-refs[1].p)>.04+1e-10)continue
        const edge=orient(side,mean(refs,r=>r.p))-1/v[side].odds
        if(edge>=.02-1e-10)return select(v,refs,edge)
      }
      continue
    }
    const change=(x:View)=>orient(side,x.p)-orient(side,x.old!)
    const refs=now.filter(x=>x.old!=null&&(rule!=='D'||x.far!=null)&&(rule!=='M'||change(x)>=.03-1e-10))
    if(refs.length<2)continue
    const move=mean(refs,change)
    if(rule==='R'&&move>-.05+1e-10)continue
    if(rule==='D'&&(move<.01-1e-10||mean(refs,x=>orient(side,x.old!)-orient(side,x.far!))>-.05+1e-10))continue
    return select(sorted(now,side)[0],refs,move)
  }
}
function linesFor(s:Series,c:Plan,phase:Phase,start:number,end:number){
  const lines=new Map<string,Line>(c.books.map(book=>[book,{H:[],A:[]}]))
  for(const q of s.quotes){
    if(q.role!=='fr'||q.phase!==phase||q.coarse||q.observed||q.scheduledOnly||q.at<start||q.at>=end)continue
    if(q.outcome==='H'||q.outcome==='A')lines.get(q.book)?.[q.outcome].push(q)
  }
  for(const l of lines.values())for(const rows of [l.H,l.A]){
    rows.sort((a,b)=>a.at-b.at||Number(b.active)-Number(a.active))
  }
  return lines
}
function snapshot(lines:Map<string,Line>,at:number,age:number,history=false){
  const views:View[]=[]
  for(const [book,l] of lines){
    const now=pair(l,at,age)
    if(!now)continue
    const v:View={...now,book}
    if(history){
      v.old=pair(l,at-60000,age)?.p
      if(v.old!=null)v.far=pair(l,at-300000,age)?.p
    }
    views.push(v)
  }
  return views
}
function play(s:Series,c:Plan,lines:Map<string,Line>,phase:Phase,rule:Strategy,scenario:Scenario,o:Entry|undefined){
  const fee=scenario==='fara_cost'?0:scenario==='cost_4'?c.stressCost:c.cost
  const slip=scenario==='alunecare'?c.stressPenalty:0
  const delay=1000*(scenario==='intarziere'?c.stressDelay:c.delay)
  const window=1000*(phase==='live'?c.windowLive:c.windowPre)
  const m=s.match, N=c.nominal
  const out={
    id:m.id,league:m.league,match:m.home+' – '+m.away,start:m.start,end:m.end!,lot:partition(m,c),
    phase,rule,scenario,fee,slip,delay:delay/1000,signal:o?.time??null,side:o?.side??'',refs:o?.refs??'',
    move:o?.move??null,book:o?.quote.book??'',shown:o?.quote.odds??null,
    buy:null as number|null,entryOdds:null as number|null,first:0,hedgeSignal:null as number|null,
    hedgeBook:'',exit:null as number|null,exitOdds:null as number|null,second:0,limits:'',charges:0,stake:0,
    result:'',hold:null as number|null,net:null as number|null,reason:'Fără semnal'
  }
  if(!o)return out
  const fail=(reason:string)=>({...out,reason})
  const check=(b:string,k:Side,t:number)=>confirm(lines.get(b)![k],t,t+delay,window,true)
  const first=check(o.quote.book,o.side,o.time)
  const q=first.quote
  if(!q)return fail('Intrare · '+first.reason)
  const price=N*(1/q.odds+slip)
  if(price>=N||price>(q.limit??Infinity))return fail('Intrare · preț sau limită')
  out.buy=q.at
  out.entryOdds=q.odds
  out.limits=q.limit==null?'necunoscute':'publicate'
  out.first=price
  out.charges=price*fee
  out.stake=price+out.charges
  const opp=other(o.side)
  const a=s.market.results?.[o.side],b=s.market.results?.[opp]
  const graded=(a==='WIN'&&b==='LOSE')||(a==='LOSE'&&b==='WIN')
  out.result=a??'UNDECIDED'
  if(graded)out.hold=out.net=(a==='WIN'?N:0)-out.stake
  // The exit venue is chosen on the information available at the time of the
  // hedge signal. Never fall back to another venue after a failed execution.
  const at=q.at+1000*c.exit
  out.hedgeSignal=at
  const views=snapshot(lines,at,1000*(phase==='live'?c.freshLive:c.freshPre))
  const candidate=sorted(views,opp)[0]
  if(!candidate)return fail('Expus · lipsește o pereche recentă')
  out.hedgeBook=candidate.book
  const next=check(candidate.book,opp,at)
  const x=next.quote
  if(!x)return fail('Expus · '+next.reason)
  const second=N*(1/x.odds+slip)
  if(second>=N||second>(x.limit??Infinity))return fail('Expus · preț sau limită')
  out.second=second
  out.exit=x.at
  out.exitOdds=x.odds
  if(x.limit==null)out.limits='necunoscute'
  out.charges=(price+second)*fee
  out.stake=price+second+out.charges
  out.net=graded?N-out.stake:null
  out.reason=graded?'Acoperit':'Decontare incertă'
  return out
}
export type Trial=ReturnType<typeof play>
export function simulate(s:Series,c:Plan){
  const m=s.match
  if(!m.actualStart||!m.end||m.end<=m.actualStart||s.market.id!=='h2h|incl_ot'||s.market.comparable!==true||
    s.market.outcomes.slice().sort().join(',')!=='A,H')throw Error('Meci incompatibil '+m.id)
  const rows:Trial[]=[]
  for(const phase of c.phases){
    const start=phase==='live'?m.actualStart:m.start-c.preWindow*1000
    const end=phase==='live'?m.end:Math.min(m.start,m.actualStart)
    const age=1000*(phase==='live'?c.freshLive:c.freshPre)
    const lines=linesFor(s,c,phase,start,end)
    const first=new Map<Strategy,Entry>()
    for(let time=start;time<end&&first.size<rules.length;time+=c.grid*1000){
      const views=snapshot(lines,time,age,true)
      if(views.length<2)continue
      for(const rule of rules){
        if(first.has(rule))continue
        const hit=entry(rule,views,time)
        if(hit)first.set(rule,hit)
      }
    }
    for(const rule of rules)for(const scenario of scenarios)rows.push(play(s,c,lines,phase,rule,scenario,first.get(rule)))
  }
  return rows
}