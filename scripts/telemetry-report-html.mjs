// The page `npm run telemetry:report` writes: one self-contained HTML file
// (no network, no dependencies) from buildReportModel()'s numbers.

/** Readable names for the counters the app sends (lib/telemetry/); others show as sent. */
export const FEATURE_LABELS = {
  "ui.app.open": "打开应用页面",
  "app.start": "启动应用服务",
  "cmd.prompt": "发送提示词",
  "cmd.steer": "运行中插话（steer）",
  "cmd.follow_up": "排队追问（follow up）",
  "cmd.abort": "停止运行",
  "cmd.bash": "执行 !命令",
  "cmd.compact": "压缩上下文",
  "cmd.fork": "Fork 会话",
  "cmd.fork_branch": "从分支 Fork",
  "cmd.clone": "复制会话",
  "cmd.navigate_tree": "切换会话分支",
  "cmd.set_model": "切换模型",
  "cmd.set_thinking_level": "切换思考强度",
  "cmd.set_tools": "修改工具",
  "cmd.set_session_name": "重命名会话",
  "cmd.reload": "重新加载会话",
  "cmd.set_auto_compaction": "自动压缩开关",
  "cmd.set_auto_retry": "自动重试开关",
  "session.new.project": "新建项目会话",
  "session.new.chat": "新建对话（Chats）",
  "relay.prompt": "手机端发送提示词",
  "scheduled.run.auto": "定时任务自动运行",
  "scheduled.run.manual": "定时任务手动运行",
  "ui.page.tasks": "打开任务页",
  "ui.page.scheduled": "打开定时任务页",
  "ui.page.artifacts": "打开 Artifacts 页",
  "ui.panel.right": "打开右侧面板",
};

export function featureLabel(name) {
  if (FEATURE_LABELS[name]) return FEATURE_LABELS[name];
  const settings = /^ui\.settings\.(.+)$/.exec(name);
  if (settings) return `设置 › ${settings[1]}`;
  return name;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const integer = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 0 });

/** A top for a 4-step axis whose every tick is a whole, round number. */
export function niceMax(value) {
  const rough = Math.max(1, value) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  for (const step of [1, 2, 2.5, 5, 10]) {
    const candidate = Math.max(1, step * magnitude);
    if (candidate >= rough && Number.isInteger(candidate)) return candidate * 4;
  }
  return Math.ceil(rough) * 4;
}

function shortDay(day) {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
}

const CHART = { width: 720, height: 220, left: 40, right: 16, top: 12, bottom: 28 };

function axes(series, max, xAt) {
  const { width, height, left, right, top, bottom } = CHART;
  const plotHeight = height - top - bottom;
  const lines = [];
  for (let i = 0; i <= 4; i += 1) {
    const value = (max / 4) * i;
    const y = top + plotHeight - (plotHeight * i) / 4;
    lines.push(`<line class="grid" x1="${left}" x2="${width - right}" y1="${y}" y2="${y}"/>`);
    lines.push(`<text class="tick" x="${left - 6}" y="${y + 4}" text-anchor="end">${integer.format(value)}</text>`);
  }
  const every = Math.max(1, Math.ceil(series.length / 8));
  series.forEach((point, index) => {
    if (index % every !== 0 && index !== series.length - 1) return;
    if (index !== series.length - 1 && series.length - 1 - index < every / 2) return;
    const x = xAt(index);
    lines.push(`<text class="tick" x="${x}" y="${height - 8}" text-anchor="middle">${shortDay(point.day)}</text>`);
  });
  return lines.join("");
}

