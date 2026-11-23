'use strict';
const nodemailer = require('nodemailer');
const { createHash } = require('node:crypto');
const E = require('../telegram/engine.cjs');
const mailbox = value => typeof value === 'string' && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(value);
const money = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
function config(env = process.env) {
  return { enabled: env.INTEGRATIONS_ENABLED === '1', user: env.GMAIL_USER?.trim(), password: env.GMAIL_APP_PASSWORD?.replace(/\s/g, ''), to: env.NOTIFICATION_EMAIL?.trim() };
}
function configured(env = process.env) { const c = config(env); return mailbox(c.user) && mailbox(c.to) && !!c.password; }
function transporter(env = process.env) {
  if (!configured(env)) throw new Error('Preencha a conta Gmail, a senha de app e o destinatário.');
  const c = config(env);
  return nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: c.user, pass: c.password }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 12000, logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true });
}
function setupQueue(store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS mail_outbox (
    id TEXT PRIMARY KEY, booking_id TEXT NOT NULL, phase TEXT NOT NULL, payload TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
    next_try INTEGER NOT NULL, created_at INTEGER NOT NULL, last_error TEXT);
    CREATE INDEX IF NOT EXISTS mail_due ON mail_outbox(state,next_try);`);
}
function paidDeposit(store, id) {
  const exists=store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='appointment_approvals'").get();
  const payment=exists&&store.db.prepare('SELECT payment_status FROM appointment_approvals WHERE id=?').get(id);
  return ['paid','approved'].includes(payment?.payment_status);
}
function template(phase, booking) {
  const service = E.config.services.find(s => s.id === booking.service)?.name || 'Serviço';
  const name = String(booking.name).replace(/[\r\n]/g, ' ');
  const date = new Date(booking.date + 'T12:00:00Z').toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  const when = date + ' às ' + E.clock(booking.start);
  const total = booking.price_cents, deposit = Math.ceil(total / 2);
  const details = `${name}\n${service} · ${when}\nValor do serviço: ${money(total)}\nSinal de 50%: ${money(deposit)}`;
  if (phase === 'requested') return { subject: `SalvaCut — aguardando sua aprovação: ${name}, ${when}`, text: `Nova solicitação de agendamento\n\n${details}\n\nAguardando sua aprovação pelo painel. O cliente ainda não tem uma reserva confirmada.\n\nAprovar ou recusar: https://salvacut.vercel.app\n` };
  if (phase === 'confirmed') return { subject: `SalvaCut — cliente confirmado: ${name}, ${when}`, text: `Cliente confirmado. Sua agenda SalvaCut foi atualizada.\n\n${details}\n\nSinal recebido: ${money(deposit)}\nRestante a receber no atendimento: ${money(total - deposit)}\n\nVer agenda: https://salvacut.vercel.app\n` };
  throw new Error('Fase de notificação inválida.');
}
function queueEmail(store, phase, booking, env = process.env) {
  if (!config(env).enabled || !configured(env)) return false;
  const actual = store.db.prepare('SELECT * FROM appointment_details WHERE id=?').get(booking.id);
  if (!actual || actual.chat_id.startsWith('demo:')) return false;
  if (phase === 'requested' && actual.status !== 'pending_approval') return false;
  if (phase === 'confirmed') {
    if (actual.status !== 'scheduled' || !paidDeposit(store,actual.id)) return false;
  }
  if (!['requested','confirmed'].includes(phase) || !Number.isSafeInteger(actual.price_cents) || actual.price_cents < 0) return false;
  setupQueue(store);
  const id = createHash('sha256').update(actual.id + ':' + phase).digest('hex');
  const now = Date.now();
  return store.db.prepare('INSERT OR IGNORE INTO mail_outbox(id,booking_id,phase,payload,next_try,created_at) VALUES (?,?,?,?,?,?)').run(id, actual.id, phase, JSON.stringify(template(phase, actual)), now, now).changes > 0;
}
function trackTransitions(store, before, env = process.env) {
  if (!config(env).enabled || !configured(env)) return;
  for (const row of store.db.prepare('SELECT * FROM appointment_details').all()) {
    if (row.status === 'pending_approval' && before.get(row.id) !== 'pending_approval') queueEmail(store, 'requested', row, env);
    if (row.status === 'scheduled' && before.get(row.id) !== 'scheduled') queueEmail(store, 'confirmed', row, env);
  }
}
async function verify(env = process.env, factory = transporter) {
  const client = factory(env); const deadline = setTimeout(() => client.close?.(), 15000);
  try { await client.verify(); return true; } finally { clearTimeout(deadline); client.close?.(); }
}
async function flush(repository, env = process.env, factory = transporter) {
  if (!config(env).enabled || !configured(env)) return;
  const lease = Date.now() + 60000;
  const row = await repository.use('live', store => {
    setupQueue(store); const now = Date.now();
    store.db.prepare("UPDATE mail_outbox SET state='pending' WHERE state='sending' AND next_try<=?").run(now);
    const job = store.db.prepare("SELECT * FROM mail_outbox WHERE state='pending' AND next_try<=? ORDER BY created_at,id LIMIT 1").get(now);
    if (!job) return null;
    const booking = store.db.prepare('SELECT status FROM appointment_details WHERE id=?').get(job.booking_id);
    const valid = job.phase === 'requested' ? booking?.status === 'pending_approval' : ['scheduled','completed'].includes(booking?.status) && paidDeposit(store,job.booking_id);
    if (!valid) { store.db.prepare("UPDATE mail_outbox SET state='skipped' WHERE id=?").run(job.id); return null; }
    store.db.prepare("UPDATE mail_outbox SET state='sending',next_try=? WHERE id=?").run(lease, job.id); return job;
  });
  if (!row) return;
  let client, failed = false; const c = config(env);
  const deadline = setTimeout(() => client?.close?.(), 15000);
  try { client = factory(env); const info = await client.sendMail({ from: { name: 'SalvaCut', address: c.user }, to: c.to, ...JSON.parse(row.payload), messageId: `<${row.id}@salvacut.vercel.app>` }); if (!info.accepted?.length || info.rejected?.length) throw new Error('Recipient not accepted'); }
  catch { failed = true; }
  finally { clearTimeout(deadline); client?.close?.(); }
  await repository.use('live', store => {
    if (!failed) store.db.prepare("UPDATE mail_outbox SET state='sent',last_error=NULL WHERE id=? AND state='sending' AND next_try=?").run(row.id, lease);
    else store.db.prepare('UPDATE mail_outbox SET state=?,attempts=?,next_try=?,last_error=? WHERE id=? AND state=? AND next_try=?').run(row.attempts + 1 < 5 ? 'pending' : 'failed', row.attempts + 1, Date.now() + Math.min(3600000, 60000 * 2 ** row.attempts), 'Falha no envio pelo Gmail. Confira a conexão e as credenciais.', row.id, 'sending', lease);
  });
}
module.exports = { mailbox, config, configured, setupQueue, template, queueEmail, trackTransitions, verify, flush };
