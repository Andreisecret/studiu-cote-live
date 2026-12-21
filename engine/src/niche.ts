import type {Observation} from './outlier-engine.ts'
import type {Capture} from './outlier-feed.ts'

// Explicit research universe. A league label is not a measure of liquidity.
export const niche:Record<string,string>={
  "soccer_england_league1": "Anglia · League One",
  "soccer_england_league2": "Anglia · League Two",
  "soccer_germany_liga3": "Germania · 3. Liga",
  "soccer_germany_bundesliga2": "Germania · 2. Bundesliga",
  "soccer_italy_serie_b": "Italia · Serie B",
  "soccer_spain_segunda_division": "Spania · Segunda",
  "soccer_efl_champ": "Anglia · Championship",
  "soccer_australia_aleague": "Australia · A-League",
  "soccer_belgium_first_div": "Belgia · Pro League",
  "soccer_switzerland_superleague": "Elveția · Super League",
  "soccer_greece_super_league": "Grecia · Super League",
  "soccer_spl": "Scoția · Premiership",
  "soccer_turkey_super_league": "Turcia · Süper Lig",
  "soccer_germany_bundesliga_women": "Germania · Bundesliga F",
  "icehockey_liiga": "Finlanda · Liiga",
  "icehockey_ahl": "Hochei · AHL",
  "icehockey_pwhl": "Hochei · PWHL",
  "handball_germany_bundesliga": "Germania · Handbal",
  "basketball_nbl": "Australia · NBL",
  "basketball_wncaab": "Baschet universitar F",
  "basketball_ncaab": "Baschet universitar M",
  "americanfootball_ncaaf_fcs": "Fotbal american · FCS",
  "soccer_england_efl_trophy": "Anglia · EFL Trophy",
  "cricket_big_bash": "Cricket · Big Bash"
}
export const names:Record<string,string>={...niche,basketball_nba:'NBA',americanfootball_nfl:'NFL',icehockey_nhl:'NHL',
  soccer_france_ligue_one:'Ligue 1',soccer_epl:'Premier League',upcoming:'Toate sporturile'}
export const leagueName=(s:string)=>Object.hasOwn(names,s)?names[s]:s
export function nichePlan(active:Set<string>){
  const first=['icehockey_ahl','basketball_wncaab','americanfootball_ncaaf_fcs','basketball_ncaab','soccer_germany_liga3','soccer_england_league2','soccer_england_league1']
  return [...new Set([...first,...Object.keys(niche)])].filter(k=>active.has(k))
}
export class Queue {
  unseen:string[]
  again:{scope:string;due:number;priority:number}[]=[]
  constructor(scopes:string[]){this.unseen=scopes.slice()}
  next(at:number,remaining:number){
    this.again.sort((a,b)=>b.priority-a.priority||a.due-b.due)
    const ready=this.again.findIndex(r=>r.due<=at)
    if(this.again.length&&(ready>=0||!this.unseen.length||remaining<=this.again.filter(x=>x.priority>=2).length)){
      const [item]=this.again.splice(Math.max(0,ready),1)
      return {...item,repeat:true}
    }
    const scope=this.unseen.shift()
    return scope?{scope,due:at,repeat:false}:undefined
  }
  revisit(s:Capture,rows:Observation[],interval:number){
    if(!rows.length)return
    const priority=rows.some(r=>r.candidate&&!r.block)?3:rows.some(r=>r.candidate)?2:1
    this.again.push({scope:s.scope,due:s.at+Math.max(interval,rows.some(r=>r.phase==='live')?40:65)*1000,priority})
  }
}