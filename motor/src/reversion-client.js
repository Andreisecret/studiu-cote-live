// Render only the embedded simulation. No external scripts, fonts or requests.
'use strict'
const get=id=>document.getElementById(id)
const {groups,rows}=JSON.parse(get('data').textContent)
const n=(x,d=0)=>x==null?'—':x.toLocaleString('ro-RO',{maximumFractionDigits:d,minimumFractionDigits:d}).replace('-','−')
const pct=x=>x==null?'—':n(x*100,2)+'%'
const signed=(x,d=2)=>x==null?'—':(x>0?'+':'')+n(x,d)
const date=t=>new Date(t).toISOString().slice(5,10).split('-').reverse().join('.')
const hour=t=>new Date(t).toISOString().slice(11,19)
const cls=x=>x==null||x===0?'':x>0?'gain':'loss'
const ci=(a,b)=>a==null||b==null?'insuficiente date':pct(a)+' … '+pct(b)
let current,filtered=[]
function text(id,v){get(id).textContent=v}
function add(parent,tag,value,cl=''){
  const e=document.createElement(tag);e.className=cl;e.textContent=value;parent.appendChild(e);return e
}
function plot(data){
  const area=get('chart')
  area.replaceChildren()
  if(!data.length||current.net===null){
    add(area,'p','Nu există suficiente decontări pentru o curbă completă.','note');return
  }
  const ends=new Map()
  for(const entry of data)ends.set(entry.end,(ends.get(entry.end)??0)+entry.value)
  const points=[{gain:0,time:null}]
  for(const [time,net] of ends)points.push({time,gain:net+points.at(-1).gain})
  const min=Math.min(...points.map(t=>t.gain)),max=Math.max(...points.map(t=>t.gain))
  const step=Math.max(1,Math.ceil((max-min)/4))
  const lo=Math.min(-step,Math.floor(min/step)*step),hi=Math.max(step,Math.ceil(max/step)*step)
  const x=i=>58+(i/(points.length-1))*530,y=g=>18+(hi-g)/(hi-lo)*200
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 640 258')
  svg.setAttribute('role','img')
  svg.setAttribute('aria-label','Profitul cumulat la decontare. De la zero la '+signed(current.net)+' unități. Axa orizontală indică ordinea încheierii meciurilor.')
  const draw=(name,attrs,content)=>{
    const el=document.createElementNS(svg.namespaceURI,name)
    for(const k in attrs)el.setAttribute(k,attrs[k])
    if(content!=null)el.textContent=content
    svg.appendChild(el);return el
  }
  for(let v=lo;v<=hi;v+=step){
    draw('line',{x1:58,x2:596,y1:y(v),y2:y(v),stroke:v?'#e1e9e5':'#829c92','stroke-width':v?1:1.6})
    draw('text',{x:45,y:y(v)+5,'text-anchor':'end'},n(v))
  }
  const color=current.net>=0?'#006654':'#a53824'
  const path=points.map((p,i)=>(i?'L':'M')+x(i)+' '+y(p.gain)).join(' ')
  draw('path',{d:path+' L'+x(points.length-1)+' '+y(0)+' Z',fill:color,opacity:.07})
  draw('path',{d:path,stroke:color,fill:'none','stroke-width':2.8,'stroke-linejoin':'round'})
  points.forEach((p,i)=>{
    const marker=draw('circle',{cx:x(i),cy:y(p.gain),r:i===points.length-1?5:3.3,fill:color,stroke:'#fff','stroke-width':1.2})
    const t=document.createElementNS(svg.namespaceURI,'title')
    t.textContent=(p.time?date(p.time)+' '+hour(p.time):'Start')+' · '+signed(p.gain)
    marker.appendChild(t)
  })
  for(const i of [...new Set([0,...[.25,.5,.75,1].map(f=>Math.round(f*(points.length-1)))])]){
    draw('text',{x:x(i),y:246,'text-anchor':'middle'},i?'#'+i:'Start')
  }
  area.appendChild(svg)
}
function cost(){
  if(!current)return
  const rate=Number(get('rate').value)/100
  text('rateValue',pct(rate))
  if(current.gross==null||!current.principal){text('custom','Nu există un rezultat complet pentru această selecție.');return}
  const paid=current.principal*(1+rate)
  const net=current.gross-current.principal*rate
  const threshold=current.gross/current.principal
  text('custom','Net '+signed(net)+' unități · ROI '+pct(net/paid)+'. '+
    (threshold>0?'Profit zero la un cost de '+pct(threshold)+' din miză.':threshold===0?'Profitul este zero înainte de costuri.':'Rezultatul este negativ chiar la un cost de 0%.'))
}
function ledger(){
  const target=get('trades')
  target.replaceChildren()
  const term=get('search').value.toLowerCase().trim()
  const list=filtered.filter(t=>[t.league,t.match,t.book,t.sideName].join(' ').toLowerCase().includes(term))
  for(const t of list){
    const row=add(target,'tr','')
    for(const value of [date(t.buy)+' '+hour(t.buy),t.match,t.sideName,t.book,n(100*t.move,2),n(t.shown,2),n(t.entryOdds,2),
        n(t.amount,2),t.position,t.source])add(row,'td',value)
    add(row,'td',signed(t.value),cls(t.value))
  }
  text('entries',list.length+' din '+filtered.length+' intrări afișate. Filtrul schimbă doar jurnalul.')
}
function refresh(){
  const set=get('sample').value,scenario=get('scenario').value,mode=get('mode').value
  const group=groups.find(g=>g.name===set)
  current=group.stats.find(t=>t.scenario===scenario&&t.mode===mode)
  const covered=mode==='hedge'
  const selected=rows.filter(t=>t.scenario===scenario&&t.buy!=null&&(t.cohort===set||(set==='noi'||set==='nba-total'&&t.league==='NBA')&&['reversie','reversie-nba'].includes(t.cohort)))
  filtered=selected.map(t=>({...t,value:covered?t.net:t.hold,amount:covered?t.stake:t.first*(1+t.fee),
    position:covered&&t.exit!=null?'acoperită':t.result==='WIN'?'câștig':t.result==='LOSE'?'pierdere':'incertă'}))
    .sort((a,b)=>a.end-b.end||a.id.localeCompare(b.id))
  const s=current
  text('profit',pct(s.roi)+' · '+signed(s.net)+' unități')
  get('profit').className=cls(s.net)
  const facts=get('facts');facts.replaceChildren()
  const values=[
    ['Meciuri / semnale',s.games+' / '+s.signals],['Intrări / pozitive',s.entries+' / '+s.wins],
    ...(covered?[['Acoperiri reușite',s.hedged]]:[]),
    ['Mize',n(s.principal,2)],['Cost suplimentar',n(s.fees,2)],
    ['Declin maxim',n(s.maxDrawdown,2)],['Fără cel mai bun meci',pct(s.withoutBestRoi)]]
  for(const [label,value] of values){
    const row=add(facts,'div','','row');add(row,'span',label);add(row,'b',value)
  }
  text('caption',s.entries+' intrări · '+s.entryDates+' zile cu intrări · '+s.unknown+' decontări incerte')
  text('band','Intervale de 95% pentru ROI, prin reeșantionare pe meciuri ('+ci(s.ciLow,s.ciHigh)+') și pe zile UTC ('+ci(s.dayLow,s.dayHigh)+').')
  get('rate').value=scenario==='fara_cost'?0:scenario==='cost_4'?4:2
  plot(filtered);cost();ledger()
}
for(const k of ['sample','mode','scenario'])get(k).addEventListener('change',refresh)
get('rate').addEventListener('input',cost)
get('search').addEventListener('input',ledger)
refresh()