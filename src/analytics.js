'use strict';
/**
 * Analytics Engine
 * - Computes per-ASIN avg revenue/volume/price for a date range
 * - Calculates statistics: mean, median, Q1, Q3, Q90, std
 * - Grades products: blockbuster / top / normal / slow
 * - Computes growth trend via linear regression slope
 */

const dbModule = require('./db');

// ── Threshold Presets ────────────────────────────────────────────────────────
const PRESETS = {
  conservative: {
    label: '保守模式',
    desc:  '门槛更高，爆款/头部更少，适合竞争激烈品类',
    blockbuster_rev_mult: 3.0,
    top_rev_mult:         1.5,
    normal_rev_mult:      0.5,
    fast_growth_pct:      8.0,
    growth_pct:           2.0,
    decline_pct:          -5.0,
    min_trend_months:     3,
  },
  standard: {
    label: '标准模式',
    desc:  '平衡的分级标准，适合大多数品类',
    blockbuster_rev_mult: 2.0,
    top_rev_mult:         1.0,
    normal_rev_mult:      0.25,
    fast_growth_pct:      5.0,
    growth_pct:           1.0,
    decline_pct:          -3.0,
    min_trend_months:     3,
  },
  aggressive: {
    label: '激进模式',
    desc:  '门槛更低，爆款/头部更多，适合新兴品类',
    blockbuster_rev_mult: 1.5,
    top_rev_mult:         0.75,
    normal_rev_mult:      0.1,
    fast_growth_pct:      3.0,
    growth_pct:           0.5,
    decline_pct:          -2.0,
    min_trend_months:     2,
  },
};

/** Get all preset definitions */
function getPresets() {
  return PRESETS;
}

/**
 * Main stats computation
 * @param {string} start - 'YYYY-MM'
 * @param {string} end   - 'YYYY-MM'
 * @param {object} thresholds - custom thresholds (or null to use preset)
 * @param {string} preset - preset name
 */
