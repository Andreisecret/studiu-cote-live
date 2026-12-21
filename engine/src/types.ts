// All timestamps are UTC epoch milliseconds. Names and market rules are canonical.
export type OutcomeResult = 'WIN'|'LOSE'|'HALFWIN'|'HALFLOSS'|'PUSH'|'CANCELLED'|'UNDECIDED'
export type Match = {
  id:string; sport:string; league:string; home:string; away:string; start:number;
  actualStart?:number; finished?:boolean; end?:number
}
export type Market = {
  id:string; // stable e.g. '1x2|reg', 'total|reg|2.5', 'h2h|incl_ot', 'ah|reg|-1.5'
  outcomes:string[]; // canonical keys, e.g. ['H','D','A'], ['O','U'], ['H','A']
  results?:Record<string,OutcomeResult>; // for these selections only
  comparable?:boolean; // false if semantics or settlement rules unknown
  settledAt?:number
}
export type Role='fr'|'ref'|'poly'|'kalshi'|'other'
export type Quote = {
  book:string; role:Role; outcome:string;
  at:number; // time when data was known (snapshot time / archive recording time)
  changed?:number; // source change, if available
  checkedAt?:number; // source reports observation, distinct from a price change
  odds:number; // decimal payout incl. stake; zero OK for withdrawn offers
  active:boolean;
  phase:'pre'|'live'|'unknown';
  scheduledOnly?:boolean; // in-play inferred from the scheduled start, with no confirmed kick-off
  limit?:number; // available stake in source units
  bid?:number; ask?:number; // contract price (0-1), best selling and buying
  bidSize?:number; askSize?:number; // contracts
  observed?:boolean; // true only for prospective, directly collected quotes
  coarse?:'open'|'close'; // untimed pre-match indication; at used only as ordering key
  group?:string; // upstream feed to count once
  rowId?:number; // SQLite reference
}
export type Series={match:Match;market:Market;quotes:Quote[]}
export type Batch={source:string; series:Series[]; note?:string}
export type Context={
  now:()=>number; signal:AbortSignal; log:(message:string)=>void;
  save:(batch:Batch)=>void;
  get:(key:string)=>any; set:(key:string,value:any)=>void; // persistent per installation
  fetch:(url:string,init?:RequestInit)=>Promise<Response>; // timeout + abort; no automatic retries
}
