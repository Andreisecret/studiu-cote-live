// Din rădăcina depozitului: node scripturi/export-invers.mjs ..
import assert from 'node:assert/strict'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {verify} from './verifica-invers.mjs'

const source=resolve(process.argv[2]??'..')
const target=resolve(import.meta.dirname,'../rezultate/invers')
const text=file=>readFileSync(resolve(source,file),'utf8').replace(/^\uFEFF/,'').trimEnd().replaceAll('\r\n','\n')
const unique=values=>new Set(values).size
const delays=[500,1000,2000,5000,10000]
const scopes={original:'initial',band:'initial_si_nu'}
const count=(rows,predicate)=>rows.filter(predicate).length

// Comparație integrală între grilele locale CSV și JSON, fără a copia pozițiile.
function checkSource(file,rows){
  const [header,...lines]=text(file).split('\n')
  const keys=header.split(',')
  assert.equal(lines.length,rows.length,file)
  for(const [i,row] of rows.entries()){
    const expected=keys.map(k=>row[k]==null?'':JSON.stringify(row[k])).join(',')
    assert.equal(lines[i],expected,file+' #'+(i+2))
  }
}

function gridRow(r){
  const late=r.missed??r.misses
  return {
    filtru:scopes[r.scope],intarziere_ms:r.delay,prag_pp:r.pp,tinta_pct:r.tp,stop_pct:r.sl,detinere_max_s:r.sec,
    semnale:r.signals,intrari:r.n,cost_usd:r.cost,comisioane_usd:r.fees,rezerva_usd:r.slip??r.buffer,
    iesiri_tardive:late,decontari:r.settled,net_usd:r.net,net_la_timp_usd:r.netTimely,
    net_vanzari_la_timp_usd:r.settled?null:r.netTimely,intrari_selectie:r.nTrain,intrari_verificare:r.nCheck,
    net_selectie_usd:r.netTrain,net_verificare_usd:r.netCheck,net_fara_cel_mai_bun_meci_usd:r.withoutBest
  }
}

function summary(method,cohort,mode,scope,rows,orders){
  const maker=method==='maker'
  const entries=orders.filter(x=>(scope==='original'||x.band)&&(maker?x.fill!=null:x.status==='filled'))
  const complete=rows.filter(x=>x.netTimely!=null&&!x.settled)
  const profitable=complete.filter(x=>x.net>0)
  assert.equal(rows.length,1500)
  assert.equal(rows.reduce((n,r)=>n+r.n,0),100*entries.length)
  return {
    metoda:method,lot:cohort==='fixed'?'fix':'reconfirmat',varianta:mode,filtru:scopes[scope],
    intrari:entries.length,meciuri:unique(entries.map(x=>x.idx)),
    observatii_distincte:unique(entries.map(x=>maker?[x.fillSource,x.fillRow].join('/'):[x.source,x.row].join('/'))),
    combinatii_cu_intrari:count(rows,r=>r.n),cu_intarzieri:count(rows,r=>r.missed||r.misses),
    pozitive_inclusiv_tardive:count(rows,r=>r.net>0),pozitive_la_timp_inclusiv_decontari:count(rows,r=>r.netTimely>0),
    vanzari_la_timp:complete.length,profit_din_vanzari_la_timp:profitable.length,
    profit_in_ambele_loturi:count(profitable,r=>r.netTrain>0&&r.netCheck>0),
    profit_fara_cel_mai_bun_meci:count(profitable,r=>r.withoutBest>0)
  }
}

const cases={
  maker:[['base',500,10,5,0,0],['wait120',10000,15,5,0,120],['wait120',10000,15,10,0,120],
    ['quarter120',10000,15,10,0,120],['both120',10000,15,10,0,120],['both120',10000,15,10,0,0]],
  taker:[['base',1000,10,5,0,120],['base',1000,10,5,0,0],['wait30',500,10,5,0,5],
    ['broadFast',10000,10,5,0,20],['broad',10000,10,5,0,20],['wait30fast',2000,10,10,5,0]]
}
const coverage=delays.map(intarziere_ms=>({intarziere_ms}))
const tables={acoperire:coverage,sensibilitate:[],exemple:[]}

for(const method of ['maker','taker']){
  const maker=method==='maker'
  const {orders,rows}=JSON.parse(text('date/contracte-nu/rezultate-'+(maker?'replay':'taker')+'.json'))
  const reports='rapoarte/'+(maker?'nu-invers':'nu-taker')+'/'
  const primary=r=>r.mode==='base'&&r.cohort!=='fixed'
  checkSource(reports+'grila.csv',rows)
  checkSource(reports+'principal.csv',rows.filter(r=>primary(r)&&r.scope==='original'))
  tables[method]=rows.filter(primary).map(gridRow)
  for(const row of coverage){
    const sel=orders.filter(x=>primary(x)&&x.delay===row.intarziere_ms)
    if(maker){
      row.semnale_reconfirmate=sel.length
      row.maker_ordine=count(sel,x=>x.postStatus==='posted')
      row.maker_intrari=count(sel,x=>x.fill)
      row.maker_ordine_interval_nu=count(sel,x=>x.postStatus==='posted'&&x.band)
      row.maker_intrari_interval_nu=count(sel,x=>x.fill&&x.band)
    }else{
      assert.equal(row.semnale_reconfirmate,sel.length)
      row.taker_intrari=count(sel,x=>x.status==='filled')
      row.taker_intrari_interval_nu=count(sel,x=>x.status==='filled'&&x.band)
    }
  }
  const key=r=>[r.cohort??(r.mode.startsWith('fixed')?'fixed':'recheck'),r.mode].join('/')
  const byOrder=Map.groupBy(orders,key)
  for(const [k,part] of Map.groupBy(rows,key)){
    const [cohort,mode]=k.split('/')
    assert(/^[a-zA-Z0-9]+$/.test(mode))
    for(const scope of Object.keys(scopes)){
      tables.sensibilitate.push(summary(method,cohort,mode,scope,part.filter(r=>r.scope===scope),byOrder.get(k)))
    }
  }
  for(const [mode,d,pp,tp,sl,sec] of cases[method]){
    const scope=method==='maker'&&mode==='base'?'original':'band'
    const r=rows.find(x=>x.cohort!=='fixed'&&x.mode===mode&&x.scope===scope&&x.delay===d&&x.pp===pp&&x.tp===tp&&x.sl===sl&&x.sec===sec)
    assert(r)
    tables.exemple.push({metoda:method,varianta:mode,...gridRow(r)})
  }
}
verify(tables)
mkdirSync(target,{recursive:true})
for(const [name,rows] of Object.entries(tables)){
  const fields=Object.keys(rows[0])
  const lines=rows.map(r=>fields.map(k=>{
    const v=r[k]
    assert(v===null||Number.isFinite(v)||typeof v==='string'&&/^[a-zA-Z0-9_]+$/.test(v))
    return v??''
  }).join(','))
  writeFileSync(resolve(target,name+'.csv'),'\uFEFF'+[fields.join(','),...lines,''].join('\r\n'))
  console.log(name+'.csv',rows.length)
}
