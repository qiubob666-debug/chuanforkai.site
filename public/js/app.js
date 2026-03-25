'use strict';
/* ── Amazon BI Dashboard — Main App ──────────────────────────────────────── */

// ── State ─────────────────────────────────────────────────────────────────
const MONTHS = [
  '2024-03','2024-04','2024-05','2024-06','2024-07','2024-08','2024-09','2024-10',
  '2024-11','2024-12','2025-01','2025-02','2025-03','2025-04','2025-05','2025-06',
  '2025-07','2025-08','2025-09','2025-10','2025-11','2025-12','2026-01','2026-02','2026-03',
];

const state = {
  startIdx:    0,
  endIdx:      24,
  preset:      'standard',
  customTh:    null,
  colorMode:   'grade',   // 'grade' | 'trend'
  activeTab:   'scatter',
  page:        1,
  pageSize:    15,
  sortBy:      'avg_revenue',
  search:      '',
  statsData:   null,
  productsData: null,
};

// ── Chart instances ───────────────────────────────────────────────────────
let scatterChart = null;
let barChart     = null;
let pieChart     = null;
let trendChart   = null;
let sparkChart   = null;

// ── Init ──────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  initSlider();
  initTabs();
  initColorMode();
  initThresholdPanel();
  initTable();
  initImportModal();
  initExportButtons();
  loadData();
});

// ── Slider ────────────────────────────────────────────────────────────────
function initSlider() {
  const sStart = document.getElementById('slider-start');
  const sEnd   = document.getElementById('slider-end');
  const fill   = document.getElementById('slider-fill');

  function updateSlider() {
    const lo = parseInt(sStart.value);
    const hi = parseInt(sEnd.value);
    if (lo > hi) { sStart.value = hi; return; }
    if (hi < lo) { sEnd.value   = lo; return; }
    state.startIdx = lo;
    state.endIdx   = hi;
    document.getElementById('start-label').textContent = MONTHS[lo];
    document.getElementById('end-label').textContent   = MONTHS[hi];
    document.getElementById('month-count').textContent = `共 ${hi - lo + 1} 个月`;
    const pct1 = (lo / 24) * 100;
    const pct2 = (hi / 24) * 100;
    fill.style.left  = pct1 + '%';
    fill.style.width = (pct2 - pct1) + '%';
  }

  sStart.addEventListener('input', () => { updateSlider(); debounceLoad(); });
  sEnd.addEventListener('input',   () => { updateSlider(); debounceLoad(); });
  document.getElementById('reset-range-btn').addEventListener('click', () => {
    sStart.value = 0; sEnd.value = 24; updateSlider(); loadData();
  });
  updateSlider();
}

let loadTimer = null;
function debounceLoad() {
  clearTimeout(loadTimer);
  loadTimer = setTimeout(loadData, 400);
}

// ── Tabs ──────────────────────────────────────────────────────────────────
function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeTab = btn.dataset.tab;
      showChart(state.activeTab);
    });
  });
}

function showChart(tab) {
  ['scatter','bar','pie','trend'].forEach(t => {
    const el = document.getElementById(`chart-${t}`);
    if (el) el.style.display = t === tab ? 'block' : 'none';
  });
  const legend = document.getElementById('scatter-legend');
  const desc   = document.getElementById('chart-desc');
  const modeSwitch = document.getElementById('color-mode-switch');
  if (tab === 'scatter') {
    legend.style.display = 'flex';
    desc.style.display   = 'block';
    modeSwitch.style.display = 'flex';
  } else {
    legend.style.display = 'none';
    desc.style.display   = 'none';
    modeSwitch.style.display = 'none';
  }
  if (state.statsData) renderChart(tab, state.statsData);
}

// ── Color Mode ────────────────────────────────────────────────────────────
function initColorMode() {
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.colorMode = btn.dataset.mode;
      // Toggle legend groups
      document.getElementById('legend-grade').style.display  = state.colorMode === 'grade'  ? 'flex' : 'none';
      document.getElementById('legend-trend').style.display  = state.colorMode === 'trend'  ? 'flex' : 'none';
      if (state.statsData) renderScatter(state.statsData);
    });
  });
}

