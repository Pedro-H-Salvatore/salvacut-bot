'use strict';
const { DatabaseSync } = require('node:sqlite');
const E = require('./engine.cjs');
const { randomUUID } = require('node:crypto');
class Store {
  constructor(filename) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, name TEXT NOT NULL,
        service TEXT NOT NULL, date TEXT NOT NULL, start INTEGER NOT NULL, minutes INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (chat_id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS customers (chat_id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS service_prices (id TEXT PRIMARY KEY, price_cents INTEGER NOT NULL);
      INSERT OR IGNORE INTO service_prices VALUES ('corte',5000),('barba',4000),('combo',9000);
      CREATE TABLE IF NOT EXISTS appointment_details (
        id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, name TEXT NOT NULL, service TEXT NOT NULL,
        date TEXT NOT NULL, start INTEGER NOT NULL, minutes INTEGER NOT NULL,
        price_cents INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'scheduled',
        notes TEXT NOT NULL DEFAULT '', completed_at TEXT);
      CREATE TABLE IF NOT EXISTS customer_details (chat_id TEXT PRIMARY KEY, phone TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS availability_blocks (
        id TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
        start_minute INTEGER NOT NULL, end_minute INTEGER NOT NULL, reason TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS blocks_dates ON availability_blocks(start_date,end_date);
      CREATE INDEX IF NOT EXISTS appointments_date ON appointment_details(date,status);
      INSERT OR IGNORE INTO appointment_details(id,chat_id,name,service,date,start,minutes)
        SELECT id,chat_id,name,service,date,start,minutes FROM bookings;`);
  }
  all() { return this.db.prepare('SELECT * FROM bookings').all(); }
  blocks() { return this.db.prepare('SELECT * FROM availability_blocks ORDER BY start_date,start_minute').all(); }
  schedule() {
    const blocks = this.blocks().flatMap(b => {
      const rows = [];
      for (let date = b.start_date; date <= b.end_date; date = E.addDays(date, 1)) rows.push({ date, start: b.start_minute, minutes: b.end_minute - b.start_minute });
      return rows;
    });
    return [...this.all(), ...blocks];
  }
  services() { return E.config.services.map(s => ({ ...s, price_cents: this.db.prepare('SELECT price_cents FROM service_prices WHERE id=?').get(s.id).price_cents })); }
  customer(chatId) { return this.db.prepare('SELECT name FROM customers WHERE chat_id=?').get(String(chatId)) || null; }
  setCustomerName(chatId, name) {
    this.db.prepare('INSERT INTO customers VALUES (?,?) ON CONFLICT(chat_id) DO UPDATE SET name=excluded.name').run(String(chatId), name);
  }
  own(chatId, now = new Date()) {
    return this.db.prepare('SELECT * FROM bookings WHERE chat_id=? ORDER BY date,start').all(String(chatId))
      .filter(b => this.db.prepare('SELECT status FROM appointment_details WHERE id=?').get(b.id)?.status !== 'completed' && new Date(`${b.date}T${E.clock(b.start + b.minutes)}:00-03:00`) > now);
  }
  session(chatId) { const row = this.db.prepare('SELECT value FROM sessions WHERE chat_id=?').get(String(chatId)); return row ? JSON.parse(row.value) : { step: 'idle' }; }
  setSession(chatId, value) { this.db.prepare('INSERT INTO sessions VALUES (?,?) ON CONFLICT(chat_id) DO UPDATE SET value=excluded.value').run(String(chatId), JSON.stringify(value)); }
  book(chatId, candidate, now = new Date()) {
    const nested = this.db.isTransaction;
    this.db.exec(nested ? 'SAVEPOINT booking' : 'BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT * FROM bookings WHERE id=? AND chat_id=?').get(candidate.id, String(chatId));
      if (existing) { this.db.exec(nested ? 'RELEASE booking' : 'COMMIT'); return { ok: true, booking: existing }; }
      const result = E.validateBooking(candidate, this.schedule(), now);
      if (result.ok) {
        const b = result.booking;
        this.db.prepare('INSERT INTO bookings VALUES (?,?,?,?,?,?,?)').run(b.id, String(chatId), b.name, b.service, b.date, b.start, b.minutes);
        const price = this.services().find(s => s.id === b.service).price_cents;
        this.db.prepare('INSERT INTO appointment_details(id,chat_id,name,service,date,start,minutes,price_cents) VALUES (?,?,?,?,?,?,?,?)').run(b.id, String(chatId), b.name, b.service, b.date, b.start, b.minutes, price);
      }
      this.db.exec(nested ? 'RELEASE booking' : 'COMMIT'); return result;
    } catch (error) { this.db.exec(nested ? 'ROLLBACK TO booking; RELEASE booking' : 'ROLLBACK'); throw error; }
  }
  cancel(chatId, id) {
    const nested = this.db.isTransaction;
    this.db.exec(nested ? 'SAVEPOINT cancellation' : 'BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT * FROM bookings WHERE id=? AND chat_id=?').get(id, String(chatId));
      if (!row || this.db.prepare('SELECT status FROM appointment_details WHERE id=?').get(id)?.status === 'completed') {
        this.db.exec(nested ? 'RELEASE cancellation' : 'COMMIT'); return false;
      }
      this.db.prepare("UPDATE appointment_details SET status='cancelled' WHERE id=?").run(id);
      this.db.prepare('DELETE FROM bookings WHERE id=? AND chat_id=?').run(id, String(chatId));
      this.db.exec(nested ? 'RELEASE cancellation' : 'COMMIT'); return true;
    } catch (error) { this.db.exec(nested ? 'ROLLBACK TO cancellation; RELEASE cancellation' : 'ROLLBACK'); throw error; }
  }
  addBlock(input) {
    const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
    if (!validDate(input.start_date) || !validDate(input.end_date) || input.end_date < input.start_date || input.end_date > E.addDays(input.start_date, 366)) throw Object.assign(new Error('Informe um período válido de até 367 dias.'), { status: 400 });
    if (!Number.isInteger(input.start_minute) || !Number.isInteger(input.end_minute) || input.start_minute < 0 || input.end_minute > 1440 || input.start_minute >= input.end_minute) throw Object.assign(new Error('Informe um intervalo de horários válido.'), { status: 400 });
    if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 120) throw Object.assign(new Error('Informe o motivo com até 120 caracteres.'), { status: 400 });
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const conflicts = this.db.prepare("SELECT * FROM appointment_details WHERE status='scheduled' AND date BETWEEN ? AND ? AND start<? AND start+minutes>?").all(input.start_date, input.end_date, input.end_minute, input.start_minute);
      if (conflicts.length) throw Object.assign(new Error('Existem agendamentos nesse período. Cancele ou resolva os horários antes de bloquear.'), { status: 409, conflicts });
      const id = randomUUID();
      this.db.prepare('INSERT INTO availability_blocks VALUES (?,?,?,?,?,?)').run(id, input.start_date, input.end_date, input.start_minute, input.end_minute, input.reason.trim());
      this.db.exec('COMMIT'); return { id, ...input };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  getMeta(key) { return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value; }
  setMeta(key, value) { this.db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value)); }
  close() { this.db.close(); }
}
module.exports = { Store };
