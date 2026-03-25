'use strict';
/**
 * Amazon BI Dashboard - Express Server
 * Entry point for Hostinger deployment
 *
 * Build config:
 *   Framework: Express
 *   Entry file: server.js
 *   Node: 22.x
 *   PORT: process.env.PORT || 3000
 */

const express  = require('express');
const path     = require('path');
const fs       = require('fs');
const multer   = require('multer');

const { getDb, query, ensureSchema } = require('./src/db');
const { importExcel, getStatus }     = require('./src/importer');
const { computeStats, getPresets }   = require('./src/analytics');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// File upload (memory storage for Hostinger compatibility)
const upload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter: (req, file, cb) => {
    if (file.originalname.match(/\.(xlsx|xls)$/i)) cb(null, true);
    else cb(new Error('只支持 .xlsx 或 .xls 文件'));
  },
});

// ── Logging ───────────────────────────────────────────────────────────────────
const LOG_DIR  = path.join(__dirname, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'app.log');
fs.mkdirSync(LOG_DIR, { recursive: true });

function log(level, msg) {
  const line = `${new Date().toISOString()} [${level}] ${msg}\n`;
  process.stdout.write(line);
  fs.appendFile(LOG_FILE, line, () => {});
}

app.use((req, res, next) => {
  log('INFO', `${req.method} ${req.path}`);
  next();
});

// ── Health ────────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', version: '3.0.0', node: process.version });
});

// ── API: Stats ────────────────────────────────────────────────────────────────
app.get('/api/stats', async (req, res) => {
  try {
    const start  = req.query.start  || '2024-03';
    const end    = req.query.end    || '2026-03';
    const preset = req.query.preset || 'standard';

    // Parse custom thresholds if provided
    let thresholds = null;
    if (req.query.blockbuster_rev_mult) {
      thresholds = {
        blockbuster_rev_mult: parseFloat(req.query.blockbuster_rev_mult),
        top_rev_mult:         parseFloat(req.query.top_rev_mult         || 1),
        normal_rev_mult:      parseFloat(req.query.normal_rev_mult      || 0.25),
        fast_growth_pct:      parseFloat(req.query.fast_growth_pct      || 5),
        growth_pct:           parseFloat(req.query.growth_pct           || 1),
        decline_pct:          parseFloat(req.query.decline_pct          || -3),
        min_trend_months:     parseInt(  req.query.min_trend_months     || 3),
      };
    }

    const data = await computeStats(start, end, thresholds, preset);
    res.json(data);
  } catch (e) {
    log('ERROR', `stats: ${e.message}`);
    res.status(500).json({ error: e.message });
  }
});

// ── API: Products list ────────────────────────────────────────────────────────
app.get('/api/products', async (req, res) => {
  try {
    const start  = req.query.start  || '2024-03';
    const end    = req.query.end    || '2026-03';
    const page   = parseInt(req.query.page  || 1);
    const limit  = parseInt(req.query.limit || 15);
    const search = req.query.search || '';
    const sortBy = req.query.sort   || 'avg_revenue';
    const preset = req.query.preset || 'standard';

    const statsData = await computeStats(start, end, null, preset);
    let items = statsData.asin_data;

    // Apply search filter
    if (search) {
      const q = search.toLowerCase();
      items = items.filter(d =>
        d.asin.toLowerCase().includes(q) ||
        (d.title || '').toLowerCase().includes(q)
      );
    }

    // Sort
    const sortMap = {
      avg_revenue: (a,b) => b.avg_revenue - a.avg_revenue,
      avg_volume:  (a,b) => b.avg_volume  - a.avg_volume,
      avg_price:   (a,b) => b.avg_price   - a.avg_price,
      asin:        (a,b) => a.asin.localeCompare(b.asin),
    };
    items.sort(sortMap[sortBy] || sortMap.avg_revenue);

    const total = items.length;
    const offset = (page - 1) * limit;
    const paged  = items.slice(offset, offset + limit);

    res.json({
      total,
      page,
      limit,
      items: paged.map(d => ({
        asin:        d.asin,
        title:       d.title,
        image_url:   d.image_url,
        avg_revenue: round2(d.avg_revenue),
        avg_volume:  round2(d.avg_volume),
        avg_price:   round2(d.avg_price),
        grade:       d.grade,
        grade_label: d.grade_label,
        grade_color: d.grade_color,
        trend_label: d.trend_label,
        trend_color: d.trend_color,
        slope_pct:   d.slope_pct,
        recent_mom:  d.recent_mom,
        rev_series:  d.rev_series,
        vol_series:  d.vol_series,
        months:      d.months,
      })),
    });
  } catch (e) {
    log('ERROR', `products: ${e.message}`);
    res.status(500).json({ error: e.message });
  }
});

