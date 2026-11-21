'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Store } = require('../telegram/store.cjs');
const { Bot } = require('../telegram/bot.cjs');
const E = require('../telegram/engine.cjs');
const { mutate, snapshot, createHandler, seedDemo } = require('../admin/server.cjs');
const now = new Date('2026-11-10T11:00:00-03:00');
function setup(t) { const s = new Store(':memory:'); t.after(() => s.close()); s.setCustomerName('1','Pedro'); return s; }
const block = { start_date:'2026-11-11', end_date:'2026-11-12', start_minute:600, end_minute:720, reason:'Férias' };
const booking = { id:'cut',name:'Pedro',service:'corte',date:'2026-11-11',start:600 };

test('a persistent block hides slots across connections and rejects a stale bot confirmation', async t => {
  const folder = mkdtempSync(path.join(os.tmpdir(),'salvacut-admin-'));
  const filename = path.join(folder,'test.sqlite'), botStore = new Store(filename), adminStore = new Store(filename);
  t.after(()=>{botStore.close();adminStore.close();rmSync(folder,{recursive:true,force:true})});
  botStore.setCustomerName('1','Pedro');
  const bot = new Bot(botStore, async()=>{}, ()=>now);
  await bot.summary('1',booking);
  adminStore.addBlock(block);
  assert.equal(E.available(booking.date,'corte',botStore.schedule(),now).some(s=>s.start===600),false);
  const state=botStore.session('1');
  await bot.action('1',{action:'confirm'},state);
  assert.equal(botStore.all().length,0);
  assert.equal(botStore.book('1',booking,now).ok,false);
  const reopen = new Store(filename); assert.equal(reopen.blocks().length,1); reopen.close();
});

test('blocking is atomic and leaves existing appointments untouched on conflict', t => {
  const s=setup(t); assert.equal(s.book('1',booking,now).ok,true);
  assert.throws(()=>s.addBlock(block),e=>e.status===409 && e.conflicts.length===1);
  assert.equal(s.blocks().length,0); assert.equal(s.all().length,1);
  assert.equal(s.cancel('1','cut'),true); s.addBlock(block);
  assert.equal(s.blocks().length,1);
  assert.equal(snapshot(s,now).appointments[0].status,'cancelled');
});

test('partial blocks include service overlap and do not block their ending boundary', t => {
  const s=setup(t); s.addBlock({...block,start_minute:660,end_minute:720});
  const slots=E.available('2026-11-11','combo',s.schedule(),now).map(s=>s.start);
  assert.ok(slots.includes(600)); assert.ok(!slots.includes(630)); assert.ok(!slots.includes(660));assert.ok(slots.includes(720));
  mutate(s,'DELETE','/api/blocks/'+s.blocks()[0].id,{},now);
  assert.ok(E.available('2026-11-11','combo',s.schedule(),now).some(s=>s.start===660));
  assert.throws(()=>s.addBlock({...block,start_date:'2026-02-30'}));
});

test('only completed visits count as revenue and prices remain snapshots', t => {
  const s=setup(t); s.book('1',booking,now);
  mutate(s,'PUT','/api/prices',{services:[{id:'corte',price_cents:6000},{id:'barba',price_cents:4000},{id:'combo',price_cents:9000}]},now);
  assert.equal(snapshot(s,now).appointments[0].price_cents,5000);
  assert.equal(snapshot(s,now).customers[0].spent_cents,0);
  assert.throws(()=>mutate(s,'PATCH','/api/appointments/cut',{action:'complete',price_cents:5000,notes:''},now),e=>e.status===409);
  mutate(s,'PATCH','/api/appointments/cut',{action:'complete',price_cents:4500,notes:'Degradê baixo'},new Date('2026-11-11T11:00-03:00'));
  const state=snapshot(s,now);assert.equal(state.customers[0].spent_cents,4500);assert.equal(state.customers[0].visits,1);assert.equal(state.appointments[0].notes,'Degradê baixo');
  assert.equal(s.cancel('1','cut'),false);
  assert.throws(()=>mutate(s,'PATCH','/api/appointments/cut',{action:'complete',price_cents:1,notes:''},new Date('2026-11-11T11:00-03:00')),e=>e.status===409);
});

test('demo seed does not affect the real agenda', t => {
  const live=setup(t),demo=new Store(':memory:');t.after(()=>demo.close());seedDemo(demo);
  assert.ok(snapshot(demo).appointments.length>20);assert.equal(live.all().length,0);assert.equal(live.blocks().length,0);assert.equal(live.services()[0].price_cents,5000);
});

test('admin HTTP rejects foreign origins and separates demo mutations', async t => {
  const live=setup(t),demo=new Store(':memory:');t.after(()=>demo.close());
  const server=http.createServer(createHandler(live,demo));await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:'+server.address().port;
  let r=await fetch(base+'/api/customers',{method:'POST',headers:{Origin:'https://attacker.example','Content-Type':'application/json','X-Salvacut-Admin':'1'},body:JSON.stringify({name:'Intruso'})});assert.equal(r.status,403);
  r=await fetch(base+'/api/customers',{method:'POST',headers:{'Content-Type':'application/json','X-Salvacut-Admin':'1','X-Salvacut-Demo':'1'},body:JSON.stringify({name:'Demonstração'})});assert.equal(r.status,200);
  assert.equal(snapshot(live).customers.length,1);assert.equal(snapshot(demo).customers.length,1);
  r=await fetch(base+'/api/state');const data=await r.json();assert.ok(!JSON.stringify(data).includes('WHATSAPP_ACCESS_TOKEN'));
});