// ── Threshold Panel ───────────────────────────────────────────────────────
function initThresholdPanel() {
  const toggle = document.getElementById('threshold-toggle');
  const panel  = document.getElementById('threshold-panel');
  const arrow  = document.getElementById('threshold-arrow');

  toggle.addEventListener('click', () => {
    const open = panel.style.display !== 'none';
    panel.style.display = open ? 'none' : 'block';
    arrow.textContent   = open ? '▼' : '▲';
  });

  // Preset buttons
  document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const p = btn.dataset.preset;
      if (p === 'custom') {
        document.getElementById('custom-sliders').style.display = 'grid';
        document.getElementById('preset-desc').textContent = '自定义各项临界值，点击"应用"后生效';
      } else {
        document.getElementById('custom-sliders').style.display = 'none';
        state.preset   = p;
        state.customTh = null;
        fetchPresetDesc(p);
        loadData();
      }
    });
  });

  // Custom sliders
  const sliders = [
    { id: 'th-blockbuster', lbl: 'lbl-blockbuster', fmt: v => `${v}×` },
    { id: 'th-top',         lbl: 'lbl-top',         fmt: v => `${v}×` },
    { id: 'th-normal',      lbl: 'lbl-normal',      fmt: v => `${v}×` },
    { id: 'th-fast-growth', lbl: 'lbl-fast-growth', fmt: v => `${v}%/月` },
    { id: 'th-growth',      lbl: 'lbl-growth',      fmt: v => `${v}%/月` },
    { id: 'th-decline',     lbl: 'lbl-decline',     fmt: v => `${v}%/月` },
  ];
  sliders.forEach(({ id, lbl, fmt }) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
      document.getElementById(lbl).textContent = fmt(el.value);
      updateHints();
    });
  });

  document.getElementById('apply-custom-btn')?.addEventListener('click', () => {
    state.customTh = {
      blockbuster_rev_mult: parseFloat(document.getElementById('th-blockbuster').value),
      top_rev_mult:         parseFloat(document.getElementById('th-top').value),
      normal_rev_mult:      parseFloat(document.getElementById('th-normal').value),
      fast_growth_pct:      parseFloat(document.getElementById('th-fast-growth').value),
      growth_pct:           parseFloat(document.getElementById('th-growth').value),
      decline_pct:          parseFloat(document.getElementById('th-decline').value),
      min_trend_months:     3,
    };
    loadData();
    showToast('自定义配置已应用');
  });
}

function updateHints() {
  if (!state.statsData) return;
  const q1 = state.statsData.statistics?.q1 || 0;
  const q3 = state.statsData.statistics?.q3 || 0;
  const bMult = parseFloat(document.getElementById('th-blockbuster')?.value || 2);
  const tMult = parseFloat(document.getElementById('th-top')?.value || 1);
  const nMult = parseFloat(document.getElementById('th-normal')?.value || 0.25);
  const fmt = v => '$' + Math.round(v).toLocaleString();
  const h1 = document.getElementById('hint-blockbuster');
  const h2 = document.getElementById('hint-top');
  const h3 = document.getElementById('hint-normal');
  if (h1) h1.textContent = `月均销售额 ≥ Q3 × ${bMult} = ${fmt(q3 * bMult)}`;
  if (h2) h2.textContent = `月均销售额 ≥ Q3 × ${tMult} = ${fmt(q3 * tMult)}`;
  if (h3) h3.textContent = `月均销售额 ≥ Q1 × ${nMult} = ${fmt(q1 * nMult)}`;
}

async function fetchPresetDesc(preset) {
  try {
    const data = await fetch('/api/thresholds/presets').then(r => r.json());
    const desc = data[preset]?.desc || '';
    document.getElementById('preset-desc').textContent = desc;
  } catch {}
}

