/*!
 * rh-chart v1.3.0  (Report Hub)
 * Native-SVG charts: histogram, scatter (with OLS fit + CI band, density mode for big n), line (time/number x, rolling overlay), pareto, box.
 * Responsive (re-renders to container width), theme-aware (CSS variables), colorblind-safe Okabe-Ito series, tooltips,
 * downsampling (LTTB for lines, 2-D binning for scatter). Models are built as SVG strings (testable without a DOM).
 * Dependencies: rh-core, rh-describe (and rh-math through it).
 *
 * API
 *   Chart.histogram(el, {values, bins:"fd", density:false, xLabel, unit, marks:{mean:true,median:true}, height}) -> handle
 *   Chart.scatter(el,   {x, y, group?:[labels], xLabel, yLabel, fit:true, maxPoints:5000, density:"auto"|true|false, height}) -> handle
 *   Chart.line(el,      {x, series:[{name,y}], xType:"number"|"time", xLabel, yLabel, rolling:{series:0,window:7}, maxPoints:1200, height}) -> handle
 *   Chart.pareto(el,    {labels, values?, categories?, counts?, xLabel, yLabel, cumulativeLabel, topN, threshold, height}) -> handle
 *   Chart.box(el,       {groups:[{name,values}] | values + group:[labels], whisker:1.5, xLabel, yLabel, height}) -> handle
 *   handle: {redraw(), destroy(), model, caption}     caption = plain-text "how drawn" sentence
 *   Pure helpers (exported for tests/reuse): niceTicks(lo,hi,target), timeTicks(lo,hi), lttb(x,y,threshold), bin2d(x,y,nx,ny,xr,yr),
 *   histogramSvg(opts,W,H) / scatterSvg(opts,W,H) / lineSvg(opts,W,H) / paretoSvg(opts,W,H) / boxSvg(opts,W,H) -> {svg, model, caption}
 *
 * Downsampling rules (always stated in the caption): scatter shows every k-th point when n > maxPoints (or a density grid when
 * n > 20,000 and density:"auto"); lines use Largest-Triangle-Three-Buckets (Steinarsson 2013) above maxPoints per series.
 * Missing values: dropped per point (scatter pairwise), broken line segments (line). Counts are in the caption.
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-describe")) throw new Error("rh-chart requires rh-core and rh-describe");
  var D = RH.get("rh-describe"), esc = RH.escapeHtml;

  var CSS = ".rhc{position:relative;width:100%;font:12px var(--mono,ui-monospace,Consolas,monospace);color:var(--muted,#93a3b8)}" +
    ".rhc svg{display:block;width:100%;height:auto;overflow:visible}.rhc text{fill:var(--muted,#93a3b8);font:11px var(--mono,ui-monospace,Consolas,monospace)}" +
    ".rhc .gl{stroke:var(--grid,rgba(147,163,184,.14));stroke-width:1}.rhc .ax{stroke:var(--line-2,#33425a);stroke-width:1}" +
    ".rhc .lgd{display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font:12px var(--sans,system-ui);color:var(--muted,#93a3b8)}.rhc .lgd i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}" +
    ".rhc .cap{margin-top:8px;font:12px var(--sans,system-ui);color:var(--faint,#5e6e84)}" +
    ".rhc .tip{position:fixed;pointer-events:none;background:var(--raised,#1a2332);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);padding:5px 9px;border-radius:7px;font:12px var(--mono,monospace);z-index:50;box-shadow:0 6px 20px rgba(0,0,0,.35)}";
  function injectCss() { if (root.document && !root.document.getElementById("rh-chart-css")) { var s = root.document.createElement("style"); s.id = "rh-chart-css"; s.textContent = CSS; root.document.head.appendChild(s); } }

  var SERIES = ["#56b4e9", "#e69f00", "#009e73", "#f0e442", "#0072b2", "#d55e00", "#cc79a7"];   // Okabe-Ito
  function col(i) { return "var(--s" + ((i % 7) + 1) + "," + SERIES[i % 7] + ")"; }
  function n2(x) { return (Math.round(x * 100) / 100).toString(); }

  /* ---------- pure helpers ---------- */
  function niceNum(r, round) {
    var e = Math.floor(Math.log10(r)), f = r / Math.pow(10, e), nf;
    if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10; else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return nf * Math.pow(10, e);
  }
  function niceTicks(lo, hi, target) {
    target = target || 6; if (!(hi > lo)) { var pad = Math.abs(lo) * 0.05 || 0.5; lo -= pad; hi += pad; }
    var step = niceNum(niceNum(hi - lo, false) / (target - 1), true), a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
    for (var v = a; v <= b + step * 1e-9; v += step) t.push(+(v.toPrecision(12)));
    return { ticks: t, lo: a, hi: b, step: step };
  }
  function fmtTick(v, step) { var d = step >= 1 ? 0 : Math.min(8, Math.ceil(-Math.log10(step))); var s = v.toFixed(d); if (Math.abs(v) >= 10000) s = Number(v.toFixed(d)).toLocaleString("en-US", { maximumFractionDigits: d }); return s; }

  var HR = 3600000, DY = 86400000;
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function timeTicks(lo, hi) {
    var span = hi - lo, cands = [[HR, 0], [3 * HR, 0], [6 * HR, 0], [12 * HR, 0], [DY, 0], [2 * DY, 0], [7 * DY, 4 * DY], [14 * DY, 4 * DY], ["m", 1], ["m", 3], ["m", 6], ["y", 1], ["y", 2], ["y", 5]], pick = null, t = [], i;
    var target = span / 6;
    for (i = 0; i < cands.length; i++) { var st = cands[i][0] === "m" ? cands[i][1] * 30.4375 * DY : cands[i][0] === "y" ? cands[i][1] * 365.25 * DY : cands[i][0]; if (st >= target) { pick = cands[i]; break; } }
    if (!pick) pick = ["y", 10];
    var step = pick[0], kind = typeof step === "number" ? "ms" : step === "m" ? "month" : "year", off = pick[1];
    if (kind === "ms") { for (var v = Math.ceil((lo - off) / step) * step + off; v <= hi; v += step) t.push(v); }
    else {
      var d0 = new Date(lo), y = d0.getUTCFullYear(), mo = kind === "month" ? Math.floor(d0.getUTCMonth() / off) * off : 0, k = kind === "month" ? off : off;
      for (;;) { var v2 = kind === "month" ? Date.UTC(y, mo, 1) : Date.UTC(y, 0, 1); if (v2 > hi) break; if (v2 >= lo) t.push(v2); if (kind === "month") { mo += k; if (mo >= 12) { y += Math.floor(mo / 12); mo = mo % 12; } } else y += k; }
    }
    var fmt = kind === "ms" && step < DY ? function (ms) { var d = new Date(ms); return pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate()) + " " + pad2(d.getUTCHours()) + ":00"; }
      : kind === "year" ? function (ms) { return String(new Date(ms).getUTCFullYear()); } : function (ms) { return new Date(ms).toISOString().slice(0, 10); };
    return { ticks: t, fmt: fmt, lo: lo, hi: hi };
  }

  /* Largest-Triangle-Three-Buckets: returns indices of kept points (first and last always kept) */
  function lttb(x, y, thr) {
    var n = x.length; if (thr >= n || thr < 3) { var all = new Int32Array(n); for (var q = 0; q < n; q++) all[q] = q; return all; }
    var out = [0], every = (n - 2) / (thr - 2), a = 0;
    for (var i = 0; i < thr - 2; i++) {
      var s = Math.floor((i + 1) * every) + 1, e = Math.min(Math.floor((i + 2) * every) + 1, n), ax = 0, ay = 0, j;
      for (j = s; j < e; j++) { ax += x[j]; ay += y[j]; } ax /= (e - s); ay /= (e - s);
      var rs = Math.floor(i * every) + 1, re = Math.floor((i + 1) * every) + 1, best = -1, bi = rs;
      for (j = rs; j < re; j++) { var area = Math.abs((x[a] - ax) * (y[j] - y[a]) - (x[a] - x[j]) * (ay - y[a])) * 0.5; if (area > best) { best = area; bi = j; } }
      out.push(bi); a = bi;
    }
    out.push(n - 1); return Int32Array.from(out);
  }

  /* 2-D counts, NumPy histogram2d semantics: [lo,hi) bins, last bin closed, outside range excluded. index = ix*ny+iy */
  function bin2d(x, y, nx, ny, xr, yr) {
    var c = new Uint32Array(nx * ny), sx = (xr[1] - xr[0]) / nx, sy = (yr[1] - yr[0]) / ny;
    function idx(v, lo, hi, nb, st) {
      if (!(v >= lo && v <= hi)) return -1; var i = Math.min(nb - 1, Math.floor((v - lo) / (hi - lo) * nb));
      if (v < lo + i * st) i--; else if (i < nb - 1 && v >= lo + (i + 1) * st) i++; return i;
    }
    for (var k = 0; k < x.length; k++) { var ix = idx(x[k], xr[0], xr[1], nx, sx), iy = idx(y[k], yr[0], yr[1], ny, sy); if (ix >= 0 && iy >= 0) c[ix * ny + iy]++; }
    return c;
  }

  /* ---------- shared layout ---------- */
  function layout(W, H, yTickLabels, xLabel, yLabel) {
    var maxc = 0; yTickLabels.forEach(function (s) { if (s.length > maxc) maxc = s.length; });
    return { l: 16 + Math.round(maxc * 6.6) + (yLabel ? 16 : 0), r: 14, t: 10, b: 30 + (xLabel ? 16 : 0), W: W, H: H };
  }
  function lin(d0, d1, r0, r1) { var k = (r1 - r0) / (d1 - d0 || 1); return function (v) { return r0 + (v - d0) * k; }; }
  function axesSvg(m, xs, ys, xt, yt, xLabel, yLabel) {
    var s = "";
    yt.ticks.forEach(function (v) { var y = ys(v); s += "<line class='gl' x1='" + m.l + "' x2='" + (m.W - m.r) + "' y1='" + n2(y) + "' y2='" + n2(y) + "'/><text x='" + (m.l - 8) + "' y='" + n2(y + 4) + "' text-anchor='end'>" + esc(yt.fmt ? yt.fmt(v) : fmtTick(v, yt.step)) + "</text>"; });
    xt.ticks.forEach(function (v) { var x = xs(v); s += "<line class='gl' x1='" + n2(x) + "' x2='" + n2(x) + "' y1='" + m.t + "' y2='" + (m.H - m.b) + "' style='opacity:.5'/><text x='" + n2(x) + "' y='" + (m.H - m.b + 16) + "' text-anchor='middle'>" + esc(xt.fmt ? xt.fmt(v) : fmtTick(v, xt.step)) + "</text>"; });
    s += "<line class='ax' x1='" + m.l + "' x2='" + (m.W - m.r) + "' y1='" + (m.H - m.b) + "' y2='" + (m.H - m.b) + "'/><line class='ax' x1='" + m.l + "' x2='" + m.l + "' y1='" + m.t + "' y2='" + (m.H - m.b) + "'/>";
    if (xLabel) s += "<text x='" + n2((m.l + m.W - m.r) / 2) + "' y='" + (m.H - 4) + "' text-anchor='middle'>" + esc(xLabel) + "</text>";
    if (yLabel) s += "<text transform='rotate(-90 12 " + n2((m.t + m.H - m.b) / 2) + ")' x='12' y='" + n2((m.t + m.H - m.b) / 2) + "' text-anchor='middle'>" + esc(yLabel) + "</text>";
    return s;
  }
  function wrapSvg(W, H, label, inner) { return "<svg viewBox='0 0 " + W + " " + H + "' role='img' aria-label='" + esc(label) + "' xmlns='http://www.w3.org/2000/svg'>" + inner + "</svg>"; }
  function legendHtml(items) { return items.length ? "<div class='lgd'>" + items.map(function (it) { return "<span><i style='background:" + it.color + (it.dash ? ";opacity:.7" : "") + "'></i>" + esc(it.label) + "</span>"; }).join("") + "</div>" : ""; }
  function ftoa(x) { return x === undefined || x !== x ? "–" : (Math.abs(x) >= 1000 ? x.toFixed(0) : +x.toPrecision(4)).toString(); }

  /* ---------- histogram ---------- */
  function histogramSvg(o, W, H) {
    var h = D.histogram(o.values, o.bins === undefined ? "fd" : o.bins), nb = h.counts.length, unit = o.unit ? " (" + o.unit + ")" : "";
    var dens = !!o.density, vals = h.counts.map(function (c) { return dens ? c / (h.n * h.width) : c; }), ymax = Math.max.apply(null, vals.concat([1e-12]));
    var yt = niceTicks(0, ymax * 1.05, 5), xt = niceTicks(h.edges[0], h.edges[nb], 7), yl = o.yLabel || (dens ? "density" : "count");
    var xl = (o.xLabel || "value") + unit, m = layout(W, H, yt.ticks.map(function (v) { return fmtTick(v, yt.step); }), xl, yl);
    var xs = lin(xt.lo, xt.hi, m.l, W - m.r), ys = lin(yt.lo, yt.hi, H - m.b, m.t), s = axesSvg(m, xs, ys, xt, yt, xl, yl), i;
    for (i = 0; i < nb; i++) {
      var x0 = xs(h.edges[i]), x1 = xs(h.edges[i + 1]), y = ys(vals[i]), tip = "[" + ftoa(h.edges[i]) + ", " + ftoa(h.edges[i + 1]) + (i === nb - 1 ? "]" : ")") + " n=" + h.counts[i];
      s += "<rect data-tip='" + esc(tip) + "' x='" + n2(x0 + 0.5) + "' y='" + n2(y) + "' width='" + n2(Math.max(0.5, x1 - x0 - 1)) + "' height='" + n2(Math.max(0, H - m.b - y)) + "' rx='1.5' style='fill:" + col(0) + ";opacity:.9'/>";
    }
    var level = o.level == null ? 0.95 : o.level, pct = Math.round(level * 100), marks = o.marks || { mean: true, median: true }, leg = [{ color: col(0), label: dens ? "Density" : "Count" }], sm = D.summarize(o.values, { level: level });
    if (marks.median && sm.n) { var xm = xs(sm.median); s += "<line x1='" + n2(xm) + "' x2='" + n2(xm) + "' y1='" + m.t + "' y2='" + (H - m.b) + "' style='stroke:" + col(1) + ";stroke-width:2'/>"; leg.push({ color: col(1), label: "Median " + ftoa(sm.median) + " (" + pct + "% nominal CI [" + ftoa(sm.medianCI.lo) + ", " + ftoa(sm.medianCI.hi) + "], actual " + (100 * sm.medianCI.coverage).toFixed(1) + "%)" }); }
    if (marks.mean && sm.n) { var xa = xs(sm.mean); s += "<line x1='" + n2(xa) + "' x2='" + n2(xa) + "' y1='" + m.t + "' y2='" + (H - m.b) + "' style='stroke:" + col(5) + ";stroke-width:2;stroke-dasharray:5 4'/>"; leg.push({ color: col(5), label: "Mean " + ftoa(sm.mean) + (sm.ci ? " (" + pct + "% CI [" + ftoa(sm.ci.lo) + ", " + ftoa(sm.ci.hi) + "])" : ""), dash: 1 }); }
    var cap = "Histogram of " + (o.xLabel || "values") + ": n=" + h.n + (h.missing ? " (" + h.missing + " missing dropped)" : "") + "; " + nb + " bins by the " + h.rule + " rule (width " + ftoa(h.width) + "), bins [a,b) with the last closed" +
      (sm.n ? "; mean and median confidence intervals requested at " + pct + "% (median actual coverage " + (100 * sm.medianCI.coverage).toFixed(1) + "%)" : "") + (dens ? "; y = density (area 1)" : "") + ".";
    return { svg: wrapSvg(W, H, cap, s), legend: legendHtml(leg), caption: cap, model: { bins: nb, histogram: h, summary: sm } };
  }

  /* ---------- scatter ---------- */
  function scatterSvg(o, W, H) {
    var x = o.x, y = o.y, g = o.group, n = x.length, i, px = [], py = [], pg = [], miss = 0;
    for (i = 0; i < n; i++) { var a = x[i], b = y[i]; if (a === null || b === null || a !== a || b !== b || a === undefined || b === undefined) { miss++; continue; } px.push(+a); py.push(+b); pg.push(g ? g[i] : null); }
    var k = px.length, xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (i = 0; i < k; i++) { if (px[i] < xmin) xmin = px[i]; if (px[i] > xmax) xmax = px[i]; if (py[i] < ymin) ymin = py[i]; if (py[i] > ymax) ymax = py[i]; }
    var xt = niceTicks(xmin, xmax, 7), yt = niceTicks(ymin, ymax, 6), xl = o.xLabel || "x", yl = o.yLabel || "y";
    var m = layout(W, H, yt.ticks.map(function (v) { return fmtTick(v, yt.step); }), xl, yl), xs = lin(xt.lo, xt.hi, m.l, W - m.r), ys = lin(yt.lo, yt.hi, H - m.b, m.t), s = axesSvg(m, xs, ys, xt, yt, xl, yl);
    var maxPts = o.maxPoints || 5000, dmode = o.density === undefined ? "auto" : o.density, useDens = dmode === true || (dmode === "auto" && k > 20000), leg = [], how, shown = k, pts = [];
    if (useDens) {
      var nx = Math.max(10, Math.floor((W - m.l - m.r) / 8)), ny = Math.max(10, Math.floor((H - m.t - m.b) / 8)), c = bin2d(px, py, nx, ny, [xt.lo, xt.hi], [yt.lo, yt.hi]), mx = 0, j;
      for (j = 0; j < c.length; j++) if (c[j] > mx) mx = c[j];
      var cw = (W - m.l - m.r) / nx, ch = (H - m.t - m.b) / ny;
      for (var ix = 0; ix < nx; ix++) for (var iy = 0; iy < ny; iy++) { var cnt = c[ix * ny + iy]; if (!cnt) continue; s += "<rect data-tip='n=" + cnt + "' x='" + n2(m.l + ix * cw) + "' y='" + n2(H - m.b - (iy + 1) * ch) + "' width='" + n2(cw + 0.3) + "' height='" + n2(ch + 0.3) + "' style='fill:" + col(0) + ";opacity:" + (0.12 + 0.88 * Math.log(1 + cnt) / Math.log(1 + mx)).toFixed(3) + "'/>"; }
      how = "n=" + k + " points aggregated into a " + nx + "x" + ny + " density grid (opacity ~ log count)";
      leg.push({ color: col(0), label: "Point density (max " + mx + " per cell)" });
    } else {
      var stride = Math.max(1, Math.ceil(k / maxPts)), levels = []; if (g) { pg.forEach(function (v) { if (levels.indexOf(v) < 0) levels.push(v); }); levels.sort(); }
      var parts = [];
      for (i = 0; i < k; i += stride) {
        var ci = g ? levels.indexOf(pg[i]) : 0; pts.push(i);
        parts.push("<circle cx='" + n2(xs(px[i])) + "' cy='" + n2(ys(py[i])) + "' r='3' style='fill:" + col(ci) + ";opacity:.6'/>");
      }
      s += parts.join(""); shown = pts.length;
      how = stride > 1 ? "showing every " + stride + getOrd(stride) + " of " + k + " points (" + shown + " drawn)" : "all " + k + " points drawn";
      if (g) levels.forEach(function (lv, li) { leg.push({ color: col(li), label: String(lv) }); }); else leg.push({ color: col(0), label: "Observations" });
    }
    var level = o.level == null ? 0.95 : o.level, pct = Math.round(level * 100);
    var corr = k >= 3 ? D.correlation(px, py, { method: "pearson", level: level }) : null;
    if (corr) leg.push({ color: col(5), label: "Pearson r " + ftoa(corr.r) + (corr.ci ? " [" + ftoa(corr.ci.lo) + ", " + ftoa(corr.ci.hi) + "] (" + pct + "% CI)" : "") });
    var fit = null;
    if (o.fit !== false && k >= 3) {
      fit = D.linreg(px, py, { level: level }); var xa = xt.lo > xmin ? xmin : xmin, xb = xmax, steps = 40, up = [], lo = [];
      for (i = 0; i <= steps; i++) { var xv = xa + (xb - xa) * i / steps, bd = fit.band(xv); up.push(n2(xs(xv)) + "," + n2(ys(bd.hi))); lo.unshift(n2(xs(xv)) + "," + n2(ys(bd.lo))); }
      s += "<polygon points='" + up.concat(lo).join(" ") + "' style='fill:var(--ink,#e6edf5);opacity:.12'/><line x1='" + n2(xs(xa)) + "' y1='" + n2(ys(fit.intercept + fit.slope * xa)) + "' x2='" + n2(xs(xb)) + "' y2='" + n2(ys(fit.intercept + fit.slope * xb)) + "' style='stroke:var(--ink,#e6edf5);stroke-width:2;stroke-dasharray:6 4'/>";
      leg.push({ color: "var(--ink,#e6edf5)", label: "OLS slope " + ftoa(fit.slope) + " [" + ftoa(fit.ciSlope.lo) + ", " + ftoa(fit.ciSlope.hi) + "] (" + pct + "% CI), R² " + fit.r2.toFixed(3), dash: 1 });
    }
    var cap = "Scatter of " + yl + " vs " + xl + ": " + how + (miss ? "; " + miss + " incomplete pairs dropped" : "") +
      (corr ? "; Pearson r = " + ftoa(corr.r) + (corr.ci ? " (" + pct + "% CI [" + ftoa(corr.ci.lo) + ", " + ftoa(corr.ci.hi) + "])" : "") : "") +
      (fit ? ". Line: ordinary least squares with shaded " + pct + "% CI of the mean response (n=" + fit.n + ")." : ".");
    return { svg: wrapSvg(W, H, cap, s), legend: legendHtml(leg), caption: cap, model: { px: px, py: py, pg: pg, pts: pts, xs: xs, ys: ys, m: m, fit: fit, correlation: corr, density: useDens } };
  }
  function getOrd(n) { var t = n % 100; if (t >= 11 && t <= 13) return "th"; return ["th", "st", "nd", "rd"][Math.min(n % 10, 4)] || "th"; }

  /* ---------- line ---------- */
  function rollMean(y, w) {
    var out = new Float64Array(y.length);
    for (var i = 0; i < y.length; i++) { var s = 0, c = 0; for (var j = Math.max(0, i - w + 1); j <= i; j++) { var v = y[j]; if (v === v && v !== null) { s += v; c++; } } out[i] = c >= w ? s / c : NaN; }
    return out;
  }
  function lineSvg(o, W, H) {
    var x = o.x, time = o.xType === "time", S = o.series.map(function (s) { return { name: s.name, y: s.y }; }), maxPts = o.maxPoints || 1200, i;
    var overlays = [], notes = [];
    if (o.rolling) { var base = typeof o.rolling.series === "number" ? S[o.rolling.series] : S.filter(function (s) { return s.name === o.rolling.series; })[0]; if (base) { overlays.push({ name: base.name + " – " + o.rolling.window + "-pt rolling mean", y: rollMean(base.y, o.rolling.window), strong: true }); notes.push("rolling mean over " + o.rolling.window + " points (needs a full window)"); } }
    var all = S.map(function (s) { return { name: s.name, y: s.y, strong: false }; }).concat(overlays), xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity, downs = 0;
    var prepared = all.map(function (s) {
      var xs_ = [], ys_ = [], miss = 0;
      for (var k = 0; k < x.length; k++) { var yy = s.y[k], xx = x[k]; if (yy === null || yy !== yy || xx === null || xx !== xx) { xs_.push(NaN); ys_.push(NaN); miss++; continue; } xs_.push(+xx); ys_.push(+yy); if (xx < xmin) xmin = +xx; if (xx > xmax) xmax = +xx; if (yy < ymin) ymin = +yy; if (yy > ymax) ymax = +yy; }
      return { name: s.name, strong: s.strong, x: xs_, y: ys_, miss: miss };
    });
    var xt = time ? timeTicks(xmin, xmax) : niceTicks(xmin, xmax, 7), yt = niceTicks(o.includeZero ? Math.min(0, ymin) : ymin, ymax, 6), xl = o.xLabel || "", yl = o.yLabel || "";
    var m = layout(W, H, yt.ticks.map(function (v) { return fmtTick(v, yt.step); }), xl, yl), xlo = time ? xmin : xt.lo, xhi = time ? xmax : xt.hi;
    var xs = lin(xlo, xhi, m.l, W - m.r), ys = lin(yt.lo, yt.hi, H - m.b, m.t), s = axesSvg(m, xs, ys, xt, yt, xl, yl), leg = [];
    prepared.forEach(function (p, si) {
      var fx = [], fy = [], pos = []; for (var k = 0; k < p.x.length; k++) if (p.x[k] === p.x[k]) { fx.push(p.x[k]); fy.push(p.y[k]); pos.push(k); }
      var keep = lttb(fx, fy, maxPts); if (keep.length < fx.length) downs++;
      var d = "", prev = -2; p.kept = [];
      for (var q = 0; q < keep.length; q++) { var idx = keep[q], gap = pos[idx] !== prev + 1 && prev !== -2 && pos[idx] - prev > 1; d += (d === "" || gap ? "M" : "L") + n2(xs(fx[idx])) + " " + n2(ys(fy[idx])); prev = pos[idx]; p.kept.push([fx[idx], fy[idx]]); }
      var c = p.strong ? col(1) : col(si % 5 === 1 ? 0 : si), opacity = p.strong ? 1 : (prepared.length > S.length ? 0.5 : 1);
      s += "<path d='" + d + "' style='fill:none;stroke:" + c + ";stroke-width:" + (p.strong ? 2.6 : 1.6) + ";opacity:" + opacity + ";stroke-linejoin:round'/>"; leg.push({ color: c, label: p.name });
    });
    var cap = "Line chart of " + S.map(function (s) { return s.name; }).join(", ") + " over " + (xl || "x") + ": " + x.length + " points per series" + (downs ? "; series above " + maxPts + " points reduced with LTTB (peaks preserved)" : "") + (notes.length ? "; " + notes.join("; ") : "") +
      (prepared.some(function (p) { return p.miss; }) ? "; missing values leave gaps (" + prepared.map(function (p) { return p.name + ": " + p.miss; }).join(", ") + ")" : "") + ".";
    return { svg: wrapSvg(W, H, cap, s), legend: legendHtml(leg), caption: cap, model: { prepared: prepared, xs: xs, ys: ys, m: m, time: time } };
  }

  /* ---------- Pareto ---------- */
  function paretoData(labels, values) {
    labels = labels || [];
    values = values || null;
    var agg = [], missing = 0, total = 0;
    for (var i = 0; i < labels.length; i++) {
      var lv = labels[i], label = lv === null || lv === undefined ? null : String(lv);
      if (!label) { missing++; continue; }
      var v = values ? +values[i] : 1;
      if (!(v === v) || v === null || v === undefined) v = 0;
      if (v < 0) v = 0;
      var found = -1;
      for (var j = 0; j < agg.length; j++) if (agg[j].label === label) { found = j; break; }
      if (found < 0) agg.push({ label: label, value: v }); else agg[found].value += v;
      total += v;
    }
    agg.sort(function (a, b) { return b.value - a.value || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0); });
    var cum = 0;
    agg.forEach(function (d) { cum += d.value; d.cumulative = total > 0 ? cum / total * 100 : 0; d.share = total > 0 ? d.value / total * 100 : 0; });
    return { items: agg, total: total, missing: missing };
  }

  function paretoSvg(o, W, H) {
    var labels = o.labels || o.categories || o.category || [];
    var values = o.values || o.counts || null;
    var data = paretoData(labels, values);
    var top = +o.topN;
    if (top > 0 && data.items.length > top) data.items = data.items.slice(0, top);
    if (!data.items.length) {
      var empty = "No Pareto categories to display";
      return { svg: wrapSvg(W, H, empty, "<text x='" + (W / 2) + "' y='" + (H / 2) + "' text-anchor='middle'>" + esc(empty) + "</text>"), legend: "", caption: empty + ".", model: { items: [], total: data.total, missing: data.missing } };
    }
    // rh-chart.js — insert after paretoSvg, before "DOM mounting"
function quantile7(s, p) { var h = (s.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h); return s[lo] + (h - lo) * (s[hi] - s[lo]); }
function boxData(o) {
  var groups = o.groups, k = o.whisker == null ? 1.5 : +o.whisker, miss = 0;
  if (!groups) {
    var map = {}, order = [];
    (o.values || []).forEach(function (v, i) { var g = o.group ? o.group[i] : "All"; if (g === null || g === undefined) { miss++; return; } g = String(g); if (!map[g]) { map[g] = []; order.push(g); } map[g].push(v); });
    groups = order.map(function (g) { return { name: g, values: map[g] }; });
  }
  var items = groups.map(function (g) {
    var v = [], i, x, sum = 0;
    for (i = 0; i < g.values.length; i++) { x = g.values[i]; if (x === null || x === undefined || x !== x) { miss++; continue; } v.push(+x); sum += +x; }
    v.sort(function (a, b) { return a - b; });
    if (!v.length) return { name: String(g.name), n: 0, out: [] };
    var q1 = quantile7(v, 0.25), med = quantile7(v, 0.5), q3 = quantile7(v, 0.75), iqr = q3 - q1, fl = q1 - k * iqr, fh = q3 + k * iqr, wl = v[v.length - 1], wh = v[0], out = [];
    v.forEach(function (y) { if (y < fl || y > fh) out.push(y); else { if (y < wl) wl = y; if (y > wh) wh = y; } });
    return { name: String(g.name), n: v.length, q1: q1, med: med, q3: q3, wlo: wl, whi: wh, mean: sum / v.length, out: out };
  });
  return { items: items, k: k, missing: miss };
}
function boxSvg(o, W, H) {
  var d = boxData(o), its = d.items, shown = its.filter(function (g) { return g.n; }), xl = o.xLabel || "", yl = o.yLabel || "value";
  if (!shown.length) { var e = "No box plot data to display"; return { svg: wrapSvg(W, H, e, "<text x='" + (W / 2) + "' y='" + (H / 2) + "' text-anchor='middle'>" + esc(e) + "</text>"), legend: "", caption: e + ".", model: d }; }
  var lo = Infinity, hi = -Infinity;
  shown.forEach(function (g) { lo = Math.min(lo, g.wlo, g.out.length ? Math.min.apply(null, g.out) : Infinity); hi = Math.max(hi, g.whi, g.out.length ? Math.max.apply(null, g.out) : -Infinity); });
  var yt = niceTicks(lo, hi, 6), m = layout(W, H, yt.ticks.map(function (v) { return fmtTick(v, yt.step); }), "", yl); m.b = 42 + (xl ? 16 : 0);
  var ys = lin(yt.lo, yt.hi, H - m.b, m.t), x0 = m.l, x1 = W - m.r, bw = (x1 - x0) / its.length, bx = Math.min(64, bw * 0.6), s = "";
  yt.ticks.forEach(function (v) { var y = ys(v); s += "<line class='gl' x1='" + m.l + "' x2='" + x1 + "' y1='" + n2(y) + "' y2='" + n2(y) + "'/><text x='" + (m.l - 8) + "' y='" + n2(y + 4) + "' text-anchor='end'>" + esc(fmtTick(v, yt.step)) + "</text>"; });
  s += "<line class='ax' x1='" + m.l + "' x2='" + x1 + "' y1='" + (H - m.b) + "' y2='" + (H - m.b) + "'/><line class='ax' x1='" + m.l + "' x2='" + m.l + "' y1='" + m.t + "' y2='" + (H - m.b) + "'/>";
  its.forEach(function (g, i) {
    var cx = x0 + bw * (i + 0.5), c = col(i), lab = g.name.length > 14 ? g.name.slice(0, 13) + "…" : g.name;
    s += "<text x='" + n2(cx) + "' y='" + (H - m.b + 16) + "' text-anchor='" + (its.length > 6 ? "end" : "middle") + "'" + (its.length > 6 ? " transform='rotate(-35 " + n2(cx) + " " + (H - m.b + 16) + ")'" : "") + ">" + esc(lab) + "</text>";
    if (!g.n) return;
    var tip = g.name + " n=" + g.n + " · median " + ftoa(g.med) + " · Q1 " + ftoa(g.q1) + " · Q3 " + ftoa(g.q3) + " · whiskers [" + ftoa(g.wlo) + ", " + ftoa(g.whi) + "] · " + g.out.length + " outliers";
    s += "<line x1='" + n2(cx) + "' x2='" + n2(cx) + "' y1='" + n2(ys(g.whi)) + "' y2='" + n2(ys(g.wlo)) + "' style='stroke:" + c + ";stroke-width:1.5'/>" +
      "<line x1='" + n2(cx - bx / 4) + "' x2='" + n2(cx + bx / 4) + "' y1='" + n2(ys(g.whi)) + "' y2='" + n2(ys(g.whi)) + "' style='stroke:" + c + ";stroke-width:1.5'/>" +
      "<line x1='" + n2(cx - bx / 4) + "' x2='" + n2(cx + bx / 4) + "' y1='" + n2(ys(g.wlo)) + "' y2='" + n2(ys(g.wlo)) + "' style='stroke:" + c + ";stroke-width:1.5'/>" +
      "<rect data-tip='" + esc(tip) + "' x='" + n2(cx - bx / 2) + "' y='" + n2(ys(g.q3)) + "' width='" + n2(bx) + "' height='" + n2(Math.max(1, ys(g.q1) - ys(g.q3))) + "' rx='2' style='fill:" + c + ";opacity:.35;stroke:" + c + ";stroke-width:1.5'/>" +
      "<line x1='" + n2(cx - bx / 2) + "' x2='" + n2(cx + bx / 2) + "' y1='" + n2(ys(g.med)) + "' y2='" + n2(ys(g.med)) + "' style='stroke:var(--ink,#e6edf5);stroke-width:2.5'/>" +
      "<path data-tip='" + esc(g.name + " mean " + ftoa(g.mean)) + "' d='M" + n2(cx) + " " + n2(ys(g.mean) - 4) + "L" + n2(cx + 4) + " " + n2(ys(g.mean)) + "L" + n2(cx) + " " + n2(ys(g.mean) + 4) + "L" + n2(cx - 4) + " " + n2(ys(g.mean)) + "Z' style='fill:var(--ink,#e6edf5)'/>";
    g.out.forEach(function (y) { s += "<circle data-tip='" + esc(g.name + " outlier " + ftoa(y)) + "' cx='" + n2(cx) + "' cy='" + n2(ys(y)) + "' r='2.8' style='fill:none;stroke:" + c + ";stroke-width:1.3'/>"; });
  });
  if (xl) s += "<text x='" + n2((m.l + x1) / 2) + "' y='" + (H - 4) + "' text-anchor='middle'>" + esc(xl) + "</text>";
  s += "<text transform='rotate(-90 12 " + n2((m.t + H - m.b) / 2) + ")' x='12' y='" + n2((m.t + H - m.b) / 2) + "' text-anchor='middle'>" + esc(yl) + "</text>";
  var nOut = shown.reduce(function (a, g) { return a + g.out.length; }, 0);
  var cap = "Box plot of " + yl + " by " + (xl || "group") + ": " + shown.length + " group" + (shown.length > 1 ? "s" : "") + ", n=" + shown.reduce(function (a, g) { return a + g.n; }, 0) +
    "; box = Q1 to Q3 (linear-interpolation quantiles), bar = median, diamond = mean; whiskers reach the most extreme points within " + d.k + "×IQR of the box, " + nOut + " points beyond them drawn individually" + (d.missing ? "; " + d.missing + " missing values dropped" : "") + ".";
  return { svg: wrapSvg(W, H, cap, s), legend: legendHtml([{ color: col(0), label: "Q1–Q3" }, { color: "var(--ink,#e6edf5)", label: "Median (bar), mean (diamond)" }]), caption: cap, model: d };
}
    var threshold = o.threshold === undefined ? 80 : +o.threshold;
    if (!(threshold >= 0 && threshold <= 100)) threshold = 80;
    var ymax = Math.max.apply(null, data.items.map(function (d) { return d.value; }).concat([1e-12]));
    var yt = niceTicks(0, ymax * 1.05, 5), xl = o.xLabel || "Category", yl = o.yLabel || (values ? "Value" : "Count"), rl = o.cumulativeLabel || "Cumulative %";
    var m = { l: 16 + 14 + (yl ? 16 : 0) + 34, r: 54, t: 10, b: 42 + (xl ? 16 : 0), W: W, H: H };
    var maxc = 0; yt.ticks.forEach(function (v) { var s = fmtTick(v, yt.step); if (s.length > maxc) maxc = s.length; });
    m.l = 16 + Math.max(34, Math.round(maxc * 6.6)) + (yl ? 16 : 0);
    var ys = lin(yt.lo, yt.hi, H - m.b, m.t), pc = lin(0, 100, H - m.b, m.t), x0 = m.l, x1 = W - m.r, plotW = x1 - x0;
    var s = "";
    yt.ticks.forEach(function (v) { var y = ys(v); s += "<line class='gl' x1='" + m.l + "' x2='" + x1 + "' y1='" + n2(y) + "' y2='" + n2(y) + "'/><text x='" + (m.l - 8) + "' y='" + n2(y + 4) + "' text-anchor='end'>" + esc(fmtTick(v, yt.step)) + "</text>"; });
    [0, 25, 50, 75, 100].forEach(function (v) { var y = pc(v); s += "<text x='" + (W - m.r + 8) + "' y='" + n2(y + 4) + "' text-anchor='start'>" + v + "%</text>"; });
    s += "<line class='ax' x1='" + m.l + "' x2='" + x1 + "' y1='" + (H - m.b) + "' y2='" + (H - m.b) + "'/><line class='ax' x1='" + m.l + "' x2='" + m.l + "' y1='" + m.t + "' y2='" + (H - m.b) + "'/><line class='ax' x1='" + x1 + "' x2='" + x1 + "' y1='" + m.t + "' y2='" + (H - m.b) + "'/>";
    var ty = pc(threshold); s += "<line x1='" + m.l + "' x2='" + x1 + "' y1='" + n2(ty) + "' y2='" + n2(ty) + "' style='stroke:" + col(1) + ";stroke-width:1.5;stroke-dasharray:5 4'/>";
    var bw = plotW / data.items.length, gap = Math.min(4, bw * 0.18), linePts = [];
    data.items.forEach(function (d, i) {
      var bx = x0 + i * bw, barW = Math.max(1, bw - gap * 2), y = ys(d.value), tip = d.label + ": " + ftoa(d.value) + " (" + d.share.toFixed(1) + "%), cumulative " + d.cumulative.toFixed(1) + "%";
      s += "<rect data-tip='" + esc(tip) + "' x='" + n2(bx + gap) + "' y='" + n2(y) + "' width='" + n2(barW) + "' height='" + n2(Math.max(0, H - m.b - y)) + "' rx='1.5' style='fill:" + col(0) + ";opacity:.88'/>";
      var cx = bx + bw / 2; linePts.push([cx, pc(d.cumulative)]);
      var label = d.label.length > 14 ? d.label.slice(0, 13) + "…" : d.label;
      s += "<text x='" + n2(cx) + "' y='" + (H - m.b + 16) + "' text-anchor='end' transform='rotate(-35 " + n2(cx) + " " + (H - m.b + 16) + ")'>" + esc(label) + "</text>";
    });
    var path = "";
    linePts.forEach(function (p, i) { path += (i ? "L" : "M") + n2(p[0]) + " " + n2(p[1]) + " "; s += "<circle data-tip='" + esc(data.items[i].label + ": cumulative " + data.items[i].cumulative.toFixed(1) + "%") + "' cx='" + n2(p[0]) + "' cy='" + n2(p[1]) + "' r='3.5' style='fill:" + col(1) + ";stroke:var(--panel,#121923);stroke-width:1.5'/>"; });
    s += "<path d='" + path.trim() + "' style='fill:none;stroke:" + col(1) + ";stroke-width:2.2;stroke-linejoin:round'/>";
    if (xl) s += "<text x='" + n2((m.l + x1) / 2) + "' y='" + (H - 4) + "' text-anchor='middle'>" + esc(xl) + "</text>";
    if (yl) s += "<text transform='rotate(-90 12 " + n2((m.t + H - m.b) / 2) + ")' x='12' y='" + n2((m.t + H - m.b) / 2) + "' text-anchor='middle'>" + esc(yl) + "</text>";
    s += "<text transform='rotate(-90 " + (W - 4) + " " + n2((m.t + H - m.b) / 2) + ")' x='" + (W - 4) + "' y='" + n2((m.t + H - m.b) / 2) + "' text-anchor='middle'>" + esc(rl) + "</text>";
    var leg = [{ color: col(0), label: values ? yl : "Count" }, { color: col(1), label: rl + " (target " + threshold + "%)", dash: 1 }];
    var cap = "Pareto chart of " + xl.toLowerCase() + ": " + data.items.length + " categories shown" + (top > 0 && data.items.length === top && labels.length > top ? " (top " + top + ")" : "") + ", ordered by descending " + (values ? yl : "count") + "; cumulative percentage uses a total of " + ftoa(data.total) +
      "; " + threshold + "% reference line" + (data.missing ? "; " + data.missing + " missing categories dropped" : "") + ".";
    return { svg: wrapSvg(W, H, cap, s), legend: legendHtml(leg), caption: cap, model: { items: data.items, total: data.total, missing: data.missing, threshold: threshold } };
  }

  /* ---------- box plot ---------- */
  function quantile7(s, p) { var h = (s.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h); return s[lo] + (h - lo) * (s[hi] - s[lo]); }
  function boxData(o) {
    var groups = o.groups, k = o.whisker == null ? 1.5 : +o.whisker, miss = 0;
    if (!groups) {
      var map = {}, order = [];
      (o.values || []).forEach(function (v, i) { var g = o.group ? o.group[i] : "All"; if (g === null || g === undefined) { miss++; return; } g = String(g); if (!map[g]) { map[g] = []; order.push(g); } map[g].push(v); });
      groups = order.map(function (g) { return { name: g, values: map[g] }; });
    }
    var items = groups.map(function (g) {
      var v = [], i, x, sum = 0;
      for (i = 0; i < g.values.length; i++) { x = g.values[i]; if (x === null || x === undefined || x !== x) { miss++; continue; } v.push(+x); sum += +x; }
      v.sort(function (a, b) { return a - b; });
      if (!v.length) return { name: String(g.name), n: 0, out: [] };
      var q1 = quantile7(v, 0.25), med = quantile7(v, 0.5), q3 = quantile7(v, 0.75), iqr = q3 - q1, fl = q1 - k * iqr, fh = q3 + k * iqr, wl = v[v.length - 1], wh = v[0], out = [];
      v.forEach(function (y) { if (y < fl || y > fh) out.push(y); else { if (y < wl) wl = y; if (y > wh) wh = y; } });
      return { name: String(g.name), n: v.length, q1: q1, med: med, q3: q3, wlo: wl, whi: wh, mean: sum / v.length, out: out };
    });
    return { items: items, k: k, missing: miss };
  }
  function boxSvg(o, W, H) {
    var d = boxData(o), its = d.items, shown = its.filter(function (g) { return g.n; }), xl = o.xLabel || "", yl = o.yLabel || "value";
    if (!shown.length) { var e = "No box plot data to display"; return { svg: wrapSvg(W, H, e, "<text x='" + (W / 2) + "' y='" + (H / 2) + "' text-anchor='middle'>" + esc(e) + "</text>"), legend: "", caption: e + ".", model: d }; }
    var lo = Infinity, hi = -Infinity;
    shown.forEach(function (g) { lo = Math.min(lo, g.wlo, g.out.length ? Math.min.apply(null, g.out) : Infinity); hi = Math.max(hi, g.whi, g.out.length ? Math.max.apply(null, g.out) : -Infinity); });
    var yt = niceTicks(lo, hi, 6), m = layout(W, H, yt.ticks.map(function (v) { return fmtTick(v, yt.step); }), "", yl); m.b = 42 + (xl ? 16 : 0);
    var ys = lin(yt.lo, yt.hi, H - m.b, m.t), x0 = m.l, x1 = W - m.r, bw = (x1 - x0) / its.length, bx = Math.min(64, bw * 0.6), s = "";
    yt.ticks.forEach(function (v) { var y = ys(v); s += "<line class='gl' x1='" + m.l + "' x2='" + x1 + "' y1='" + n2(y) + "' y2='" + n2(y) + "'/><text x='" + (m.l - 8) + "' y='" + n2(y + 4) + "' text-anchor='end'>" + esc(fmtTick(v, yt.step)) + "</text>"; });
    s += "<line class='ax' x1='" + m.l + "' x2='" + x1 + "' y1='" + (H - m.b) + "' y2='" + (H - m.b) + "'/><line class='ax' x1='" + m.l + "' x2='" + m.l + "' y1='" + m.t + "' y2='" + (H - m.b) + "'/>";
    its.forEach(function (g, i) {
      var cx = x0 + bw * (i + 0.5), c = col(i), lab = g.name.length > 14 ? g.name.slice(0, 13) + "…" : g.name;
      s += "<text x='" + n2(cx) + "' y='" + (H - m.b + 16) + "' text-anchor='" + (its.length > 6 ? "end" : "middle") + "'" + (its.length > 6 ? " transform='rotate(-35 " + n2(cx) + " " + (H - m.b + 16) + ")'" : "") + ">" + esc(lab) + "</text>";
      if (!g.n) return;
      var tip = g.name + " n=" + g.n + " · median " + ftoa(g.med) + " · Q1 " + ftoa(g.q1) + " · Q3 " + ftoa(g.q3) + " · whiskers [" + ftoa(g.wlo) + ", " + ftoa(g.whi) + "] · " + g.out.length + " outliers";
      s += "<line x1='" + n2(cx) + "' x2='" + n2(cx) + "' y1='" + n2(ys(g.whi)) + "' y2='" + n2(ys(g.wlo)) + "' style='stroke:" + c + ";stroke-width:1.5'/>" +
        "<line x1='" + n2(cx - bx / 4) + "' x2='" + n2(cx + bx / 4) + "' y1='" + n2(ys(g.whi)) + "' y2='" + n2(ys(g.whi)) + "' style='stroke:" + c + ";stroke-width:1.5'/>" +
        "<line x1='" + n2(cx - bx / 4) + "' x2='" + n2(cx + bx / 4) + "' y1='" + n2(ys(g.wlo)) + "' y2='" + n2(ys(g.wlo)) + "' style='stroke:" + c + ";stroke-width:1.5'/>" +
        "<rect data-tip='" + esc(tip) + "' x='" + n2(cx - bx / 2) + "' y='" + n2(ys(g.q3)) + "' width='" + n2(bx) + "' height='" + n2(Math.max(1, ys(g.q1) - ys(g.q3))) + "' rx='2' style='fill:" + c + ";opacity:.35;stroke:" + c + ";stroke-width:1.5'/>" +
        "<line x1='" + n2(cx - bx / 2) + "' x2='" + n2(cx + bx / 2) + "' y1='" + n2(ys(g.med)) + "' y2='" + n2(ys(g.med)) + "' style='stroke:var(--ink,#e6edf5);stroke-width:2.5'/>" +
        "<path data-tip='" + esc(g.name + " mean " + ftoa(g.mean)) + "' d='M" + n2(cx) + " " + n2(ys(g.mean) - 4) + "L" + n2(cx + 4) + " " + n2(ys(g.mean)) + "L" + n2(cx) + " " + n2(ys(g.mean) + 4) + "L" + n2(cx - 4) + " " + n2(ys(g.mean)) + "Z' style='fill:var(--ink,#e6edf5)'/>";
      g.out.forEach(function (y) { s += "<circle data-tip='" + esc(g.name + " outlier " + ftoa(y)) + "' cx='" + n2(cx) + "' cy='" + n2(ys(y)) + "' r='2.8' style='fill:none;stroke:" + c + ";stroke-width:1.3'/>"; });
    });
    if (xl) s += "<text x='" + n2((m.l + x1) / 2) + "' y='" + (H - 4) + "' text-anchor='middle'>" + esc(xl) + "</text>";
    s += "<text transform='rotate(-90 12 " + n2((m.t + H - m.b) / 2) + ")' x='12' y='" + n2((m.t + H - m.b) / 2) + "' text-anchor='middle'>" + esc(yl) + "</text>";
    var nOut = shown.reduce(function (a, g) { return a + g.out.length; }, 0);
    var cap = "Box plot of " + yl + " by " + (xl || "group") + ": " + shown.length + " group" + (shown.length > 1 ? "s" : "") + ", n=" + shown.reduce(function (a, g) { return a + g.n; }, 0) +
      "; box = Q1 to Q3 (linear-interpolation quantiles), bar = median, diamond = mean; whiskers reach the most extreme points within " + d.k + "×IQR of the box, " + nOut + " points beyond them drawn individually" + (d.missing ? "; " + d.missing + " missing values dropped" : "") + ".";
    return { svg: wrapSvg(W, H, cap, s), legend: legendHtml([{ color: col(0), label: "Q1–Q3" }, { color: "var(--ink,#e6edf5)", label: "Median (bar), mean (diamond)" }]), caption: cap, model: d };
  }

  /* ---------- DOM mounting ---------- */
  function mount(el, opts, build, wireFn) {
    injectCss();
    var box = root.document.createElement("div"); box.className = "rhc"; el.innerHTML = ""; el.appendChild(box);
    var tip = root.document.createElement("div"), res = null, ro = null, raf = 0, destroyed = false;
    tip.className = "tip"; tip.hidden = true; box.appendChild(tip);
    function draw() {
      if (destroyed) return;
      var W = Math.max(300, Math.floor(box.clientWidth || el.clientWidth || 640)), H = opts.height || Math.round(Math.max(220, Math.min(420, W * 0.5)));
      res = build(opts, W, H); handle.model = res.model; handle.caption = res.caption;
      var keep = tip; box.innerHTML = res.svg + res.legend + "<div class='cap'>" + esc(res.caption) + "</div>"; box.appendChild(keep);
      if (wireFn) wireFn(box, res, tip);
    }
    function show(e, text) { tip.hidden = false; tip.textContent = text; tip.style.left = Math.min(e.clientX + 12, (root.innerWidth || 1e9) - 220) + "px"; tip.style.top = (e.clientY + 12) + "px"; }
    box.addEventListener("mousemove", function (e) { var t = e.target && e.target.getAttribute && e.target.getAttribute("data-tip"); if (t) show(e, t); else if (!box._custom) tip.hidden = true; });
    box.addEventListener("mouseleave", function () { tip.hidden = true; });
    box._show = show;
    var handle = { redraw: function () { cancelAnimationFrame && cancelAnimationFrame(raf); draw(); }, destroy: function () { destroyed = true; if (ro) ro.disconnect(); el.innerHTML = ""; }, model: null, caption: "" };
    draw();
    if (root.ResizeObserver) { var last = box.clientWidth; ro = new root.ResizeObserver(function () { if (Math.abs(box.clientWidth - last) < 4) return; last = box.clientWidth; raf = root.requestAnimationFrame(draw); }); ro.observe(el); }
    return handle;
  }
  function svgPoint(box, e) { var svg = box.querySelector("svg"), r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal; return { x: (e.clientX - r.left) / r.width * vb.width, y: (e.clientY - r.top) / r.height * vb.height }; }

  function box(el, o) { return mount(el, o, boxSvg, null); }
  function histogram(el, o) { return mount(el, o, histogramSvg, null); }
  function pareto(el, o) { return mount(el, o, paretoSvg, null); }
  function box(el, o) { return mount(el, o, boxSvg, null); }
  function scatter(el, o) {
    return mount(el, o, scatterSvg, function (box, res, tip) {
      var mo = res.model; box._custom = true;
      box.onmousemove = function (e) {
        var t = e.target && e.target.getAttribute && e.target.getAttribute("data-tip"); if (t) return box._show(e, t);
        if (mo.density || !mo.pts.length) { tip.hidden = true; return; }
        var p = svgPoint(box, e), best = -1, bd = 144;                                             // 12 px radius
        for (var q = 0; q < mo.pts.length; q++) { var i = mo.pts[q], dx = mo.xs(mo.px[i]) - p.x, dy = mo.ys(mo.py[i]) - p.y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } }
        if (best < 0) tip.hidden = true; else box._show(e, (mo.pg[best] ? mo.pg[best] + " · " : "") + ftoa(mo.px[best]) + ", " + ftoa(mo.py[best]));
      };
    });
  }
  function line(el, o) {
    return mount(el, o, lineSvg, function (box, res, tip) {
      var mo = res.model, svg = box.querySelector("svg"), cross = root.document.createElementNS("http://www.w3.org/2000/svg", "line"); box._custom = true;
      cross.setAttribute("y1", mo.m.t); cross.setAttribute("y2", mo.m.H - mo.m.b); cross.setAttribute("style", "stroke:var(--faint,#5e6e84);opacity:0"); svg.appendChild(cross);
      box.onmousemove = function (e) {
        var p = svgPoint(box, e); if (p.x < mo.m.l || p.x > mo.m.W - mo.m.r) { cross.style.opacity = 0; tip.hidden = true; return; }
        var lines = [], bestx = null;
        var k = mo.prepared[0].kept; if (!k || !k.length) return;
        var lo = 0, hi = k.length - 1, tx = (p.x - mo.m.l) / (mo.m.W - mo.m.l - mo.m.r);
        var target = k[0][0] + (k[k.length - 1][0] - k[0][0]) * tx;
        while (lo < hi) { var mid = (lo + hi) >> 1; if (k[mid][0] < target) lo = mid + 1; else hi = mid; } if (lo > 0 && Math.abs(k[lo - 1][0] - target) < Math.abs(k[lo][0] - target)) lo--;
        bestx = k[lo][0];
        mo.prepared.forEach(function (pr) { var kk = pr.kept, a = 0, b = kk.length - 1; while (a < b) { var m2 = (a + b) >> 1; if (kk[m2][0] < bestx) a = m2 + 1; else b = m2; } if (kk[a] && Math.abs(kk[a][0] - bestx) < 1e-9 * (1 + Math.abs(bestx))) lines.push(pr.name + " " + ftoa(kk[a][1])); });
        cross.setAttribute("x1", mo.xs(bestx)); cross.setAttribute("x2", mo.xs(bestx)); cross.style.opacity = 1;
        box._show(e, (mo.time ? new Date(bestx).toISOString().slice(0, 16).replace("T", " ") : ftoa(bestx)) + " · " + lines.join(" · "));
      };
      box.onmouseleave = function () { cross.style.opacity = 0; tip.hidden = true; };
    });
  }

  RH.register({ name: "rh-chart", version: "1.3.0", deps: ["rh-core", "rh-describe"],
    api: { histogram: histogram, scatter: scatter, line: line, pareto: pareto, box: box, niceTicks: niceTicks, timeTicks: timeTicks, lttb: lttb, bin2d: bin2d, rollMean: rollMean, paretoData: paretoData, boxData: boxData,
           histogramSvg: histogramSvg, scatterSvg: scatterSvg, lineSvg: lineSvg, paretoSvg: paretoSvg, boxSvg: boxSvg, injectCss: injectCss, CSS: CSS } });
})(typeof window !== "undefined" ? window : globalThis);
