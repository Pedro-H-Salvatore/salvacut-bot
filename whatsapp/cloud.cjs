'use strict';
const { Bot } = require('../telegram/bot.cjs');
const { createHmac, timingSafeEqual } = require('node:crypto');
function signatureOK(body, signature, secret) {
  if (!secret || typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}
function createGraphSender(config, transport = fetch) {
  return async payload => {
    let response;
    try {
      response = await transport(`https://graph.facebook.com/${config.version}/${config.phoneId}/messages`, {
        method: 'POST', headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(15000)
      });
    } catch { throw new Error('Falha de conexão com a Meta.'); }
    let data;
    try { data = await response.json(); } catch { throw new Error('Resposta inválida da Meta.'); }
    if (!response.ok || data.error) {
      const error = new Error(`Meta: código ${Number(data.error?.code) || response.status}.`);
      error.metaCode = Number(data.error?.code) || response.status;
      error.metaSubcode = Number(data.error?.error_subcode) || 0;
      error.retryable = response.status === 429 || response.status >= 500 || [4, 17, 80007, 80008, 130429, 131056].includes(data.error?.code);
      throw error;
    }
    return data.messages?.[0]?.id;
  };
}
class WhatsAppCloud {
  constructor(store, config, sender = createGraphSender(config), now = () => new Date()) {
    this.store = store; this.config = config; this.sender = sender; this.now = now;
    this.serial = Promise.resolve(); this.sending = false;
    store.db.exec(`CREATE TABLE IF NOT EXISTS wa_inbox (id TEXT PRIMARY KEY, received INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS wa_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0, next_try INTEGER NOT NULL, expires INTEGER NOT NULL, last_error TEXT);
      CREATE INDEX IF NOT EXISTS wa_outbox_due ON wa_outbox(state,next_try);
      CREATE TABLE IF NOT EXISTS wa_recipients (chat_id TEXT PRIMARY KEY, phone TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS wa_delivery_errors (id INTEGER PRIMARY KEY AUTOINCREMENT, received INTEGER NOT NULL, code INTEGER NOT NULL);`);
    this.bot = new Bot(store, async (method, body) => {
      if (method === 'answerCallbackQuery') return;
      if (method !== 'sendMessage') throw new Error('Operação de transporte não suportada.');
      const identity = String(body.chat_id).slice(3);
      const knownPhone = store.db.prepare('SELECT phone FROM wa_recipients WHERE chat_id=?').get(String(body.chat_id))?.phone;
      const recipient = knownPhone ? { to: knownPhone } : identity.startsWith('uid:') ? { recipient: identity.slice(4) } : { to: identity };
      const actions = body.reply_markup?.inline_keyboard?.flat() || [];
      const menu = actions.map((a, i) => `${i + 1}. ${a.text}`).join('\n');
      const text = (body.text.replace(/botões/g, 'opções').replace(/botão/g, 'opção') + (menu ? `\n\n${menu}\n\nResponda com o número da opção do menu mais recente.` : '')).slice(0, 4096);
      this.enqueue({ messaging_product: 'whatsapp', recipient_type: 'individual', ...recipient, type: 'text', text: { body: text, preview_url: false } });
    }, now);
  }
  enqueue(payload) {
    const time = this.now().getTime();
    this.store.db.prepare('INSERT INTO wa_outbox(payload,next_try,expires) VALUES (?,?,?)').run(JSON.stringify(payload), time, this.currentExpiry || time + 23 * 3600000);
  }
  receive(payload) {
    const operation = this.serial.then(() => this.process(payload));
    this.serial = operation.catch(() => {}); return operation;
  }
  async process(payload) {
    if (payload?.object !== 'whatsapp_business_account') return;
    for (const entry of payload.entry || []) for (const change of entry.changes || []) {
      const value = change.value;
      if (change.field !== 'messages' || String(value?.metadata?.phone_number_id) !== this.config.phoneId) continue;
      for (const status of value.statuses || []) for (const error of status.errors || []) {
        const code = Number(error.code);
        if (Number.isSafeInteger(code)) {
          this.store.db.prepare('INSERT INTO wa_delivery_errors(received,code) VALUES (?,?)').run(this.now().getTime(), code);
          console.error(`WhatsApp: falha de entrega reportada pela Meta, código ${code}.`);
        }
      }
      for (const message of value.messages || []) {
        const recipient = message.from_user_id ? 'uid:' + message.from_user_id : message.from;
        if (!recipient || typeof recipient !== 'string' || !message.id || typeof message.id !== 'string') continue;
        const timestamp = Number(message.timestamp) * 1000;
        // Old webhook retries must not reopen an expired service window.
        if (!Number.isFinite(timestamp) || timestamp <= this.now().getTime() - 24 * 3600000 || timestamp > this.now().getTime() + 300000) continue;
        const chat = { id: 'wa:' + recipient, type: 'private' };
        this.store.db.exec('BEGIN IMMEDIATE');
        try {
          const receipt = this.store.db.prepare('INSERT OR IGNORE INTO wa_inbox VALUES (?,?)').run(message.id, this.now().getTime());
          if (!receipt.changes) { this.store.db.exec('COMMIT'); continue; }
          if (typeof message.from === 'string' && /^\d{7,15}$/.test(message.from)) {
            this.store.db.prepare('INSERT INTO wa_recipients(chat_id,phone) VALUES (?,?) ON CONFLICT(chat_id) DO UPDATE SET phone=excluded.phone').run(chat.id, message.from);
          }
          this.currentExpiry = timestamp + 24 * 3600000;
          const state = this.store.session(chat.id);
          if (message.type !== 'text') {
            await this.bot.say(chat.id, 'Nesta demonstração, envie uma mensagem de texto, como “oi” ou “agendar”.', state.actions || [], state);
          } else {
            const text = String(message.text?.body || '').trim();
            if (/^\d+$/.test(text) && state.step !== 'profile' && state.actions?.length) {
              const index = Number(text) - 1;
              if (!state.actions[index]) await this.bot.say(chat.id, 'Essa opção não existe. Escolha uma das opções abaixo.', state.actions, state);
              else await this.bot.update({ callback_query: { id: message.id, data: `${state.nonce}:${index}`, message: { chat } } });
            } else await this.bot.update({ message: { chat, text } });
          }
          this.store.db.exec('COMMIT');
        } catch (error) { this.store.db.exec('ROLLBACK'); throw error; }
        finally { this.currentExpiry = null; }
      }
    }
  }
  async flushOne() {
    if (this.sending) return;
    this.sending = true;
    try {
      const now = this.now().getTime();
      this.store.db.prepare("UPDATE wa_outbox SET state='expired' WHERE state='pending' AND expires<=?").run(now);
      const row = this.store.db.prepare(`SELECT current.* FROM wa_outbox current
        WHERE current.state='pending' AND current.next_try<=? AND NOT EXISTS (
          SELECT 1 FROM wa_outbox prior WHERE prior.state='pending' AND prior.id<current.id
          AND COALESCE(json_extract(prior.payload,'$.to'),json_extract(prior.payload,'$.recipient'))
            =COALESCE(json_extract(current.payload,'$.to'),json_extract(current.payload,'$.recipient')))
        ORDER BY current.id LIMIT 1`).get(now);
      if (!row) return;
      // Keep the order of replies to each client, even if an earlier reply is retrying.
      const payload = JSON.parse(row.payload);
      try {
        await this.sender(payload);
        this.store.db.prepare("UPDATE wa_outbox SET state='sent',last_error=NULL WHERE id=?").run(row.id);
      } catch (error) {
        const attempts = row.attempts + 1;
        const retry = error.retryable !== false && attempts < 8;
        const detail = Number.isSafeInteger(error.metaCode) ? `Meta: código ${error.metaCode}, subcódigo ${Number(error.metaSubcode) || 0}.` : 'Falha de conexão ou resposta inválida da Meta.';
        this.store.db.prepare('UPDATE wa_outbox SET state=?,attempts=?,next_try=?,last_error=? WHERE id=?')
          .run(retry ? 'pending' : 'failed', attempts, now + Math.min(300000, 1000 * 2 ** attempts), detail, row.id);
        console.error(`Uma resposta do WhatsApp não foi entregue. ${detail}`);
      }
    } finally { this.sending = false; }
  }
}
module.exports = { WhatsAppCloud, signatureOK, createGraphSender };
