/*!
 * rh-describe v1.1.0  (Report Hub)
 * Summary statistics with confidence intervals, group summaries, histogram binning (NumPy rules),
 * correlation (Pearson, Spearman) and simple linear regression with CIs. Every result carries a `how` string
 * and assumption flags so the report can say how it was computed.
 * Dependencies: rh-core, rh-math. Optional: rh-frame (for byGroup).
 *
 * API
 *   Describe.summarize(values, {level:0.95}) -> {n, missing, mean, sd, se, ci:{lo,hi,level,df}, median, medianCI:{lo,hi,coverage},
 *        min,q1,q3,max,iqr, skew, kurtosis, outliers, flags:[{level,code,msg}], how}
 *   Describe.byGroup(frame, valueCol, groupCol, opts) -> [{group, ...summarize}]  (groups sorted like pandas groupby)
 *   Describe.histogram(values, bins) -> {edges, counts, width, rule, n}     bins: "fd"|"sturges"|"scott"|"sqrt"|"rice"|<integer>
 *   Describe.correlation(x, y, {method:"pearson"|"spearman", level}) -> {method, n, r, p, ci:{lo,hi}, how, flags}
 *   Describe.linreg(x, y, {level}) -> {n, slope, intercept, seSlope, seIntercept, ciSlope, ciIntercept, r, r2, p, sigma, band(x0)->{fit,lo,hi}, how}
 *   Describe.rank(values) -> average ranks (ties averaged)
 *   Describe.assumptionChips(summary) -> [{level, text}]          level: ok|warn|bad|info
 *   Describe.renderTable(el, rows, {valueLabel, unit}) / Describe.renderChips(el, chips)
 *
 * Definitions (all verified against SciPy/pandas in tests):
 *   mean CI  = mean +/- t(1-a/2, n-1) * sd/sqrt(n)               (assumes approximately normal sampling distribution of the mean)
 *   median CI = [x(l), x(n+1-l)], l = largest l>=1 with P(Bin(n,.5) <= l-1) <= a/2 (distribution-free; actual coverage reported)
 *   Pearson CI: Fisher z, se = 1/sqrt(n-3), normal quantile.   Spearman: rho on average ranks, p from t(n-2), CI Bonett-Wright
 *   (se = sqrt((1 + rho^2/2)/(n-3))).   Regression: OLS, t-based CIs, band = mean-response CI.
 * Missing data: NaN/null are dropped per variable (summaries) or pairwise (correlation, regression); counts are reported.
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-math")) throw new Error("rh-describe requires rh-core and rh-math");
  var M = RH.get("rh-math"), esc = RH.escapeHtml;

  function clean(values) {
    var v = [], miss = 0, n = values.length;
    for (var i = 0; i < n; i++) { var x = values[i]; if (x === null || x === undefined || x !== x) miss++; else v.push(+x); }
    return { v: Float64Array.from(v).sort(), miss: miss };
  }
  function quant(s, p) { var n = s.length; if (!n) return NaN; var h = (n - 1) * p, l = Math.floor(h), u = Math.min(l + 1, n - 1); return s[l] + (h - l) * (s[u] - s[l]); }

  function summarize(values, opt) {
    opt = opt || {}; var level = opt.level || 0.95, alpha = 1 - level, c = clean(values), s = c.v, n = s.length, i;
    var out = { n: n, missing: c.miss, level: level, flags: [] };
    if (!n) { out.how = "No non-missing values."; out.flags.push({ level: "bad", code: "empty", msg: "no data" }); return out; }
    var sum = 0; for (i = 0; i < n; i++) sum += s[i]; var mean = sum / n, m2 = 0, m3 = 0, m4 = 0;
    for (i = 0; i < n; i++) { var e = s[i] - mean, e2 = e * e; m2 += e2; m3 += e2 * e; m4 += e2 * e2; }
    var sd = n > 1 ? Math.sqrt(m2 / (n - 1)) : NaN, se = sd / Math.sqrt(n);
    out.mean = mean; out.sd = sd; out.se = se; out.min = s[0]; out.max = s[n - 1];
    out.q1 = quant(s, .25); out.median = quant(s, .5); out.q3 = quant(s, .75); out.iqr = out.q3 - out.q1;
    if (n > 1) { var tc = M.tInv(1 - alpha / 2, n - 1); out.ci = { lo: mean - tc * se, hi: mean + tc * se, level: level, df: n - 1, t: tc }; }
    // distribution-free median CI from order statistics
    var l = 0; for (var k = 1; k <= n; k++) { if (M.binomCdf(k - 1, n, 0.5) <= alpha / 2) l = k; else break; }
    if (l < 1) { out.medianCI = { lo: s[0], hi: s[n - 1], coverage: 1 - 2 * M.binomCdf(0, n, 0.5), rank: 1 }; }
    else out.medianCI = { lo: s[l - 1], hi: s[n - l], coverage: 1 - 2 * M.binomCdf(l - 1, n, 0.5), rank: l };
    out.medianCI.level = level;
    out.skew = n >= 3 && sd > 0 ? (n / ((n - 1) * (n - 2))) * (m3 / (sd * sd * sd)) : NaN;
    out.kurtosis = n >= 4 && sd > 0 ? (n * (n + 1) / ((n - 1) * (n - 2) * (n - 3))) * (m4 / (sd * sd * sd * sd)) - 3 * (n - 1) * (n - 1) / ((n - 2) * (n - 3)) : NaN;
    var lo = out.q1 - 1.5 * out.iqr, hi = out.q3 + 1.5 * out.iqr, ou = 0; for (i = 0; i < n; i++) if (s[i] < lo || s[i] > hi) ou++;
    out.outliers = ou;
    var F = out.flags, tot = n + c.miss;
    if (c.miss) F.push({ level: c.miss / tot > 0.2 ? "warn" : "info", code: "missing", msg: c.miss + " missing (" + (100 * c.miss / tot).toFixed(1) + "%) dropped listwise for this variable" });
    if (n < 30) F.push({ level: "warn", code: "small-n", msg: "n=" + n + " < 30: small sample; CI relies on near-normal data" });
    if (out.skew === out.skew && Math.abs(out.skew) > 1) F.push({ level: "warn", code: "skew", msg: "skew " + out.skew.toFixed(2) + ": mean CI may mislead; prefer the median CI" });
    if (ou) F.push({ level: ou / n > 0.01 ? "warn" : "info", code: "outliers", msg: ou + " outliers beyond 1.5 IQR" });
    out.how = "mean CI: t(" + (n - 1) + ") at " + (level * 100) + "%; SD uses n-1; quartiles by linear interpolation; median CI from order statistics (actual coverage " + (100 * out.medianCI.coverage).toFixed(1) + "%); " + c.miss + " missing dropped.";
    return out;
  }

  function byGroup(frame, valueCol, groupCol, opt) {
    var g = frame.groupby(groupCol), vc = frame.col(valueCol);
    return g.groups.map(function (gr) {
      var vals = gr.rows.map(function (r) { return vc.data[r]; }), s = summarize(vals, opt); s.group = gr.tuple.join(" / "); s.groupSize = gr.rows.length; return s;
    });
  }

  function histogram(values, bins) {
    var c = clean(values), s = c.v, n = s.length; if (!n) return { edges: [], counts: [], width: NaN, rule: String(bins), n: 0 };
    var lo = s[0], hi = s[n - 1], nb, rule = bins === undefined ? "fd" : bins, range0 = hi - lo;   // rule widths use the data range (as NumPy)
    if (lo === hi) { lo -= 0.5; hi += 0.5; }                                              // NumPy widens a zero-range for the edges only
    var range = hi - lo;
    if (typeof rule === "number") nb = Math.max(1, Math.floor(rule));
    else {
      var w, sd0 = 0, mean = 0, i; for (i = 0; i < n; i++) mean += s[i]; mean /= n; for (i = 0; i < n; i++) sd0 += (s[i] - mean) * (s[i] - mean); sd0 = Math.sqrt(sd0 / n);
      if (rule === "sturges") w = range0 / (Math.log2(n) + 1);
      else if (rule === "sqrt") w = range0 / Math.sqrt(n);
      else if (rule === "rice") w = range0 / (2 * Math.cbrt(n));
      else if (rule === "scott") w = Math.cbrt(24 * Math.sqrt(Math.PI) / n) * sd0;
      else if (rule === "fd") w = 2 * (quant(s, .75) - quant(s, .25)) * Math.pow(n, -1 / 3);
      else throw new Error("unknown bin rule: " + rule);
      nb = w > 0 ? Math.max(1, Math.ceil(range / w)) : 1;
    }
    var edges = new Array(nb + 1), j, stp = range / nb; for (j = 0; j <= nb; j++) edges[j] = lo + j * stp; edges[nb] = hi;   // same as numpy.linspace
    var counts = new Array(nb).fill(0);
    for (j = 0; j < n; j++) {                                                              // [a,b) bins, last bin closed (NumPy semantics)
      var x = s[j], idx = Math.min(nb - 1, Math.floor((x - lo) / range * nb));   // then corrected against the edges
      if (x < edges[idx]) idx--; else if (idx < nb - 1 && x >= edges[idx + 1]) idx++;
      counts[idx]++;
    }
    return { edges: edges, counts: counts, width: range / nb, rule: String(rule), n: n, missing: c.miss };
  }

  function rank(values) {
    var n = values.length, idx = new Array(n), r = new Float64Array(n), i = 0;
    for (; i < n; i++) idx[i] = i;
    idx.sort(function (a, b) { return values[a] - values[b] || a - b; });
    for (i = 0; i < n;) { var j = i; while (j + 1 < n && values[idx[j + 1]] === values[idx[i]]) j++; var rk = (i + j) / 2 + 1; for (var k = i; k <= j; k++) r[idx[k]] = rk; i = j + 1; }
    return r;
  }
  function pairs(x, y) {
    var a = [], b = [], miss = 0;
    for (var i = 0; i < x.length; i++) { var p = x[i], q = y[i]; if (p === null || q === null || p !== p || q !== q || p === undefined || q === undefined) miss++; else { a.push(+p); b.push(+q); } }
    return { x: a, y: b, miss: miss };
  }
  function pearsonR(a, b) {
    var n = a.length, ma = 0, mb = 0, i; for (i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
    var sab = 0, saa = 0, sbb = 0; for (i = 0; i < n; i++) { var da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
    return { r: sab / Math.sqrt(saa * sbb), ma: ma, mb: mb, saa: saa, sbb: sbb, sab: sab };
  }

  function correlation(x, y, opt) {
    opt = opt || {}; var method = opt.method || "pearson", level = opt.level || 0.95, pr = pairs(x, y), n = pr.x.length, flags = [];
    if (n < 3) return { method: method, n: n, r: NaN, p: NaN, ci: null, flags: [{ level: "bad", code: "small-n", msg: "need n>=3" }], how: "too few complete pairs" };
    var a = pr.x, b = pr.y; if (method === "spearman") { a = rank(a); b = rank(b); }
    var r = pearsonR(a, b).r, t = r * Math.sqrt((n - 2) / (1 - r * r)), p = Math.abs(r) >= 1 ? 0 : 2 * M.tSf(Math.abs(t), n - 2), ci = null;
    if (n > 3 && Math.abs(r) < 1) {
      var z = Math.atanh(r), zc = M.normInv(1 - (1 - level) / 2), se = method === "spearman" ? Math.sqrt((1 + r * r / 2) / (n - 3)) : 1 / Math.sqrt(n - 3);
      ci = { lo: Math.tanh(z - zc * se), hi: Math.tanh(z + zc * se), level: level };
    }
    if (n < 30) flags.push({ level: "warn", code: "small-n", msg: "n=" + n + ": correlation CI is wide/unstable" });
    if (pr.miss) flags.push({ level: "info", code: "missing", msg: pr.miss + " incomplete pairs dropped (pairwise deletion)" });
    if (method === "pearson") flags.push({ level: "info", code: "linear", msg: "Pearson measures linear association and is outlier-sensitive; check Spearman for monotone relationships" });
    var how = (method === "spearman" ? "Spearman rho (Pearson on average ranks)" : "Pearson r") + "; p = two-sided t(" + (n - 2) + "); CI: " + (method === "spearman" ? "Bonett-Wright" : "Fisher z") + " at " + (level * 100) + "%; " + pr.miss + " incomplete pairs dropped.";
    return { method: method, n: n, r: r, p: p, ci: ci, flags: flags, how: how, missingPairs: pr.miss };
  }

  function linreg(x, y, opt) {
    opt = opt || {}; var level = opt.level || 0.95, pr = pairs(x, y), n = pr.x.length;
    if (n < 3) throw new Error("linreg needs n>=3 complete pairs");
    var pe = pearsonR(pr.x, pr.y), slope = pe.sab / pe.saa, icpt = pe.mb - slope * pe.ma, ssr = 0, i;
    for (i = 0; i < n; i++) { var e = pr.y[i] - (icpt + slope * pr.x[i]); ssr += e * e; }
    var sigma = Math.sqrt(ssr / (n - 2)), seS = sigma / Math.sqrt(pe.saa), seI = sigma * Math.sqrt(1 / n + pe.ma * pe.ma / pe.saa);
    var tc = M.tInv(1 - (1 - level) / 2, n - 2), r = pe.r, p = seS === 0 ? 0 : 2 * M.tSf(Math.abs(slope / seS), n - 2);
    return {
      n: n, slope: slope, intercept: icpt, seSlope: seS, seIntercept: seI, sigma: sigma, r: r, r2: r * r, p: p, df: n - 2, level: level,
      ciSlope: { lo: slope - tc * seS, hi: slope + tc * seS }, ciIntercept: { lo: icpt - tc * seI, hi: icpt + tc * seI },
      band: function (x0) { var f = icpt + slope * x0, h = tc * sigma * Math.sqrt(1 / n + (x0 - pe.ma) * (x0 - pe.ma) / pe.saa); return { fit: f, lo: f - h, hi: f + h }; },
      missingPairs: pr.miss,
      how: "OLS y = a + b x on " + n + " complete pairs (" + pr.miss + " dropped); SEs from residual SD (n-2 df); CIs use t(" + (n - 2) + ") at " + (level * 100) + "%; band = CI of the mean response."
    };
  }

  function assumptionChips(s) {
    var chips = [{ level: "info", text: "n=" + s.n }];
    if (s.missing !== undefined) chips.push({ level: s.missing ? "info" : "ok", text: s.missing ? s.missing + " missing · dropped" : "no missing" });
    (s.flags || []).forEach(function (f) { if (f.code !== "missing") chips.push({ level: f.level === "bad" ? "bad" : f.level === "warn" ? "warn" : "info", text: f.msg }); });
    if (s.n >= 30 && !(s.flags || []).some(function (f) { return f.code === "small-n"; })) chips.push({ level: "ok", text: "n≥30" });
    return chips;
  }

  function fmt(x, d) { if (x === undefined || x === null || x !== x) return "–"; var a = Math.abs(x); if (a !== 0 && (a >= 1e7 || a < 1e-4)) return x.toExponential(2); return x.toFixed(d == null ? (a >= 100 ? 1 : a >= 10 ? 2 : 3) : d); }
  function renderTable(el, rows, o) {
    o = o || {}; var u = o.unit ? " (" + esc(o.unit) + ")" : "", level = o.level == null ? (rows[0] && rows[0].level) || 0.95 : o.level, pct = Math.round(level * 100);
    var h = "<div class='scroll'><table><thead><tr><th>" + esc(o.groupLabel || "Group") + "</th><th class='n'>n</th><th class='n'>Mean" + u + "</th><th class='n'>" + pct + "% CI (mean)</th><th class='n'>Median</th><th class='n'>" + pct + "% nominal CI (median)</th><th class='n'>SD</th><th class='n'>Skew</th><th class='n'>Outliers</th></tr></thead><tbody>";
    rows.forEach(function (s) {
      h += "<tr><td>" + esc(s.group === undefined ? (o.valueLabel || "All") : s.group) + "</td><td class='n'>" + s.n + "</td><td class='n'>" + fmt(s.mean) + "</td><td class='n'>" + (s.ci ? "[" + fmt(s.ci.lo) + ", " + fmt(s.ci.hi) + "]" : "–") +
        "</td><td class='n'>" + fmt(s.median) + "</td><td class='n'>" + (s.medianCI ? "[" + fmt(s.medianCI.lo) + ", " + fmt(s.medianCI.hi) + "]" + (s.medianCI.coverage == null ? "" : " · actual " + (100 * s.medianCI.coverage).toFixed(1) + "%") : "–") + "</td><td class='n'>" + fmt(s.sd) + "</td><td class='n'>" + fmt(s.skew, 2) + "</td><td class='n'>" + (s.outliers === undefined ? "–" : s.outliers) + "</td></tr>";
    });
    el.innerHTML = h + "</tbody></table></div>";
  }
  function renderChips(el, chips) { el.innerHTML = "<div class='chips'>" + chips.map(function (c) { return "<span class='chip " + (c.level === "info" ? "" : c.level) + "'>" + esc(c.text) + "</span>"; }).join("") + "</div>"; }

  RH.register({ name: "rh-describe", version: "1.1.0", deps: ["rh-core", "rh-math"],
    api: { summarize: summarize, byGroup: byGroup, histogram: histogram, correlation: correlation, linreg: linreg, rank: rank, assumptionChips: assumptionChips, renderTable: renderTable, renderChips: renderChips, fmt: fmt } });
})(typeof window !== "undefined" ? window : globalThis);
