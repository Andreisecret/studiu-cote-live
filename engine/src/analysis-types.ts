/** Public reporting contract. Timestamps are epoch ms in UTC.
 * Returns, uncertainty bounds and drawdown use one unit per opportunity;
 * roi is a fraction, not a percent. All scenarios remain simulations. */
export interface AnalysisOptions {
  marginMethod:'proportional'|'power'
  preFreshMs:number
  liveFreshMs:number
  delayMs:number
  stressDelayMs:number
  exitMs:number
  fee:number           // assumed exchange cost per side as fraction of notional
  stressSlippage:number // adverse price change as a fraction of net odds
  holdout:number       // last fraction of distinct matches
  resamples:number
}
export type Phase='pre'|'live'
export type Origin='observed'|'estimated'|'archive'|'open'|'close'
export type Scenario='ideal'|'realistic'|'pessimistic'
export type Strategy='value'|'arbitrage'|'trading'
export type Segment='explore'|'holdout'|'all'
export type Dimension={
  strategy:Strategy; scope:'fr'|'hypothetical'; phase:Phase; origin:Origin;
  scenario:Scenario; variant:string; book:string; split:Segment
}
export type Decision=Dimension & {
  matchId:string; sport:string; league:string; market:string; outcome:string;
  at:number; entryAt:number|null; exitAt:number|null;
  status:'bet'|'abstain'|'unverified'|'unsettled'; reason:string;
  probability:number|null; signalOdds:number|null; entryOdds:number|null;
  edge:number|null; profit:number|null; result:string; brier:number|null;
  rowIds:number[]; detail:string
}
export type Summary=Dimension & {
  wins:number; winRate:number|null; // positive net P&L / settled bets
  matches:number; bets:number; abstentions:number; unverified:number; unsettled:number;
  profit:number|null; roi:number|null; drawdown:number|null; brier:number|null;
  low:number|null; high:number|null; // 95% match bootstrap for ROI
  pAdjusted:number|null; // adjusted two-sided p, holdout mean profit per match
}
export type Comparison=Dimension & {
  baseline:string; matches:number; opportunities:number;
  baselineProfit:number; profit:number; deltaPerMatch:number;
  low:number|null; high:number|null; pAdjusted:number|null
}
export type Lead={
  origin:Origin; phase:Phase; a:string; b:string; aFirst:number; bFirst:number;
  uncertain:number; // overlapping intervals, direction not established
}
export type BoardRow={
  matchId:string; sport:string; league:string; home:string; away:string; market:string;
  origin:Origin; phase:Phase; at:number; group:string; outcome:string; book:string;
  role:string; odds:number; probability:number; checkedAt:number; oldest:number;
  newest:number; rowIds:number[]
}
export type Analysis={
  options:AnalysisOptions; cutoff:number|null; matches:number;
  decisions:Decision[]; summary:Summary[]; comparisons:Comparison[]; leads:Lead[];
  exclusions: Record<string,number>; warnings:string[];
  boards:BoardRow[]
  breakdown:(Summary & {sport:string;league:string;market:string})[]
}
