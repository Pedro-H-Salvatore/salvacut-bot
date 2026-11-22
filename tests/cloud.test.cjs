'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const {StateRepository}=require('../cloud/state.cjs');
const {createHandler}=require('../cloud/handler.cjs');
const {passwordHash,passwordOK,session,authenticated}=require('../cloud/auth.cjs');
const {createHmac}=require('node:crypto');
function poolFor(db) {
  let tail=Promise.resolve();
  const query=async(sql,params)=>!params&&sql.includes(';')?(await db.exec(sql),{rows:[]}):db.query(sql,params);
  return {query,async connect(){let release;const previous=tail;tail=new Promise(r=>{release=r});await previous;return {query,release}}};
}
test('cloud persistence, access control and bot webhooks',async t=>{
  const db=new PGlite();t.after(()=>db.close());const repo=new StateRepository(poolFor(db));
  const secret='test-session-secret-'.repeat(3),env={SESSION_SECRET:secret,ADMIN_PASSWORD_HASH:passwordHash('test-password'),TELEGRAM_BOT_TOKEN:'fake',TELEGRAM_WEBHOOK_SECRET:'test-telegram-secret',WHATSAPP_PHONE_NUMBER_ID:'12345',WHATSAPP_APP_SECRET:'fake-app-secret',WHATSAPP_ACCESS_TOKEN:'fake',WHATSAPP_VERIFY_TOKEN:'verify'};
  const sent=[];const transport=async(url,options)=>{sent.push({url,body:JSON.parse(options.body)});return {ok:true,status:200,json:async()=>({ok:true,result:{message_id:1},messages:[{id:'sent-id'}]})}};
  const handler=createHandler(repo,env,transport);
  const cookie='salvacut_session='+session(secret),base='https://salvacut.example';
  const request=(route,opts={})=>new Request(base+route,{...opts,headers:{Origin:base,Cookie:cookie,'X-Salvacut-Admin':'1',...opts.headers}});
  await t.test('data survives store recreation, transactions roll back and demo is isolated',async()=>{
    await repo.use('live',s=>s.setCustomerName('1','Pedro'));
    assert.equal(await repo.use('live',s=>s.customer('1').name,false),'Pedro');
    await assert.rejects(repo.use('live',s=>{s.setCustomerName('2','Abortar');throw new Error('abort')}));
    assert.equal(await repo.use('live',s=>s.customer('2'),false),null);
    assert.ok(await repo.use('demo',s=>s.all().length,false)>0);
    assert.equal(await repo.use('live',s=>s.all().length,false),0);
  });
  await t.test('concurrent booking operations share one transaction lock',async()=>{
    const now=new Date('2026-11-10T08:00-03:00');
    const candidate={id:'first',name:'Pedro',service:'corte',date:'2026-11-10',start:600};
    const values=await Promise.all([repo.use('live',s=>s.book('1',candidate,now)),repo.use('live',s=>s.book('2',{...candidate,id:'second'},now))]);
    assert.equal(values.filter(r=>r.ok).length,1);
  });
  await t.test('private state requires login and rejects foreign origins',async()=>{
    let response=await handler(new Request(base+'/api/state'));assert.equal(response.status,401);
    response=await handler(request('/api/customers',{method:'POST',headers:{Origin:'https://evil.example'},body:JSON.stringify({name:'Intruso'})}));assert.equal(response.status,403);
    response=await handler(request('/api/state'));assert.equal(response.status,200);assert.ok((await response.json()).customers.some(c=>c.name==='Pedro'));
    response=await handler(request('/api?route=state'));assert.equal(response.status,200);
  });
  await t.test('password is hashed and cookies expire or reject tampering',async()=>{
    assert.ok(passwordOK('test-password',env.ADMIN_PASSWORD_HASH));assert.equal(passwordOK('wrong',env.ADMIN_PASSWORD_HASH),false);
    let response=await handler(new Request(base+'/api/login',{method:'POST',headers:{Origin:base},body:'password=test-password'}));
    assert.equal(response.status,303);assert.match(response.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);
    assert.ok(authenticated(request('/api/state'),secret));
    assert.equal(authenticated(new Request(base,{headers:{Cookie:cookie+'x'}}),secret),false);
    assert.equal(authenticated(request('/api/state'),secret,Date.now()+13*3600000),false);
    for(let i=0;i<10;i++)await repo.loginAllowed('rate-test');assert.equal(await repo.loginAllowed('rate-test'),false);
  });
  await t.test('Telegram webhook authenticates, persists and deduplicates replies',async()=>{
    const update={update_id:123,message:{chat:{id:555,type:'private'},text:'/start'}};
    const opts={method:'POST',headers:{'x-telegram-bot-api-secret-token':env.TELEGRAM_WEBHOOK_SECRET},body:JSON.stringify(update)};
    let response=await handler(new Request(base+'/api/webhook/telegram',opts));assert.equal(response.status,200);
    const count=sent.length;response=await handler(new Request(base+'/api/webhook/telegram',opts));assert.equal(response.status,200);assert.equal(sent.length,count);
    assert.equal(await repo.use('live',s=>s.session('555').step,false),'profile');
    response=await handler(new Request(base+'/api/webhook/telegram',{...opts,headers:{}}));assert.equal(response.status,403);
  });
  await t.test('WhatsApp webhook verifies raw signature and keeps the same persistent agenda',async()=>{
    const payload={object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:'12345'},messages:[{id:'incoming-wa',from:'5511999990000',timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{body:'oi'}}]}}]}]};
    const raw=JSON.stringify(payload),signature='sha256='+createHmac('sha256',env.WHATSAPP_APP_SECRET).update(raw).digest('hex');
    let response=await handler(new Request(base+'/api/webhook/whatsapp',{method:'POST',headers:{'x-hub-signature-256':signature},body:raw}));assert.equal(response.status,200);
    assert.equal(await repo.use('live',s=>s.session('wa:5511999990000').step,false),'profile');
    response=await handler(new Request(base+'/api/webhook/whatsapp',{method:'POST',body:raw}));assert.equal(response.status,403);
    response=await handler(new Request(base+'/api/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=ok'));assert.equal(await response.text(),'ok');
  });
});