// ── Load Data ─────────────────────────────────────────────────────────────
async function loadData() {
  const start = MONTHS[state.startIdx];
  const end   = MONTHS[state.endIdx];

  let url = `/api/stats?start=${start}&end=${end}&preset=${state.preset}`;
  if (state.customTh) {
    const th = state.customTh;
    url += `&blockbuster_rev_mult=${th.blockbuster_rev_mult}`;
    url += `&top_rev_mult=${th.top_rev_mult}`;
    url += `&normal_rev_mult=${th.normal_rev_mult}`;
    url += `&fast_growth_pct=${th.fast_growth_pct}`;
    url += `&growth_pct=${th.growth_pct}`;
    url += `&decline_pct=${th.decline_pct}`;
  }

  try {
    const data = await fetch(url).then(r => r.json());
    state.statsData = data;
    updateKPI(data.kpi);
    updateGradeOverview(data.kpi);
    updateStatChips(data.statistics);
    updateHints();
    renderChart(state.activeTab, data);
    loadProducts();
  } catch (e) {
    console.error('loadData error:', e);
  }
}

// ── KPI ───────────────────────────────────────────────────────────────────
function updateKPI(kpi) {
  document.getElementById('kpi-revenue').textContent      = '$' + Math.round(kpi.total_revenue).toLocaleString();
  document.getElementById('kpi-volume').textContent       = Math.round(kpi.total_volume).toLocaleString();
  document.getElementById('kpi-price').textContent        = '$' + (kpi.avg_price || 0).toFixed(2);
  document.getElementById('kpi-products').textContent     = kpi.active_products;
  document.getElementById('kpi-concentration').textContent = (kpi.concentration || 0).toFixed(1) + '%';
}

function updateGradeOverview(kpi) {
  const gc = kpi.grade_counts || {};
  const tc = kpi.trend_counts || {};
  document.getElementById('cnt-blockbuster').textContent = gc.blockbuster || 0;
  document.getElementById('cnt-top').textContent         = gc.top         || 0;
  document.getElementById('cnt-normal').textContent      = gc.normal      || 0;
  document.getElementById('cnt-slow').textContent        = gc.slow        || 0;
  document.getElementById('cnt-rocket').textContent      = tc.rocket      || 0;
  document.getElementById('cnt-growth').textContent      = tc.growth      || 0;
  document.getElementById('cnt-stable').textContent      = tc.stable      || 0;
  document.getElementById('cnt-decline').textContent     = tc.decline     || 0;
  document.getElementById('cnt-crash').textContent       = tc.crash       || 0;
  // Legend
  document.getElementById('lg-blockbuster').textContent  = gc.blockbuster || 0;
  document.getElementById('lg-top').textContent          = gc.top         || 0;
  document.getElementById('lg-normal').textContent       = gc.normal      || 0;
  document.getElementById('lg-slow').textContent         = gc.slow        || 0;
  document.getElementById('lg-rocket').textContent       = tc.rocket      || 0;
  document.getElementById('lg-growth').textContent       = tc.growth      || 0;
  document.getElementById('lg-stable').textContent       = tc.stable      || 0;
  document.getElementById('lg-decline').textContent      = tc.decline     || 0;
  document.getElementById('lg-crash').textContent        = tc.crash       || 0;
}

function updateStatChips(stats) {
  if (!stats) return;
  const fmt = v => '$' + Math.round(v || 0).toLocaleString();
  document.getElementById('stat-mean').textContent   = fmt(stats.mean);
  document.getElementById('stat-median').textContent = fmt(stats.median);
  document.getElementById('stat-q1').textContent     = fmt(stats.q1);
  document.getElementById('stat-q3').textContent     = fmt(stats.q3);
  document.getElementById('stat-q90').textContent    = fmt(stats.q90);
  document.getElementById('stat-std').textContent    = fmt(stats.std);
}

// ── Charts ────────────────────────────────────────────────────────────────
function renderChart(tab, data) {
  if (tab === 'scatter') renderScatter(data);
  if (tab === 'bar')     renderBar(data);
  if (tab === 'pie')     renderPie(data);
  if (tab === 'trend')   renderTrend(data);
}

