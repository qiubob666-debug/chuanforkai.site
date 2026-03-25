'use strict';
/**
 * Excel Importer
 * Reads Amazon sales Excel file and imports into SQLite
 * Handles column names like '2024-03($)', '2024-03' etc.
 */

const XLSX = require('xlsx');
const path = require('path');
const dbModule = require('./db');

// Month regex: YYYY-MM (with optional suffix like ($), (件) etc.)
const MONTH_KEY_RE = /^(\d{4}-\d{2})/;

/**
 * Import Excel file into database
 */
async function importExcel(filePath) {
  await dbModule.getDb();
  dbModule.ensureSchema();

  const wb = XLSX.readFile(filePath, { cellDates: false });
  const sheetNames = wb.SheetNames;

  // ── Identify sheets ──────────────────────────────────────────────────────
  // Priority: 子体 (child) > 产品 (parent)
  const VOLUME_NAMES  = ['子体历史月销量',  '产品历史月销量'];
  const REVENUE_NAMES = ['子体历史月销售额','历史月销售额'];
  const PRICE_NAMES   = ['历史月价格'];

  const findSheet = (candidates) =>
    candidates.find(n => sheetNames.includes(n)) || null;

  const volSheet   = findSheet(VOLUME_NAMES);
  const revSheet   = findSheet(REVENUE_NAMES);
  const priceSheet = findSheet(PRICE_NAMES);

  if (!volSheet && !revSheet) {
    throw new Error(`未找到销量或销售额工作表。文件包含: ${sheetNames.join(', ')}`);
  }

  const sheetsUsed = {};
  if (volSheet)   sheetsUsed.volume  = volSheet;
  if (revSheet)   sheetsUsed.revenue = revSheet;
  if (priceSheet) sheetsUsed.price   = priceSheet;

  // ── Parse each sheet ─────────────────────────────────────────────────────
  const volumeData  = volSheet   ? parseSheet(wb.Sheets[volSheet])   : { data: {}, meta: {} };
  const revenueData = revSheet   ? parseSheet(wb.Sheets[revSheet])   : { data: {}, meta: {} };
  const priceData   = priceSheet ? parseSheet(wb.Sheets[priceSheet]) : { data: {}, meta: {} };

  // ── Collect all ASINs and months ─────────────────────────────────────────
  const allAsins = new Set([
    ...Object.keys(volumeData.data),
    ...Object.keys(revenueData.data),
    ...Object.keys(priceData.data),
  ]);

  const allMonths = new Set();
  for (const d of [volumeData.data, revenueData.data, priceData.data]) {
    for (const rows of Object.values(d)) {
      for (const m of Object.keys(rows)) allMonths.add(m);
    }
  }

  const months = Array.from(allMonths).sort();
  const monthRange = months.length > 0
    ? `${months[0]} ~ ${months[months.length - 1]}`
    : 'N/A';

  // Merge meta (title, url, image) from all sheets
  const metaMap = {};
  for (const d of [volumeData.meta, revenueData.meta, priceData.meta]) {
    for (const [asin, m] of Object.entries(d)) {
      if (!metaMap[asin]) metaMap[asin] = {};
      if (m.title && !metaMap[asin].title) metaMap[asin].title = m.title;
      if (m.url   && !metaMap[asin].url)   metaMap[asin].url   = m.url;
      if (m.image && !metaMap[asin].image) metaMap[asin].image = m.image;
      if (m.category && !metaMap[asin].category) metaMap[asin].category = m.category;
    }
  }

  // ── Write to DB in transaction ────────────────────────────────────────────
  dbModule.transaction(() => {
    dbModule.run('DELETE FROM asin_info');
    dbModule.run('DELETE FROM sales_volume');
    dbModule.run('DELETE FROM sales_revenue');
    dbModule.run('DELETE FROM price_history');

    for (const asin of allAsins) {
      if (!asin || asin.length < 5) continue;

      const meta = metaMap[asin] || {};
      const imageUrl = meta.image ||
        `https://images-na.ssl-images-amazon.com/images/P/${asin}.jpg`;
      const url = meta.url ||
        `https://www.amazon.com/dp/${asin}`;

      dbModule.run(
        'INSERT OR REPLACE INTO asin_info (asin, title, image_url, category) VALUES (?,?,?,?)',
        [asin, meta.title || '', imageUrl, meta.category || '']
      );

      // sales_volume
      const vRows = volumeData.data[asin] || {};
      for (const [month, val] of Object.entries(vRows)) {
        dbModule.run(
          'INSERT OR REPLACE INTO sales_volume (asin, month, volume) VALUES (?,?,?)',
          [asin, month, val]
        );
      }

      // sales_revenue
      const rRows = revenueData.data[asin] || {};
      for (const [month, val] of Object.entries(rRows)) {
        dbModule.run(
          'INSERT OR REPLACE INTO sales_revenue (asin, month, revenue) VALUES (?,?,?)',
          [asin, month, val]
        );
      }

      // price_history
      const pRows = priceData.data[asin] || {};
      for (const [month, val] of Object.entries(pRows)) {
        dbModule.run(
          'INSERT OR REPLACE INTO price_history (asin, month, price) VALUES (?,?,?)',
          [asin, month, val]
        );
      }
    }

    dbModule.run(
      'INSERT INTO import_log (filename, status, products, month_range) VALUES (?,?,?,?)',
      [path.basename(filePath), 'success', allAsins.size, monthRange]
    );
  });

  return {
    products:     allAsins.size,
    month_range:  monthRange,
    months_count: months.length,
    sheets_used:  sheetsUsed,
  };
}

