const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createHmac } = require('node:crypto');
const { Store } = require('../telegram/store.cjs');
const { WhatsAppCloud, signatureOK, createGraphSender } = require('../whatsapp/cloud.cjs');
const { configFromEnv, createHandler } = require('../whatsapp/server.cjs');
const now = new Date('2026-11-10T12:00:00Z');
const config = { phoneId: '12345', token: 'dummy-token', appSecret: 'dummy-secret', verifyToken: 'dummy-verification', version: 'v27.0' };
function setup(t) {
  const store = new Store(':memory:'); t.after(() => store.close());
  const sent = []; const cloud = new WhatsAppCloud(store, config, async p => { sent.push(p); return 'outbound-id'; }, () => now);
  let count = 0;
  const payload = (text, from = '5511999990000', id = 'message-' + (++count), extra = {}) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: config.phoneId }, messages: [{ from, id, timestamp: String(now.getTime() / 1000), type: 'text', text: { body: text }, ...extra }] } }] }] });
  const say = (text, from) => cloud.receive(payload(text, from));
  const choose = async (action, value, from = '5511999990000') => {
    const state = store.session('wa:' + from); const i = state.actions.findIndex(a => a.action === action && (value === undefined || a.value === value));
    assert.ok(i >= 0, `Missing action ${action}`); await say(String(i + 1), from);
  };
  return { store, cloud, sent, payload, say, choose };
}
test('WhatsApp reuses the stored name, validates availability and cancels only its own bookings', async t => {
  const { store, cloud, sent, say, choose } = setup(t);
  await say('oi'); await say('Pedro'); await choose('book'); await choose('service', 'corte');
  await say('Quem ganhou o jogo?'); assert.equal(store.session('wa:5511999990000').step, 'date');
  await choose('date', '2026-11-10'); await choose('time', 600); await choose('confirm');
  assert.equal(store.all().length, 1); assert.equal(store.all()[0].name, 'Pedro');
  await say('oi', '5511999990001'); await say('Maria', '5511999990001'); await say('/reservas', '5511999990001');
  assert.equal(store.own('wa:5511999990001', now).length, 0);
  await say('/reservas'); await choose('cancelAsk'); await choose('cancelConfirm');
  assert.equal(store.all().length, 0);
  await cloud.flushOne(); assert.equal(sent.length, 1); assert.equal(sent[0].to, '5511999990000');
});
test('a delayed reply preserves client order without blocking another client', async t => {
  const { store, cloud, sent, say } = setup(t);
  await say('oi'); await say('Pedro'); await say('oi', '5511999990001');
  store.db.prepare('UPDATE wa_outbox SET next_try=? WHERE id=1').run(now.getTime() + 60000);
  await cloud.flushOne();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, '5511999990001');
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM wa_outbox WHERE state='pending'").get().n, 2);
});

test('duplicate Meta deliveries do not advance a conversation twice', async t => {
  const { store, cloud, payload, say } = setup(t);
  await say('oi'); await say('Pedro');
  const event = payload('1'); await cloud.receive(event); await cloud.receive(event);
  assert.equal(store.session('wa:5511999990000').step, 'service');
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM wa_inbox').get().n, 3);
});
test('domain changes and replies roll back together if queue persistence fails', async t => {
  const { store, cloud, say } = setup(t);
  await say('oi'); const before = store.session('wa:5511999990000');
  cloud.enqueue = () => { throw new Error('simulated disk failure'); };
  await assert.rejects(say('Pedro'));
  assert.equal(store.customer('wa:5511999990000'), null);
  assert.deepEqual(store.session('wa:5511999990000'), before);
});
test('two WhatsApp customers choosing one slot cannot both confirm', async t => {
  const { store, say, choose } = setup(t);
  for (const from of ['5511999990000', '5511999990001']) {
    await say('/agendar', from); await say('Cliente Teste', from); await choose('service', 'combo', from); await choose('date', '2026-11-10', from); await choose('time', 600, from);
  }
  await Promise.all([choose('confirm', undefined, '5511999990000'), choose('confirm', undefined, '5511999990001')]);
  assert.equal(store.all().length, 1);
});
test('status events, other phone IDs and expired incoming messages do not schedule replies', async t => {
  const { store, cloud, payload } = setup(t);
  const wrong = payload('oi'); wrong.entry[0].changes[0].value.metadata.phone_number_id = 'other'; await cloud.receive(wrong);
  await cloud.receive(payload('oi', undefined, undefined, { timestamp: '1' }));
  await cloud.receive({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: config.phoneId }, statuses: [{}] } }] }] });
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM wa_outbox').get().n, 0);
});
test('BSUID users can receive replies without providing a phone number', async t => {
  const { cloud, payload, sent } = setup(t);
  const p = payload('oi', undefined, undefined, { from: undefined, from_user_id: 'US.user-test' });
  await cloud.receive(p); await cloud.flushOne();
  assert.equal(sent[0].recipient, 'US.user-test'); assert.equal(sent[0].to, undefined);
});

