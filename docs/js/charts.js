// Hand-built SVG charts. No libraries, so the site works offline once loaded
// and every mark follows the same rules:
//  - thin 2px lines, 4px rounded bar ends on the baseline side away from zero,
//    2px surface gaps between adjacent fills
//  - hairline solid grid, one y-axis only
//  - a legend for 2+ series, direct end-labels when there are 4 or fewer
//  - crosshair + tooltip on lines, per-mark tooltip on bars, keyboard reachable
//  - every chart can flip to a table (and download it as CSV)
import { h, s, fmt, simTime, toCSV, download } from "./util.js";

/* ------------------------------------------------------------------ tooltip */
const tip = () => document.getElementById("tooltip");

export function showTip(html, x, y) {
  const t = tip();
  t.innerHTML = html;
  t.hidden = false;
  const r = t.getBoundingClientRect();
  let left = x + 14, top = y + 14;
  if (left + r.width > innerWidth - 8) left = x - r.width - 14;
  if (top + r.height > innerHeight - 8) top = y - r.height - 14;
  t.style.left = `${Math.max(8, left)}px`;
  t.style.top = `${Math.max(8, top)}px`;
}
export function hideTip() { tip().hidden = true; }

function tipHTML(title, rows) {
  const esc = (v) => String(v).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  return `<div class="tt-title">${esc(title)}</div>` + rows.map((r) =>
    `<div class="tt-row">${r.color ? `<span class="swatch${r.line ? " line" : ""}" style="background:${r.color}"></span>` : ""}` +
    `<span class="k">${esc(r.name)}</span><span class="v">${esc(r.value)}</span></div>`).join("");
}

/* ------------------------------------------------------------------ scales */
export function niceTicks(lo, hi, count = 5) {
  if (!(hi > lo)) { hi = lo + 1; }
  const span = hi - lo;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const nlo = Math.floor(lo / step + 1e-9) * step;
  const nhi = Math.ceil(hi / step - 1e-9) * step;
  const ticks = [];
  for (let v = nlo; v <= nhi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo: nlo, hi: nhi, ticks };
}

function timeTicks(lo, hi, maxTicks) {
  const steps = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400];
  const span = Math.max(1, hi - lo);
  let step = steps.find((st) => span / st <= maxTicks) || steps[steps.length - 1];
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

const textWidth = (str, px = 11) => String(str).length * px * 0.6;