/**
 * Parse a worksheet into:
 *   { data: { asin: { 'YYYY-MM': value } }, meta: { asin: { title, url, image, category } } }
 */
function parseSheet(ws) {
  const rows   = XLSX.utils.sheet_to_json(ws, { defval: null, raw: true });
  const data   = {};
  const meta   = {};

  for (const row of rows) {
    const keys = Object.keys(row);

    // ── Find ASIN ──────────────────────────────────────────────────────────
    let asin = null;

    // 1. Explicit 'ASIN' column
    for (const k of keys) {
      if (k.toUpperCase() === 'ASIN') {
        const v = String(row[k] || '').trim().toUpperCase();
        if (/^B0[A-Z0-9]{8}$/.test(v)) { asin = v; break; }
      }
    }
    // 2. Any column value matching ASIN pattern
    if (!asin) {
      for (const k of keys) {
        const v = String(row[k] || '').trim().toUpperCase();
        if (/^B0[A-Z0-9]{8}$/.test(v)) { asin = v; break; }
      }
    }

    if (!asin || asin.length < 5) continue;
    if (!data[asin]) data[asin] = {};
    if (!meta[asin]) meta[asin] = {};

    // ── Extract meta fields ────────────────────────────────────────────────
    for (const k of keys) {
      const kl = k.toLowerCase();
      if (kl === '商品标题' || kl === 'title') {
        meta[asin].title = String(row[k] || '').trim();
      }
      if (kl === 'url') {
        meta[asin].url = String(row[k] || '').trim();
      }
      if (kl === '图片' || kl === 'image' || kl === 'image_url') {
        const v = String(row[k] || '').trim();
        if (v.startsWith('http')) meta[asin].image = v;
      }
      if (kl === '所属类目' || kl === 'category') {
        meta[asin].category = String(row[k] || '').trim();
      }
    }

    // ── Extract month columns ──────────────────────────────────────────────
    // Column names can be: '2024-03', '2024-03($)', '2024-03(件)', etc.
    for (const k of keys) {
      const match = k.match(MONTH_KEY_RE);
      if (match) {
        const month = match[1]; // normalized YYYY-MM
        const val   = parseFloat(row[k]);
        if (!isNaN(val) && val > 0) {
          // If multiple columns map to same month, sum them (shouldn't happen)
          data[asin][month] = (data[asin][month] || 0) + val;
        }
      }
    }
  }

  return { data, meta };
}

/**
 * Get import status
 */
async function getStatus() {
  await dbModule.getDb();
  const products = dbModule.query('SELECT COUNT(DISTINCT asin) as cnt FROM asin_info');
  const months   = dbModule.query('SELECT MIN(month) as mn, MAX(month) as mx FROM sales_volume');
  const logs     = dbModule.query('SELECT * FROM import_log ORDER BY id DESC LIMIT 5');
  return {
    current: {
      products:    products[0]?.cnt || 0,
      month_range: months[0]?.mn ? `${months[0].mn} ~ ${months[0].mx}` : 'N/A',
    },
    logs,
  };
}

module.exports = { importExcel, getStatus };