test('a supplied phone number is preferred without losing the stable BSUID profile', async t => {
  const { cloud, payload, sent, store } = setup(t);
  await cloud.receive(payload('oi', '5511999990000', undefined, { from_user_id: 'BR.user-test' }));
  await cloud.flushOne();
  assert.equal(sent[0].to, '5511999990000'); assert.equal(sent[0].recipient, undefined);
  assert.equal(store.session('wa:uid:BR.user-test').step, 'profile');
});

test('Meta error codes persist without storing raw errors or credentials', async t => {
  const { cloud, say, store } = setup(t);
  await say('oi');
  cloud.sender = createGraphSender(config, async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 131030, error_subcode: 42, message: config.token } }) }));
  await cloud.flushOne();
  const row = store.db.prepare('SELECT state,last_error FROM wa_outbox').get();
  assert.equal(row.state, 'failed'); assert.match(row.last_error, /131030/); assert.ok(!row.last_error.includes(config.token));
});

test('asynchronous delivery errors are recorded without generating replies', async t => {
  const { cloud, store } = setup(t);
  await cloud.receive({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: config.phoneId }, statuses: [{ status: 'failed', errors: [{ code: 131026 }] }] } }] }] });
  assert.equal(store.db.prepare('SELECT code FROM wa_delivery_errors').get().code, 131026);
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM wa_outbox').get().n, 0);
});
test('invalid signatures are rejected and webhook verification returns the challenge', async t => {
  const { cloud } = setup(t);
  const raw = Buffer.from('{}'); const signature = 'sha256=' + createHmac('sha256', config.appSecret).update(raw).digest('hex');
  assert.ok(signatureOK(raw, signature, config.appSecret)); assert.equal(signatureOK(Buffer.from('{ }'), signature, config.appSecret), false);
  const server = http.createServer(createHandler(cloud, config));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/webhook/whatsapp`;
  let r = await fetch(url + '?hub.mode=subscribe&hub.verify_token=dummy-verification&hub.challenge=challenge123');
  assert.equal(r.status, 200); assert.equal(await r.text(), 'challenge123');
  r = await fetch(url + '?hub.mode=subscribe&hub.verify_token=wrong'); assert.equal(r.status, 403);
  r = await fetch(url, { method: 'POST', body: raw }); assert.equal(r.status, 403);
  r = await fetch(url, { method: 'POST', body: raw, headers: { 'X-Hub-Signature-256': signature } }); assert.equal(r.status, 200);
});
test('Graph credentials use the authorization header and errors never expose the token', async () => {
  const sender = createGraphSender(config, async (url, options) => {
    assert.ok(!url.includes(config.token)); assert.equal(options.headers.Authorization, 'Bearer dummy-token');
    return { ok: false, status: 401, json: async () => ({ error: { code: 190, message: config.token } }) };
  });
  await assert.rejects(sender({}), error => !error.message.includes(config.token) && error.retryable === false);
  assert.throws(() => configFromEnv({}), /Complete/);
});