function roundTopPath(x, y, w, hgt, r) {
  r = Math.max(0, Math.min(r, w / 2, hgt));
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
}
function roundRightPath(x, y, w, hgt, r) {
  r = Math.max(0, Math.min(r, hgt / 2, w));
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt - r}Q${x + w},${y + hgt} ${x + w - r},${y + hgt}H${x}Z`;
}

export function legendEl(items, kind = "box") {
  return h("div", { class: "legend" }, items.map((it) =>
    h("span", null, h("span", { class: `swatch${kind === "line" ? " line" : ""}`, style: { background: it.color } }), it.name)));
}

function emptyChart(el, height, msg = "No data yet") {
  const svg = s("svg", { viewBox: `0 0 400 ${height}`, height, preserveAspectRatio: "none" });
  el.append(h("div", { class: "empty-state", style: { padding: `${Math.max(16, height / 2 - 20)}px 0` } }, msg));
  return svg;
}

/* --------------------------------------------------------------- line chart */
/**
 * series: [{ name, color, points: [[x, y], ...], band?: [[x, lo, hi], ...] }]
 * options: height, yMin, yMax, xFormat, yFormat, markers [{x, label}], refs [{y, label}],
 *          compact, legend (default auto), directLabels (default: <= 4 series), xTitle
 */
export function lineChart(el, o) {
  el.innerHTML = "";
  const series = o.series.filter((sr) => sr.points.length);
  const H = o.height || 240;
  const xFormat = o.xFormat || simTime;
  const yFormat = o.yFormat || fmt;
  const columns = [o.xTitle || "Sim time", ...o.series.map((sr) => sr.name)];

  if (!series.length) { emptyChart(el, H); return { columns, rows: [] }; }

  const showLegend = o.legend ?? series.length >= 2;
  if (showLegend) el.append(legendEl(series, "line"));
  const direct = o.directLabels ?? (series.length <= 4 && series.length >= 1 && !o.compact);

  const W = Math.max(200, el.clientWidth || 600);
  let xLo = Infinity, xHi = -Infinity, yLo = Infinity, yHi = -Infinity;
  for (const sr of series) {
    for (const [x, y] of sr.points) { xLo = Math.min(xLo, x); xHi = Math.max(xHi, x); if (y != null) { yLo = Math.min(yLo, y); yHi = Math.max(yHi, y); } }
    if (sr.band) for (const [, lo, hi] of sr.band) { yLo = Math.min(yLo, lo); yHi = Math.max(yHi, hi); }
  }
  for (const r of o.refs || []) { yLo = Math.min(yLo, r.y); yHi = Math.max(yHi, r.y); }
  if (o.yMin != null) yLo = o.yMin; else if (yLo >= 0 && o.zero !== false) yLo = 0;
  if (o.yMax != null) yHi = Math.max(o.yMax, o.clampMax ? -Infinity : yHi);
  if (o.clampMax && o.yMax != null) yHi = o.yMax;
  if (xHi === xLo) xHi = xLo + 1;
  const yt = niceTicks(yLo, yHi === yLo ? yLo + 1 : yHi, o.compact ? 3 : 5);
  if (o.yMin != null) yt.lo = o.yMin;
  if (o.clampMax && o.yMax != null) yt.hi = o.yMax;
  yt.ticks = yt.ticks.filter((t) => t >= yt.lo - 1e-9 && t <= yt.hi + 1e-9);

  const labelW = direct ? Math.max(...series.map((sr) => textWidth(sr.name, 12))) + 14 : 0;
  const m = {
    t: o.markers && o.markers.length ? 18 : 8,
    r: direct ? labelW + 6 : 10,
    b: 22,
    l: Math.max(...yt.ticks.map((t) => textWidth(yFormat(t)))) + 10,
  };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const X = (x) => m.l + ((x - xLo) / (xHi - xLo)) * pw;
  const Y = (y) => m.t + ph - ((y - yt.lo) / (yt.hi - yt.lo)) * ph;

  const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": o.ariaLabel || "Line chart" });

  // grid + y ticks
  for (const t of yt.ticks) {
    svg.append(s("line", { class: t === yt.lo ? "baseline" : "gridline", x1: m.l, x2: m.l + pw, y1: Y(t), y2: Y(t) }));
    svg.append(s("text", { x: m.l - 6, y: Y(t) + 4, "text-anchor": "end" }, yFormat(t)));
  }
  // x ticks
  const xticks = o.xTicks ? o.xTicks(xLo, xHi, Math.max(2, Math.floor(pw / 80)))
    : (o.compact ? [xLo, xHi] : timeTicks(xLo, xHi, Math.max(2, Math.floor(pw / 70))));
  for (const t of xticks) {
    const anchor = o.compact ? (t === xLo ? "start" : "end") : "middle";
    svg.append(s("text", { x: X(t), y: H - 6, "text-anchor": anchor }, xFormat(t)));
  }

  // reference lines (e.g. starting value)
  for (const r of o.refs || []) {
    svg.append(s("line", { class: "ref-line", x1: m.l, x2: m.l + pw, y1: Y(r.y), y2: Y(r.y) }));
    if (r.label) svg.append(s("text", { x: m.l + 4, y: Y(r.y) - 4 }, r.label));
  }

  // event markers
  let lastMarkerX = -Infinity;
  for (const mk of o.markers || []) {
    if (mk.x < xLo || mk.x > xHi) continue;
    const x = X(mk.x);
    svg.append(s("line", { class: "marker-line", x1: x, x2: x, y1: m.t - 2, y2: m.t + ph }));
    if (x - lastMarkerX > 70) {
      svg.append(s("text", { x: Math.min(x + 3, W - textWidth(mk.label) - 2), y: m.t - 6, class: "ink" }, mk.label));
      lastMarkerX = x;
    }
  }

  // bands then lines
  for (const sr of series) {
    if (sr.band && sr.band.length > 1) {
      const top = sr.band.map(([x, , hi]) => `${X(x)},${Y(hi)}`);
      const bot = sr.band.slice().reverse().map(([x, lo]) => `${X(x)},${Y(lo)}`);
      svg.append(s("path", { d: `M${top.join("L")}L${bot.join("L")}Z`, fill: sr.color, opacity: 0.16, stroke: "none" }));
    }
  }
  for (const sr of series) {
    const pts = sr.points.filter(([, y]) => y != null);
    if (pts.length === 1) {
      svg.append(s("circle", { cx: X(pts[0][0]), cy: Y(pts[0][1]), r: 4, fill: sr.color, stroke: "var(--surface)", "stroke-width": 2 }));
    } else {
      svg.append(s("path", {
        d: "M" + pts.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join("L"),
        fill: "none", stroke: sr.color, "stroke-width": sr.width || 2, "stroke-linejoin": "round", "stroke-linecap": "round",
      }));
    }
  }

  // direct labels at the line ends, nudged apart so they never overlap
  if (direct) {
    const labs = series.map((sr) => {
      const pts = sr.points.filter(([, y]) => y != null);
      const [x, y] = pts[pts.length - 1];
      return { sr, x: X(x), y: Y(y), ty: Y(y) };
    }).sort((a, b) => a.y - b.y);
    for (let i = 1; i < labs.length; i++) if (labs[i].ty - labs[i - 1].ty < 14) labs[i].ty = labs[i - 1].ty + 14;
    const over = labs.length ? labs[labs.length - 1].ty - (m.t + ph) : 0;
    if (over > 0) for (const l of labs) l.ty -= over;
    for (const l of labs) {
      svg.append(s("text", { x: m.l + pw + 8, y: l.ty + 4, class: "lbl" }, l.sr.name));
    }
  }

  // hover layer: crosshair + dots + tooltip
  const xsSet = new Set();
  for (const sr of series) for (const [x] of sr.points) xsSet.add(x);
  const xs = [...xsSet].sort((a, b) => a - b);
  const lookup = series.map((sr) => new Map(sr.points.map(([x, y]) => [x, y])));
  const bandLookup = series.map((sr) => sr.band ? new Map(sr.band.map(([x, lo, hi]) => [x, [lo, hi]])) : null);
  const hover = s("g", { style: "pointer-events:none", display: "none" });
  const cross = s("line", { class: "crosshair", y1: m.t, y2: m.t + ph });
  hover.append(cross);
  const dots = series.map((sr) => { const c = s("circle", { r: 4, fill: sr.color, stroke: "var(--surface)", "stroke-width": 2 }); hover.append(c); return c; });
  svg.append(hover);
  const hit = s("rect", { class: "hit", x: m.l, y: 0, width: pw, height: H, tabindex: 0, "aria-label": "Chart data: use arrow keys to step through points" });
  svg.append(hit);
  let cur = -1;
  const showAt = (i, cx, cy) => {
    if (i < 0 || i >= xs.length) return;
    cur = i;
    const x = xs[i];
    hover.setAttribute("display", "inline");
    cross.setAttribute("x1", X(x)); cross.setAttribute("x2", X(x));
    const rows = [];
    series.forEach((sr, k) => {
      const y = lookup[k].get(x);
      if (y == null) { dots[k].setAttribute("visibility", "hidden"); return; }
      dots[k].setAttribute("visibility", "visible");
      dots[k].setAttribute("cx", X(x)); dots[k].setAttribute("cy", Y(y));
      const b = bandLookup[k] && bandLookup[k].get(x);
      rows.push({ name: sr.name, color: sr.color, line: true, value: yFormat(y) + (b && o.bandLabel ? `  (${o.bandLabel} ${yFormat(b[0])}–${yFormat(b[1])})` : ""), raw: y });
    });
    if (o.sortTooltip !== false) rows.sort((a, b) => b.raw - a.raw);
    const mk = (o.markers || []).filter((m2) => Math.abs(m2.x - x) <= (o.markerSnap || 5)).map((m2) => ({ name: "Event", value: m2.label }));
    if (cx == null) { const r = svg.getBoundingClientRect(); cx = r.left + X(x); cy = r.top + m.t + 10; }
    showTip(tipHTML(`${o.xTitle || "Sim time"} ${xFormat(x)}`, [...rows, ...mk]), cx, cy);
  };
  const nearest = (evt) => {
    const r = svg.getBoundingClientRect();
    const px = ((evt.clientX - r.left) / r.width) * W;
    const xv = xLo + ((px - m.l) / pw) * (xHi - xLo);
    let best = 0, bd = Infinity;
    for (let i = 0; i < xs.length; i++) { const d = Math.abs(xs[i] - xv); if (d < bd) { bd = d; best = i; } }
    return best;
  };
  hit.addEventListener("pointermove", (e) => showAt(nearest(e), e.clientX, e.clientY));
  hit.addEventListener("pointerleave", () => { hover.setAttribute("display", "none"); hideTip(); });
  hit.addEventListener("focus", () => showAt(cur < 0 ? xs.length - 1 : cur));
  hit.addEventListener("blur", () => { hover.setAttribute("display", "none"); hideTip(); });
  hit.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") { showAt(Math.min(xs.length - 1, cur + 1)); e.preventDefault(); }
    if (e.key === "ArrowLeft") { showAt(Math.max(0, cur - 1)); e.preventDefault(); }
  });
  if (o.onClick) hit.addEventListener("click", (e) => o.onClick(xs[nearest(e)]));

  el.append(h("div", { class: "chart" }, svg));

  const rows = xs.map((x, i) => [xFormat(x), ...o.series.map((sr) => {
    const k = series.indexOf(sr);
    const v = k >= 0 ? lookup[k].get(x) : null;
    return v == null ? "" : +(+v).toFixed(4);
  })]);
  return { columns, rows };
}

/* ------------------------------------------------------- stacked bar chart */
/**
 * x: [time, ...] (the END of each interval), series: [{ name, color, values: [...] }]
 * Many intervals are merged so bars never get thinner than ~5px.
 */
export function stackedBars(el, o) {
  el.innerHTML = "";
  const H = o.height || 240;
  const xFormat = o.xFormat || simTime;
  const yFormat = o.yFormat || fmt;
  const columns = [o.xTitle || "Interval ending", ...o.series.map((sr) => sr.name), "Total"];
  let x = o.x.slice();
  let series = o.series.map((sr) => ({ ...sr, values: sr.values.slice() }));
  if (!x.length || !series.length) { emptyChart(el, H); return { columns, rows: [] }; }

  const W = Math.max(200, el.clientWidth || 600);
  const maxBars = Math.max(8, Math.floor((W - 60) / 7));
  let groupInfo = null;
  if (x.length > maxBars) {
    const k = Math.ceil(x.length / maxBars);
    const nx = [], starts = [];
    for (let i = 0; i < x.length; i += k) { nx.push(x[Math.min(i + k - 1, x.length - 1)]); starts.push(i === 0 ? (o.start ?? 0) : x[i - 1]); }
    series = series.map((sr) => {
      const v = [];
      for (let i = 0; i < sr.values.length; i += k) v.push(sr.values.slice(i, i + k).reduce((a, b) => a + (b || 0), 0));
      return { ...sr, values: v };
    });
    groupInfo = starts;
    x = nx;
  }
  const totals = x.map((_, i) => series.reduce((a, sr) => a + (sr.values[i] || 0), 0));
  const visible = series.filter((sr) => sr.values.some((v) => v > 0));
  if (visible.length >= 2 || o.legendAlways) el.append(legendEl(visible.length ? visible : series));

  const yt = niceTicks(0, Math.max(1, ...totals), 4);
  const m = { t: 8, r: 8, b: 22, l: Math.max(...yt.ticks.map((t) => textWidth(yFormat(t)))) + 10 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const Y = (v) => m.t + ph - (v / yt.hi) * ph;
  const band = pw / x.length;
  const bw = Math.max(1, band - 2);
  const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": o.ariaLabel || "Stacked bar chart" });
  for (const t of yt.ticks) {
    svg.append(s("line", { class: t === 0 ? "baseline" : "gridline", x1: m.l, x2: m.l + pw, y1: Y(t), y2: Y(t) }));
    svg.append(s("text", { x: m.l - 6, y: Y(t) + 4, "text-anchor": "end" }, yFormat(t)));
  }
  const every = Math.max(1, Math.ceil(x.length / Math.max(2, Math.floor(pw / 70))));
  x.forEach((xv, i) => {
    if (i % every === 0) svg.append(s("text", { x: m.l + band * i + band / 2, y: H - 6, "text-anchor": "middle" }, xFormat(xv)));
  });
  const hl = s("rect", { fill: "var(--ink)", opacity: 0, y: m.t, height: ph, width: band, rx: 3 });
  svg.append(hl);
  x.forEach((xv, i) => {
    let acc = 0;
    const segs = series.map((sr) => ({ sr, v: sr.values[i] || 0 })).filter((sg) => sg.v > 0);
    segs.forEach((sg, k) => {
      const y0 = Y(acc), y1 = Y(acc + sg.v);
      acc += sg.v;
      const gap = k < segs.length - 1 ? 2 : 0; // surface gap above every segment except the top one
      const top = y1 + (k === segs.length - 1 ? 0 : gap);
      const hgt = Math.max(0.5, y0 - top - (k > 0 ? 0 : 0));
      const bx = m.l + band * i + (band - bw) / 2;
      if (k === segs.length - 1 && bw >= 6) svg.append(s("path", { d: roundTopPath(bx, top, bw, hgt, 4), fill: sg.sr.color }));
      else svg.append(s("rect", { x: bx, y: top, width: bw, height: hgt, fill: sg.sr.color }));
    });
  });
  const hit = s("rect", { class: "hit", x: m.l, y: 0, width: pw, height: H, tabindex: 0, "aria-label": "Bars: use arrow keys" });
  svg.append(hit);
  let cur = -1;
  const showAt = (i, cx, cy) => {
    if (i < 0 || i >= x.length) return;
    cur = i;
    hl.setAttribute("x", m.l + band * i); hl.setAttribute("opacity", 0.06);
    const from = groupInfo ? groupInfo[i] : (i > 0 ? x[i - 1] : (o.start ?? 0));
    const rows = series.filter((sr) => (sr.values[i] || 0) > 0).map((sr) => ({ name: sr.name, color: sr.color, value: yFormat(sr.values[i]) }));
    rows.push({ name: "Total", value: yFormat(totals[i]) });
    if (cx == null) { const r = svg.getBoundingClientRect(); cx = r.left + m.l + band * i + band / 2; cy = r.top + m.t + 10; }
    showTip(tipHTML(`${xFormat(from)} – ${xFormat(x[i])}`, rows), cx, cy);
  };
  const idx = (e) => { const r = svg.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; return Math.min(x.length - 1, Math.max(0, Math.floor((px - m.l) / band))); };
  hit.addEventListener("pointermove", (e) => showAt(idx(e), e.clientX, e.clientY));
  const off = () => { hl.setAttribute("opacity", 0); hideTip(); };
  hit.addEventListener("pointerleave", off);
  hit.addEventListener("blur", off);
  hit.addEventListener("focus", () => showAt(cur < 0 ? x.length - 1 : cur));
  hit.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") { showAt(Math.min(x.length - 1, cur + 1)); e.preventDefault(); }
    if (e.key === "ArrowLeft") { showAt(Math.max(0, cur - 1)); e.preventDefault(); }
  });
  el.append(h("div", { class: "chart" }, svg));
  const rows = x.map((xv, i) => [xFormat(xv), ...series.map((sr) => sr.values[i] || 0), totals[i]]);
  return { columns, rows };
}

/* ------------------------------------------------- horizontal (ranked) bars */
/**
 * rows: [{ label, color?, value } | { label, segments: [{ name, color, value }] }]
 */
export function hBars(el, o) {
  el.innerHTML = "";
  const yFormat = o.yFormat || fmt;
  const items = o.rows.map((r) => ({ ...r, segments: r.segments || [{ name: r.label, color: r.color, value: r.value }] }))
    .map((r) => ({ ...r, total: r.segments.reduce((a, sg) => a + (sg.value || 0), 0) }));
  const columns = [o.labelTitle || "Item", ...(o.segmentNames || ["Value"]), ...(o.segmentNames ? ["Total"] : [])];
  if (!items.length || items.every((r) => r.total === 0)) { emptyChart(el, 80, o.emptyText || "Nothing yet"); return { columns, rows: [] }; }
  if (o.legend) el.append(legendEl(o.legend));
  const W = Math.max(200, el.clientWidth || 500);
  const rowH = 30, barH = 14;
  const labW = Math.min(W * 0.4, Math.max(...items.map((r) => textWidth(r.label, 12))) + 22);
  const valW = Math.max(...items.map((r) => textWidth(yFormat(r.total), 12))) + 10;
  const pw = W - labW - valW;
  const max = Math.max(...items.map((r) => r.total), 1);
  const H = items.length * rowH + 4;
  const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": o.ariaLabel || "Bar chart" });
  svg.append(s("line", { class: "baseline", x1: labW, x2: labW, y1: 0, y2: H }));
  items.forEach((r, i) => {
    const cy = i * rowH + rowH / 2 + 2;
    if (r.dot) svg.append(s("rect", { x: 0, y: cy - 5, width: 10, height: 10, rx: 3, fill: r.dot }));
    svg.append(s("text", { x: r.dot ? 16 : 0, y: cy + 4, class: "lbl" }, r.label));
    let acc = 0;
    const segs = r.segments.filter((sg) => sg.value > 0);
    segs.forEach((sg, k) => {
      const x0 = labW + (acc / max) * pw;
      const w = (sg.value / max) * pw;
      acc += sg.value;
      const wv = Math.max(0.5, w - (k < segs.length - 1 ? 2 : 0));
      const shape = k === segs.length - 1 && wv >= 6
        ? s("path", { d: roundRightPath(x0, cy - barH / 2, wv, barH, 4), fill: sg.color })
        : s("rect", { x: x0, y: cy - barH / 2, width: wv, height: barH, fill: sg.color });
      svg.append(shape);
    });
    svg.append(s("text", { x: labW + (acc / max) * pw + 6, y: cy + 4, class: "ink" }, yFormat(r.total)));
    const hit = s("rect", { class: "hit", x: 0, y: i * rowH, width: W, height: rowH, tabindex: 0 });
    const show = (cx, cy2) => {
      const rows = segs.length > 1 || o.segmentNames ? [...segs.map((sg) => ({ name: sg.name, color: sg.color, value: yFormat(sg.value) })), { name: "Total", value: yFormat(r.total) }]
        : [{ name: o.valueName || "Value", value: yFormat(r.total) }];
      if (r.note) rows.push({ name: "", value: r.note });
      if (cx == null) { const b = svg.getBoundingClientRect(); cx = b.left + labW + 20; cy2 = b.top + i * rowH; }
      showTip(tipHTML(r.label, rows), cx, cy2);
    };
    hit.addEventListener("pointermove", (e) => show(e.clientX, e.clientY));
    hit.addEventListener("focus", () => show());
    hit.addEventListener("pointerleave", hideTip);
    hit.addEventListener("blur", hideTip);
    if (r.onClick) { hit.style.cursor = "pointer"; hit.addEventListener("click", r.onClick); hit.addEventListener("keydown", (e) => { if (e.key === "Enter") r.onClick(); }); }
    svg.append(hit);
  });
  el.append(h("div", { class: "chart" }, svg));
  const rows = items.map((r) => o.segmentNames
    ? [r.label, ...o.segmentNames.map((n) => (r.segments.find((sg) => sg.name === n) || {}).value || 0), r.total]
    : [r.label, r.total]);
  return { columns, rows };
}

/* --------------------------------------------------------------- histogram */
/**
 * counts: [n per bin], ghost: [n per bin] (outline, e.g. the start of the run)
 * Both are shown as a share of the population so different population sizes compare fairly.
 */
export function histogram(el, o) {
  el.innerHTML = "";
  const H = o.height || 220;
  const xFormat = o.xFormat || fmt;
  const counts = o.counts || [];
  const n = counts.length;
  const columns = o.labels ? ["Variant", "", "Now (%)", "Count", "Start (%)"] : ["Bin from", "Bin to", "Now (%)", "Count", "Start (%)"];
  if (!n) { emptyChart(el, H); return { columns, rows: [] }; }
  const tot = counts.reduce((a, b) => a + b, 0) || 1;
  const ghost = o.ghost && o.ghost.length === n ? o.ghost : null;
  const gtot = ghost ? ghost.reduce((a, b) => a + b, 0) || 1 : 1;
  const share = counts.map((c) => c / tot);
  const gshare = ghost ? ghost.map((c) => c / gtot) : null;
  el.append(legendEl([{ name: o.nowName || "Now", color: o.color }, ...(ghost ? [{ name: o.ghostName || "Start of run", color: "var(--ink-2)" }] : [])]));
  const W = Math.max(200, el.clientWidth || 500);
  const top = Math.max(...share, ...(gshare || [0]), 0.01);
  const yt = niceTicks(0, top, 4);
  const pct = (v) => `${Math.round(v * 100)}%`;
  const m = { t: 8, r: 10, b: 22, l: Math.max(...yt.ticks.map((t) => textWidth(pct(t)))) + 10 };
  const pw = W - m.l - m.r, ph = H - m.t - m.b;
  const Y = (v) => m.t + ph - (v / yt.hi) * ph;
  const band = pw / n;
  const bw = Math.max(1, band - 2);
  const edge = (i) => o.min + ((o.max - o.min) * i) / n;
  const svg = s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": o.ariaLabel || "Histogram" });
  for (const t of yt.ticks) {
    svg.append(s("line", { class: t === 0 ? "baseline" : "gridline", x1: m.l, x2: m.l + pw, y1: Y(t), y2: Y(t) }));
    svg.append(s("text", { x: m.l - 6, y: Y(t) + 4, "text-anchor": "end" }, pct(t)));
  }
  const every = Math.max(1, Math.ceil((n + 1) / Math.max(2, Math.floor(pw / 56))));
  if (o.labels) {
    // Categories (e.g. face variants): one label per bar, centred.
    const step = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 28))));
    for (let i = 0; i < n; i += step) svg.append(s("text", { x: m.l + band * (i + 0.5), y: H - 6, "text-anchor": "middle" }, o.labels[i]));
  } else {
    for (let i = 0; i <= n; i += every) svg.append(s("text", { x: m.l + band * i, y: H - 6, "text-anchor": i === 0 ? "start" : i === n ? "end" : "middle" }, xFormat(edge(i))));
  }
  share.forEach((v, i) => {
    if (v <= 0) return;
    const y = Y(v), hgt = m.t + ph - y;
    svg.append(s("path", { d: roundTopPath(m.l + band * i + 1, y, bw, hgt, bw >= 8 ? 4 : 1), fill: o.color }));
  });
  if (gshare) {
    let d = "";
    gshare.forEach((v, i) => {
      const x0 = m.l + band * i, x1 = x0 + band, y = Y(v);
      d += (i === 0 ? `M${x0},${m.t + ph}V${y}` : `V${y}`) + `H${x1}`;
    });
    d += `V${m.t + ph}`;
    svg.append(s("path", { d, fill: "none", stroke: "var(--ink)", "stroke-width": 1.5, opacity: 0.75, "stroke-linejoin": "round" }));
  }
  if (!o.labels && o.refX != null && o.refX >= o.min && o.refX <= o.max) {
    const x = m.l + ((o.refX - o.min) / (o.max - o.min)) * pw;
    svg.append(s("line", { class: "ref-line", x1: x, x2: x, y1: m.t, y2: m.t + ph }));
  }
  const hl = s("rect", { fill: "var(--ink)", opacity: 0, y: m.t, height: ph, width: band, rx: 3, style: "pointer-events:none" });
  svg.insertBefore(hl, svg.firstChild);
  const hit = s("rect", { class: "hit", x: m.l, y: 0, width: pw, height: H, tabindex: 0, "aria-label": "Histogram bins: use arrow keys" });
  svg.append(hit);
  let cur = -1;
  const showAt = (i, cx, cy) => {
    if (i < 0 || i >= n) return;
    cur = i;
    hl.setAttribute("x", m.l + band * i); hl.setAttribute("opacity", 0.06);
    const rows = [{ name: o.nowName || "Now", color: o.color, value: `${pct(share[i])} (${counts[i]})` }];
    if (gshare) rows.push({ name: o.ghostName || "Start of run", value: `${pct(gshare[i])} (${ghost[i]})` });
    if (cx == null) { const r = svg.getBoundingClientRect(); cx = r.left + m.l + band * (i + 0.5); cy = r.top + m.t + 10; }
    showTip(tipHTML(o.labels ? `Variant ${o.labels[i]}` : `${xFormat(edge(i))} – ${xFormat(edge(i + 1))}`, rows), cx, cy);
  };
  const idx = (e) => { const r = svg.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; return Math.min(n - 1, Math.max(0, Math.floor((px - m.l) / band))); };
  hit.addEventListener("pointermove", (e) => showAt(idx(e), e.clientX, e.clientY));
  const off = () => { hl.setAttribute("opacity", 0); hideTip(); };
  hit.addEventListener("pointerleave", off);
  hit.addEventListener("blur", off);
  hit.addEventListener("focus", () => showAt(cur < 0 ? 0 : cur));
  hit.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") { showAt(Math.min(n - 1, cur + 1)); e.preventDefault(); }
    if (e.key === "ArrowLeft") { showAt(Math.max(0, cur - 1)); e.preventDefault(); }
  });
  el.append(h("div", { class: "chart" }, svg));
  const rows = counts.map((c, i) => [o.labels ? o.labels[i] : +edge(i).toFixed(4), o.labels ? "" : +edge(i + 1).toFixed(4), +(share[i] * 100).toFixed(1), c, gshare ? +(gshare[i] * 100).toFixed(1) : ""]);
  return { columns, rows };
}

/* -------------------------------------------------------------- chart card */
const tableMode = new Map(); // remembers "table view" per card across re-renders

/**
 * A titled card whose body is a chart that can flip to a table.
 * render(bodyEl) draws the chart and returns { columns, rows } for the table view.
 */
export function chartCard({ key, title, sub, render, csvName, tools, className }) {
  const body = h("div", { class: "card-body" });
  const tableBtn = h("button", { class: "chip-btn", type: "button", "aria-pressed": tableMode.get(key) ? "true" : "false" }, "Table");
  const csvBtn = h("button", { class: "chip-btn", type: "button", title: "Download this data as a spreadsheet (CSV)" }, "CSV");
  const card = h("section", { class: `card ${className || ""}` },
    h("div", { class: "card-head" },
      h("div", { class: "titles" }, h("h3", null, title), sub ? h("div", { class: "sub" }, sub) : null),
      h("div", { class: "card-tools" }, tools || null, tableBtn, csvBtn)),
    body);
  let spec = { columns: [], rows: [] };
  let lastW = 0;
  const draw = () => {
    lastW = body.clientWidth;
    if (tableMode.get(key)) {
      body.innerHTML = "";
      const chartHolder = h("div", { style: { display: "none" } });
      body.append(chartHolder);
      spec = render(chartHolder) || spec;
      chartHolder.remove();
      body.append(tableEl(spec));
    } else {
      spec = render(body) || spec;
    }
  };
  tableBtn.addEventListener("click", () => {
    tableMode.set(key, !tableMode.get(key));
    tableBtn.setAttribute("aria-pressed", tableMode.get(key) ? "true" : "false");
    draw();
  });
  csvBtn.addEventListener("click", () => download(`${csvName || key}.csv`, toCSV(spec.columns, spec.rows)));
  const ro = new ResizeObserver(() => {
    if (!card.isConnected) { ro.disconnect(); return; }
    if (Math.abs(body.clientWidth - lastW) > 2) requestAnimationFrame(draw);
  });
  // Draw once the card is in the page (we need its width).
  requestAnimationFrame(() => { draw(); ro.observe(body); });
  card.redraw = draw;
  return card;
}

export function tableEl(spec, opts = {}) {
  const numeric = spec.columns.map((_, c) => spec.rows.length > 0 && spec.rows.every((r) => r[c] === "" || typeof r[c] === "number"));
  return h("div", { class: "table-wrap" },
    h("table", { class: "data" },
      h("thead", null, h("tr", null, spec.columns.map((c, i) => h("th", { class: numeric[i] ? "n" : null }, c)))),
      h("tbody", null, spec.rows.map((r, ri) => h("tr", { class: opts.onRow ? "clickable" : null, onclick: opts.onRow ? () => opts.onRow(ri) : null },
        r.map((v, i) => h("td", { class: numeric[i] ? "n" : null }, typeof v === "number" ? fmt(v) : v)))))));
}