// Scatter
function renderScatter(data) {
  const items = data.asin_data || [];
  const maxRev = Math.max(...items.map(d => d.avg_revenue), 1);

  const datasets = buildScatterDatasets(items, maxRev);

  const ctx = document.getElementById('chart-scatter').getContext('2d');
  if (scatterChart) scatterChart.destroy();

  scatterChart = new Chart(ctx, {
    type: 'bubble',
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false },
      },
      scales: {
        x: {
          title: { display: true, text: '月均价格 ($)', color: '#64748b' },
          grid:  { color: '#1e293b' },
          ticks: { color: '#64748b' },
        },
        y: {
          title: { display: true, text: '月均销量', color: '#64748b' },
          grid:  { color: '#1e293b' },
          ticks: { color: '#64748b' },
        },
      },
      onClick: (evt, elements) => {
        if (elements.length > 0) {
          const el   = elements[0];
          const item = scatterChart.data.datasets[el.datasetIndex].data[el.index]._item;
          if (item) window.open(`https://www.amazon.com/dp/${item.asin}`, '_blank');
        }
      },
    },
  });

  // Custom tooltip on mousemove
  const canvas = document.getElementById('chart-scatter');
  canvas.onmousemove = (e) => handleScatterHover(e, scatterChart);
  canvas.onmouseleave = () => { document.getElementById('chart-tooltip').style.display = 'none'; };
}

function buildScatterDatasets(items, maxRev) {
  const groups = {};
  for (const item of items) {
    const key   = state.colorMode === 'grade' ? item.grade : getTrendKey(item.trend_label);
    const color = state.colorMode === 'grade' ? item.grade_color : item.trend_color;
    if (!groups[key]) groups[key] = { color, points: [] };
    groups[key].points.push({
      x: item.avg_price,
      y: item.avg_volume,
      r: Math.max(6, Math.sqrt((item.avg_revenue / maxRev) * 2000)),
      _item: item,
    });
  }

  return Object.entries(groups).map(([key, g]) => ({
    label: key,
    data:  g.points,
    backgroundColor: g.color + 'bb',
    borderColor:     g.color,
    borderWidth: 1.5,
  }));
}

function getTrendKey(label) {
  if (label.includes('急速增长')) return 'rocket';
  if (label.includes('稳定增长')) return 'growth';
  if (label.includes('平稳'))     return 'stable';
  if (label.includes('急速下滑')) return 'crash';
  return 'decline';
}

function handleScatterHover(e, chart) {
  const rect = chart.canvas.getBoundingClientRect();
  const x    = e.clientX - rect.left;
  const y    = e.clientY - rect.top;

  let nearest = null;
  let minDist = Infinity;

  for (const ds of chart.data.datasets) {
    for (const pt of ds.data) {
      const meta = chart.getDatasetMeta(chart.data.datasets.indexOf(ds));
      const el   = meta.data[ds.data.indexOf(pt)];
      if (!el) continue;
      const dx = el.x - x, dy = el.y - y;
      const dist = Math.sqrt(dx*dx + dy*dy);
      if (dist < el.options.radius + 8 && dist < minDist) {
        minDist = dist;
        nearest = pt._item;
      }
    }
  }

  if (nearest) {
    showTooltip(e.clientX, e.clientY, nearest);
  } else {
    document.getElementById('chart-tooltip').style.display = 'none';
  }
}

