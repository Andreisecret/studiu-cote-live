import type {Series,Quote} from './types.ts'

export type Rules={version:string,lookback:number,move:number,agreement:number,edge:number,grid:number,freshPre:number,freshLive:number,delay:number,stressDelay:number,exit:number,windowPre:number,windowLive:number,nominal:number,costExchange:number,costFrance:number,stressPenalty:number,preWindow:number}
export const targets=['FR','unibet.fr','polymarket','kalshi'] as const
export type Target=typeof targets[number]
type Side='H'|'A'
type Phase='pre'|'live'
type Line={H:Quote[],A:Quote[]}
type Board={book:string,H:Quote,A:Quote,p:number,before:number}
type Opportunity={at:number,phase:Phase,target:Target,side:Side,book:string,offer:Quote,prob:number,edge:number,reference:string,ref1:number,ref2:number,move1:number,move2:number}
export function validateRules(r:Rules){
  for(const name of ['lookback','grid','freshPre','freshLive','delay','stressDelay','exit','windowPre','windowLive','nominal','preWindow'] as const){
    if(!Number.isSafeInteger(r[name])||r[name]<1)throw Error('Parametru invalid '+name)
  }
  for(const name of ['move','agreement','edge','costExchange','costFrance','stressPenalty'] as const){
    if(!Number.isFinite(r[name])||r[name]<0||r[name]>=1)throw Error('Proporție invalidă '+name)
  }
  if(r.delay>r.stressDelay||r.preWindow>86400)throw Error('Verifică întârzierile și intervalul pre-meci.')
}
// Binary search over the publication time. Across simultaneous corrections the
// last row prevails, with withdrawal taking precedence over a simultaneous quote.
function upper(rows:Quote[],at:number){
  let l=0,h=rows.length
  while(l<h){
    const m=(l+h)>>>1
    if(rows[m].at<=at)l=m+1
    else h=m
  }
  return l
}
const ok=(q:Quote)=>q.active&&Number.isFinite(q.odds)&&q.odds>1&&
  (q.limit==null||q.limit>0)&&(q.checkedAt??q.at)<=q.at&&(q.changed??q.at)<=q.at
export function pair(line:Line,t:number,age:number){
  const H=line.H[upper(line.H,t)-1],A=line.A[upper(line.A,t)-1]
  if(!H||!A||!ok(H)||!ok(A)||t-(H.checkedAt??H.at)>age||t-(A.checkedAt??A.at)>age)return
  const p=1/H.odds,q=1/A.odds
  if(p+q<.98||p+q>1.3)return
  return {H,A,p:p/(p+q)}
}
function opportunities(lines:Map<string,Line>,phase:Phase,start:number,stop:number,r:Rules){
  const age=(phase==='pre'?r.freshPre:r.freshLive)*1000
  const hits=new Map<Target,Opportunity>()
  let ticks=0,common=0
  for(let at=start+r.lookback*1000;at<stop;at+=r.grid*1000){
    ticks++
    const boards:Board[]=[]
    for(const [book,line] of lines){
      const now=pair(line,at,age)
      if(!now)continue
      const old=pair(line,at-r.lookback*1000,age)
      if(old)boards.push({book,...now,before:old.p})
    }
    const poly=boards.find(b=>b.book==='polymarket'),kalshi=boards.find(b=>b.book==='kalshi')
    const fr=boards.filter(b=>b.H.role==='fr')
    if(!poly||!kalshi||!fr.length)continue
    common++
    const france={p:fr.reduce((s,b)=>s+b.p,0)/fr.length,before:fr.reduce((s,b)=>s+b.before,0)/fr.length,
      book:fr.map(b=>b.book).sort().join('+')}
    for(const target of targets){
      if(hits.has(target))continue
      const a=target==='polymarket'?kalshi:poly
      const b=target==='polymarket'||target==='kalshi'?france:kalshi
      if(Math.abs(a.p-b.p)>r.agreement+1e-10)continue
      for(const side of ['H','A'] as const){
        const orient=(p:number)=>side==='H'?p:1-p
        const ref1=orient(a.p),ref2=orient(b.p),move1=ref1-orient(a.before),move2=ref2-orient(b.before)
        if(Math.min(move1,move2)+1e-10<r.move)continue
        const prob=(ref1+ref2)/2
        const possible=target==='FR'?fr:boards.filter(q=>q.book===target)
        if(!possible.length)continue
        const best=possible.slice().sort((x,y)=>y[side].odds-x[side].odds||x.book.localeCompare(y.book))[0]
        const offer=best[side],edge=prob-1/offer.odds
        if(edge+1e-10<r.edge)continue
        hits.set(target,{at,phase,target,book:best.book,side,offer,prob,edge,ref1,ref2,move1,move2,reference:a.book+' / '+b.book})
        break
      }
    }
  }
  return {hits,ticks,common}
}

export function confirm(rows:Quote[],at:number,from:number,window:number,enter:boolean){
  for(let i=upper(rows,enter?at:from-1);i<rows.length;){
    const time=rows[i].at
    if(time>from+window)break
    let j=i
    while(j+1<rows.length&&rows[j+1].at===time)j++
    const q=rows[j]
    if(!ok(q))return {reason:'cotă retrasă'}
    if(time>=from&&(q.checkedAt??time)>=from)return {reason:'',quote:q}
    i=j+1
  }
  return {reason:'reverificare lipsă'}
}

