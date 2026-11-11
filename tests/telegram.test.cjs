const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('../telegram/store.cjs');
const { Bot } = require('../telegram/bot.cjs');
const now = new Date('2026-11-10T12:00:00Z');
const candidate = { id: 'reservation-1', name: 'Cliente Teste', service: 'combo', date: '2026-11-10', start: 600 };
function setup(t) {
  const store = new Store(':memory:'); t.after(() => store.close());
  const sent = [];
  const bot = new Bot(store, async (method, body) => { sent.push({ method, body }); return {}; }, () => now);
  const message = (chat, text) => bot.update({ message: { chat: { id: chat, type: 'private' }, text } });
  const press = async (chat, action, value) => {
    const session = store.session(chat);
    const i = session.actions.findIndex(a => a.action === action && (value === undefined || a.value === value));
    assert.ok(i >= 0, `Missing action ${action}`);
    await bot.update({ callback_query: { id: 'q', data: `${session.nonce}:${i}`, message: { chat: { id: chat, type: 'private' } } } });
  };
  return { store, bot, sent, message, press };
}
test('shared agenda blocks overlaps, confirmation is idempotent and cancellation checks owner', t => {
  const { store } = setup(t);
  assert.equal(store.book('1', candidate, now).ok, true);
  assert.equal(store.book('2', { ...candidate, id: 'reservation-2', service: 'corte', start: 630 }, now).ok, false);
  assert.equal(store.book('1', candidate, now).ok, true);
  assert.equal(store.all().length, 1);
  assert.equal(store.own('2', now).length, 0);
  assert.equal(store.cancel('2', candidate.id), false);
  assert.equal(store.cancel('1', candidate.id), true);
  assert.equal(store.book('2', { ...candidate, id: 'reservation-2' }, now).ok, true);
});
test('complete Telegram booking and cancellation with fallback during selection', async t => {
  const { store, sent, message, press } = setup(t);
  await message(1, '/start'); await message(1, 'Cliente Teste'); await press(1, 'book'); await press(1, 'service', 'combo');
  await message(1, 'Quem ganhou o jogo?');
  assert.match(sent.at(-1).body.text, /fora do meu atendimento/);
  assert.equal(store.session('1').step, 'date');
  await press(1, 'date', '2026-11-10'); await press(1, 'time', 600);
  await message(1, 'Onde fica?'); assert.equal(store.session('1').step, 'confirm');
  await press(1, 'confirm');
  assert.equal(store.own('1', now).length, 1);
  assert.match(sent.at(-1).body.text, /Reserva confirmada/);
  await message(2, '/nome Outro Cliente'); await message(2, '/reservas'); assert.match(sent.at(-1).body.text, /não tem reservas/);
  await message(1, '/reservas'); await press(1, 'cancelAsk');
  assert.equal(store.own('1', now).length, 1);
  await press(1, 'cancelConfirm'); assert.equal(store.all().length, 0);
});
test('two clients choosing the same slot cannot both confirm', async t => {
  const { store, message, press, sent } = setup(t);
  for (const chat of [1, 2]) {
    await message(chat, '/nome Cliente Teste');
    await message(chat, '/agendar'); await press(chat, 'service', 'corte');
    await press(chat, 'date', '2026-11-10'); await press(chat, 'time', 600);
  }
  await press(1, 'confirm'); await press(2, 'confirm');
  assert.equal(store.all().length, 1); assert.equal(store.own('2', now).length, 0);
  assert.match(sent.at(-1).body.text, /não está mais disponível/);
});
test('expired buttons and group messages cannot change bookings', async t => {
  const { bot, store, message, sent } = setup(t);
  await message(1, '/nome Cliente Teste');
  await message(1, '/agendar'); const old = store.session('1').nonce;
  await message(1, '/start');
  await bot.update({ callback_query: { id: 'old', data: `${old}:0`, message: { chat: { id: 1, type: 'private' } } } });
  assert.equal(store.session('1').step, 'idle');
  assert.match(sent.at(-1).body.text, /expirou/);
  const length = sent.length;
  await bot.update({ message: { chat: { id: -1, type: 'group' }, text: '/start' } });
  assert.equal(sent.length, length);
});
test('database persists reservations, sessions and update offsets after restart', () => {
  const filename = path.join(__dirname, `telegram-test-${process.pid}.sqlite`);
  let store;
  try {
    store = new Store(filename); store.book('1', candidate, now);
    store.setSession('1', { step: 'confirm', name: 'Cliente Teste' }); store.setMeta('offset', 123);
    store.setCustomerName('1', 'Cliente Teste');
    store.close(); store = new Store(filename);
    assert.equal(store.own('1', now).length, 1);
    assert.equal(store.session('1').step, 'confirm'); assert.equal(store.getMeta('offset'), '123');
    assert.equal(store.customer('1').name, 'Cliente Teste'); assert.equal(store.customer('2'), null);
  } finally {
    store?.close();
    for (const suffix of ['', '-wal', '-shm']) if (fs.existsSync(filename + suffix)) fs.unlinkSync(filename + suffix);
  }
});
test('first contact asks the name and subsequent bookings reuse it without asking again', async t => {
  const { store, message, press, sent } = setup(t);
  await message(1, '/start');
  assert.equal(store.session('1').step, 'profile');
  assert.match(sent.at(-1).body.text, /como você se chama/);
  await message(1, 'Quem ganhou o jogo?');
  assert.equal(store.customer('1'), null);
  assert.equal(store.session('1').step, 'profile');
  await message(1, 'Meu nome é José da Silva');
  assert.equal(store.customer('1').name, 'José da Silva');
  assert.equal(store.customer('2'), null);
  await message(1, '/start');
  assert.match(sent.at(-1).body.text, /Olá, José da Silva/);
  for (const start of [600, 660]) {
    await message(1, '/agendar'); await press(1, 'service', 'corte');
    await press(1, 'date', '2026-11-10'); await press(1, 'time', start);
    assert.equal(store.session('1').step, 'confirm');
    assert.match(sent.at(-1).body.text, /Nome: José da Silva/);
    await press(1, 'confirm');
  }
  assert.equal(store.own('1', now).length, 2);
  assert.ok(store.own('1', now).every(b => b.name === 'José da Silva'));
});
test('name correction preserves the pending booking and does not rewrite old bookings', async t => {
  const { store, message, press } = setup(t);
  await message(1, '/agendar');
  assert.equal(store.session('1').resume.step, 'start');
  await message(1, '/nome Pedro');
  assert.equal(store.session('1').step, 'service');
  await press(1, 'service', 'corte'); await press(1, 'date', '2026-11-10'); await press(1, 'time', 600); await press(1, 'confirm');
  await message(1, '/agendar'); await press(1, 'service', 'barba'); await press(1, 'date', '2026-11-10'); await press(1, 'time', 660);
  await press(1, 'rename');
  await message(1, 'Maria');
  assert.equal(store.session('1').step, 'confirm');
  assert.equal(store.session('1').start, 660);
  assert.equal(store.session('1').name, 'Maria');
  await press(1, 'confirm');
  assert.deepEqual(store.own('1', now).map(b => b.name), ['Pedro', 'Maria']);
  await message(1, '/nome'); await press(1, 'keepName');
  assert.equal(store.customer('1').name, 'Maria');
  await message(1, '/nome 123');
  assert.equal(store.customer('1').name, 'Maria');
});