function showTooltip(cx, cy, item) {
  const tt = document.getElementById('chart-tooltip');

  // ASIN link
  const asinLink = document.getElementById('tt-asin-link');
  asinLink.textContent = item.asin;
  asinLink.href = `https://www.amazon.com/dp/${item.asin}`;

  // Badges
  const gb = document.getElementById('tt-grade-badge');
  gb.textContent  = item.grade_label;
  gb.style.color  = item.grade_color;
  gb.style.borderColor = item.grade_color + '80';
  gb.style.background  = item.grade_color + '18';

  const tb = document.getElementById('tt-trend-badge');
  tb.textContent  = item.trend_label;
  tb.style.color  = item.trend_color;
  tb.style.borderColor = item.trend_color + '80';
  tb.style.background  = item.trend_color + '18';

  document.getElementById('tt-title').textContent = item.title || item.asin;
  document.getElementById('tt-volume').textContent  = Math.round(item.avg_volume).toLocaleString();
  document.getElementById('tt-revenue').textContent = '$' + Math.round(item.avg_revenue).toLocaleString();
  document.getElementById('tt-price').textContent   = '$' + (item.avg_price || 0).toFixed(2);

  const slope = item.slope_pct || 0;
  const slopeEl = document.getElementById('tt-slope');
  slopeEl.textContent = (slope >= 0 ? '+' : '') + slope + '%/月';
  slopeEl.style.color = slope > 0 ? '#10b981' : slope < 0 ? '#ef4444' : '#94a3b8';

  const mom = item.recent_mom || 0;
  const momEl = document.getElementById('tt-mom');
  momEl.textContent = (mom >= 0 ? '+' : '') + mom + '%';
  momEl.style.color = mom > 0 ? '#10b981' : mom < 0 ? '#ef4444' : '#94a3b8';

  document.getElementById('tt-percentile').textContent = `Top ${(100 - (item.percentile_rank || 0)).toFixed(0)}%`;

  // Judge text
  const stats = state.statsData?.statistics || {};
  const th    = state.statsData?.thresholds || {};
  document.getElementById('tt-judge').textContent =
    `判断依据: Q1=$${Math.round(stats.q1||0).toLocaleString()} Q3=$${Math.round(stats.q3||0).toLocaleString()} | 爆款≥$${Math.round(th.blockbuster_abs||0).toLocaleString()} 头部≥$${Math.round(th.top_abs||0).toLocaleString()}`;

  // Spark chart
  const revSeries = (item.rev_series || []).filter(v => v != null);
  renderSpark(revSeries, item.trend_color || '#3b82f6');

  // Position tooltip near mouse, avoid overflow
  tt.style.display = 'block';
  const vw = window.innerWidth, vh = window.innerHeight;
  const tw = 270, th2 = tt.offsetHeight || 320;
  let left = cx + 14, top = cy - 20;
  if (left + tw > vw - 10) left = cx - tw - 14;
  if (top + th2 > vh - 10) top = vh - th2 - 10;
  if (top < 10) top = 10;
  tt.style.left = left + 'px';
  tt.style.top  = top  + 'px';
}

function renderSpark(series, color) {
  const ctx = document.getElementById('tt-spark').getContext('2d');
  if (sparkChart) sparkChart.destroy();
  sparkChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: series.map((_, i) => i),
      datasets: [{
        data: series,
        borderColor: color,
        borderWidth: 1.5,
        fill: true,
        backgroundColor: color + '22',
        tension: 0.4,
        pointRadius: 0,
      }],
    },
    options: {
      responsive: false,
      animation: false,
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { display: false }, y: { display: false } },
    },
  });
}

// Bar chart
function renderBar(data) {
  const items = (data.asin_data || [])
    .sort((a,b) => b.avg_revenue - a.avg_revenue)
    .slice(0, 20);

  const ctx = document.getElementById('chart-bar').getContext('2d');
  if (barChart) barChart.destroy();

  barChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: items.map(d => d.asin),
      datasets: [{
        label: '月均销售额 ($)',
        data:  items.map(d => d.avg_revenue),
        backgroundColor: items.map(d => d.grade_color + 'cc'),
        borderColor:     items.map(d => d.grade_color),
        borderWidth: 1,
        borderRadius: 4,
      }],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => `$${Math.round(ctx.raw).toLocaleString()}`,
            afterLabel: ctx => {
              const item = items[ctx.dataIndex];
              return [`等级: ${item.grade_label}`, `趋势: ${item.trend_label}`];
            },
          },
        },
      },
      scales: {
        x: { grid: { color: '#1e293b' }, ticks: { color: '#64748b', callback: v => '$' + (v/1000).toFixed(0) + 'k' } },
        y: { grid: { display: false }, ticks: { color: '#94a3b8', font: { family: 'monospace', size: 11 } } },
      },
      onClick: (evt, elements) => {
        if (elements.length > 0) {
          const item = items[elements[0].index];
          window.open(`https://www.amazon.com/dp/${item.asin}`, '_blank');
        }
      },
    },
  });
}

