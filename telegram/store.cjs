'use strict';
const { DatabaseSync } = require('node:sqlite');
const E = require('./engine.cjs');
class Store {
  constructor(filename) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, name TEXT NOT NULL,
        service TEXT NOT NULL, date TEXT NOT NULL, start INTEGER NOT NULL, minutes INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (chat_id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS customers (chat_id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  }
  all() { return this.db.prepare('SELECT * FROM bookings').all(); }
  customer(chatId) { return this.db.prepare('SELECT name FROM customers WHERE chat_id=?').get(String(chatId)) || null; }
  setCustomerName(chatId, name) {
    this.db.prepare('INSERT INTO customers VALUES (?,?) ON CONFLICT(chat_id) DO UPDATE SET name=excluded.name').run(String(chatId), name);
  }
  own(chatId, now = new Date()) {
    return this.db.prepare('SELECT * FROM bookings WHERE chat_id=? ORDER BY date,start').all(String(chatId))
      .filter(b => new Date(`${b.date}T${E.clock(b.start + b.minutes)}:00-03:00`) > now);
  }
  session(chatId) { const row = this.db.prepare('SELECT value FROM sessions WHERE chat_id=?').get(String(chatId)); return row ? JSON.parse(row.value) : { step: 'idle' }; }
  setSession(chatId, value) { this.db.prepare('INSERT INTO sessions VALUES (?,?) ON CONFLICT(chat_id) DO UPDATE SET value=excluded.value').run(String(chatId), JSON.stringify(value)); }
  book(chatId, candidate, now = new Date()) {
    const nested = this.db.isTransaction;
    this.db.exec(nested ? 'SAVEPOINT booking' : 'BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT * FROM bookings WHERE id=? AND chat_id=?').get(candidate.id, String(chatId));
      if (existing) { this.db.exec(nested ? 'RELEASE booking' : 'COMMIT'); return { ok: true, booking: existing }; }
      const result = E.validateBooking(candidate, this.all(), now);
      if (result.ok) {
        const b = result.booking;
        this.db.prepare('INSERT INTO bookings VALUES (?,?,?,?,?,?,?)').run(b.id, String(chatId), b.name, b.service, b.date, b.start, b.minutes);
      }
      this.db.exec(nested ? 'RELEASE booking' : 'COMMIT'); return result;
    } catch (error) { this.db.exec(nested ? 'ROLLBACK TO booking; RELEASE booking' : 'ROLLBACK'); throw error; }
  }
  cancel(chatId, id) { return this.db.prepare('DELETE FROM bookings WHERE id=? AND chat_id=?').run(id, String(chatId)).changes > 0; }
  getMeta(key) { return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value; }
  setMeta(key, value) { this.db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value)); }
  close() { this.db.close(); }
}
module.exports = { Store };
