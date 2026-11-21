'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { timingSafeEqual } = require('node:crypto');
const { loadLocalEnv } = require('../telegram/env.cjs');
const { Store } = require('../telegram/store.cjs');
const { WhatsAppCloud, signatureOK } = require('./cloud.cjs');
function configFromEnv(env = process.env) {
  const config = { token: env.WHATSAPP_ACCESS_TOKEN?.trim(), phoneId: env.WHATSAPP_PHONE_NUMBER_ID?.trim(), appSecret: env.WHATSAPP_APP_SECRET?.trim(), verifyToken: env.WHATSAPP_VERIFY_TOKEN?.trim(), version: env.WHATSAPP_GRAPH_VERSION || 'v27.0', port: Number(env.PORT || 3001), host: env.HOST || '127.0.0.1' };
  const missing = ['token', 'phoneId', 'appSecret', 'verifyToken'].filter(k => !config[k]);
  if (missing.length) throw new Error('Complete WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET e WHATSAPP_VERIFY_TOKEN em whatsapp/.env.');
  if (!/^\d+$/.test(config.phoneId) || !/^v\d+\.\d+$/.test(config.version) || !Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('Confira o ID do número, a versão da API e a porta em whatsapp/.env.');
  return config;
}
function equal(a, b) { const x = Buffer.from(a || ''); const y = Buffer.from(b || ''); return x.length === y.length && timingSafeEqual(x, y); }
function createHandler(cloud, config) {
  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const reply = (status, text) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); };
    if (url.pathname === '/health' && req.method === 'GET') return reply(200, 'SalvaCut WhatsApp: ativo');
    if (url.pathname !== '/webhook/whatsapp') return reply(404, 'Não encontrado');
    if (req.method === 'GET') {
      if (url.searchParams.get('hub.mode') !== 'subscribe' || !equal(url.searchParams.get('hub.verify_token'), config.verifyToken)) return reply(403, 'Verificação rejeitada');
      return reply(200, url.searchParams.get('hub.challenge') || '');
    }
    if (req.method !== 'POST') return reply(405, 'Método não permitido');
    const chunks = []; let size = 0;
    try {
      for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) return reply(413, 'Conteúdo muito grande'); chunks.push(chunk); }
      const raw = Buffer.concat(chunks);
      if (!signatureOK(raw, req.headers['x-hub-signature-256'], config.appSecret)) return reply(403, 'Assinatura rejeitada');
      let payload;
      try { payload = JSON.parse(raw.toString('utf8')); } catch { return reply(400, 'JSON inválido'); }
      await cloud.receive(payload);
      return reply(200, 'EVENT_RECEIVED');
    } catch { if (!res.headersSent) reply(500, 'Não foi possível processar o evento'); }
  };
}
async function main() {
  loadLocalEnv(__dirname);
  const config = configFromEnv();
  const database = process.env.SALVACUT_DB_PATH ? path.resolve(process.env.SALVACUT_DB_PATH) : path.join(__dirname, '../telegram/dados/agenda.sqlite');
  fs.mkdirSync(path.dirname(database), { recursive: true });
  const store = new Store(database);
  const cloud = new WhatsAppCloud(store, config);
  const server = http.createServer(createHandler(cloud, config));
  const worker = setInterval(() => cloud.flushOne().catch(() => console.error('Falha ao acessar a fila local do WhatsApp.')), 1000);
  server.on('error', () => { clearInterval(worker); store.close(); console.error('Não foi possível abrir o servidor. Confira se a porta já está em uso.'); process.exitCode = 1; });
  server.listen(config.port, config.host, () => {
    console.log(`SalvaCut Cloud API ativo em http://${config.host}:${config.port}.\nWebhook local: /webhook/whatsapp\nConfigure uma URL HTTPS pública no painel Meta para receber mensagens.\nRespostas por opções numeradas; a agenda é compartilhada com o Telegram.\nNenhuma mensagem é enviada até que um cliente converse com o número configurado.`);
  });
  let stopping = false;
  const stop = () => { if (stopping) return; stopping = true; clearInterval(worker); server.close(async () => { while (cloud.sending) await new Promise(resolve => setTimeout(resolve, 100)); store.close(); }); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
if (require.main === module) main().catch(() => { console.error('Falha ao iniciar. Confira os campos obrigatórios em whatsapp/.env e as permissões da pasta de dados.'); process.exitCode = 1; });
module.exports = { configFromEnv, createHandler };
