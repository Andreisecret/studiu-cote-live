// Verificări publice, fără date brute sau acces la internet.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export function read(file){
  const path=resolve(import.meta.dirname,'../rezultate/invers',file+'.csv')
  const [header,...lines]=readFileSync(path,'utf8').trim().split(/\r?\n/)
  const fields=header.split(',')
  return lines.map(line=>{
    const values=line.split(',')
    assert.equal(values.length,fields.length,file)
    return Object.fromEntries(fields.map((f,i)=>{
      const v=values[i]
      return [f,v===''?null:Number.isFinite(+v)?+v:v]
    }))
  })
}
const dimensions={
  filtru:['initial','initial_si_nu'],intarziere_ms:[500,1000,2000,5000,10000],
  prag_pp:[10,15,20],tinta_pct:[5,10],stop_pct:[0,5,10,15,20],detinere_max_s:[0,5,10,20,30,60,120,300,600,900]
}
const key=r=>Object.keys(dimensions).map(k=>r[k]).join('/')
const count=(rows,predicate)=>rows.filter(predicate).length
const sum=(rows,k)=>rows.reduce((n,r)=>n+r[k],0)
function check(r){
  for(const [k,v] of Object.entries(dimensions))assert(v.includes(r[k]),key(r)+' '+k)
  for(const k of ['intrari','semnale','intrari_selectie','intrari_verificare','decontari','iesiri_tardive']){
    assert(Number.isSafeInteger(r[k])&&r[k]>=0,k)
  }
  assert(r.semnale>=r.intrari&&r.intrari>=r.decontari&&r.intrari>=r.iesiri_tardive)
  assert.equal(r.intrari,r.intrari_selectie+r.intrari_verificare)
  assert.equal(r.net_usd==null,r.intrari===0)
  assert.equal(r.net_la_timp_usd,r.iesiri_tardive?null:r.net_usd)
  assert.equal(r.net_vanzari_la_timp_usd,r.decontari?null:r.net_la_timp_usd)
  assert.equal(r.net_selectie_usd==null,r.intrari_selectie===0)
  assert.equal(r.net_verificare_usd==null,r.intrari_verificare===0)
  assert(Math.abs(r.net_usd-r.net_selectie_usd-r.net_verificare_usd)<1e-7)
  assert(r.cost_usd>=0&&r.comisioane_usd>=0&&r.rezerva_usd>=0)
  assert.equal(r.cost_usd>0,r.intrari>0)
}
export function verify(t){
  assert.deepEqual(t.acoperire.map(r=>Object.values(r)),[
    [500,73,30,1,8,0,0,0],[1000,85,29,1,11,0,2,1],[2000,90,29,0,11,0,1,0],
    [5000,63,11,0,10,0,1,0],[10000,37,12,0,10,0,0,0]
  ])
  for(const method of ['maker','taker']){
    const rows=t[method]
    assert.equal(rows.length,3000)
    assert.equal(new Set(rows.map(key)).size,rows.length)
    rows.forEach(check)
    for(const filtru of dimensions.filtru){
      const a=rows.filter(r=>r.filtru===filtru)
      const z=t.sensibilitate.find(r=>r.metoda===method&&r.lot==='reconfirmat'&&r.varianta==='base'&&r.filtru===filtru)
      assert.equal(a.length,1500)
      for(const d of t.acoperire){
        const b=a.filter(r=>r.intarziere_ms===d.intarziere_ms)
        assert.equal(sum(b,'semnale'),d.semnale_reconfirmate*100)
        assert.equal(sum(b,'intrari'),d[method+'_intrari'+(filtru==='initial'?'':'_interval_nu')]*100)
      }
      assert.equal(sum(a,'intrari'),z.intrari*100)
      assert.equal(count(a,r=>r.intrari),z.combinatii_cu_intrari)
      assert.equal(count(a,r=>r.iesiri_tardive),z.cu_intarzieri)
      assert.equal(count(a,r=>r.net_usd>0),z.pozitive_inclusiv_tardive)
      assert.equal(count(a,r=>r.net_vanzari_la_timp_usd!=null),z.vanzari_la_timp)
      assert.equal(count(a,r=>r.net_vanzari_la_timp_usd>0),0)
      if(filtru==='initial'){
        assert.equal(z.combinatii_cu_intrari,method==='maker'?200:300)
        assert.equal(z.pozitive_inclusiv_tardive,method==='maker'?0:208)
        assert.equal(z.cu_intarzieri,method==='maker'?184:300)
      }
    }
  }
  assert.equal(t.sensibilitate.length,106)
  assert.equal(new Set(t.sensibilitate.map(r=>[r.metoda,r.lot,r.varianta,r.filtru].join('/'))).size,106)
  for(const r of t.sensibilitate){
    assert(r.meciuri<=r.observatii_distincte&&r.observatii_distincte<=r.intrari)
    assert(r.combinatii_cu_intrari<=1500&&r.cu_intarzieri+r.vanzari_la_timp<=r.combinatii_cu_intrari)
    assert(r.profit_din_vanzari_la_timp<=r.vanzari_la_timp)
    assert.equal(r.profit_in_ambele_loturi,0)
    assert.equal(r.profit_fara_cel_mai_bun_meci,0)
  }
  t.exemple.forEach(check)
  assert.equal(t.exemple.length,12)
  assert.equal(t.exemple.find(r=>r.varianta==='both120'&&r.detinere_max_s===0).net_usd,-4.2)
  assert.equal(t.exemple.find(r=>r.varianta==='broadFast').net_vanzari_la_timp_usd,0.3597)
  assert.equal(t.exemple.find(r=>r.varianta==='broad').net_vanzari_la_timp_usd,null)
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  verify(Object.fromEntries(['maker','taker','acoperire','sensibilitate','exemple'].map(k=>[k,read(k)])))
  console.log('Polymarket · 6.000 de rezultate, 106 rezumate și 12 exemple verificate.')
}
