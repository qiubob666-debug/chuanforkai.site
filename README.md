# Amazon BI Dashboard

Amazon 产品销售数据可视化分析系统 — Node.js/Express 版本

## 技术栈

- **后端**: Node.js 22.x + Express 4
- **数据库**: SQLite (sql.js 纯 JS 实现，无需编译)
- **数据解析**: xlsx (Excel 文件解析)
- **前端**: 原生 HTML/CSS/JS + Chart.js

---

## 本地运行

```bash
# 1. 安装依赖
npm install

# 2. 启动服务器（会自动导入 data/products.xlsx）
npm start

# 3. 访问
open http://localhost:3000
```

开发模式（自动重启）：

```bash
npm run dev
```

---

## 部署到 Hostinger

### Hostinger 配置参数

| 参数 | 值 |
|------|-----|
| Framework preset | Express |
| Branch | main |
| Node version | 22.x |
| Root directory | ./ |
| Entry file | server.js |
| Package manager | npm |

### 环境变量

| Key | Value |
|-----|-------|
| PORT | 3000 |
| NODE_ENV | production |

### Git 推送步骤

```bash
# 1. 初始化 Git 仓库（如果还没有）
git init
git add .
git commit -m "Initial commit: Amazon BI Dashboard"

# 2. 添加远程仓库（替换为你的 GitHub 仓库地址）
git remote add origin https://github.com/YOUR_USERNAME/amazon-bi.git

# 3. 推送到 main 分支
git push -u origin main

# 4. 在 Hostinger 控制台连接 GitHub 仓库，选择 main 分支
# 5. Hostinger 会自动运行 npm install && node server.js
```

### 注意事项

- **数据文件**: `data/products.xlsx` 已包含在仓库中，首次启动时自动导入
- **数据库**: SQLite 数据库文件 (`db/amazon.db`) 已加入 `.gitignore`，会在服务器启动时自动创建
- **上传新数据**: 通过系统内置的"导入数据"功能上传新的 Excel 文件

---

## 项目结构

```
amazon-bi/
├── server.js          # 主入口（Express 服务器 + 所有 API）
├── package.json       # 依赖配置
├── .gitignore
├── src/
│   ├── db.js          # SQLite 数据库管理
│   ├── importer.js    # Excel 解析与数据导入
│   ├── analytics.js   # 统计分析引擎（四分位数、产品分级、趋势计算）
│   └── initDb.js      # 数据库初始化脚本
├── public/            # 前端静态文件
│   ├── index.html
│   ├── css/style.css
│   └── js/app.js
├── data/
│   └── products.xlsx  # 默认数据文件
├── db/                # SQLite 数据库（自动生成）
└── logs/              # 日志文件（自动生成）
```

---

## API 文档

### 统计分析

```
GET /api/stats?start=2024-03&end=2026-03&preset=standard
```

返回 KPI、四分位数统计、产品分级数据、月度趋势。

### 产品列表

```
GET /api/products?start=2024-03&end=2026-03&page=1&limit=15&sort=avg_revenue&search=
```

### 数据导入

```
POST /api/import
Content-Type: multipart/form-data
Body: file=<xlsx文件>
```

### 导出 CSV

```
GET /api/export/csv?start=2024-03&end=2026-03
```

### 生成 HTML 报告

```
GET /api/export/report?start=2024-03&end=2026-03
```

### 临界值预设

```
GET /api/thresholds/presets
```

---

## 产品分级逻辑

基于月均销售额与四分位数的关系：

| 等级 | 颜色 | 标准（标准模式） |
|------|------|----------------|
| 🏆 爆款 | 金色 | 月均销售额 ≥ Q3 × 2 |
| ⭐ 头部 | 蓝色 | 月均销售额 ≥ Q3 × 1 |
| 📦 普通 | 灰色 | 月均销售额 ≥ Q1 × 0.25 |
| 🔴 滞销 | 红色 | 月均销售额 < Q1 × 0.25 |

## 增长趋势计算

基于线性回归斜率（%/月）：

| 趋势 | 颜色 | 标准 |
|------|------|------|
| 🚀 急速增长 | 绿色 | 斜率 ≥ +5%/月 |
| 📈 稳定增长 | 青色 | 斜率 ≥ +1%/月 |
| ➡ 平稳 | 灰色 | -1% ~ +1%/月 |
| 📉 下滑 | 橙色 | -3% ~ -1%/月 |
| ⚠ 急速下滑 | 红色 | 斜率 < -3%/月 |

---

## 系统功能

- **时间范围滑块**: 双端滑块，覆盖 2024-03 至 2026-03
- **KPI 指标卡**: 月均销售额、销量、价格、活跃产品数、Top3 集中度
- **散点气泡图**: 颜色区分产品等级/增长趋势，Tooltip 显示详情
- **销售额排名图**: Top 20 水平柱状图
- **销售额占比图**: Top 10 环形饼图
- **月度趋势图**: 销售额/销量/价格三线折线图
- **产品列表**: 搜索、排序、分页、迷你趋势图
- **临界值配置**: 3 种预设 + 自定义 6 个参数
- **数据导入**: 上传 Excel 文件重新解析
- **导出 CSV**: 下载产品统计数据
- **HTML 报告**: 生成并下载分析报告
