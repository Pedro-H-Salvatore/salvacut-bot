'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Store } = require('../telegram/store.cjs');
const E = require('../telegram/engine.cjs');
const { loadLocalEnv } = require('../telegram/env.cjs');
const publicRoot = path.join(__dirname, 'dist');
const error = (message, status = 400) => Object.assign(new Error(message), { status });
function customerList(store) {
  return store.db.prepare(`SELECT c.chat_id AS id,c.name,COALESCE(d.phone,'') AS phone,COALESCE(d.notes,'') AS notes,
    (SELECT count(*) FROM appointment_details a WHERE a.chat_id=c.chat_id AND a.status='completed') AS visits,
    (SELECT COALESCE(sum(price_cents),0) FROM appointment_details a WHERE a.chat_id=c.chat_id AND a.status='completed') AS spent_cents,
    (SELECT max(date) FROM appointment_details a WHERE a.chat_id=c.chat_id AND a.status='completed') AS last_visit
    FROM customers c LEFT JOIN customer_details d ON c.chat_id=d.chat_id ORDER BY c.name COLLATE NOCASE`).all();
}
function snapshot(store, now = new Date()) {
  return { today: E.today(now), timezone: E.config.timezone, services: store.services(), customers: customerList(store),
    appointments: store.db.prepare('SELECT * FROM appointment_details ORDER BY date DESC,start').all(), blocks: store.blocks(),
    hours: { open: E.config.open, close: E.config.close, weekdays: E.config.weekdays, horizon: E.config.horizon } };
}
function mutate(store, method, route, body, now = new Date()) {
  if (route === '/api/blocks' && method === 'POST') return store.addBlock(body);
  let match = route.match(/^\/api\/blocks\/([\w-]+)$/);
  if (match && method === 'DELETE') {
    if (!store.db.prepare('DELETE FROM availability_blocks WHERE id=?').run(match[1]).changes) throw error('Bloqueio não encontrado.', 404);
    return { ok: true };
  }
  if (route === '/api/customers' && method === 'POST') {
    const name = String(body.name || '').trim();
    if (name.length < 2 || name.length > 60) throw error('Informe um nome entre 2 e 60 caracteres.');
    const phone = String(body.phone || '').trim(); const notes = String(body.notes || '').trim();
    if (phone.length > 30 || notes.length > 1500) throw error('Contato ou observações muito longos.');
    const id = 'manual:' + randomUUID();
    store.db.exec('BEGIN IMMEDIATE');
    try {
      store.setCustomerName(id, name);
      store.db.prepare('INSERT INTO customer_details VALUES (?,?,?)').run(id, phone, notes);
      store.db.exec('COMMIT');
    } catch (e) { store.db.exec('ROLLBACK'); throw e; }
    return { id };
  }
  if (route === '/api/appointments' && method === 'POST') {
    const customer = store.customer(body.customer_id);
    if (!customer) throw error('Selecione um cliente cadastrado.');
    const result = store.book(body.customer_id, { id: randomUUID(), name: customer.name, service: body.service, date: body.date, start: body.start }, now);
    if (!result.ok) throw error(result.reason, 409);
    return result;
  }
  match = route.match(/^\/api\/appointments\/([\w-]+)$/);
  if (match && method === 'PATCH') {
    const appointment = store.db.prepare('SELECT * FROM appointment_details WHERE id=?').get(match[1]);
    if (!appointment) throw error('Agendamento não encontrado.', 404);
    if (body.action === 'cancel') {
      if (!store.cancel(appointment.chat_id, appointment.id)) throw error('Esse atendimento já foi concluído ou cancelado.', 409);
      return { ok: true };
    }
    if (body.action === 'complete') {
      if (new Date(`${appointment.date}T${E.clock(appointment.start)}:00-03:00`) > now) throw error('Só é possível concluir um atendimento após seu horário de início.', 409);
      const price = body.price_cents;
      if (!Number.isSafeInteger(price) || price < 0 || price > 10000000) throw error('Informe um valor válido.');
      if (typeof body.notes !== 'string' || body.notes.length > 1500) throw error('As observações podem ter até 1500 caracteres.');
      const result = store.db.prepare("UPDATE appointment_details SET status='completed',price_cents=?,notes=?,completed_at=? WHERE id=? AND status='scheduled'").run(price, body.notes.trim(), now.toISOString(), appointment.id);
      if (!result.changes) throw error('Esse atendimento já foi concluído ou cancelado.', 409);
      return { ok: true };
    }
    throw error('Ação não reconhecida.');
  }
  if (route === '/api/prices' && method === 'PUT') {
    if (!Array.isArray(body.services) || body.services.length !== 3 || new Set(body.services.map(s => s.id)).size !== 3 || body.services.some(s => !E.config.services.some(v => v.id === s.id) || !Number.isSafeInteger(s.price_cents) || s.price_cents < 0 || s.price_cents > 10000000)) throw error('Informe os três preços válidos.');
    store.db.exec('BEGIN IMMEDIATE');
    try { for (const service of body.services) store.db.prepare('UPDATE service_prices SET price_cents=? WHERE id=?').run(service.price_cents, service.id); store.db.exec('COMMIT'); }
    catch (e) { store.db.exec('ROLLBACK'); throw e; }
    return { ok: true };
  }
  throw error('Rota não encontrada.', 404);
}
function createHandler(live, demo) {
  return async (req, res) => {
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(data)); };
    try {
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(403, { error: 'Acesso disponível apenas neste computador.' });
      if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host && req.headers.origin !== 'http://localhost:5173' && req.headers.origin !== 'http://127.0.0.1:5173') return send(403, { error: 'Origem não autorizada.' });
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        const store = req.headers['x-salvacut-demo'] === '1' ? demo : live;
        if (req.method === 'GET' && url.pathname === '/api/state') return send(200, snapshot(store));
        if (req.method === 'GET' && url.pathname === '/api/slots') return send(200, { slots: E.available(url.searchParams.get('date'), url.searchParams.get('service'), store.schedule()) });
        if (req.headers['x-salvacut-admin'] !== '1') return send(403, { error: 'Solicitação não autorizada.' });
        let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 20000) return send(413, { error: 'Solicitação muito grande.' }); }
        let body; try { body = raw ? JSON.parse(raw) : {}; } catch { return send(400, { error: 'JSON inválido.' }); }
        return send(200, mutate(store, req.method, url.pathname, body));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'Método não permitido.' });
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      let file = path.resolve(publicRoot, relative || 'index.html');
      if (!file.startsWith(publicRoot + path.sep)) return send(404, { error: 'Não encontrado.' });
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(publicRoot, 'index.html');
      if (!fs.existsSync(file)) return send(503, { error: 'Execute npm run admin:build primeiro.' });
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600' });
      if (req.method === 'HEAD') return res.end(); fs.createReadStream(file).pipe(res);
    } catch (e) { send(e.status || 500, { error: e.status ? e.message : 'Não foi possível concluir a operação.', ...(e.conflicts ? { conflicts: e.conflicts } : {}) }); }
  };
}
function seedDemo(store) {
  if (store.getMeta('demo_version') === '1') return;
  const names = ['Lucas Almeida', 'Rafael Santos', 'Gabriel Costa', 'Matheus Oliveira', 'Bruno Ferreira', 'Pedro Martins', 'André Ribeiro', 'Felipe Carvalho', 'Thiago Lima', 'Gustavo Rocha', 'Diego Nunes', 'Caio Mendes'];
  const today = E.today();
  for (let i = 0; i < names.length; i++) store.setCustomerName('demo:' + i, names[i]);
  for (let day = -34; day <= 6; day++) {
    const date = E.addDays(today, day);
    if (!E.config.weekdays.includes(new Date(date + 'T12:00Z').getUTCDay())) continue;
    for (let i = 0; i < (day === 0 ? 6 : 3 + ((day + 35) % 3)); i++) {
      const index = (i + day + 48) % names.length, service = store.services()[(i + day + 48) % 3];
      const id = 'demo-' + day + '-' + i, start = 600 + i * 90;
      const end = new Date(`${date}T${E.clock(start + service.minutes)}:00-03:00`);
      const status = end < new Date() ? 'completed' : 'scheduled';
      store.db.prepare('INSERT OR IGNORE INTO appointment_details(id,chat_id,name,service,date,start,minutes,price_cents,status,notes,completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id, 'demo:' + index, names[index], service.id, date, start, service.minutes, service.price_cents, status, i % 3 === 0 ? 'Degradê baixo, acabamento natural.' : '', status === 'completed' ? end.toISOString() : null);
      store.db.prepare('INSERT OR IGNORE INTO bookings VALUES (?,?,?,?,?,?,?)').run(id, 'demo:' + index, names[index], service.id, date, start, service.minutes);
    }
  }
  const vacation = E.addDays(today, 9);
  store.addBlock({ start_date: vacation, end_date: E.addDays(vacation, 2), start_minute: 0, end_minute: 1440, reason: 'Férias' });
  store.setMeta('demo_version', '1');
}
if (require.main === module) {
  loadLocalEnv(path.join(__dirname, '../whatsapp'));
  const dataDir = path.join(__dirname, 'dados'); fs.mkdirSync(dataDir, { recursive: true });
  const livePath = process.env.SALVACUT_DB_PATH ? path.resolve(process.env.SALVACUT_DB_PATH) : path.join(__dirname, '../telegram/dados/agenda.sqlite');
  fs.mkdirSync(path.dirname(livePath), { recursive: true });
  const live = new Store(livePath), demo = new Store(path.join(dataDir, 'demo.sqlite')); seedDemo(demo);
  const server = http.createServer(createHandler(live, demo));
  server.listen(3002, '127.0.0.1', () => console.log('SalvaCut Gestão: http://127.0.0.1:3002 — painel local; demonstração em banco separado.'));
  server.on('error', () => { console.error('Não foi possível abrir a porta 3002.'); live.close(); demo.close(); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { live.close(); demo.close(); }));
}
module.exports = { snapshot, mutate, createHandler, seedDemo };