async function computeStats(start, end, thresholds, preset = 'standard') {
  await dbModule.getDb();

  const th = thresholds || PRESETS[preset] || PRESETS.standard;

  // ── 1. Fetch per-ASIN monthly data ────────────────────────────────────────
  const volRows = dbModule.query(
    `SELECT asin, month, volume FROM sales_volume WHERE month >= ? AND month <= ? ORDER BY asin, month`,
    [start, end]
  );
  const revRows = dbModule.query(
    `SELECT asin, month, revenue FROM sales_revenue WHERE month >= ? AND month <= ? ORDER BY asin, month`,
    [start, end]
  );
  const priceRows = dbModule.query(
    `SELECT asin, month, price FROM price_history WHERE month >= ? AND month <= ? ORDER BY asin, month`,
    [start, end]
  );
  const asinInfoRows = dbModule.query('SELECT asin, title, image_url FROM asin_info');

  // ── 2. Build per-ASIN maps ────────────────────────────────────────────────
  const infoMap = {};
  for (const r of asinInfoRows) infoMap[r.asin] = r;

  const volMap   = groupByAsin(volRows,   'volume');
  const revMap   = groupByAsin(revRows,   'revenue');
  const priceMap = groupByAsin(priceRows, 'price');

  const allAsins = new Set([
    ...Object.keys(volMap),
    ...Object.keys(revMap),
    ...Object.keys(priceMap),
  ]);

  // ── 3. Compute per-ASIN averages ──────────────────────────────────────────
  const asinData = [];
  for (const asin of allAsins) {
    const vSeries = volMap[asin]   || {};
    const rSeries = revMap[asin]   || {};
    const pSeries = priceMap[asin] || {};

    const avgVol  = avg(Object.values(vSeries));
    const avgRev  = avg(Object.values(rSeries));
    const avgPrice = avg(Object.values(pSeries));

    // Include if has any data at all
    if (avgRev === null && avgVol === null && avgPrice === null) continue;

    // Monthly revenue series for trend
    const months = Array.from(
      new Set([...Object.keys(rSeries), ...Object.keys(vSeries)])
    ).sort();

    const revSeries = months.map(m => rSeries[m] ?? null);
    const volSeries = months.map(m => vSeries[m] ?? null);

    const trend = computeTrend(revSeries, th);
    const recentMoM = computeRecentMoM(revSeries, 3);

    asinData.push({
      asin,
      title:      infoMap[asin]?.title     || '',
      image_url:  infoMap[asin]?.image_url || '',
      avg_revenue: avgRev   ?? 0,
      avg_volume:  avgVol   ?? 0,
      avg_price:   avgPrice ?? 0,
      months,
      rev_series:  revSeries,
      vol_series:  volSeries,
      slope_pct:   trend.slope_pct,
      trend_label: trend.label,
      trend_color: trend.color,
      recent_mom:  recentMoM,
    });
  }

  // ── 4. Statistics ─────────────────────────────────────────────────────────
  const revenues = asinData.map(d => d.avg_revenue).filter(v => v > 0).sort((a,b)=>a-b);
  const stats = computeStatistics(revenues);

  // ── 5. Grade each ASIN ───────────────────────────────────────────────────
  const blockbusterThreshold = stats.q3 * th.blockbuster_rev_mult;
  const topThreshold         = stats.q3 * th.top_rev_mult;
  const normalThreshold      = stats.q1 * th.normal_rev_mult;

  const gradeCounts = { blockbuster: 0, top: 0, normal: 0, slow: 0 };
  const trendCounts = { rocket: 0, growth: 0, stable: 0, decline: 0, crash: 0 };

  for (const d of asinData) {
    const r = d.avg_revenue;
    let grade, gradeLabel, gradeColor, gradeOrder;

    if (r >= blockbusterThreshold) {
      grade = 'blockbuster'; gradeLabel = '🏆 爆款'; gradeColor = '#f59e0b'; gradeOrder = 4;
    } else if (r >= topThreshold) {
      grade = 'top';         gradeLabel = '⭐ 头部'; gradeColor = '#3b82f6'; gradeOrder = 3;
    } else if (r >= normalThreshold) {
      grade = 'normal';      gradeLabel = '📦 普通'; gradeColor = '#64748b'; gradeOrder = 2;
    } else {
      grade = 'slow';        gradeLabel = '🔴 滞销'; gradeColor = '#ef4444'; gradeOrder = 1;
    }

    d.grade       = grade;
    d.grade_label = gradeLabel;
    d.grade_color = gradeColor;
    d.grade_order = gradeOrder;

    // Percentile rank
    const rank = revenues.filter(v => v <= r).length;
    d.percentile_rank = revenues.length > 0
      ? Math.round((rank / revenues.length) * 1000) / 10
      : 0;

    gradeCounts[grade]++;
    trendCounts[d.trend_label.includes('急速增长') ? 'rocket'
      : d.trend_label.includes('稳定增长') ? 'growth'
      : d.trend_label.includes('平稳')     ? 'stable'
      : d.trend_label.includes('急速下滑') ? 'crash'
      : 'decline']++;
  }

  // ── 6. KPI totals ─────────────────────────────────────────────────────────
  const totalRevenue = asinData.reduce((s, d) => s + d.avg_revenue, 0);
  const totalVolume  = asinData.reduce((s, d) => s + d.avg_volume,  0);
  const weightedPrice = totalRevenue > 0
    ? asinData.reduce((s, d) => s + d.avg_price * d.avg_revenue, 0) / totalRevenue
    : 0;

  const sorted = [...asinData].sort((a,b) => b.avg_revenue - a.avg_revenue);
  const top3Rev = sorted.slice(0, 3).reduce((s, d) => s + d.avg_revenue, 0);
  const concentration = totalRevenue > 0 ? (top3Rev / totalRevenue) * 100 : 0;

  // ── 7. Monthly trend (aggregate) ─────────────────────────────────────────
  const allMonths = Array.from(
    new Set(asinData.flatMap(d => d.months))
  ).sort();

  const monthlyTotals = allMonths.map(m => {
    const rev = asinData.reduce((s, d) => {
      const idx = d.months.indexOf(m);
      return s + (idx >= 0 && d.rev_series[idx] != null ? d.rev_series[idx] : 0);
    }, 0);
    const vol = asinData.reduce((s, d) => {
      const idx = d.months.indexOf(m);
      return s + (idx >= 0 && d.vol_series[idx] != null ? d.vol_series[idx] : 0);
    }, 0);
    const prices = asinData
      .map(d => {
        const idx = d.months.indexOf(m);
        return idx >= 0 ? d.avg_price : null;
      })
      .filter(v => v != null);
    return {
      month: m,
      revenue: rev,
      volume:  vol,
      price:   prices.length > 0 ? prices.reduce((a,b)=>a+b,0)/prices.length : 0,
    };
  });

  return {
    kpi: {
      total_revenue:  totalRevenue,
      total_volume:   totalVolume,
      avg_price:      weightedPrice,
      active_products: asinData.filter(d => d.avg_revenue > 0).length,
      concentration,
      grade_counts:   gradeCounts,
      trend_counts:   trendCounts,
    },
    statistics: {
      mean:   stats.mean,
      median: stats.median,
      q1:     stats.q1,
      q3:     stats.q3,
      q90:    stats.q90,
      std:    stats.std,
      max:    stats.max,
      min:    stats.min,
    },
    thresholds: {
      blockbuster_rev_mult: th.blockbuster_rev_mult,
      top_rev_mult:         th.top_rev_mult,
      normal_rev_mult:      th.normal_rev_mult,
      fast_growth_pct:      th.fast_growth_pct,
      growth_pct:           th.growth_pct,
      decline_pct:          th.decline_pct,
      min_trend_months:     th.min_trend_months,
      // Computed absolute thresholds
      blockbuster_abs: blockbusterThreshold,
      top_abs:         topThreshold,
      normal_abs:      normalThreshold,
    },
    asin_data:      asinData,
    monthly_totals: monthlyTotals,
  };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function groupByAsin(rows, valueKey) {
  const map = {};
  for (const r of rows) {
    if (!map[r.asin]) map[r.asin] = {};
    if (r[valueKey] != null && !isNaN(r[valueKey])) {
      map[r.asin][r.month] = parseFloat(r[valueKey]);
    }
  }
  return map;
}

function avg(values) {
  const valid = values.filter(v => v != null && !isNaN(v) && v > 0);
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function computeStatistics(sortedValues) {
  if (sortedValues.length === 0) {
    return { mean: 0, median: 0, q1: 0, q3: 0, q90: 0, std: 0, max: 0, min: 0 };
  }
  const n    = sortedValues.length;
  const mean = sortedValues.reduce((a,b)=>a+b,0) / n;
  const variance = sortedValues.reduce((s,v)=>s+(v-mean)**2,0) / n;
  return {
    mean:   round2(mean),
    median: round2(percentile(sortedValues, 50)),
    q1:     round2(percentile(sortedValues, 25)),
    q3:     round2(percentile(sortedValues, 75)),
    q90:    round2(percentile(sortedValues, 90)),
    std:    round2(Math.sqrt(variance)),
    max:    round2(sortedValues[n-1]),
    min:    round2(sortedValues[0]),
  };
}

function percentile(sorted, p) {
  const idx = (p / 100) * (sorted.length - 1);
  const lo  = Math.floor(idx);
  const hi  = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function computeTrend(series, th) {
  const valid = series.map((v, i) => ({ x: i, y: v })).filter(p => p.y != null && p.y > 0);
  if (valid.length < (th.min_trend_months || 3)) {
    return { slope_pct: 0, label: '➡ 平稳', color: '#94a3b8' };
  }

  // Linear regression
  const n   = valid.length;
  const sx  = valid.reduce((s,p)=>s+p.x, 0);
  const sy  = valid.reduce((s,p)=>s+p.y, 0);
  const sxy = valid.reduce((s,p)=>s+p.x*p.y, 0);
  const sx2 = valid.reduce((s,p)=>s+p.x*p.x, 0);
  const denom = n*sx2 - sx*sx;
  if (denom === 0) return { slope_pct: 0, label: '➡ 平稳', color: '#94a3b8' };

  const slope = (n*sxy - sx*sy) / denom;
  const meanY = sy / n;
  const slopePct = meanY > 0 ? round2((slope / meanY) * 100) : 0;

  let label, color;
  if      (slopePct >= th.fast_growth_pct) { label = '🚀 急速增长'; color = '#10b981'; }
  else if (slopePct >= th.growth_pct)      { label = '📈 稳定增长'; color = '#06b6d4'; }
  else if (slopePct > th.decline_pct)      { label = '➡ 平稳';     color = '#94a3b8'; }
  else if (slopePct > th.decline_pct * 2)  { label = '📉 下滑';    color = '#f59e0b'; }
  else                                     { label = '⚠ 急速下滑'; color = '#ef4444'; }

  return { slope_pct: slopePct, label, color };
}

function computeRecentMoM(series, n = 3) {
  const valid = series.filter(v => v != null && v > 0);
  if (valid.length < 2) return 0;
  const recent = valid.slice(-n);
  if (recent.length < 2) return 0;
  const first = recent[0], last = recent[recent.length - 1];
  return first > 0 ? round2(((last - first) / first) * 100) : 0;
}

function round2(v) {
  return Math.round(v * 100) / 100;
}

module.exports = { computeStats, getPresets };
