'use strict';
const { Pool } = require('pg');
const { Store } = require('../telegram/store.cjs');
const { WhatsAppCloud } = require('../whatsapp/cloud.cjs');
const { seedDemo } = require('../admin/server.cjs');
const mail = require('./mail.cjs');
const tables = ['bookings','sessions','customers','meta','service_prices','appointment_details','customer_details','availability_blocks','wa_inbox','wa_outbox','wa_recipients','wa_delivery_errors','tg_inbox','tg_outbox','mail_outbox'];
function memoryStore(data) {
  const store = new Store(':memory:');
  mail.setupQueue(store);
  new WhatsAppCloud(store, { phoneId: process.env.WHATSAPP_PHONE_NUMBER_ID || '0' }, async () => {});
  store.db.exec(`CREATE TABLE IF NOT EXISTS tg_inbox (id TEXT PRIMARY KEY,received INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tg_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT,payload TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_try INTEGER NOT NULL,expires INTEGER NOT NULL,last_error TEXT);`);
  if (data && Object.keys(data).length) {
    store.db.exec('BEGIN');
    try {
      for (const name of tables) {
        if (!Array.isArray(data[name])) continue;
        store.db.exec('DELETE FROM '+name);
        const allowed = new Set(store.db.prepare('PRAGMA table_info('+name+')').all().map(c=>c.name));
        for (const row of data[name]) {
          const keys = Object.keys(row).filter(k => allowed.has(k));
          if (keys.length) store.db.prepare('INSERT INTO '+name+'('+keys.map(k=>'"'+k+'"').join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...keys.map(k=>row[k]));
        }
      }
      store.db.exec('COMMIT');
    } catch (e) { store.db.exec('ROLLBACK'); store.close(); throw e; }
  }
  return store;
}
function serialize(store) { return Object.fromEntries(tables.map(t=>[t,store.db.prepare('SELECT * FROM '+t).all()])); }
class StateRepository {
  constructor(pool) { this.pool=pool; this.ready=null; }
  async init() {
    if (!this.ready) this.ready=this.pool.query(`CREATE TABLE IF NOT EXISTS salvacut_state (name TEXT PRIMARY KEY,data JSONB NOT NULL DEFAULT '{}'::jsonb,revision INTEGER NOT NULL DEFAULT 0,updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS salvacut_login_attempts (key TEXT PRIMARY KEY,attempts INTEGER NOT NULL DEFAULT 0,expires_at BIGINT NOT NULL);`).catch(e=>{this.ready=null;throw e});
    await this.ready;
  }
  async use(name, fn, write = true) {
    if (!['live','demo'].includes(name)) throw new Error('Invalid dataset');
    await this.init(); const client=await this.pool.connect(); let store;
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL lock_timeout = \'10s\'');
      await client.query('INSERT INTO salvacut_state(name) VALUES ($1) ON CONFLICT DO NOTHING',[name]);
      const row=(await client.query('SELECT data FROM salvacut_state WHERE name=$1 FOR UPDATE',[name])).rows[0];
      store=memoryStore(row.data);
      const fresh=!Object.keys(row.data || {}).length;
      if (name==='demo' && fresh) seedDemo(store);
      const before = write && name === 'live' ? new Map(store.db.prepare('SELECT id,status FROM appointment_details').all().map(r=>[r.id,r.status])) : null;
      const result=await fn(store);
      if (before) mail.trackTransitions(store,before);
      if (write || fresh) await client.query('UPDATE salvacut_state SET data=$2::jsonb,revision=revision+1,updated_at=now() WHERE name=$1',[name,JSON.stringify(serialize(store))]);
      await client.query('COMMIT'); return result;
    } catch (e) { await client.query('ROLLBACK').catch(()=>{}); throw e; }
    finally { store?.close(); client.release(); }
  }
  async loginAllowed(key) {
    await this.init(); const now=Date.now();
    const result=await this.pool.query(`INSERT INTO salvacut_login_attempts(key,attempts,expires_at) VALUES ($1,1,$2)
      ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN salvacut_login_attempts.expires_at<$3 THEN 1 ELSE salvacut_login_attempts.attempts+1 END,
      expires_at=CASE WHEN salvacut_login_attempts.expires_at<$3 THEN $2 ELSE salvacut_login_attempts.expires_at END RETURNING attempts`,[key,now+900000,now]);
    return result.rows[0].attempts<=10;
  }
}
let repository;
function getRepository() {
  if (!repository) {
    if (!process.env.DATABASE_URL) throw new Error('Database not configured');
    const connection=new URL(process.env.DATABASE_URL);
    connection.searchParams.set('sslmode','verify-full');
    repository=new StateRepository(new Pool({connectionString:connection.toString(),max:3,connectionTimeoutMillis:12000,idleTimeoutMillis:10000}));
  }
  return repository;
}
module.exports={StateRepository,memoryStore,serialize,getRepository,tables};