// Pie chart
function renderPie(data) {
  const items = (data.asin_data || [])
    .sort((a,b) => b.avg_revenue - a.avg_revenue)
    .slice(0, 10);
  const total = (data.asin_data || []).reduce((s,d) => s + d.avg_revenue, 0);
  const top10Sum = items.reduce((s,d) => s + d.avg_revenue, 0);
  const other = total - top10Sum;

  const labels = [...items.map(d => d.asin), '其他'];
  const values = [...items.map(d => d.avg_revenue), other > 0 ? other : 0];
  const colors = [...items.map(d => d.grade_color + 'cc'), '#334155'];

  const ctx = document.getElementById('chart-pie').getContext('2d');
  if (pieChart) pieChart.destroy();

  pieChart = new Chart(ctx, {
    type: 'doughnut',
    data: { labels, datasets: [{ data: values, backgroundColor: colors, borderColor: '#0f172a', borderWidth: 2 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      plugins: {
        legend: { position: 'right', labels: { color: '#94a3b8', font: { size: 11 }, boxWidth: 12 } },
        tooltip: {
          callbacks: {
            label: ctx => {
              const pct = ((ctx.raw / total) * 100).toFixed(1);
              return `$${Math.round(ctx.raw).toLocaleString()} (${pct}%)`;
            },
          },
        },
      },
    },
  });
}

// Trend chart
function renderTrend(data) {
  const monthly = data.monthly_totals || [];
  const ctx = document.getElementById('chart-trend').getContext('2d');
  if (trendChart) trendChart.destroy();

  trendChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: monthly.map(m => m.month),
      datasets: [
        {
          label: '月总销售额 ($)',
          data:  monthly.map(m => m.revenue),
          borderColor: '#3b82f6', backgroundColor: '#3b82f620',
          fill: true, tension: 0.4, yAxisID: 'y',
        },
        {
          label: '月总销量',
          data:  monthly.map(m => m.volume),
          borderColor: '#10b981', backgroundColor: '#10b98120',
          fill: false, tension: 0.4, yAxisID: 'y1',
        },
        {
          label: '平均价格 ($)',
          data:  monthly.map(m => m.price),
          borderColor: '#f59e0b', backgroundColor: 'transparent',
          fill: false, tension: 0.4, yAxisID: 'y2', borderDash: [4, 3],
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { color: '#94a3b8', font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: ctx => {
              const v = ctx.raw;
              if (ctx.datasetIndex === 0) return `销售额: $${Math.round(v).toLocaleString()}`;
              if (ctx.datasetIndex === 1) return `销量: ${Math.round(v).toLocaleString()}`;
              return `均价: $${(v||0).toFixed(2)}`;
            },
          },
        },
      },
      scales: {
        x:  { grid: { color: '#1e293b' }, ticks: { color: '#64748b', maxRotation: 45 } },
        y:  { position: 'left',  grid: { color: '#1e293b' }, ticks: { color: '#3b82f6', callback: v => '$' + (v/1000).toFixed(0)+'k' } },
        y1: { position: 'right', grid: { display: false }, ticks: { color: '#10b981' } },
        y2: { position: 'right', grid: { display: false }, ticks: { color: '#f59e0b', callback: v => '$'+v }, display: false },
      },
    },
  });
}

// ── Product Table ─────────────────────────────────────────────────────────
function initTable() {
  document.getElementById('page-size-select').addEventListener('change', e => {
    state.pageSize = parseInt(e.target.value);
    state.page = 1;
    loadProducts();
  });

  let searchTimer = null;
  document.getElementById('search-input').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value;
      state.page   = 1;
      loadProducts();
    }, 300);
  });

  document.querySelectorAll('.sortable').forEach(th => {
    th.addEventListener('click', () => {
      document.querySelectorAll('.sortable').forEach(t => t.classList.remove('active-sort'));
      th.classList.add('active-sort');
      state.sortBy = th.dataset.sort;
      state.page   = 1;
      loadProducts();
    });
  });
}

async function loadProducts() {
  const start = MONTHS[state.startIdx];
  const end   = MONTHS[state.endIdx];
  const url   = `/api/products?start=${start}&end=${end}&page=${state.page}&limit=${state.pageSize}&sort=${state.sortBy}&search=${encodeURIComponent(state.search)}&preset=${state.preset}`;

  try {
    const data = await fetch(url).then(r => r.json());
    state.productsData = data;
    renderTable(data);
    renderPagination(data);
  } catch (e) {
    console.error('loadProducts error:', e);
  }
}

