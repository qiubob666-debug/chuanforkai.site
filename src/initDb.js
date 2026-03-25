'use strict';
/**
 * Database initialization script
 * Run: node src/initDb.js
 * Called automatically on first server start if DB is empty
 */

const path = require('path');
const fs   = require('fs');
const { getDb, ensureSchema } = require('./db');
const { importExcel } = require('./importer');

const DATA_FILE = path.join(__dirname, '..', 'data', 'products.xlsx');

async function main() {
  console.log('[initDb] Initializing database...');
  await getDb();
  ensureSchema();
  console.log('[initDb] Schema created.');

  if (fs.existsSync(DATA_FILE)) {
    console.log(`[initDb] Importing ${DATA_FILE}...`);
    try {
      const result = await importExcel(DATA_FILE);
      console.log(`[initDb] Import complete: ${result.products} products, ${result.month_range}`);
    } catch (e) {
      console.error('[initDb] Import error:', e.message);
    }
  } else {
    console.log('[initDb] No data file found. DB initialized empty.');
  }
}

main().catch(console.error);
