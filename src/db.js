'use strict';
/**
 * Database Manager (sql.js - pure JS SQLite, no native compilation needed)
 * Persists DB to disk as a binary file: db/amazon.db
 */

const path = require('path');
const fs   = require('fs');

const DB_PATH = path.join(__dirname, '..', 'db', 'amazon.db');
let SQL = null;
let db  = null;

/** Initialize sql.js and load/create database */
async function getDb() {
  if (db) return db;

  if (!SQL) {
    SQL = await require('sql.js')();
  }

  // Load existing DB file if present
  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buf);
  } else {
    db = new SQL.Database();
    _createSchema();
    _persist();
  }
  return db;
}

/** Persist in-memory DB to disk */
function _persist() {
  if (!db) return;
  const data = db.export();
  const buf  = Buffer.from(data);
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, buf);
}

/** Create all tables */
function _createSchema() {
  db.run(`
    CREATE TABLE IF NOT EXISTS asin_info (
      asin        TEXT PRIMARY KEY,
      title       TEXT,
      image_url   TEXT,
      category    TEXT,
      created_at  TEXT DEFAULT (datetime('now'))
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS sales_volume (
      asin   TEXT NOT NULL,
      month  TEXT NOT NULL,
      volume REAL,
      PRIMARY KEY (asin, month)
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS sales_revenue (
      asin    TEXT NOT NULL,
      month   TEXT NOT NULL,
      revenue REAL,
      PRIMARY KEY (asin, month)
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS price_history (
      asin  TEXT NOT NULL,
      month TEXT NOT NULL,
      price REAL,
      PRIMARY KEY (asin, month)
    );
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS import_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      filename    TEXT,
      status      TEXT,
      products    INTEGER,
      month_range TEXT,
      imported_at TEXT DEFAULT (datetime('now'))
    );
  `);
}

/** Run a query and return all rows as objects */
function query(sql, params = []) {
  if (!db) throw new Error('DB not initialized');
  const stmt    = db.prepare(sql);
  const results = [];
  stmt.bind(params);
  while (stmt.step()) {
    results.push(stmt.getAsObject());
  }
  stmt.free();
  return results;
}

/** Run a write statement */
function run(sql, params = []) {
  if (!db) throw new Error('DB not initialized');
  db.run(sql, params);
}

/** Run multiple write statements in a transaction */
function transaction(fn) {
  if (!db) throw new Error('DB not initialized');
  db.run('BEGIN TRANSACTION');
  try {
    fn();
    db.run('COMMIT');
    _persist();
  } catch (e) {
    db.run('ROLLBACK');
    throw e;
  }
}

/** Persist after bulk writes */
function persist() {
  _persist();
}

/** Ensure schema exists (called after getDb) */
function ensureSchema() {
  _createSchema();
}

module.exports = { getDb, query, run, transaction, persist, ensureSchema };
