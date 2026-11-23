'use strict';
const { randomUUID,createHash }=require('node:crypto');
const { snapshot,mutate }=require('../admin/server.cjs');
const { Bot }=require('../telegram/bot.cjs');
const { WhatsAppCloud,signatureOK,createGraphSender }=require('../whatsapp/cloud.cjs');
const E=require('../telegram/engine.cjs');
const { equal,passwordOK,session,authenticated,loginPage }=require('./auth.cjs');
const mail=require('./mail.cjs');
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function createHandler(repository,env=process.env,transport=fetch) {
  async function telegram(method,body) {
    const r=await transport('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
    const d=await r.json();if(!d.ok){const e=new Error('Telegram request failed');e.metaCode=d.error_code;throw e;}return d.result;
  }
  async function drain(channel) {
    const table=channel==='telegram'?'tg_outbox':'wa_outbox';
    const started=Date.now();
    for(let i=0;i<8&&Date.now()-started<22000;i++) {
      const lease=Date.now()+45000;
      const row=await repository.use('live',s=>{
        const now=Date.now();s.db.prepare(`UPDATE ${table} SET state='pending' WHERE state='sending' AND next_try<=?`).run(now);
        s.db.prepare(`UPDATE ${table} SET state='expired' WHERE state='pending' AND expires<=?`).run(now);
        const identity=channel==='telegram'?"json_extract(p.payload,'$.chat_id')":"coalesce(json_extract(p.payload,'$.to'),json_extract(p.payload,'$.recipient'))";
        const currentIdentity=identity.replaceAll('p.payload','c.payload');
        const row=s.db.prepare(`SELECT c.* FROM ${table} c WHERE c.state='pending' AND c.next_try<=?
          AND NOT EXISTS(SELECT 1 FROM ${table} p WHERE p.id<c.id AND p.state IN ('pending','sending') AND ${identity}=${currentIdentity}) ORDER BY c.id LIMIT 1`).get(now);
        if(row)s.db.prepare(`UPDATE ${table} SET state='sending',next_try=? WHERE id=?`).run(lease,row.id);return row;
      });
      if(!row)break;
      let failure=null;
      try {
        const payload=JSON.parse(row.payload);
        if(channel==='telegram')await telegram('sendMessage',payload);
        else await createGraphSender({token:env.WHATSAPP_ACCESS_TOKEN,phoneId:env.WHATSAPP_PHONE_NUMBER_ID,version:env.WHATSAPP_GRAPH_VERSION||'v27.0'},transport)(payload);
      }catch(e){failure=e;}
      await repository.use('live',s=>{
        if(!failure)s.db.prepare(`UPDATE ${table} SET state='sent',last_error=NULL WHERE id=? AND state='sending' AND next_try=?`).run(row.id,lease);
        else {
          const attempts=row.attempts+1,retry=failure.retryable!==false&&![400,401,403,404].includes(failure.metaCode)&&attempts<8;
          s.db.prepare(`UPDATE ${table} SET state=?,attempts=?,next_try=?,last_error=? WHERE id=? AND state='sending' AND next_try=?`).run(retry?'pending':'failed',attempts,Date.now()+Math.min(300000,2**attempts*1000),'Falha de envio; código '+(Number(failure.metaCode)||0),row.id,lease);
        }
      });
      if(failure)break;
    }
  }
  return async function handle(request) {
    const url=new URL(request.url),route=url.pathname==='/api' ? '/api/'+(url.searchParams.get('route')||'') : url.pathname;
    try {
      if(route==='/api/health')return json({ok:true});
      if(route==='/api/webhook/telegram') {
        if(request.method!=='POST')return json({error:'Método não permitido'},405);
        if(!env.TELEGRAM_WEBHOOK_SECRET||!equal(request.headers.get('x-telegram-bot-api-secret-token'),env.TELEGRAM_WEBHOOK_SECRET))return json({error:'Não autorizado'},403);
        const text=await request.text();if(text.length>1000000)return json({error:'Evento muito grande'},413);
        const update=JSON.parse(text);
        if(!Number.isSafeInteger(update.update_id))return json({error:'Evento inválido'},400);
        if(update.callback_query&&env.TELEGRAM_BOT_TOKEN)await telegram('answerCallbackQuery',{callback_query_id:update.callback_query.id}).catch(()=>{});
        await repository.use('live',async store=>{
          if(update.update_id<Number(store.getMeta('offset')||0))return;
          if(store.db.prepare('SELECT id FROM tg_inbox WHERE id=?').get(String(update.update_id)))return;
          const bot=new Bot(store,async(method,body)=>{
            if(method!=='sendMessage')return;
            store.db.prepare('INSERT INTO tg_outbox(payload,next_try,expires) VALUES (?,?,?)').run(JSON.stringify(body),Date.now(),Date.now()+24*3600000);
          });
          await bot.update(update);
          store.db.prepare('INSERT INTO tg_inbox VALUES (?,?)').run(String(update.update_id),Date.now());
        });
        await drain('telegram');await mail.flush(repository,env).catch(()=>{});return json({ok:true});
      }
      if(route==='/api/webhook/whatsapp') {
        if(request.method==='GET')return url.searchParams.get('hub.mode')==='subscribe'&&env.WHATSAPP_VERIFY_TOKEN&&equal(url.searchParams.get('hub.verify_token'),env.WHATSAPP_VERIFY_TOKEN)?new Response(url.searchParams.get('hub.challenge')||'') : json({error:'Verificação rejeitada'},403);
        if(request.method!=='POST')return json({error:'Método não permitido'},405);
        const raw=Buffer.from(await request.arrayBuffer());if(raw.length>1000000)return json({error:'Evento muito grande'},413);
        if(!signatureOK(raw,request.headers.get('x-hub-signature-256'),env.WHATSAPP_APP_SECRET))return json({error:'Assinatura rejeitada'},403);
        const data=JSON.parse(raw.toString('utf8'));
        await repository.use('live',store=>new WhatsAppCloud(store,{phoneId:env.WHATSAPP_PHONE_NUMBER_ID},async()=>{}).receive(data));
        if(env.WHATSAPP_ACCESS_TOKEN)await drain('whatsapp');await mail.flush(repository,env).catch(()=>{});return json({ok:true});
      }
      if(route==='/api/cron') {
        if(!env.CRON_SECRET||!equal(request.headers.get('authorization'),'Bearer '+env.CRON_SECRET))return json({error:'Não autorizado'},403);
        await drain('telegram');if(env.WHATSAPP_ACCESS_TOKEN)await drain('whatsapp');await mail.flush(repository,env).catch(()=>{});return json({ok:true});
      }
      const origin=request.headers.get('origin');
      if(!['GET','HEAD'].includes(request.method)&&origin!==url.origin)return json({error:'Origem não autorizada'},403);
      if(route==='/api/login') {
        if(request.method==='GET')return new Response(loginPage(),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
        if(request.method!=='POST')return json({error:'Método não permitido'},405);
        if(!env.ADMIN_PASSWORD_HASH||!env.SESSION_SECRET)return json({error:'Acesso ainda não configurado.'},503);
        const raw=await request.text();if(raw.length>2000)return json({error:'Solicitação inválida'},400);
        const key=createHash('sha256').update((request.headers.get('x-forwarded-for')||'unknown').split(',')[0]+env.SESSION_SECRET).digest('hex');
        const allowed=await repository.loginAllowed(key);
        if(!allowed||!passwordOK(new URLSearchParams(raw).get('password'),env.ADMIN_PASSWORD_HASH))return new Response(loginPage(true),{status:allowed?401:429,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
        return new Response(null,{status:303,headers:{Location:'/', 'Set-Cookie':'salvacut_session='+session(env.SESSION_SECRET)+'; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200','Cache-Control':'no-store'}});
      }
      if(!authenticated(request,env.SESSION_SECRET))return json({error:'Entre para acessar o painel.'},401);
      if(route==='/api/gmail/status'&&request.method==='GET')return json({configured:mail.configured(env),enabled:mail.config(env).enabled});
      if(route==='/api/logout'&&request.method==='POST')return new Response(null,{status:303,headers:{Location:'/api/login','Set-Cookie':'salvacut_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'}});
      const scope=request.headers.get('x-salvacut-demo')==='1'?'demo':'live';
      if(route==='/api/state'&&request.method==='GET')return json(await repository.use(scope,s=>snapshot(s),false));
      if(route==='/api/slots'&&request.method==='GET')return json(await repository.use(scope,s=>({slots:E.available(url.searchParams.get('date'),url.searchParams.get('service'),s.schedule())}),false));
      if(request.headers.get('x-salvacut-admin')!=='1')return json({error:'Solicitação não autorizada'},403);
      const raw=await request.text();if(raw.length>20000)return json({error:'Solicitação muito grande'},413);
      const result=await repository.use(scope,s=>mutate(s,request.method,route,raw?JSON.parse(raw):{}));
      if(scope==='live')await mail.flush(repository,env).catch(()=>{});
      return json(result);
    }catch(e){return json({error:e.status?e.message:'Não foi possível concluir. Tente novamente.',...(e.conflicts?{conflicts:e.conflicts}:{})},e.status||500);}
  };
}
module.exports={createHandler};
