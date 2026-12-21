// Verifică agregatele publicate. Nu încarcă motorul, cotele sau vreun serviciu.
import {readFileSync} from 'node:fs'

const delays=[5,10,20]
const scenarios=['base','size50','size100','quarter','stable','fresh','slip3','strict','first']
const expected={ // total, live, ambele burse, semnale live, intrări la 5/10/20 s
  pilot:[35,35,35,48,17,13,9],
  main:[500,478,470,787,341,288,207],
  all:[530,508,500,835,364,304,217],
  first500Live:[500,500,492,823,358,299,216],
  first500Both:[500,500,500,830,362,302,215]
}
const counts=['signals','blocked','other','volumeReject','entries','games','wins','updated','stale'] as const
type Stat=Record<typeof counts[number]|'seconds'|'contracts'|'fees'|'slippage'|'turnover',number>&{
  scenario:string; meanPrice:number|null; meanRef:number|null; gross:number|null; net:number|null
  winRate:number|null; roi:number|null; interval:number[]|null
}
type Group={games:number;stats:Stat[];key:string;month:string;division:number;venue:string;comparable:number}
type Cohort={inventory:Record<string,number>;primary:Stat[];pre:Stat[];liquidity:Stat[];
  venue:Group[];leagues:Group[];months:Group[];divisions:Group[];funnel:{seconds:number;reasons:Record<string,number>}[]}

let where='fișier'
function check(ok:unknown,why:string):asserts ok{
  if(!ok)throw Error(where+' · '+why)
}
const count=(n:number)=>Number.isSafeInteger(n)&&n>=0
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0)
function equal(x:number|null,y:number,label:string){
  check(x!==null&&Number.isFinite(x)&&Math.abs(x-y)<1e-8,label+' ('+x+' în loc de '+y+')')
}
function stat(r:Stat,seconds:number,scenario='base'){
  const n=scenario==='size50'?50:scenario==='size100'?100:10
  const slip=['slip3','strict'].includes(scenario) ? .03 : .01
  check(r.seconds===seconds&&r.scenario===scenario&&r.contracts===n,'variantă, timp sau număr de contracte')
  check(counts.every(k=>count(r[k]))&&r.games<=r.entries&&r.entries<=2*r.games&&r.wins<=r.entries&&
    r.updated+r.stale<=r.entries,'numărări incompatibile')
  const eligible=r.signals-r.blocked-r.other
  check(r.entries+r.volumeReject<=eligible,'prea multe intrări')
  if(scenario==='base')check(r.volumeReject===0&&r.entries===eligible,'bilanțul semnalelor')
  equal(r.slippage,n*slip*r.entries,'rezervă de execuție')
  check(Number.isFinite(r.fees)&&r.fees>=0,'comisioane')
  if(!r.entries){
    check(r.turnover===0&&r.fees===0&&[r.meanPrice,r.meanRef,r.net,r.roi,r.gross,r.winRate,r.interval].every(x=>x===null),
      'fără intrări, rezultatul trebuie să lipsească')
    return
  }
  check(r.meanPrice!==null&&r.meanPrice>0&&r.meanRef!==null&&r.meanRef<=1&&r.meanRef-r.meanPrice>=.05-1e-9,'preț sau prag')
  const stake=n*r.entries*r.meanPrice,payout=n*r.wins
  equal(r.turnover,stake+r.fees+r.slippage,'cost')
  equal(r.gross,payout-stake,'brut')
  equal(r.net,payout-r.turnover,'net')
  equal(r.roi,(payout-r.turnover)/r.turnover,'randament')
  equal(r.winRate,r.wins/r.entries,'rată de câștig')
  if(r.interval!==null)check(Array.isArray(r.interval)&&r.interval.length===2&&r.interval.every(Number.isFinite)&&
    r.interval[0]>=-1-1e-9&&r.interval[0]<=r.interval[1],'interval de încredere')
}