function renderTable(data) {
  const tbody = document.getElementById('product-tbody');
  if (!data.items || data.items.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="loading-cell">暂无数据</td></tr>';
    return;
  }

  tbody.innerHTML = data.items.map(item => {
    const imgSrc = item.image_url
      ? `<img src="${item.image_url}" class="product-img" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" alt="">`
      : '';
    const imgFallback = `<div class="product-img-placeholder" ${item.image_url ? 'style="display:none"' : ''}>📦</div>`;

    const sparkId = `spark-${item.asin}`;
    const revSeries = (item.rev_series || []).filter(v => v != null);
    const sparkColor = item.trend_color || '#3b82f6';

    const gradeStyle = `color:${item.grade_color};background:${item.grade_color}18;border:1px solid ${item.grade_color}50`;
    const trendStyle = `color:${item.trend_color};background:${item.trend_color}18;border:1px solid ${item.trend_color}50`;

    return `<tr>
      <td>${imgSrc}${imgFallback}</td>
      <td><a href="https://www.amazon.com/dp/${item.asin}" target="_blank" class="asin-link">${item.asin} ↗</a></td>
      <td><div class="product-title" title="${(item.title||'').replace(/"/g,'')}">${item.title || '—'}</div></td>
      <td>$${Math.round(item.avg_revenue).toLocaleString()}</td>
      <td>${Math.round(item.avg_volume).toLocaleString()}</td>
      <td>$${(item.avg_price||0).toFixed(2)}</td>
      <td><canvas id="${sparkId}" width="80" height="28" class="mini-spark"></canvas></td>
      <td>
        <div class="grade-tag" style="${gradeStyle}">${item.grade_label}</div>
        <div class="trend-tag" style="${trendStyle}">${item.trend_label} ${item.slope_pct >= 0 ? '+' : ''}${item.slope_pct}%</div>
      </td>
    </tr>`;
  }).join('');

  // Render mini sparks
  data.items.forEach(item => {
    const canvas = document.getElementById(`spark-${item.asin}`);
    if (!canvas) return;
    const revSeries = (item.rev_series || []).filter(v => v != null);
    if (revSeries.length < 2) return;
    const ctx = canvas.getContext('2d');
    new Chart(ctx, {
      type: 'line',
      data: {
        labels: revSeries.map((_,i) => i),
        datasets: [{
          data: revSeries,
          borderColor: item.trend_color || '#3b82f6',
          borderWidth: 1.5,
          fill: false,
          tension: 0.4,
          pointRadius: 0,
        }],
      },
      options: {
        responsive: false,
        animation: false,
        plugins: { legend: { display: false }, tooltip: { enabled: false } },
        scales: { x: { display: false }, y: { display: false } },
      },
    });
  });
}

function renderPagination(data) {
  const total = data.total;
  const pages = Math.ceil(total / state.pageSize);
  const pg    = document.getElementById('pagination');

  let html = `<span class="page-info">显示 ${(state.page-1)*state.pageSize+1}-${Math.min(state.page*state.pageSize,total)} / 共 ${total} 条</span>`;
  html += `<button class="page-btn" onclick="goPage(${state.page-1})" ${state.page<=1?'disabled':''}>‹</button>`;

  const range = pageRange(state.page, pages);
  for (const p of range) {
    if (p === '...') { html += `<span class="page-btn" style="cursor:default">…</span>`; continue; }
    html += `<button class="page-btn ${p===state.page?'active':''}" onclick="goPage(${p})">${p}</button>`;
  }

  html += `<button class="page-btn" onclick="goPage(${state.page+1})" ${state.page>=pages?'disabled':''}>›</button>`;
  pg.innerHTML = html;
}

function pageRange(cur, total) {
  if (total <= 7) return Array.from({length: total}, (_,i) => i+1);
  const pages = [1];
  if (cur > 3) pages.push('...');
  for (let p = Math.max(2, cur-1); p <= Math.min(total-1, cur+1); p++) pages.push(p);
  if (cur < total - 2) pages.push('...');
  pages.push(total);
  return pages;
}

window.goPage = function(p) {
  const pages = Math.ceil((state.productsData?.total || 1) / state.pageSize);
  if (p < 1 || p > pages) return;
  state.page = p;
  loadProducts();
};