function execute(s:Series,phase:Phase,target:Target,o:Opportunity|undefined,lines:Map<string,Line>,r:Rules,stress:boolean){
  const exchange=target==='kalshi'||target==='polymarket'
  const fee=exchange?r.costExchange:r.costFrance
  const slip=stress?r.stressPenalty:0
  const delay=stress?r.stressDelay:r.delay
  const window=1000*(phase==='pre'?r.windowPre:r.windowLive)
  const base={phase,target,scenario:stress?'stres':'bază',book:o?.book??'',side:o?.side??'',signal:o?.at??null,
    reference:o?.reference??'',change1:o?.move1??null,change2:o?.move2??null,ref1:o?.ref1??null,ref2:o?.ref2??null,
    prob:o?.prob??null,odds:o?.offer.odds??null,edge:o?.edge??null,signalChecked:o?.offer.checkedAt??o?.offer.at??null,delay,fee,slip,
    entry:null as number|null,entryOdds:null as number|null,entryLimit:null as number|null,
    exit:null as number|null,exitOdds:null as number|null,exitLimit:null as number|null,
    first:0,second:0,costs:0,stake:0,net:null as number|null,hold:null as number|null,
    result:'',volume:'',state:'absent',reason:'Fără semnal'}
  if(!o)return base
  const out=(state:string,reason:string)=>({...base,state,reason})
  const line=lines.get(o.book)!
  const entry=confirm(line[o.side],o.at,o.at+delay*1000,window,true)
  const q=entry.quote
  if(!q)return out('neconfirmat',entry.reason)
  base.entryOdds=q.odds
  base.entryLimit=q.limit??null
  const buy=1/q.odds+slip
  if(o.prob-buy+1e-10<r.edge||buy>=1)return out('abținere','Avantaj dispărut la reverificare')
  const first=buy*r.nominal
  if(q.limit==null?exchange:q.limit+1e-9<first)return out('neconfirmat','Limită de intrare insuficientă sau necunoscută')
  base.volume=q.limit==null?'necunoscut':'publicat'
  base.entry=q.at
  base.first=first
  base.costs=first*fee
  base.stake=first+base.costs
  const opposite=o.side==='H'?'A':'H'
  const result=s.market.results?.[o.side],other=s.market.results?.[opposite]
  base.result=result??'UNDECIDED'
  const valid=(result==='WIN'&&other==='LOSE')||(result==='LOSE'&&other==='WIN')
  if(valid)base.hold=(result==='WIN'?r.nominal:0)-base.stake
  // The target price is never used at signal time. A failed second leg
  // leaves the first one exposed all the way through settlement.
  const exit=confirm(line[opposite],q.at,q.at+r.exit*1000,window,false)
  const hedge=exit.quote
  const uncovered=(cause:string)=>{
    base.net=base.hold
    return out('deschis',cause)
  }
  if(!hedge)return uncovered(exit.reason)
  base.exitLimit=hedge.limit??null
  base.exitOdds=hedge.odds
  const second=(1/hedge.odds+slip)*r.nominal
  if(second>=r.nominal)return uncovered('Preț de acoperire invalid')
  if(hedge.limit==null?exchange:hedge.limit+1e-9<second)return uncovered('Limită de acoperire insuficientă sau necunoscută')
  if(hedge.limit==null)base.volume='necunoscut'
  base.exit=hedge.at
  base.second=second
  base.costs=(first+second)*fee
  base.stake=first+second+base.costs
  if(valid)base.net=r.nominal-base.stake
  return out('acoperit',valid?'Ambele cote observate':'Decontare neconfirmată')
}

export function replay(s:Series,r:Rules,lot:string){
  validateRules(r)
  const m=s.match
  const rows=[]
  if(!m.actualStart||!m.end||m.end<=m.actualStart||s.market.id!=='h2h|incl_ot'||s.market.comparable===false||
    s.market.outcomes.slice().sort().join(',')!=='A,H')throw Error('Piață sau timp incompatibil pentru '+m.id)
  const byBook=new Map<string,number>()
  for(const q of s.quotes)byBook.set(q.book,(byBook.get(q.book)??0)+1)
  for(const phase of ['pre','live'] as const){
    const start=phase==='pre'?m.start-r.preWindow*1000:m.actualStart
    const stop=phase==='pre'?Math.min(m.start,m.actualStart):m.end
    const lines=new Map<string,Line>()
    for(const q of s.quotes){
      if(q.phase!==phase||q.coarse||q.observed||q.at>=stop||q.at<start-1000*r.freshPre||!['H','A'].includes(q.outcome))continue
      if(!['bwin.fr','pmu.fr','unibet.fr','kalshi','polymarket'].includes(q.book))continue
      if(!lines.has(q.book))lines.set(q.book,{H:[],A:[]})
      lines.get(q.book)![q.outcome as Side].push(q)
    }
    for(const x of lines.values())for(const k of ['H','A'] as const)x[k].sort((a,b)=>a.at-b.at||Number(b.active)-Number(a.active))
    const {hits,ticks,common}=opportunities(lines,phase,start,stop,r)
    for(const target of targets)for(const stress of [false,true]){
      const decision=execute(s,phase,target,hits.get(target),lines,r,stress)
      rows.push({id:m.id,lot,league:m.league,home:m.home,away:m.away,start:m.actualStart,ticks,common,...decision})
    }
  }
  return {rows,coverage:{id:m.id,lot,league:m.league,home:m.home,away:m.away,start:m.actualStart,
    quotes:s.quotes.length,unibet:byBook.get('unibet.fr')??0,bwin:byBook.get('bwin.fr')??0,pmu:byBook.get('pmu.fr')??0,
    kalshi:byBook.get('kalshi')??0,polymarket:byBook.get('polymarket')??0}}
}
export type Decision=ReturnType<typeof replay>['rows'][number]
