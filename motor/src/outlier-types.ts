import type {Match} from './types.ts'
export type Venue='polymarket'|'kalshi'
export type Side='H'|'A'
export type ExchangeOffer={
  matchId:string;venue:Venue;side:Side;contract:string;at:number;
  ask:number;bid?:number;askSize?:number;bidSize?:number;
  feeRate?:number;verifiedTerms:boolean;note?:string;sourceTime?:number
}
export type DirectData={offers:ExchangeOffer[];notes:string[]}
export type ReadMarket={now:()=>number;signal:AbortSignal;fetch:(url:string,init?:RequestInit)=>Promise<Response>}
export type ExchangeReader=(ctx:ReadMarket,games:Match[])=>Promise<DirectData>
export type RefLine={book:string;group?:string;H:number;A:number;D?:number;at:number}
export type OutlierInput={
  at:number;phase:'live'|'pre';venue:Venue;side:Side|'D';threeWay?:boolean;reference:RefLine[];
  ask:number;bid?:number;askSize?:number;feeRate?:number
}