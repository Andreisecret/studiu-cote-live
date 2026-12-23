import test from 'node:test'
import {strict as assert} from 'node:assert'
import {prepare,exit,liquidate,type Event,type Signal} from '../src/nu-replay.ts'
const s:Signal={idx:1,market_slug:'match',home:'A',away:'B',side:'H',stage:'train',pp:10,signal:500,delay:500,placed:1000,end:50000,valid:true,original:true,noWins:false,modes:'base'}
function event(t:number,extra:Partial<Event>={}):Event{return {slug:'match',t,rx:t+10,bid:null,ask:null,side:'SELL',kind:'last_trade_price',price:.49,size:10,hash:'tx',row:t,source:'test',asks:null,bids:null,...extra}}
const q=event(900,{kind:'best_bid_ask',bid:.51,ask:.55,price:null,size:null,side:null})
const f=event(1500)
const bid=(t:number,p:number,n:number)=>event(t,{kind:'book',bid:p,ask:p+.01,side:null,price:null,size:null,bids:[{price:p,size:n}],asks:[{price:p+.01,size:20}]})
test('Pentru NU se păstrează ultimul bid primit până la plasare, fără date viitoare',()=>{
  const x=prepare(s,[q,{...q,t:990,rx:1010,bid:.31},f],'base')
  assert.equal(x.head.limit,.50);assert.equal(x.fill,f)
  assert.equal(prepare(s,[f],'base').head.postStatus,'noQuote')
  assert.equal(prepare(s,[q,event(920,{price:.2}),f],'base').head.postStatus,'conflict')
  assert.equal(prepare(s,[q,f],'depth').head.postStatus,'depth')
  assert.equal(prepare(s,[bid(910,.51,10),f],'depth').fill,f)
})
test('Aceeași secundă de plasare nu implică execuție, iar vânzările mici sau tardive nu sunt suficiente',()=>{
  for(const candidate of [event(1000),event(31001),event(1555,{price:.50}),event(1500,{size:9.99}),event(1700,{side:'BUY'})])
    assert.equal(prepare(s,[q,candidate],'base').fill,undefined)
  assert.equal(prepare(s,[q,event(31000)],'base').fill?.t,31000)
  assert.equal(prepare(s,[q,event(31001)],'wait120').fill?.t,31001)
  assert.equal(prepare(s,[q,f],'quarter').fill,undefined)
  assert.equal(prepare(s,[q,bid(1200,.47,10)],'book').fill?.t,1200)
})
test('Vânzarea maker primește limita și cere volum prin țintă după confirmarea intrării',()=>{
  const tp={tp:5,sl:0,sec:0}
  const t=(n:number,p:number)=>event(n,{price:p,side:'BUY'})
  const result=exit(s,[t(1505,.7),t(1580,.53),t(1800,.9)],f,.5,tp,'base')
  assert.equal(result.exitTime,1800);assert.equal(result.net,.30);assert.equal(result.target,.53)
  assert.equal(exit(s,[t(1580,.53)],f,.5,tp,'base').reason,'settle')
})
test('Ieșirea consumă volume din mai multe niveluri și include costurile taker',()=>{
  assert.equal(liquidate(bid(2500,.40,9),'base'),undefined)
  const v=liquidate({...bid(2500,.4,6),bids:[{price:.35,size:4},{price:.4,size:6}]},'base')!
  assert.equal(v.gross,3.8);assert.equal(v.fees,.1175);assert.equal(v.slip,.10);assert.equal(v.value,3.5825)
  const x=exit(s,[bid(2000,.40,12),bid(2500,.43,12),bid(2510,.39,15)],f,.5,{tp:10,sl:5,sec:0},'base')
  assert.equal(x.reason,'stop');assert.equal(x.exitTime,2510)
})
test('O ieșire ratată nu dispare și nu este înregistrată la un preț viitor la termen',()=>{
  const x=exit(s,[event(7100,{price:.75,side:'BUY'})],f,.5,{tp:5,sl:0,sec:5},'base')
  assert.equal(x.reason,'settle');assert.equal(x.missed,true);assert.equal(x.net,-5)
})
