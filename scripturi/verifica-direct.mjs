// Verifică rezultatele publice fără rețea sau fișiere din afara depozitului.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

function read(name){
  const path=resolve(import.meta.dirname,'../rezultate/direct',name+'.csv')
  const [header,...lines]=readFileSync(path,'utf8').trim().split(/\r?\n/)
  const fields=header.split(',')
  return lines.map(line=>{
    const values=line.split(',')
    assert.equal(values.length,fields.length,name)
    return Object.fromEntries(fields.map((k,i)=>{
      const v=values[i]
      return [k,v===''?null:Number.isFinite(+v)?+v:v]
    }))
  })
}

const close=(a,b)=>assert(Number.isFinite(a)&&Math.abs(a-b)<1e-7,a+' ≠ '+b)
const rounded=x=>Number(x.toFixed(2))
const key=r=>[r.iesire??r.prag_pp,r.tinta_pct,r.stop_pct,r.detinere_max_s].join('/')
const total=rows=>rows.filter(r=>r.lot==='total'||r.bursa==='total')

function checkParts(rows,group,parts,fields){
  const index=new Map(rows.map(r=>[r[group]+'/'+key(r),r]))
  assert.equal(index.size,rows.length,'Chei duplicate')
  assert.equal(total(rows).length*3,rows.length)
  for(const r of rows){
    assert(r.meciuri>0&&r.meciuri<=r.intrari&&r.cost_usd>0)
    close(r.roi_pct,100*r.net_usd/r.cost_usd)
    if(r[group]!=='total')continue
    const [a,b]=parts.map(p=>index.get(p+'/'+key(r)))
    assert(a&&b,key(r))
    for(const f of ['intrari','cost_usd','net_usd',...fields])close(r[f],a[f]+b[f])
  }
}

function checkGrid(rows,maker){
  assert.equal(rows.length,maker?900:600)
  const fields=['meciuri','intrari_profitabile','iesiri_tinta','iesiri_stop','iesiri_termen','decontari',
    'iesiri_tardive','intarzieri_peste_5s']
  if(maker)fields.push('semnale','eligibile','actualizate','ordine','expirate','suspendate')
  checkParts(rows,'lot',['selectie','verificare'],fields)
  for(const r of rows){
    for(const f of ['intrari',...fields])assert(Number.isSafeInteger(r[f])&&r[f]>=0,f)
    assert([5,10].includes(r.tinta_pct)&&[0,5,10,15,20].includes(r.stop_pct))
    assert([0,5,10,20,30,60,120,300,600,900].includes(r.detinere_max_s))
    assert.equal(r.intrari,r.iesiri_tinta+r.iesiri_stop+r.iesiri_termen+r.decontari)
    assert(r.intrari>=r.iesiri_tardive&&r.iesiri_tardive>=r.intarzieri_peste_5s)
    if(maker){
      assert([10,15,20].includes(r.prag_pp))
      assert(r.semnale>=r.eligibile&&r.eligibile>=r.actualizate&&r.actualizate>=r.ordine)
      assert.equal(r.ordine,r.expirate+r.suspendate+r.intrari)
    }else assert(['filtrat','indicativ'].includes(r.iesire))
  }
}

function selection(rows,expected){
  const best=rows.filter(r=>r.lot==='selectie').sort((a,b)=>b.roi_pct-a.roi_pct)[0]
  const same=lot=>rows.find(r=>r.lot===lot&&key(r)===key(best))
  const check=same('verificare'),all=same('total')
  assert.deepEqual([key(best),all.intrari,rounded(all.net_usd),rounded(best.roi_pct),
    check.intrari,rounded(check.roi_pct)],expected)
}

export function verify(exits,stops,orders){
  assert.equal(exits.length,27)
  checkParts(exits,'bursa',['polymarket','kalshi'],['atingeri','decontari_castigate','decontari_pierdute',
    'net_atingeri_usd','net_decontari_usd','atingeri_500ms','atingeri_5s','atingeri_20s','atingeri_60s'])
  for(const r of exits){
    assert.equal(r.intrari,r.atingeri+r.decontari_castigate+r.decontari_pierdute)
    close(r.net_usd,r.net_atingeri_usd+r.net_decontari_usd)
    assert(r.atingeri_500ms<=r.atingeri_5s&&r.atingeri_5s<=r.atingeri_20s&&r.atingeri_20s<=r.atingeri_60s&&r.atingeri_60s<=r.atingeri)
  }
  checkGrid(stops,false)
  checkGrid(orders,true)
  const all=total(exits)
  const held=all.find(r=>r.iesire==='decontare')
  assert.deepEqual([held.meciuri,held.intrari,rounded(held.cost_usd),rounded(held.net_usd)],[178,217,597.09,-107.09])
  for(const [method,h5,n5,h10,n10] of [
    ['indicativ',176,66.37,166,64.66],['plafonat',176,-61.94,166,-67.86],
    ['filtrat',112,-93.07,103,-76],['prima_actualizare',4,-97.10,1,-104.79]
  ]){
    for(const [tp,hits,net] of [[5,h5,n5],[10,h10,n10]]){
      const r=all.find(r=>r.iesire===method&&r.tinta_pct===tp)
      assert.deepEqual([r.atingeri,rounded(r.net_usd)],[hits,net])
      if(['indicativ','filtrat'].includes(method)){
        const base=total(stops).find(t=>key(t)===[method,tp,0,0].join('/'))
        close(base.net_usd,r.net_usd)
        assert.equal(base.iesiri_tinta,hits)
      }
    }
  }
  const filtered=stops.filter(r=>r.iesire==='filtrat')
  assert.equal(total(stops).filter(r=>r.net_usd>0).length,7)
  assert(total(filtered).every(r=>r.net_usd<0)&&total(orders).every(r=>r.net_usd<0))
  selection(filtered.filter(r=>r.stop_pct>0),['filtrat/10/20/0',217,-117.36,-17.21,84,-23.47])
  selection(orders,['10/10/20/10',64,-92.20,-27.74,21,-26.42])
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  verify(read('iesire-500ms'),read('stop-500ms'),read('maker'))
  console.log('Strategia directă · 27 de scenarii de ieșire, 600 de rezultate cu și fără stop și 900 de rezultate maker verificate.')
}