// ── API: Thresholds presets ───────────────────────────────────────────────────
app.get('/api/thresholds/presets', (req, res) => {
  res.json(getPresets());
});

// ── API: Import status ────────────────────────────────────────────────────────
app.get('/api/import/status', async (req, res) => {
  try {
    const status = await getStatus();
    res.json(status);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── API: Import Excel ─────────────────────────────────────────────────────────
app.post('/api/import', upload.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ status: 'error', detail: '未收到文件' });
  }

  // Write buffer to temp file (sql.js needs file path for xlsx)
  const tmpPath = path.join(__dirname, 'logs', `upload_${Date.now()}.xlsx`);
  try {
    fs.writeFileSync(tmpPath, req.file.buffer);
    const result = await importExcel(tmpPath);
    res.json({ status: 'success', detail: result });
  } catch (e) {
    log('ERROR', `import: ${e.message}`);
    res.status(500).json({ status: 'error', detail: e.message });
  } finally {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  }
});

// ── API: Export CSV ───────────────────────────────────────────────────────────
app.get('/api/export/csv', async (req, res) => {
  try {
    const start  = req.query.start  || '2024-03';
    const end    = req.query.end    || '2026-03';
    const preset = req.query.preset || 'standard';

    const statsData = await computeStats(start, end, null, preset);
    const items = statsData.asin_data.sort((a,b) => b.avg_revenue - a.avg_revenue);

    const BOM = '\uFEFF';
    const header = 'ASIN,商品标题,月均销售额($),月均销量,月均价格($),产品等级,增长趋势,增长斜率(%/月),近3月环比(%),百分位排名\n';
    const rows = items.map(d =>
      [
        d.asin,
        `"${(d.title || '').replace(/"/g, '""')}"`,
        round2(d.avg_revenue),
        round2(d.avg_volume),
        round2(d.avg_price),
        d.grade_label.replace(/[🏆⭐📦🔴]/g, '').trim(),
        d.trend_label.replace(/[🚀📈➡📉⚠]/g, '').trim(),
        d.slope_pct,
        d.recent_mom,
        d.percentile_rank,
      ].join(',')
    ).join('\n');

    const filename = `amazon_sales_${start}_${end}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(BOM + header + rows);
  } catch (e) {
    log('ERROR', `export csv: ${e.message}`);
    res.status(500).json({ error: e.message });
  }
});

// ── API: Export HTML Report ───────────────────────────────────────────────────
app.get('/api/export/report', async (req, res) => {
  try {
    const start  = req.query.start  || '2024-03';
    const end    = req.query.end    || '2026-03';
    const preset = req.query.preset || 'standard';

    const data = await computeStats(start, end, null, preset);
    const html = generateReport(data, start, end);

    const filename = `amazon_report_${start}_${end}.html`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(html);
  } catch (e) {
    log('ERROR', `export report: ${e.message}`);
    res.status(500).json({ error: e.message });
  }
});

// ── Serve index.html for all other routes ─────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ── Error handler ─────────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  log('ERROR', err.message);
  res.status(500).json({ error: err.message });
});

// ── Start server ──────────────────────────────────────────────────────────────
async function start() {
  try {
    // Initialize DB
    await getDb();
    ensureSchema();

    // Auto-import default data if DB is empty
    const count = query('SELECT COUNT(*) as cnt FROM asin_info');
    if (count[0]?.cnt === 0) {
      const dataFile = path.join(__dirname, 'data', 'products.xlsx');
      if (fs.existsSync(dataFile)) {
        log('INFO', 'Auto-importing default data...');
        const result = await importExcel(dataFile);
        log('INFO', `Auto-import done: ${result.products} products`);
      }
    }

    app.listen(PORT, '0.0.0.0', () => {
      log('INFO', `Amazon BI Dashboard running on port ${PORT}`);
      log('INFO', `Environment: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (e) {
    log('ERROR', `Startup failed: ${e.message}`);
    process.exit(1);
  }
}

// ── Report Generator ──────────────────────────────────────────────────────────
function generateReport(data, start, end) {
  const kpi   = data.kpi;
  const stats = data.statistics;
  const top10 = data.asin_data
    .sort((a,b) => b.avg_revenue - a.avg_revenue)
    .slice(0, 10);

  const gradeRows = top10.map(d => `
    <tr>
      <td><a href="https://www.amazon.com/dp/${d.asin}" target="_blank">${d.asin}</a></td>
      <td>${(d.title || '').substring(0, 50)}...</td>
      <td>$${round2(d.avg_revenue).toLocaleString()}</td>
      <td>${Math.round(d.avg_volume)}</td>
      <td>$${round2(d.avg_price)}</td>
      <td><span style="color:${d.grade_color}">${d.grade_label}</span></td>
      <td><span style="color:${d.trend_color}">${d.trend_label} ${d.slope_pct > 0 ? '+' : ''}${d.slope_pct}%</span></td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>Amazon US 产品销售分析报告 ${start} ~ ${end}</title>
<style>
  body { font-family: -apple-system, sans-serif; background: #0a0e1a; color: #f1f5f9; margin: 0; padding: 32px; }
  h1 { color: #3b82f6; font-size: 1.6rem; margin-bottom: 4px; }
  .subtitle { color: #64748b; font-size: 0.9rem; margin-bottom: 32px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 16px; margin-bottom: 32px; }
  .kpi-card { background: #111827; border: 1px solid #1e293b; border-radius: 10px; padding: 20px; }
  .kpi-label { font-size: 0.75rem; color: #64748b; margin-bottom: 8px; }
  .kpi-value { font-size: 1.6rem; font-weight: 700; color: #3b82f6; }
  .section { background: #111827; border: 1px solid #1e293b; border-radius: 10px; padding: 24px; margin-bottom: 24px; }
  .section h2 { font-size: 1rem; color: #94a3b8; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th { background: #0f172a; color: #64748b; padding: 10px 12px; text-align: left; }
  td { padding: 10px 12px; border-bottom: 1px solid #1e293b; }
  tr:hover td { background: #0f172a; }
  a { color: #3b82f6; text-decoration: none; }
  .stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
  .stat-item { background: #0f172a; border-radius: 6px; padding: 12px; }
  .stat-key { font-size: 0.72rem; color: #64748b; margin-bottom: 4px; }
  .stat-val { font-size: 1.1rem; font-weight: 700; color: #f1f5f9; }
  .grade-summary { display: flex; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
  .grade-item { background: #0f172a; border-radius: 6px; padding: 10px 16px; }
  .footer { text-align: center; color: #64748b; font-size: 0.78rem; margin-top: 32px; }
</style>
</head>
<body>
<h1>📊 Amazon US 产品销售分析报告</h1>
<div class="subtitle">时间范围：${start} ~ ${end} &nbsp;|&nbsp; 生成时间：${new Date().toLocaleString('zh-CN')}</div>

<div class="kpi-grid">
  <div class="kpi-card"><div class="kpi-label">月均总销售额</div><div class="kpi-value">$${Math.round(kpi.total_revenue).toLocaleString()}</div></div>
  <div class="kpi-card"><div class="kpi-label">月均总销量</div><div class="kpi-value" style="color:#10b981">${Math.round(kpi.total_volume).toLocaleString()}</div></div>
  <div class="kpi-card"><div class="kpi-label">加权平均价格</div><div class="kpi-value" style="color:#f59e0b">$${round2(kpi.avg_price)}</div></div>
  <div class="kpi-card"><div class="kpi-label">活跃产品数</div><div class="kpi-value" style="color:#8b5cf6">${kpi.active_products}</div></div>
  <div class="kpi-card"><div class="kpi-label">TOP3 市场集中度</div><div class="kpi-value" style="color:#06b6d4">${round2(kpi.concentration)}%</div></div>
</div>

<div class="section">
  <h2>📐 数据统计分布</h2>
  <div class="stats-grid">
    <div class="stat-item"><div class="stat-key">均值 (Mean)</div><div class="stat-val">$${stats.mean.toLocaleString()}</div></div>
    <div class="stat-item"><div class="stat-key">中位数 (Median)</div><div class="stat-val">$${stats.median.toLocaleString()}</div></div>
    <div class="stat-item"><div class="stat-key">Q1 (25分位)</div><div class="stat-val">$${stats.q1.toLocaleString()}</div></div>
    <div class="stat-item"><div class="stat-key">Q3 (75分位)</div><div class="stat-val">$${stats.q3.toLocaleString()}</div></div>
    <div class="stat-item"><div class="stat-key">Q90 (90分位)</div><div class="stat-val">$${stats.q90.toLocaleString()}</div></div>
    <div class="stat-item"><div class="stat-key">标准差 (Std)</div><div class="stat-val">$${stats.std.toLocaleString()}</div></div>
    <div class="stat-item"><div class="stat-key">最大值</div><div class="stat-val">$${stats.max.toLocaleString()}</div></div>
    <div class="stat-item"><div class="stat-key">最小值</div><div class="stat-val">$${stats.min.toLocaleString()}</div></div>
  </div>
</div>

<div class="section">
  <h2>🏷 产品分级概览</h2>
  <div class="grade-summary">
    <div class="grade-item"><span style="color:#f59e0b">🏆 爆款</span> &nbsp;<strong>${kpi.grade_counts.blockbuster}</strong> 个</div>
    <div class="grade-item"><span style="color:#3b82f6">⭐ 头部</span> &nbsp;<strong>${kpi.grade_counts.top}</strong> 个</div>
    <div class="grade-item"><span style="color:#64748b">📦 普通</span> &nbsp;<strong>${kpi.grade_counts.normal}</strong> 个</div>
    <div class="grade-item"><span style="color:#ef4444">🔴 滞销</span> &nbsp;<strong>${kpi.grade_counts.slow}</strong> 个</div>
  </div>
  <div class="grade-summary">
    <div class="grade-item"><span style="color:#10b981">🚀 急速增长</span> &nbsp;<strong>${kpi.trend_counts.rocket}</strong> 个</div>
    <div class="grade-item"><span style="color:#06b6d4">📈 稳定增长</span> &nbsp;<strong>${kpi.trend_counts.growth}</strong> 个</div>
    <div class="grade-item"><span style="color:#94a3b8">➡ 平稳</span> &nbsp;<strong>${kpi.trend_counts.stable}</strong> 个</div>
    <div class="grade-item"><span style="color:#f59e0b">📉 下滑</span> &nbsp;<strong>${kpi.trend_counts.decline}</strong> 个</div>
    <div class="grade-item"><span style="color:#ef4444">⚠ 急速下滑</span> &nbsp;<strong>${kpi.trend_counts.crash}</strong> 个</div>
  </div>
</div>

<div class="section">
  <h2>🏆 Top 10 产品详情</h2>
  <table>
    <thead><tr><th>ASIN</th><th>商品标题</th><th>月均销售额</th><th>月均销量</th><th>月均价格</th><th>等级</th><th>趋势</th></tr></thead>
    <tbody>${gradeRows}</tbody>
  </table>
</div>

<div class="footer">
  Amazon US 产品销售 BI 分析平台 v3.0 &nbsp;|&nbsp; 报告生成于 ${new Date().toLocaleString('zh-CN')}
</div>
</body>
</html>`;
}

function round2(v) {
  return Math.round((v || 0) * 100) / 100;
}

start();
