/* M3 test body (Node + browser). ctx = {RH, REF, MATH, readFile(name)}  Build-time only. */
async function runM3Tests(ctx) {
  "use strict";
  var RH = ctx.RH, REF = ctx.REF, MR = ctx.MATH, results = [];
  var M = RH.get("rh-math"), D = RH.get("rh-describe"), C = RH.get("rh-chart"), V = RH.get("rh-values"), N = RH.get("rh-narrative"), K = RH.get("rh-kpi"), Ing = RH.get("rh-ingest");
  var worst = {};
  async function t(name, fn) { try { var d = await fn(); results.push({ name: name, ok: true, detail: d || "" }); } catch (e) { results.push({ name: name, ok: false, detail: String(e && e.message || e) }); } }
  function eq(a, b, m) { if (a !== b) throw new Error((m || "mismatch") + ": got " + JSON.stringify(a) + " expected " + JSON.stringify(b)); }
  function near(a, b, m, tol, grp) {
    tol = tol || 1e-10; if (a === undefined || (typeof a === "number" && a !== a)) a = null; if (b === undefined || (typeof b === "number" && b !== b)) b = null;
    if (a === null || b === null) { if (a !== b) throw new Error((m || "") + " got " + a + " expected " + b); return; }
    var d = Math.abs(a - b), r = d / Math.max(1e-300, Math.abs(b)), g = grp || "all"; if (d > 1e-12 && (!(g in worst) || r > worst[g])) worst[g] = r;
    if (d > tol * Math.max(1, Math.abs(b)) && d > 1e-12) throw new Error((m || "") + " got " + a + " expected " + b + " (rel " + r.toExponential(2) + ")");
  }
  function maxStr(g) { return g in worst ? worst[g].toExponential(2) : "0"; }

  // ---- rh-math vs SciPy ----
  var tests = {
    lgamma: function (r) { near(M.lgamma(r[0]), r[1], "lgamma(" + r[0] + ")"); },
    gammaP: function (r) { near(M.gammaP(r[0], r[1]), r[2], "gammaP"); },
    erf: function (r) { near(M.erf(r[0]), r[1], "erf"); near(M.erfc(r[0]), r[2], "erfc"); },
    normCdf: function (r) { near(M.normCdf(r[0]), r[1], "normCdf"); },
    normInv: function (r) { near(M.normInv(r[0]), r[1], "normInv(" + r[0] + ")"); },
    ibeta: function (r) { near(M.ibeta(r[0], r[1], r[2]), r[3], "ibeta"); },
    tCdf: function (r) { near(M.tCdf(r[0], r[1]), r[2], "tCdf(" + r[0] + "," + r[1] + ")", 1e-10); },
    tInv: function (r) { near(M.tInv(r[0], r[1]), r[2], "tInv(" + r[0] + "," + r[1] + ")"); },
    chi2Cdf: function (r) { near(M.chi2Cdf(r[0], r[1]), r[2], "chi2Cdf"); },
    fCdf: function (r) { near(M.fCdf(r[0], r[1], r[2]), r[3], "fCdf"); },
    binomCdf: function (r) { near(M.binomCdf(r[0], r[1], r[2]), r[3], "binomCdf"); }
  };
  Object.keys(tests).forEach(function (k) { t("math/" + k + " matches SciPy (" + MR[k].length + " points)", function () { MR[k].forEach(tests[k]); return "max rel " + maxStr("all"); }); });

  // ---- data ----
  var fr = (await Ing.load(await ctx.readFile("data_m2.csv"), {})).frame;

  // ---- summaries ----
  function cmpSummary(g, e, label) {
    ["n", "missing"].forEach(function (k) { eq(g[k], e[k], label + "." + k); });
    ["mean", "sd", "se", "median", "skew", "kurtosis", "q1", "q3"].forEach(function (k) { near(g[k], e[k], label + "." + k, 1e-10, "summ"); });
    near(g.ci.lo, e.ci[0], label + ".ci.lo", 1e-10, "summ"); near(g.ci.hi, e.ci[1], label + ".ci.hi", 1e-10, "summ");
    near(g.medianCI.lo, e.medianCI.lo, label + ".mCI.lo", 1e-12); near(g.medianCI.hi, e.medianCI.hi, label + ".mCI.hi", 1e-12); near(g.medianCI.coverage, e.medianCI.coverage, label + ".mCI.cov", 1e-9);
    eq(g.outliers, e.outliers, label + ".outliers");
  }
  await t("describe/summarize wait & volume vs SciPy/pandas (mean CI via t.interval, SE=sem, skew, kurtosis)", function () {
    cmpSummary(D.summarize(fr.col("wait").data), REF.summ_all_wait, "wait"); cmpSummary(D.summarize(fr.col("volume").data), REF.summ_all_volume, "volume"); return "max rel " + maxStr("summ");
  });
  await t("describe/summarize 90% level", function () { cmpSummary(D.summarize(fr.col("wait").data, { level: 0.90 }), REF.summ_level90, "wait90"); });
  await t("describe/confidence levels update mean, median, correlation, and regression intervals", function () {
    var values = fr.col("wait").data, low = D.summarize(values, { level: 0.80 }), high = D.summarize(values, { level: 0.99 });
    eq(low.ci.level, 0.80); eq(low.medianCI.level, 0.80); if (low.ci.hi - low.ci.lo >= high.ci.hi - high.ci.lo) throw new Error("higher mean confidence should widen its interval");
    var x = [1, 2, 3, 4, 5, 6, 7, 8], y = [2, 1, 5, 3, 6, 4, 8, 7];
    var corrLow = D.correlation(x, y, { method: "pearson", level: 0.80 }), corrHigh = D.correlation(x, y, { method: "pearson", level: 0.99 });
    eq(corrLow.ci.level, 0.80); if (corrLow.ci.hi - corrLow.ci.lo >= corrHigh.ci.hi - corrHigh.ci.lo) throw new Error("higher correlation confidence should widen its interval");
    var regLow = D.linreg(x, y, { level: 0.80 }), regHigh = D.linreg(x, y, { level: 0.99 });
    eq(regLow.level, 0.80); if (regLow.ciSlope.hi - regLow.ciSlope.lo >= regHigh.ciSlope.hi - regHigh.ciSlope.lo) throw new Error("higher regression confidence should widen its interval");
    return "80% intervals narrower than 99% intervals";
  });
  Object.keys(REF.small).forEach(function (k) { t("describe/small & edge sample " + k + " (incl. NaN, tiny n) vs SciPy", function () { var s = D.summarize(REF.small[k].values); cmpSummary(s, REF.small[k].ref, k); return "median CI coverage " + (100 * s.medianCI.coverage).toFixed(1) + "%, flags: " + s.flags.map(function (f) { return f.code; }).join(","); }); });
  await t("describe/byGroup matches per-clinic SciPy/pandas", function () {
    var rows = D.byGroup(fr, "wait", "clinic"); eq(rows.length, 3); rows.forEach(function (r) { cmpSummary(r, REF.summ_group[r.group], "clinic " + r.group); });
  });
  await t("describe/flags & assumption chips (small n, skew, missing, outliers)", function () {
    var s = D.summarize(REF.small.n5.values), codes = s.flags.map(function (f) { return f.code; }); if (codes.indexOf("small-n") < 0) throw new Error("expected small-n: " + codes);
    var w = D.summarize(fr.col("wait").data); if (w.flags.map(function (f) { return f.code; }).indexOf("skew") < 0) throw new Error("expected skew flag"); if (D.assumptionChips(w).length < 3) throw new Error("chips");
    eq(D.summarize([]).flags[0].code, "empty");
  });

  // ---- histogram vs numpy ----
  var datasets = { wait: Array.from(fr.col("wait").data).filter(function (v) { return v === v; }), volume: Array.from(fr.col("volume").data) };
  Object.keys(REF.hist).forEach(function (name) {
    t("histogram/" + name + " edges+counts vs numpy for fd, sturges, scott, sqrt, rice, 10 bins", function () {
      var vals = REF.hist[name].values || datasets[name], rules = REF.hist[name].rules;
      Object.keys(rules).forEach(function (rule) {
        var h = D.histogram(vals, /^\d+$/.test(rule) ? +rule : rule), e = rules[rule];
        eq(h.counts.length, e.counts.length, name + "/" + rule + " bin count"); h.edges.forEach(function (v, i) { near(v, e.edges[i], name + "/" + rule + " edge " + i, 1e-12); });
        h.counts.forEach(function (c, i) { eq(c, e.counts[i], name + "/" + rule + " count " + i); });
      });
      return Object.keys(rules).length + " rules exact";
    });
  });
  await t("describe/rank average ties vs scipy.rankdata", function () { var r = D.rank(REF.rank.values); REF.rank.ranks.forEach(function (e, i) { eq(r[i], e, "rank " + i); }); });

  // ---- correlation / regression ----
  var pw = { x: [], y: [] }, vx = fr.col("volume").data, wy = fr.col("wait").data; for (var i = 0; i < fr.nrows; i++) if (wy[i] === wy[i]) { pw.x.push(vx[i]); pw.y.push(wy[i]); }
  function cmpCorr(x, y, ref, label) {
    var p = D.correlation(x, y, { method: "pearson" }), s = D.correlation(x, y, { method: "spearman" }); eq(p.n, ref.n, label + " n");
    near(p.r, ref.pearson.r, label + " r", 1e-10, "corr"); near(p.p, ref.pearson.p, label + " p", 1e-9, "corr"); near(p.ci.lo, ref.pearson.lo, label + " ci.lo", 1e-9, "corr"); near(p.ci.hi, ref.pearson.hi, label + " ci.hi", 1e-9, "corr");
    near(s.r, ref.spearman.r, label + " rho", 1e-10, "corr"); near(s.p, ref.spearman.p, label + " rho p", 1e-9, "corr"); near(s.ci.lo, ref.spearman.lo, label + " rho ci.lo", 1e-9, "corr"); near(s.ci.hi, ref.spearman.hi, label + " rho ci.hi", 1e-9, "corr");
  }
  await t("correlation Pearson (r,p,Fisher CI) & Spearman (rho,p,Bonett-Wright CI), n=1,940, vs SciPy", function () { cmpCorr(fr.col("volume").data, fr.col("wait").data, REF.corr_big, "big"); return "pairwise complete; max rel " + maxStr("corr"); });
  await t("correlation small sample n=12 vs SciPy (+ small-n flag)", function () { cmpCorr(REF.corr_in_small.x, REF.corr_in_small.y, REF.corr_small, "small"); if (D.correlation(REF.corr_in_small.x, REF.corr_in_small.y).flags.map(function (f) { return f.code; }).indexOf("small-n") < 0) throw new Error("no small-n flag"); });
  function cmpLin(x, y, ref, label) {
    var l = D.linreg(x, y); eq(l.n, ref.n, label + " n");
    ["slope", "intercept", "r", "p", "seSlope", "seIntercept", "sigma"].forEach(function (k) { near(l[k] === undefined ? l.r : l[k], ref[k], label + "." + k, 1e-9, "lin"); });
    near(l.ciSlope.lo, ref.ciSlope[0], label + " ciSlope.lo", 1e-9, "lin"); near(l.ciSlope.hi, ref.ciSlope[1], label + " ciSlope.hi", 1e-9, "lin"); near(l.ciIntercept.lo, ref.ciIntercept[0], label + " ciInt.lo", 1e-9, "lin"); near(l.ciIntercept.hi, ref.ciIntercept[1], label + " ciInt.hi", 1e-9, "lin");
    Object.keys(ref.band).forEach(function (x0) { var b = l.band(+x0); near(b.fit, ref.band[x0].fit, label + " fit@" + x0, 1e-9, "lin"); near(b.hi - b.fit, ref.band[x0].h, label + " band@" + x0, 1e-9, "lin"); });
  }
  await t("linreg slope/intercept/SEs/CIs/p/band vs scipy.linregress (n=1,940)", function () { cmpLin(pw.x, pw.y, REF.lin_big, "big"); return "max rel " + maxStr("lin"); });
  await t("linreg small n=12", function () { cmpLin(REF.corr_in_small.x, REF.corr_in_small.y, REF.lin_small, "small"); });

  // ---- chart numerics ----
  await t("chart/LTTB selects the same 200 indices as the reference implementation", function () { var idx = C.lttb(REF.lttb.x, REF.lttb.y, REF.lttb.thr); eq(idx.length, REF.lttb.idx.length, "length"); for (var i = 0; i < idx.length; i++) eq(idx[i], REF.lttb.idx[i], "idx " + i); });
  await t("chart/bin2d counts equal numpy.histogram2d (12x9 grid)", function () { var b = REF.bin2d, c = C.bin2d(b.x, b.y, b.nx, b.ny, b.xr, b.yr), tot = 0; for (var i = 0; i < b.nx; i++) for (var j = 0; j < b.ny; j++) { eq(c[i * b.ny + j], b.counts[i][j], "cell " + i + "," + j); tot += c[i * b.ny + j]; } return tot + " points binned"; });
  await t("chart/niceTicks: monotone, covers range, 3-12 ticks, round steps", function () {
    [[0, 1], [0.0123, 0.0987], [-3.2, 41], [1e6, 5e6], [5, 5], [0, 1e-6], [-1e9, 1e9]].forEach(function (r) {
      var nt = C.niceTicks(r[0], r[1], 6); if (nt.lo > r[0] + 1e-9 * Math.abs(r[0] || 1) && r[0] !== r[1]) throw new Error("lo " + JSON.stringify(r)); if (nt.hi < r[1] - 1e-9 * Math.abs(r[1] || 1) && r[0] !== r[1]) throw new Error("hi " + JSON.stringify(r));
      if (nt.ticks.length < 3 || nt.ticks.length > 12) throw new Error("count " + nt.ticks.length + " for " + JSON.stringify(r)); for (var i = 1; i < nt.ticks.length; i++) if (!(nt.ticks[i] > nt.ticks[i - 1])) throw new Error("monotone");
    });
  });
  await t("chart/timeTicks: ordered, within range, calendar-aligned labels", function () {
    var lo = Date.UTC(2024, 0, 1), spans = [3 * 3600e3, 2 * 86400e3, 75 * 86400e3, 400 * 86400e3, 4000 * 86400e3];
    spans.forEach(function (sp) { var tt = C.timeTicks(lo, lo + sp); if (tt.ticks.length < 2 || tt.ticks.length > 14) throw new Error("count " + tt.ticks.length + " span " + sp); tt.ticks.forEach(function (v, i) { if (v < lo || v > lo + sp) throw new Error("out of range"); if (i && v <= tt.ticks[i - 1]) throw new Error("order"); if (!/\d/.test(tt.fmt(v))) throw new Error("label"); }); });
    var m = C.timeTicks(lo, lo + 400 * 86400e3).ticks; m.forEach(function (v) { if (new Date(v).getUTCDate() !== 1) throw new Error("month ticks must be on the 1st"); });
  });

  // ---- chart SVG sanity ----
  function clean(svg, label) { if (/NaN|undefined|Infinity|null/.test(svg)) throw new Error(label + ": svg contains an invalid number token near " + (svg.match(/.{20}(NaN|undefined|Infinity|null).{20}/) || [""])[0]); }
  await t("chart/histogram svg: one rect per bin, valid numbers, caption states rule & missing", function () {
    var r = C.histogramSvg({ values: fr.col("wait").data, xLabel: "wait_min", unit: "min" }, 640, 320), h = r.model.histogram; clean(r.svg, "hist");
    eq((r.svg.match(/<rect/g) || []).length, h.counts.length, "rect count"); if (!/Freedman|fd rule/.test(r.caption) && !/fd rule/.test(r.caption)) throw new Error(r.caption); if (!/missing dropped/.test(r.caption)) throw new Error("caption missing note");
    var adjusted = C.histogramSvg({ values: fr.col("wait").data, level: 0.80 }, 640, 320);
    eq(adjusted.model.summary.ci.level, 0.80); if (!/80% nominal CI/.test(adjusted.legend)) throw new Error("adjusted interval missing from histogram legend");
    return h.counts.length + " bins; " + r.caption.slice(0, 80);
  });
  await t("chart/scatter: stride downsample is stated; density mode for n>20k; pairwise drops counted; fit CI band drawn", function () {
    var r = C.scatterSvg({ x: fr.col("volume").data, y: fr.col("wait").data, group: Array.from(fr.col("clinic").data).map(function (c) { return fr.col("clinic").levels[c]; }, ), xLabel: "volume", yLabel: "wait", maxPoints: 500, level: 0.80 }, 640, 320); clean(r.svg, "scatter");
    if (!/every \d+\w+ of \d+ points/.test(r.caption)) throw new Error(r.caption); if (!/incomplete pairs dropped/.test(r.caption)) throw new Error("missing pairs not stated"); if (r.svg.indexOf("<polygon") < 0) throw new Error("no CI band");
    eq(r.model.fit.level, 0.80); eq(r.model.correlation.ci.level, 0.80); if (!/80% CI/.test(r.caption)) throw new Error("confidence level missing from scatter caption");
    var n = 30000, x = new Float64Array(n), y = new Float64Array(n); for (var i = 0; i < n; i++) { x[i] = (i * 7919) % 1000; y[i] = ((i * 104729) % 997) / 10; }
    var d = C.scatterSvg({ x: x, y: y, fit: false }, 640, 320); clean(d.svg, "density"); if (!d.model.density || !/density grid/.test(d.caption)) throw new Error("density mode not used: " + d.caption); if ((d.svg.match(/<rect/g) || []).length > 5000) throw new Error("too many cells");
    return r.caption.slice(0, 90);
  });
  await t("chart/line: time axis, rolling overlay, gaps, LTTB notice", function () {
    var n = 5000, x = [], y = []; for (var i = 0; i < n; i++) { x.push(Date.UTC(2024, 0, 1) + i * 3600e3); y.push(i % 500 === 0 ? NaN : Math.sin(i / 50) * 10 + i / 100); }
    var r = C.lineSvg({ x: x, series: [{ name: "level", y: y }], xType: "time", rolling: { series: 0, window: 24 }, xLabel: "time", yLabel: "units", maxPoints: 400 }, 640, 320); clean(r.svg, "line");
    if (!/LTTB/.test(r.caption) || !/rolling mean over 24/.test(r.caption) || !/gaps/.test(r.caption)) throw new Error(r.caption); if ((r.svg.match(/<path/g) || []).length !== 2) throw new Error("expected 2 paths"); if (!/20\d\d-\d\d-\d\d|\d\d-\d\d \d\d:00/.test(r.svg)) throw new Error("no time labels");
    return r.caption.slice(0, 100);
  });
  await t("chart/pareto: descending aggregate, cumulative share, count mode, and top-N", function () {
    var r = C.paretoSvg({ labels: ["A", "B", "A", "C", "B"], values: [10, 5, 7, 20, 8], xLabel: "Cause", yLabel: "Defects", threshold: 80 }, 640, 320); clean(r.svg, "pareto");
    eq(r.model.items[0].label, "C", "largest category"); eq(r.model.items[0].value, 20, "largest value"); near(r.model.items[0].cumulative, 40, "first cumulative", 1e-12);
    eq(r.model.items.length, 3, "aggregated category count"); if (!/cumulative percentage/.test(r.caption) && !/Cumulative/.test(r.caption)) throw new Error(r.caption);
    var c = C.paretoSvg({ categories: ["A", "B", "A"], topN: 1, threshold: 70 }, 640, 320); clean(c.svg, "pareto count");
    eq(c.model.items.length, 1, "top-N count"); eq(c.model.items[0].label, "A", "count leader"); eq(c.model.items[0].value, 2, "count leader value"); eq((c.svg.match(/<rect/g) || []).length, 1, "one top-N bar");
    return r.caption;
  });
  await t("chart/rollMean matches frame.rolling(mean) semantics", function () { var y = fr.col("wait").data, a = C.rollMean(y, 7), b = fr.rolling("wait", 7, "mean"); for (var i = 0; i < 400; i++) near(a[i], b[i], "roll " + i, 1e-12); });

  // ---- values / narrative / kpi ----
  await t("values/format specs", function () {
    eq(V.format(12.345, "n1"), "12.3"); eq(V.format(1234567, "int"), "1,234,567"); eq(V.format(0.04567, "pct1"), "4.6%"); eq(V.format(1234.5678, "sig3"), "1230"); eq(V.format([1.234, 5.678], "ci n1"), "[1.2, 5.7]"); eq(V.format(undefined), "⟨no value⟩"); eq(V.format(NaN, "n1"), "–");
    eq(V.format(Date.UTC(2024, 5, 3), "date"), "2024-06-03");
  });
  await t("narrative/tokens, resolve, XSS-safe HTML, missing-value chip, live update", function () {
    V.clear(); V.set("wait.median", 12.345, { label: "Median wait", how: "order statistic" }); V.set("wait.ci", [10.04, 14.96]);
    var tpl = "Median {{wait.median|n1}} min, CI {{ wait.ci | ci n1 }}. <img src=x onerror=alert(1)> {{nope}}\nline2";
    eq(N.tokens(tpl).length, 3); var plain = N.resolve(tpl); if (plain.indexOf("12.3") < 0 || plain.indexOf("[10.0, 15.0]") < 0 || plain.indexOf("⟨nope: no value⟩") < 0) throw new Error(plain);
    var html = N.toHtml(tpl); if (/<img/.test(html)) throw new Error("unescaped HTML: " + html); if (html.indexOf("data-missing") < 0 || html.indexOf("<br>") < 0 || html.indexOf("data-live='wait.median'") < 0) throw new Error(html);
    V.set("wait.median", 20); if (N.toHtml("{{wait.median|n0}}").indexOf(">20<") < 0) throw new Error("stale value");
  });
  await t("kpi/sparkline: gaps break the path, constant series safe, empty returns ''", function () {
    var s = K.sparkSvg([1, 2, NaN, 4, 5]); eq((s.match(/M/g) || []).length, 2, "two segments"); clean(s, "spark"); clean(K.sparkSvg([3, 3, 3]), "flat"); eq(K.sparkSvg([NaN, NaN]), "");
  });
  return results;
}
if (typeof module !== "undefined") module.exports = runM3Tests;