function verify(){
  const doc=JSON.parse(readFileSync(new URL('../rezultate/nisa-500.json',import.meta.url),'utf8'))
  check(doc.target===500&&doc.planHash==='ae071540218954997a94e006ec647e3b0f976d9d1545b140baaa99a2c2c2652c','plan diferit')
  for(const [name,[total,live,both,signals,...entries]] of Object.entries(expected)){
    where=name
    const c:Cohort=doc[name],v=c.inventory
    check(v.total===total&&v.live===live&&v.both===both&&v.poly+v.kalshi-both===live&&
      Math.min(v.poly,v.kalshi)>=both&&v.pre<=total,'acoperire sau dublare între burse')
    check(v.quotes===v.unibet+v.exchange&&v.withLimit<=v.exchange&&v.ask===0&&v.bid===0&&v.askSize===0,'inventarul cotelor')
    check(c.venue.some(g=>g.venue==='polymarket')&&c.venue.some(g=>g.venue==='kalshi'),'burse')
    if(name!=='pilot'){
      const all:Cohort=doc.all
      check(['total','live','both','poly','kalshi','pre','quotes','checked'].every(k=>count(v[k])&&v[k]<=all.inventory[k]),
        'subgrup incompatibil cu lotul extins')
    }
    check(c.primary.length===3&&c.pre.length===3&&c.funnel.length===3&&c.liquidity.length===27,'grilă incompletă')
    equal(v.checked,sum([...c.primary,...c.pre].map(r=>r.entries)),'verificări pe toate întârzierile')
    for(const [i,d] of delays.entries()){
      where=name+' · '+d+' s'
      const b=c.primary[i],p=c.pre[i],f=c.funnel[i]
      stat(b,d);stat(p,d)
      check(b.signals===signals&&b.entries===entries[i]&&b.games<=live&&b.signals<=v.poly+v.kalshi&&
        b.interval!==null&&p.signals===c.pre[0].signals&&p.signals<=2*v.pre,'lot sau încercări')
      check(f.seconds===d&&Object.values(f.reasons).every(count)&&sum(Object.values(f.reasons))===signals&&
        f.reasons.Eligibil===b.entries&&sum(Object.entries(f.reasons).map(([k,n])=>k.startsWith('Limită')?n:0))===b.blocked,
        'motivele de acceptare și respingere')
      if(name==='main'){
        check(b.games===[251,210,161][i]&&b.wins===[41,27,16][i]&&p.signals===3&&p.entries===1,'meciuri distincte sau câștiguri')
        equal(b.net,[-269.890277767249,-267.713549280445,-221.664935953714][i],'net publicat')
      }
      for(const [key,length] of [['venue',2],['division',2],['key',7],['month',name==='pilot'?1:3]] as const){
        const groups=key==='key'?c.leagues:key==='venue'?c.venue:key==='month'?c.months:c.divisions
        check(groups.length===length&&new Set(groups.map(g=>g[key])).size===length,'grupuri duplicate · '+key)
        if(key!=='venue')equal(sum(groups.map(g=>g.games)),total,'total meciuri · '+key)
        if(key==='key')equal(sum(groups.map(g=>g.comparable)),live,'comparabile pe ligi')
        for(const g of groups){
          const r=g.stats[i]
          stat(r,d)
          check(g.stats.length===3&&(key==='venue'?r.entries===r.games:r.games<=g.games),'unitate de numărare · '+key)
        }
        // Același meci poate produce o intrare pe fiecare bursă.
        for(const k of [...counts,'gross','fees','slippage','turnover','net'] as const){
          if(key==='venue'&&k==='games')continue
          equal(sum(groups.map(g=>g.stats[i][k]??0)),b[k]!,key+' · '+k)
        }
      }
      const grid=c.liquidity.filter(r=>r.seconds===d)
      const get=(s:string)=>grid.find(r=>r.scenario===s)!
      for(const s of scenarios){
        const r=get(s)
        check(r,'lipsește filtrul '+s)
        stat(r,d,s)
        check(r.signals===signals&&r.blocked===b.blocked&&r.other===b.other&&r.entries<=b.entries&&
          r.games<=b.games&&r.wins<=b.wins,'filtrul '+s)
        if(!['stable','fresh','strict','first'].includes(s))equal(r.entries+r.volumeReject,b.entries,'capacitate · '+s)
      }
      for(const k of [...counts,'gross','fees','slippage','turnover','net','roi'] as const)
        equal(get('base')[k],b[k]!,'baza grilei · '+k)
      check(get('first').entries===b.games&&get('first').games===b.games,'o singură intrare pe meci')
      check(get('fresh').entries===b.updated&&get('fresh').updated===b.updated&&get('strict').entries===get('strict').updated&&
        get('strict').entries<=Math.min(get('fresh').entries,get('stable').entries,get('quarter').entries,get('slip3').entries)&&
        get('size100').entries<=get('size50').entries&&get('size50').entries<=get('quarter').entries,'relații între filtre')
    }
  }
  console.log('Verificare reușită · 5 loturi, 3 întârzieri și 9 scenarii pe lot.')
  console.log('Lot principal · 500 de meciuri, 478 comparabile live, 470 pe ambele burse. Variantele se suprapun și nu se adună.')
  console.log('Control al agregatelor. Verificarea fiecărui ID și a execuțiilor simulate necesită datele individuale.')
}
try{verify()}catch(error){
  console.error('Verificare eșuată · '+(error instanceof Error?error.message:String(error)))
  process.exitCode=1
}
