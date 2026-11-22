'use strict';
const { createHmac, scryptSync, timingSafeEqual, randomBytes } = require('node:crypto');
function equal(a,b) { const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&timingSafeEqual(x,y); }
function passwordHash(password,salt=randomBytes(16).toString('hex')) {return salt+':'+scryptSync(password,salt,32).toString('hex');}
function passwordOK(password,hash) {
  if (typeof password!=='string'||password.length>256||typeof hash!=='string'||!hash.includes(':'))return false;
  const [salt,digest]=hash.split(':'); return equal(scryptSync(password,salt,32).toString('hex'),digest);
}
function sign(value,secret) {return createHmac('sha256',secret).update(value).digest('base64url');}
function session(secret,now=Date.now()) {const value=String(now+12*3600000);return value+'.'+sign(value,secret);}
function authenticated(request,secret,now=Date.now()) {
  if (!secret||secret.length<32)return false;
  const token=(request.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('salvacut_session='))?.slice(17);
  const [expiry,signature]=String(token||'').split('.');
  return Number(expiry)>now&&Number(expiry)<=now+12*3600000&&equal(signature,sign(expiry,secret));
}
function loginPage(failed=false) {return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrar · SalvaCut</title><style>*{box-sizing:border-box}body{margin:0;min-height:100dvh;background:#f6f6f2;color:#283b2c;font-family:system-ui,sans-serif;display:grid;place-items:center;padding:24px}main{max-width:420px;width:100%;background:#fff;border:1px solid #e5e7db;border-radius:18px;padding:38px;box-shadow:0 15px 60px #25382e09}h1{font-size:35px;letter-spacing:-2px;margin:0 0 28px}h1 span{color:#c86c43}h2{font-size:22px;letter-spacing:-.7px;font-weight:600}p{color:#8a9681;font-size:13px;line-height:1.8}label{display:block;font-size:12px;margin-top:26px}input{display:block;margin-top:9px;width:100%;padding:14px;border-radius:7px;border:1px solid #dce1d4;font-size:16px}button{width:100%;background:#c86c43;color:#fff;border:0;padding:14px;border-radius:7px;font-size:14px;margin-top:20px;cursor:pointer}.error{color:#a9533d;background:#fbede6;padding:12px;border-radius:6px}small{display:block;text-align:center;color:#a7ae9e;margin-top:26px;font-size:10px}</style><main><h1>SalvaCut<span>.</span></h1><h2>Bem-vindo ao seu espaço.</h2><p>Entre para cuidar da agenda, dos clientes e dos números da sua barbearia.</p>${failed?'<p class="error">Não foi possível entrar. Confira a senha ou tente novamente mais tarde.</p>':''}<form method="POST" action="/api/login"><label>Senha de acesso<input name="password" type="password" autocomplete="current-password" required maxlength="256" autofocus></label><button>Entrar no painel</button></form><small>ACESSO RESTRITO · SALVACUT GESTÃO</small></main></html>`;}
module.exports={equal,passwordHash,passwordOK,session,authenticated,loginPage,sign};
