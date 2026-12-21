import {identifyBook} from './books.ts'
import type {Venue,OutlierInput} from './outlier-types.ts'

export const size=10
export const slip=.01
export const minimumGap=.05,minimumNet=.02,minimumBooks=2
export const ttl={pre:300000,live:90000}
const epsilon=1e-10
const median=(xs:number[])=>{
  const list=xs.slice().sort((x,y)=>x-y)
  const k=Math.floor(list.length/2)
  return list.length%2?list[k]:(list[k-1]+list[k])/2
}
export function feePerContract(venue:Venue,price:number,rate?:number){
  if(!(price>0&&price<1)||rate!=null&&(!Number.isFinite(rate)||rate<0||rate>1))throw Error('Tarif sau preț nevalid.')
  const coefficient=rate??(venue==='polymarket'?.05:.07)
  const total=size*coefficient*price*(1-price)
  // Conservative whole-cent ceiling for a 10-contract Kalshi ticket.
  return (venue==='kalshi'?Math.ceil(total*100-1e-9)/100:total)/size
}

export function detect(input:OutlierInput,mode:'consensus'|'unibet'='consensus'){
  const {at,phase,side,venue,ask,reference,threeWay=false}=input
  if(!['kalshi','polymarket'].includes(venue)||!['H','A','D'].includes(side)||!['pre','live'].includes(phase)||
    !Number.isSafeInteger(at)||!(ask>0&&ask<1)||side==='D'&&!threeWay)return
  if(input.bid!=null&&!(input.bid>0&&input.bid<ask)||input.askSize!=null&&!(Number.isFinite(input.askSize)&&input.askSize>0))return
  const byGroup=new Map<string,{name:string;value:number;at:number}>()
  for(const b of reference){
    if(!b.book||!Number.isSafeInteger(b.at)||b.at>at||at-b.at>ttl[phase])continue
    const id=identifyBook(b.book)
    if(mode==='unibet'&&id.book!=='unibet.fr')continue
    if(!['fr','ref'].includes(id.role)||/^(poly(market)?|kalshi|betfair[-_]ex)([._ -]|$)/.test(id.book))continue
    if(threeWay!==(b.D!=null))continue
    const prices=threeWay?[b.H,b.A,b.D!]:[b.H,b.A]
    if(!prices.every(x=>Number.isFinite(x)&&x>1))continue
    const sum=prices.reduce((s,x)=>s+1/x,0)
    if(sum<.98||sum>1.3)continue
    const group=(id.group||b.group||id.book).trim().toLowerCase()
    const old=byGroup.get(group)
    if(!group||old&&(old.at>b.at||old.at===b.at&&old.name<=id.book))continue
    byGroup.set(group,{name:id.book,value:1/b[side]!/sum,at:b.at})
  }
  const lines=[...byGroup.values()]
  if(mode==='unibet'?lines.length!==1:lines.length<minimumBooks)return
  const prob=median(lines.map(l=>l.value))
  const mad=median(lines.map(l=>Math.abs(l.value-prob)))
  const threshold=Math.max(minimumGap,3*1.4826*mad)
  const edge=prob-ask
  const fee=feePerContract(venue,ask,input.feeRate)
  const net=edge-fee-slip
  return {prob,edge,gross:edge,fee,net,count:lines.length,mad,threshold,
    books:lines.map(x=>x.name).sort(),oldest:Math.min(...lines.map(x=>x.at)),
    outlier:edge+epsilon>=threshold&&net+epsilon>=minimumNet&&ask+fee+slip<1}
}
export type Signal=NonNullable<ReturnType<typeof detect>>