function lineChart(series, key, label) {
  const { width, height, left, right, top, bottom } = CHART;
  const max = niceMax(Math.max(...series.map((point) => point[key]), 1));
  const plotHeight = height - top - bottom;
  const step = (width - left - right) / Math.max(1, series.length - 1);
  const xAt = (index) => (series.length === 1 ? left + (width - left - right) / 2 : left + step * index);
  const points = series.map((point, index) => {
    const x = xAt(index);
    const y = top + plotHeight - (plotHeight * point[key]) / max;
    return { x, y };
  });
  const path = points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("");
  const last = points.at(-1);
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}"
    data-kind="line" data-key="${key}" data-left="${left}" data-step="${step}" data-count="${series.length}">
    ${axes(series, max, xAt)}
    <path class="line" d="${path}"/>
    <circle class="end-dot" cx="${last.x}" cy="${last.y}" r="4"/>
    <line class="crosshair" x1="0" x2="0" y1="${top}" y2="${height - bottom}" visibility="hidden"/>
    <circle class="hover-dot" r="5" visibility="hidden"/>
    <rect class="hit" x="${left}" y="${top}" width="${width - left - right}" height="${plotHeight}"/>
  </svg>`;
}

function barChart(series, key, label) {
  const { width, height, left, right, top, bottom } = CHART;
  const max = niceMax(Math.max(...series.map((point) => point[key]), 1));
  const plotHeight = height - top - bottom;
  const slot = (width - left - right) / series.length;
  const barWidth = Math.max(2, Math.min(24, slot - 2));
  const bars = series.map((point, index) => {
    const value = point[key];
    const x = left + slot * index + (slot - barWidth) / 2;
    const h = (plotHeight * value) / max;
    const y = top + plotHeight - h;
    const r = Math.min(4, barWidth / 2, h);
    // Rounded at the data end only, square on the baseline.
    const d = h <= 0 ? "" : `M${x},${top + plotHeight}V${y + r}Q${x},${y} ${x + r},${y}H${x + barWidth - r}Q${x + barWidth},${y} ${x + barWidth},${y + r}V${top + plotHeight}Z`;
    return `<g class="bar" tabindex="0" data-index="${index}">
      <rect class="bar-hit" x="${left + slot * index}" y="${top}" width="${slot}" height="${plotHeight}"/>
      ${d ? `<path class="bar-fill" d="${d}"/>` : ""}
    </g>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}" data-kind="bar" data-key="${key}">
    ${axes(series, max, (index) => left + slot * index + slot / 2)}
    ${bars}
  </svg>`;
}

function seriesTable(series) {
  const rows = series.map((point) => `<tr><td>${point.day}</td><td class="num">${integer.format(point.dau)}</td><td class="num">${integer.format(point.newInstalls)}</td></tr>`).join("");
  return `<details class="table-view"><summary>查看数据表</summary>
    <table><thead><tr><th>日期</th><th class="num">日活</th><th class="num">新增安装</th></tr></thead><tbody>${rows}</tbody></table>
  </details>`;
}

function kpi(label, value, note = "") {
  return `<div class="kpi"><div class="kpi-label">${escapeHtml(label)}</div><div class="kpi-value">${escapeHtml(value)}</div>${note ? `<div class="kpi-note">${escapeHtml(note)}</div>` : ""}</div>`;
}

function meter(fraction) {
  const width = Math.max(0, Math.min(1, fraction)) * 100;
  return `<span class="meter" aria-hidden="true"><span style="width:${width.toFixed(1)}%"></span></span>`;
}

function featureTable(features) {
  if (features.length === 0) return `<p class="muted">这段时间没有功能使用数据。</p>`;
  const rows = features.map((feature) => `<tr>
    <td><span class="feature-label">${escapeHtml(featureLabel(feature.name))}</span><code>${escapeHtml(feature.name)}</code></td>
    <td class="num">${integer.format(feature.installs)}</td>
    <td class="share">${meter(feature.share)}<span class="num">${percent.format(feature.share)}</span></td>
    <td class="num">${integer.format(feature.uses)}</td>
    <td class="num">${decimal.format(feature.usesPerInstall)}</td>
  </tr>`).join("");
  return `<table class="features"><thead><tr><th>功能</th><th class="num">使用人数</th><th>占活跃安装</th><th class="num">总次数</th><th class="num">人均次数</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function distribution(title, items) {
  const rows = items.length === 0
    ? `<tr><td colspan="3" class="muted">暂无</td></tr>`
    : items.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td class="share">${meter(item.share)}<span class="num">${percent.format(item.share)}</span></td><td class="num">${integer.format(item.installs)}</td></tr>`).join("");
  return `<div class="dist"><h3>${escapeHtml(title)}</h3><table><thead><tr><th>值</th><th>占比</th><th class="num">安装数</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function errorTable(errors) {
  if (errors.length === 0) return `<p class="muted">这段时间没有收到错误报告。</p>`;
  const rows = errors.slice(0, 100).map((error) => `<tr>
    <td class="num">${integer.format(error.installs)}</td>
    <td class="num">${integer.format(error.times)}</td>
    <td><span class="tag">${error.source === "client" ? "页面" : "服务端"}</span></td>
    <td class="error-main">
      <div><strong>${escapeHtml(error.kind)}</strong> ${escapeHtml(error.message.split("\n", 1)[0])}</div>
      ${error.message.includes("\n") ? `<pre>${escapeHtml(error.message.slice(error.message.indexOf("\n") + 1))}</pre>` : ""}
      ${error.where ? `<div class="muted small">${escapeHtml(error.where)}</div>` : ""}
      ${error.stack ? `<details><summary>调用栈</summary><pre>${escapeHtml(error.stack)}</pre></details>` : ""}
    </td>
    <td class="small">${escapeHtml(error.versions.join(", "))}</td>
    <td class="small">${escapeHtml(error.lastDay)}</td>
  </tr>`).join("");
  return `<table class="errors"><thead><tr><th class="num">影响人数</th><th class="num">次数</th><th>来源</th><th>错误</th><th>版本</th><th>最近</th></tr></thead><tbody>${rows}</tbody></table>`;
}

const STYLE = `
.viz-root {
  color-scheme: light;
  --surface-0: #f6f6f4; --surface-1: #ffffff; --border: #e4e4e0;
  --text-primary: #191919; --text-secondary: #666666; --grid: #ececea;
  --series-1: #257de0; --meter-track: #ececea;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --surface-0: #111111; --surface-1: #191919; --border: #2c2c2c;
    --text-primary: #efefef; --text-secondary: #9c9c9c; --grid: #2a2a2a;
    --series-1: #338ced; --meter-track: #2a2a2a;
  }
}
* { box-sizing: border-box; }
body { margin: 0; }
.viz-root { background: var(--surface-0); color: var(--text-primary); font: 14px/1.5 -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif; min-height: 100vh; padding: 28px 24px 60px; }
main { max-width: 1040px; margin: 0 auto; }
h1 { font-size: 22px; margin: 0 0 4px; }
h2 { font-size: 16px; margin: 0 0 12px; }
h3 { font-size: 13px; margin: 0 0 8px; color: var(--text-secondary); font-weight: 600; }
.sub, .muted { color: var(--text-secondary); }
.small { font-size: 12px; }
section { background: var(--surface-1); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; margin-top: 16px; }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-top: 20px; }
.kpi { background: var(--surface-1); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
.kpi-label { color: var(--text-secondary); font-size: 12px; }
.kpi-value { font-size: 26px; font-weight: 650; font-variant-numeric: tabular-nums; margin-top: 2px; }
.kpi-note { color: var(--text-secondary); font-size: 12px; }
.charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 16px; }
.charts section { margin-top: 16px; }
.chart-wrap { position: relative; }
.chart { width: 100%; height: auto; display: block; overflow: visible; }
.chart .grid { stroke: var(--grid); stroke-width: 1; }
.chart .tick { fill: var(--text-secondary); font-size: 11px; font-variant-numeric: tabular-nums; }
.chart .line { fill: none; stroke: var(--series-1); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.chart .end-dot, .chart .hover-dot { fill: var(--series-1); stroke: var(--surface-1); stroke-width: 2; }
.chart .crosshair { stroke: var(--text-secondary); stroke-width: 1; stroke-dasharray: 3 3; }
.chart .hit, .chart .bar-hit { fill: transparent; }
.chart .bar-fill { fill: var(--series-1); }
.chart .bar:hover .bar-fill, .chart .bar:focus .bar-fill { opacity: .8; }
.chart .bar:focus { outline: none; }
.tooltip { position: absolute; pointer-events: none; background: var(--surface-1); color: var(--text-primary); border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 12px; box-shadow: 0 4px 16px rgba(0,0,0,.12); white-space: nowrap; transform: translate(-50%, calc(-100% - 10px)); }
.tooltip strong { font-size: 14px; font-variant-numeric: tabular-nums; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th { text-align: left; color: var(--text-secondary); font-weight: 600; font-size: 12px; padding: 6px 8px; border-bottom: 1px solid var(--border); }
td { padding: 7px 8px; border-bottom: 1px solid var(--grid); vertical-align: top; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
th.num { text-align: right; }
.share { white-space: nowrap; }
.share .num { display: inline-block; min-width: 40px; }
.meter { display: inline-block; width: 120px; height: 6px; border-radius: 3px; background: var(--meter-track); margin-right: 8px; vertical-align: middle; overflow: hidden; }
.meter span { display: block; height: 100%; background: var(--series-1); border-radius: 3px; }
.feature-label { margin-right: 8px; }
code { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text-secondary); }
.dists { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; }
.dist .meter { width: 70px; }
.tag { font-size: 11px; border: 1px solid var(--border); border-radius: 999px; padding: 1px 8px; color: var(--text-secondary); white-space: nowrap; }
.error-main { max-width: 520px; word-break: break-word; }
pre { font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; color: var(--text-secondary); margin: 6px 0 0; }
details summary { cursor: pointer; color: var(--text-secondary); font-size: 12px; }
.table-view { margin-top: 10px; }
.table-view table { margin-top: 8px; }
.empty { text-align: center; padding: 60px 20px; }
`;

const SCRIPT = `
(() => {
  const series = JSON.parse(document.getElementById("report-series").textContent);
  const fmt = new Intl.NumberFormat("zh-CN");
  const labels = { dau: "日活", newInstalls: "新增安装" };
  function tip(wrap) {
    let el = wrap.querySelector(".tooltip");
    if (!el) {
      el = document.createElement("div");
      el.className = "tooltip";
      el.hidden = true;
      wrap.appendChild(el);
    }
    return el;
  }
  function show(wrap, svg, x, y, point, key) {
    const el = tip(wrap);
    el.textContent = "";
    const value = document.createElement("strong");
    value.textContent = fmt.format(point[key]);
    el.append(value, document.createTextNode(" " + labels[key] + " · " + point.day));
    const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
    el.style.left = x * scale + "px";
    el.style.top = y * scale + "px";
    el.hidden = false;
  }
  for (const svg of document.querySelectorAll("svg.chart")) {
    const wrap = svg.parentElement;
    const key = svg.dataset.key;
    if (svg.dataset.kind === "line") {
      const left = Number(svg.dataset.left), step = Number(svg.dataset.step), count = Number(svg.dataset.count);
      const hair = svg.querySelector(".crosshair"), dot = svg.querySelector(".hover-dot"), hit = svg.querySelector(".hit");
      const path = svg.querySelector(".line");
      const pts = path.getAttribute("d").slice(1).split("L").map((p) => p.split(",").map(Number));
      const move = (event) => {
        const box = svg.getBoundingClientRect();
        const vx = (event.clientX - box.left) * (svg.viewBox.baseVal.width / box.width);
        const index = count === 1 ? 0 : Math.max(0, Math.min(count - 1, Math.round((vx - left) / step)));
        const [x, y] = pts[index];
        hair.setAttribute("x1", x); hair.setAttribute("x2", x); hair.setAttribute("visibility", "visible");
        dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.setAttribute("visibility", "visible");
        show(wrap, svg, x, y, series[index], key);
      };
      hit.addEventListener("pointermove", move);
      hit.addEventListener("pointerleave", () => {
        hair.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); tip(wrap).hidden = true;
      });
    } else {
      for (const bar of svg.querySelectorAll(".bar")) {
        const index = Number(bar.dataset.index);
        const showBar = () => {
          const hit = bar.querySelector(".bar-hit");
          const fill = bar.querySelector(".bar-fill");
          const x = Number(hit.getAttribute("x")) + Number(hit.getAttribute("width")) / 2;
          const y = fill ? fill.getBBox().y : Number(hit.getAttribute("y")) + Number(hit.getAttribute("height"));
          show(wrap, svg, x, y, series[index], key);
        };
        bar.addEventListener("pointerenter", showBar);
        bar.addEventListener("focus", showBar);
        bar.addEventListener("pointerleave", () => { tip(wrap).hidden = true; });
        bar.addEventListener("blur", () => { tip(wrap).hidden = true; });
      }
    }
  }
})();
`;

function page(body, title) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body><div class="viz-root"><main>${body}</main></div></body>
</html>
`;
}

export function renderReportHtml(model, { source = "" } = {}) {
  const title = "Pi Agent 使用报表";
  if (model.empty) {
    return page(`<h1>${title}</h1><section class="empty"><p>还没有收到任何上报数据。</p>
      <p class="muted small">新版本发布后，用户使用的第二天才会出现第一批数据。${source ? `数据目录：${escapeHtml(source)}` : ""}</p></section>`, title);
  }
  const k = model.kpis;
  const generated = new Date(model.generatedAt).toLocaleString("zh-CN", { hour12: false });
  // JSON in a <script type="application/json">: "<" escaped so no value can close the tag.
  const seriesJson = JSON.stringify(model.series).replace(/</g, "\\u003c");
  const body = `
    <h1>${title}</h1>
    <div class="sub">${model.startDay} 至 ${model.endDay}（${model.windowDays} 天）· 生成于 ${escapeHtml(generated)}${source ? ` · 数据：${escapeHtml(source)}` : ""}</div>
    <div class="sub small">活跃 = 当天打开过应用页面或发送过提示词。日期为用户本地日期；只统计开启了「发送错误报告与使用情况」的安装。</div>

    <div class="kpis">
      ${kpi("最近一天日活", integer.format(k.latestDau), model.endDay)}
      ${kpi("近 7 天平均日活", decimal.format(k.avgDau7))}
      ${kpi("近 7 天活跃安装", integer.format(k.wau), "周活")}
      ${kpi(`近 ${model.windowDays} 天活跃安装`, integer.format(k.windowActive))}
      ${kpi("累计安装", integer.format(k.totalInstalls), `近 7 天新增 ${integer.format(k.newInstalls7)}`)}
      ${kpi("近 7 天报错安装", integer.format(k.errorInstalls7))}
    </div>

    <div class="charts">
      <section><h2>日活</h2><div class="chart-wrap">${lineChart(model.series, "dau", "每日活跃安装数")}</div>${seriesTable(model.series)}</section>
      <section><h2>每日新增安装</h2><p class="muted small">安装第一次出现在数据里的日期；数据开始那天包含所有老用户。</p><div class="chart-wrap">${barChart(model.series, "newInstalls", "每日新增安装数")}</div></section>
    </div>

    <section><h2>功能使用分布</h2><p class="muted small">近 ${model.windowDays} 天；占比的分母是这段时间的活跃安装数。</p>${featureTable(model.features)}</section>

    <section><h2>近 7 天活跃安装的环境</h2><div class="dists">
      ${distribution("版本", model.versions)}
      ${distribution("系统", model.platforms)}
      ${distribution("形态", model.channels.map((item) => ({ ...item, name: item.name === "desktop" ? "桌面版" : item.name === "web" ? "Web 服务" : item.name })))}
    </div></section>

    <section><h2>错误（按影响人数）</h2><p class="muted small">近 ${model.windowDays} 天；已在用户电脑上脱敏。</p>${errorTable(model.errors)}</section>

    <script type="application/json" id="report-series">${seriesJson}</script>
    <script>${SCRIPT}</script>`;
  return page(body, title);
}
