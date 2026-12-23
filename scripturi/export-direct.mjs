// Sursa locală conține subdirectorul rapoarte. Datele individuale rămân acolo.
import assert from 'node:assert/strict'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {verify} from './verifica-direct.mjs'

const source=resolve(process.argv[2]??resolve(import.meta.dirname,'../..'),'rapoarte')
const target=resolve(import.meta.dirname,'../rezultate/direct')
const read=name=>JSON.parse(readFileSync(resolve(source,name+'.json'),'utf8').replace(/^\uFEFF/,''))
const initial=read('iesire-500ms').main.find(r=>r.trigger==='event'&&r.delay===500&&r.strict===true)
const stop=read('stop-500ms')
const maker=read('maker')
const lots={main:'total',train:'selectie',check:'verificare'}
const methods={hold:'decontare',last:'indicativ',limit:'plafonat',tight:'filtrat',sellNow:'prima_actualizare'}

function totals(r){
  return {
    intrari:r.entries,meciuri:r.games,cost_usd:r.cost,net_usd:r.net,roi_pct:r.roi*100
  }
}

function rule(r){
  return {
    tinta_pct:r.tp,stop_pct:r.sl,detinere_max_s:r.seconds??r.sec,...totals(r),
    intrari_profitabile:r.wins??r.positive,iesiri_tinta:r.tpExits,iesiri_stop:r.slExits??r.stopExits,
    iesiri_termen:r.timeExits,decontari:r.settled,iesiri_tardive:r.late,intarzieri_peste_5s:r.late5,
    durata_mediana_s:r.medianSec,net_fara_cel_mai_bun_meci_usd:r.withoutBest
  }
}

const exits=[]
for(const [venue,label] of Object.entries({overall:'total',polymarket:'polymarket',kalshi:'kalshi'})){
  for(const r of initial[venue].filter(r=>Object.hasOwn(methods,r.method))){
    exits.push({
      bursa:label,iesire:methods[r.method],tinta_pct:r.target===null?null:100*r.target,...totals(r),
      atingeri:r.hits,atingeri_500ms:r.bySecond['0.5'],atingeri_5s:r.bySecond[5],
      atingeri_20s:r.bySecond[20],atingeri_60s:r.bySecond[60],timp_median_pana_la_tinta_s:r.medianSeconds,
      decontari_castigate:r.unhitWin,decontari_pierdute:r.unhitLoss,
      net_atingeri_usd:r.hitNet,net_decontari_usd:r.missNet
    })
  }
}
const stops=stop.rows.filter(r=>Object.hasOwn(lots,r.sample)&&['tight','raw'].includes(r.mode)).map(r=>({
  lot:lots[r.sample],iesire:r.mode==='tight'?'filtrat':'indicativ',...rule(r)
}))
const orders=maker.rows.filter(r=>Object.hasOwn(lots,r.sample)&&r.mode==='base').map(r=>{
  const f=maker.funnels.find(f=>f.sample===r.sample&&f.mode===r.mode&&f.pp===r.pp)
  assert.equal(f.posted,r.orders)
  assert.equal(f.filled,r.entries)
  return {
    lot:lots[r.sample],prag_pp:r.pp,semnale:f.signals,eligibile:f.eligible,actualizate:f.fresh,
    ordine:r.orders,expirate:f.expired,suspendate:f.suspended,...rule(r)
  }
})

verify(exits,stops,orders)
mkdirSync(target,{recursive:true})
for(const [name,rows] of [['iesire-500ms',exits],['stop-500ms',stops],['maker',orders]]){
  const fields=Object.keys(rows[0])
  const lines=rows.map(r=>fields.map(k=>{
    const v=r[k]
    assert(v===null||Number.isFinite(v)||typeof v==='string'&&/^[a-z_]+$/.test(v),k)
    return v??''
  }).join(','))
  writeFileSync(resolve(target,name+'.csv'),'\uFEFF'+[fields.join(','),...lines,''].join('\r\n'))
  console.log(name+'.csv',rows.length)
}
