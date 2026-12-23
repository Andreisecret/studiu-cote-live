import {readFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {strict as assert} from 'node:assert'
import {nicheFinals} from './niche-finals.ts'
import {read500,folder500} from './niche500.ts'
import {replayBoards} from './niche-replay.ts'
import {observations,type Observation} from './outlier-engine.ts'
import type {Series} from './types.ts'
import type {Candidate} from './sampling.ts'
import {atomic} from './study.ts'

export const gaps=[10,15,20]
const qualifies=(r:Observation,pp:number)=>r.candidate&&r.price>=.4-1e-10&&r.price<=.8+1e-10&&r.edge>=pp/100-1e-10
const cut=Date.parse('2026-11-28T00:00:00Z')
function extract(s:Series,index:number){
  const found=new Map<string,{pp:number;r:Observation}>()
  const times=[...new Set(s.quotes.filter(q=>q.phase==='live').map(q=>q.at))].sort((a,b)=>a-b)
  for(const c of replayBoards(s,'live',40000,0,times)){
    for(const r of observations(c.games[0],c.at)){
      for(const pp of gaps){
        const id=r.venue+pp
        if(!found.has(id)&&qualifies(r,pp))found.set(id,{pp,r})
      }
    }
    if(found.size===gaps.length*2)break
  }
  const exact=[...new Set([...found.values()].map(({r})=>r.at+500))].sort((a,b)=>a-b)
  const checks=new Map<number,Observation[]>()
  if(exact.length)for(const c of replayBoards(s,'live',40000,0,exact))checks.set(c.at,observations(c.games[0],c.at))
  return [...found.values()].map(({pp,r})=>{
    const at=r.at+500
    const q=checks.get(at)?.find(x=>x.venue===r.venue&&x.side===r.side)
    const reason=r.block?'limit0':!q?'missing':q.block?'limit1':!qualifies(q,pp)?'rangeOrGap':'ok'
    return {index,id:s.match.id,venue:r.venue,side:r.side,pp,stage:index>500?'extra':s.match.start>=cut?'check':'train',
      signal:r.at,placed:at,initial:r.price,limit0:r.limit??null,ref0:r.prob,price:q?.price??null,limit:q?.limit??null,
      ref:q?.prob??null,referenceAt:q?.referenceAt??null,quoteAt:q?.quoteAt??null,reason,fresh:!!q&&q.quoteAt>r.at}
  })
}
export type Signal=ReturnType<typeof extract>[number]&{win:boolean}
export function collect(root:string){
  const dir=folder500(root)
  const list:Candidate[]=JSON.parse(readFileSync(join(dir,'catalog.json'),'utf8'))
  const plan=JSON.parse(readFileSync(join(dir,'plan.json'),'utf8'))
  assert.deepEqual(list.map(r=>r.fixtureId),plan.ids)
  assert.equal(new Set(plan.ids).size,plan.ids.length)
  const rows:Signal[]=[],final=nicheFinals(root),seen=new Set<string>()
  for(const [i,c] of list.slice(0,530).entries()){
    const s=read500(root,c);assert(s)
    const picks=extract(s,i+1)
    const result=final(s.match);assert(result&&!seen.has(result.id))
    seen.add(result.id)
    for(const p of picks)rows.push({...p,win:p.side===result.winner})
  }
  assert.equal(seen.size,530)
  mkdirSync(join(root,'rapoarte'),{recursive:true})
  atomic(join(root,'rapoarte','maker-semnale.json'),JSON.stringify(rows))
  for(const pp of gaps){
    const sel=rows.filter(r=>r.index<=500&&r.pp===pp)
    const ok=sel.filter(r=>r.reason==='ok')
    console.log(pp,sel.length,ok.length,ok.filter(r=>r.fresh).length)
  }
  return rows
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))collect(process.cwd())