// ── Import Modal ──────────────────────────────────────────────────────────
function initImportModal() {
  const btn   = document.getElementById('import-btn');
  const bg    = document.getElementById('import-modal-bg');
  const close = document.getElementById('import-modal-close');
  const dz    = document.getElementById('import-drop-zone');
  const fi    = document.getElementById('import-file-input');

  btn.addEventListener('click', () => { bg.style.display = 'flex'; loadImportStatus(); });
  close.addEventListener('click', () => { bg.style.display = 'none'; });
  bg.addEventListener('click', e => { if (e.target === bg) bg.style.display = 'none'; });

  dz.addEventListener('click', () => fi.click());
  fi.addEventListener('change', () => { if (fi.files[0]) uploadFile(fi.files[0]); });

  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
  dz.addEventListener('drop', e => {
    e.preventDefault();
    dz.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file && file.name.match(/\.(xlsx|xls)$/i)) uploadFile(file);
    else showToast('请上传 .xlsx 或 .xls 文件', 'error');
  });
}

async function loadImportStatus() {
  try {
    const data = await fetch('/api/import/status').then(r => r.json());
    const cur  = data.current || {};
    document.getElementById('db-status-content').innerHTML =
      `产品数：<strong>${cur.products || 0}</strong> &nbsp;|&nbsp; 月份范围：<strong>${cur.month_range || 'N/A'}</strong>`;
  } catch {}
}

async function uploadFile(file) {
  const pw   = document.getElementById('import-progress-wrap');
  const fill = document.getElementById('import-progress-fill');
  const text = document.getElementById('import-progress-text');
  const res  = document.getElementById('import-result');

  pw.style.display  = 'block';
  res.style.display = 'none';
  fill.style.width  = '20%';
  text.textContent  = '上传中...';

  const fd = new FormData();
  fd.append('file', file);

  try {
    fill.style.width = '60%';
    text.textContent = '解析数据...';
    const resp = await fetch('/api/import', { method: 'POST', body: fd });
    fill.style.width = '90%';
    const data = await resp.json();
    fill.style.width = '100%';

    if (data.status === 'success') {
      const d = data.detail;
      res.className = 'import-result success';
      res.innerHTML = `✅ 导入成功！产品数：<strong>${d.products}</strong>，月份范围：<strong>${d.month_range}</strong>`;
      res.style.display = 'block';
      showToast('数据导入成功，正在刷新...');
      setTimeout(() => { loadData(); loadImportStatus(); }, 500);
    } else {
      res.className = 'import-result error';
      res.innerHTML = `❌ 导入失败：${data.detail}`;
      res.style.display = 'block';
    }
  } catch (e) {
    res.className = 'import-result error';
    res.innerHTML = `❌ 网络错误：${e.message}`;
    res.style.display = 'block';
  } finally {
    setTimeout(() => { pw.style.display = 'none'; fill.style.width = '0%'; }, 1000);
  }
}

// ── Export Buttons ────────────────────────────────────────────────────────
function initExportButtons() {
  document.getElementById('export-csv-btn').addEventListener('click', () => {
    const start = MONTHS[state.startIdx];
    const end   = MONTHS[state.endIdx];
    const url   = `/api/export/csv?start=${start}&end=${end}&preset=${state.preset}`;
    triggerDownload(url, `amazon_sales_${start}_${end}.csv`);
    showToast('CSV 下载中...');
  });

  document.getElementById('export-report-btn').addEventListener('click', () => {
    const start = MONTHS[state.startIdx];
    const end   = MONTHS[state.endIdx];
    const url   = `/api/export/report?start=${start}&end=${end}&preset=${state.preset}`;
    triggerDownload(url, `amazon_report_${start}_${end}.html`);
    showToast('HTML 报告生成中...');
  });
}

function triggerDownload(url, filename) {
  fetch(url)
    .then(r => {
      if (!r.ok) throw new Error('下载失败');
      return r.blob();
    })
    .then(blob => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(a.href);
    })
    .catch(e => showToast('下载失败: ' + e.message, 'error'));
}

// ── Toast ─────────────────────────────────────────────────────────────────
let toastTimer = null;
function showToast(msg, type = 'info') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.style.display = 'block';
  el.style.borderColor = type === 'error' ? '#ef4444' : '#3b82f6';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, 3000);
}
