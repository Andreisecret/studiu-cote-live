import test from 'node:test'
import {strict as assert} from 'node:assert'
import {sweep,available,enter,close} from '../src/nu-taker.ts'
import type {Signal,Event} from '../src/nu-replay.ts'
const s:Signal&{filter:string}={idx:1,market_slug:'abc',side:'A',stage:'train',pp:10,delay:500,signal:500,placed:1000,home:'A',away:'B',end:50000,noWins:false,original:true,valid:true,modes:'base',filter:'ok'}
function book(t:number,bid=.51,ask=.55,qty=20):Event{
 return {t,rx:t+10,slug:'abc',bid,ask,bids:[{price:bid,size:qty}],asks:[{price:ask,size:qty}],kind:'book',size:null,price:null,side:null,row:t,source:'one',hash:null}
}
const b=book(900)
test('Cumpărarea folosește ask în ordine crescătoare și cere 10 contracte',()=>{
 assert.equal(sweep(book(0,.52,.55,9),'buy','base'),undefined)
 const v=sweep({...b,asks:[{price:.65,size:20},{price:.55,size:5}]},'buy','base')!
 assert.equal(v.avg,.60);assert.equal(v.used,2);assert.equal(v.fees,.11875);assert.equal(v.value,6.21875)
 assert.equal(sweep(b,'buy','fraction'),undefined)
 assert.equal(sweep({...b,ask:.49},'buy','base'),undefined)
})
test('Ieșirea consumă bidurile disponibile și plătește al doilea comision',()=>{
 const x=sweep({...b,ask:.72,bid:.65,bids:[{price:.55,size:9},{price:.65,size:5}]},'sell','base')!
 assert.equal(x.avg,.6);assert.equal(x.fees,.11875);assert.equal(x.value,5.78125)
})
test('Un mesaj întârziat nu este vizibil. O tranzacție consumă volum',()=>{
 const buy={...book(940),kind:'last_trade_price',side:'BUY',size:11,price:.55}
 assert.equal(available([b,buy],1000,'buy','base',500).status,'changed')
 assert.equal(available([b,buy],1000,'buy','broad',500).status,'thin')
 assert.equal(available([b,{...buy,rx:1010}],1000,'buy','base',500).status,'ok')
 assert.equal(available([b],1401,'buy','base',500).status,'stale')
 assert.equal(available([book(998)],1000,'buy','base',500).status,'missing')
 assert.equal(enter(s,[b,book(1150,.55,.65)],'lag250').status,'changedBeforeMatch')
})
test('Reconfirmarea folosește doar registrul nou și timpul real al primirii',()=>{
 const q=book(1800)
 const r={idx:1,pp:10,delay:500,rx:q.rx,source:q.source,row:q.row,valid:true}
 assert.equal(enter(s,[b,q],'wait5',[{...r,valid:false}]).trade,undefined)
 assert.equal(enter(s,[b,q],'wait5',[r]).trade?.at,1810)
})
test('Ținta netă nu garantează prețul de vânzare. O ieșire ratată rămâne în rezultat',()=>{
 const x=enter(s,[b],'base').trade!
 const rule={tp:5,sl:0,sec:20}
 const path=[book(1400,.58,.61),book(1700,.63,.64),book(2209,.63,.64),book(2210,.44,.47)]
 const v=close(s,path,x,'base',rule)
 assert.equal(v.triggerTime,1710);assert.equal(v.exitTime,2210);assert(v.net<0)
 assert.equal(close(s,path,x,'immediate',rule).net,.3597)
 const late=close(s,[book(36000,.7,.8)],x,'base',rule)
 assert.equal(late.late,true);assert.equal(late.timelyNet,null);assert(late.net>0)
 assert.equal(close(s,[],x,'base',rule).net,-5.72375)
})
