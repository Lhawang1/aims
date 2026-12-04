'use strict';
/**
 * AIMS data store: JSON files or MySQL, chosen by DB_CLIENT in .env.
 *
 *   DB_CLIENT=json  (default)  every collection is data/store/<collection>.json
 *   DB_CLIENT=mysql            every collection is a MySQL table of the same name
 *
 * ALL data access in the app goes through this module's interface:
 *     db.<collection>.all() / find(pred) / findOne(pred) / get(id) / count(pred)
 *     db.<collection>.insert(row) / update(id, patch) / remove(id)
 *
 * The rows are kept in memory, so reads stay synchronous and the rest of the app
 * does not change. Every insert/update/remove is written straight through to the
 * store; with MySQL the writes go out in order on one queue.
 *
 * With MySQL, call `await ready()` once at start-up before using `db`. The first
 * time a table is empty, it is filled from data/store/<collection>.json if that
 * file exists, so existing data is carried over. The JSON files are left as they are.
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');

const COLLECTIONS = [
  'users', 'org_units', 'processes', 'audit_plans', 'notifications', 'email_log',
  'pacs', 'pac_analysis', 'observations', 'responses', 'reports', 'external_audits',
  'attachments', 'clearances', 'audit_trail', 'response_history', 'plan_documents', 'lookups',
];

const CLIENT = String(process.env.DB_CLIENT || 'json').trim().toLowerCase();
if (!['json', 'mysql'].includes(CLIENT)) throw new Error(`DB_CLIENT must be "json" or "mysql", not "${CLIENT}".`);

const storeDir = config.storeDir;
fs.mkdirSync(storeDir, { recursive: true });

const copy = (r) => (r ? { ...r } : r);
const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);

// ---------- MySQL connection and ordered write queue ----------
let pool = null;
let queue = Promise.resolve();
let failedWrites = 0;

function write(sql, params) {
  if (!pool) throw new Error('MySQL is not connected: call `await ready()` from src/db.js before using the database.');
  queue = queue
    .then(() => pool.execute(sql, params))
    .catch((err) => {
      failedWrites++;
      console.error(`[db] MySQL write failed (${failedWrites} so far): ${err.message}\n     ${sql}`);
    });
  return queue;
}

class Collection {
  constructor(name) {
    this.name = name;
    this.file = path.join(storeDir, `${name}.json`);
    this.table = `\`${name}\``;
    this.rows = [];
    this.nextId = 1;
    if (CLIENT === 'json') {
      const data = readJson(this.file);
      if (data) {
        this.rows = data.rows || [];
        this.nextId = data.nextId || this.rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
      }
    }
  }

  // ----- persistence -----
  saveJson() {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ nextId: this.nextId, rows: this.rows }, null, 1));
    fs.renameSync(tmp, this.file);
  }
  saveNextId() {
    write('INSERT INTO aims_meta (collection, next_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE next_id = VALUES(next_id)', [this.name, this.nextId]);
  }

  // ----- reads -----
  all() { return this.rows.map(copy); }
  find(pred) { return this.rows.filter(pred).map(copy); }
  findOne(pred) { return copy(this.rows.find(pred)); }
  get(id) {
    const n = Number(id);
    return copy(this.rows.find((r) => r.id === n));
  }
  count(pred) { return pred ? this.rows.filter(pred).length : this.rows.length; }

  // ----- writes -----
  insert(row) {
    const rec = { id: this.nextId++, ...row };
    for (const k of Object.keys(rec)) if (rec[k] === undefined) rec[k] = null;
    this.rows.push(rec);
    if (CLIENT === 'json') this.saveJson();
    else {
      write(`INSERT INTO ${this.table} (id, data) VALUES (?, ?)`, [rec.id, JSON.stringify(rec)]);
      this.saveNextId();
    }
    return copy(rec);
  }

  update(id, patch) {
    const rec = this.rows.find((r) => r.id === Number(id));
    if (!rec) return null;
    for (const [k, v] of Object.entries(patch)) if (k !== 'id') rec[k] = v === undefined ? null : v;
    if (CLIENT === 'json') this.saveJson();
    else write(`UPDATE ${this.table} SET data = ? WHERE id = ?`, [JSON.stringify(rec), rec.id]);
    return copy(rec);
  }

  remove(id) {
    const i = this.rows.findIndex((r) => r.id === Number(id));
    if (i < 0) return;
    const [rec] = this.rows.splice(i, 1);
    if (CLIENT === 'json') this.saveJson();
    else write(`DELETE FROM ${this.table} WHERE id = ?`, [rec.id]);
  }

  clear() {
    this.rows = [];
    this.nextId = 1;
    if (CLIENT === 'json') this.saveJson();
    else { write(`DELETE FROM ${this.table}`, []); this.saveNextId(); }
  }
}

const db = {};
for (const name of COLLECTIONS) db[name] = new Collection(name);

/** Connect to MySQL, create missing tables, carry over JSON data, and load every table into memory. */
async function ready() {
  if (CLIENT === 'json' || pool) return;
  let mysql;
  try { mysql = require('mysql2/promise'); } catch {
    throw new Error('DB_CLIENT=mysql needs the MySQL driver. Run: npm install mysql2');
  }
  const env = process.env;
  for (const k of ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) if (!env[k]) throw new Error(`DB_CLIENT=mysql but ${k} is not set in .env.`);
  pool = mysql.createPool({
    host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME,
    charset: 'utf8mb4', connectionLimit: 5, waitForConnections: true,
    allowPublicKeyRetrieval: ['127.0.0.1', 'localhost', '::1'].includes(env.DB_HOST),
  });

  await pool.query(`CREATE TABLE IF NOT EXISTS aims_meta (
    collection VARCHAR(64) NOT NULL PRIMARY KEY,
    next_id INT UNSIGNED NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  const [metaRows] = await pool.query('SELECT collection, next_id FROM aims_meta');
  const meta = Object.fromEntries(metaRows.map((m) => [m.collection, m.next_id]));

  for (const c of Object.values(db)) {
    await pool.query(`CREATE TABLE IF NOT EXISTS ${c.table} (
      id INT UNSIGNED NOT NULL PRIMARY KEY,
      data JSON NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    let [rows] = await pool.query(`SELECT id, data FROM ${c.table} ORDER BY id`);
    let nextId = meta[c.name] || 0;

    // First run: the table is empty, so carry over the JSON file in one transaction.
    const json = rows.length === 0 && !meta[c.name] ? readJson(c.file) : null;
    if (json && json.rows && json.rows.length) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        for (const r of json.rows) await conn.execute(`INSERT INTO ${c.table} (id, data) VALUES (?, ?)`, [r.id, JSON.stringify(r)]);
        await conn.execute('INSERT INTO aims_meta (collection, next_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE next_id = VALUES(next_id)', [c.name, json.nextId || 1]);
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw new Error(`Copying ${c.name}.json into MySQL failed, nothing was copied for it: ${err.message}`);
      } finally { conn.release(); }
      console.log(`[db] Copied ${json.rows.length} row(s) from ${c.name}.json into MySQL.`);
      [rows] = await pool.query(`SELECT id, data FROM ${c.table} ORDER BY id`);
      nextId = json.nextId || 1;
    }

    // mysql2 returns JSON columns already parsed; keep the id column authoritative.
    c.rows = rows.map((r) => ({ ...(typeof r.data === 'string' ? JSON.parse(r.data) : r.data), id: r.id }));
    c.nextId = Math.max(nextId, c.rows.reduce((m, r) => Math.max(m, r.id), 0) + 1, 1);
  }
}

/** Wait until every queued MySQL write has finished (call before exiting a script). */
async function flush() {
  if (CLIENT === 'json') return;
  await queue;
}

/** Finish pending writes and close the MySQL connection. */
async function close() {
  if (!pool) return;
  await flush();
  await pool.end();
  pool = null;
}

const now = () => new Date().toISOString();
const describe = () => (CLIENT === 'mysql'
  ? `MySQL ${process.env.DB_USER}@${process.env.DB_HOST}:${process.env.DB_PORT || 3306}/${process.env.DB_NAME}`
  : `JSON files in ${storeDir}`);

module.exports = { db, now, COLLECTIONS, ready, flush, close, describe, CLIENT };
