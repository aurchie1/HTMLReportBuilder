/*!
 * rh-profile v1.0.0  (Report Hub)
 * Column profiling, data-quality flags/score, and an editable schema table.
 * Dependencies: rh-core, rh-frame.
 *
 * API
 *   Profile.profile(frame, {topN:5, bins:20}) -> {rows, cols, columns:[colProfile], duplicateRows, flags:[], quality:{score, penalties:[]}}
 *   colProfile (all): {name, type, n, missing, missingPct, unique, flags:[]}
 *     numeric/datetime: min max mean sd median q1 q3 skew kurtosis outliers(IQR 1.5) hist{edges,counts}
 *     category/text:    top:[{value,count}], (text) avgLen
 *     bool:             trueCount
 *   Profile.quantile(sortedArray, p)       pandas/NumPy "linear" quantile (type 7)
 *   Profile.defaultSchema(prof, prevSchema?) -> [{name,type,role,include,label}] (keeps user edits for columns that still exist)
 *   Profile.defaultRole(colProfile)        "measure"|"dimension"|"time"|"id"|"text"
 *   Profile.renderSchemaTable(el, prof, {schema?, onChange(schema, change)}) -> {getSchema()}
 *   Profile.renderQuality(el, prof)
 *
 * Statistic definitions (match pandas): sd = sample (n-1); skew = adjusted Fisher-Pearson G1 (n>=3);
 * kurtosis = excess, unbiased G2 (n>=4); quartiles = linear interpolation; outliers = values outside [Q1-1.5 IQR, Q3+1.5 IQR].
 * Quality score = 100 minus penalties:
 *   column missing >50% -8, >20% -5, >5% -2 | constant column -3 | coerced (unparseable) cells -min(5, 1+pct*10)
 *   duplicate rows: -min(10, 2 + pct*10)      Score is a triage hint, not a statistical result.
 * Limits: duplicate-row check skipped above 500,000 rows; unique counts are exact (Set) and cost memory on huge text columns.
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-frame")) throw new Error("rh-profile requires rh-core and rh-frame");
  var F = RH.get("rh-frame"), esc = RH.escapeHtml;

  function quantile(s, p) {
    var n = s.length; if (!n) return NaN; var h = (n - 1) * p, l = Math.floor(h), u = Math.min(l + 1, n - 1);
    return s[l] + (h - l) * (s[u] - s[l]);
  }

  function numStats(c, prof, opt) {
    var d = c.data, v = [], i; for (i = 0; i < d.length; i++) if (d[i] === d[i]) v.push(d[i]);
    var n = v.length, s = Float64Array.from(v).sort(); prof.n = n;
    if (!n) return;
    var sum = 0; for (i = 0; i < n; i++) sum += s[i];
    var mean = sum / n, m2 = 0, m3 = 0, m4 = 0;
    for (i = 0; i < n; i++) { var e = s[i] - mean, e2 = e * e; m2 += e2; m3 += e2 * e; m4 += e2 * e2; }
    var sd = n > 1 ? Math.sqrt(m2 / (n - 1)) : NaN;
    prof.min = s[0]; prof.max = s[n - 1]; prof.mean = mean; prof.sd = sd; prof.median = quantile(s, .5);
    prof.q1 = quantile(s, .25); prof.q3 = quantile(s, .75);
    prof.skew = n >= 3 && sd > 0 ? (n / ((n - 1) * (n - 2))) * (m3 / (sd * sd * sd)) : NaN;
    prof.kurtosis = n >= 4 && sd > 0 ? (n * (n + 1) / ((n - 1) * (n - 2) * (n - 3))) * (m4 / (sd * sd * sd * sd)) - 3 * (n - 1) * (n - 1) / ((n - 2) * (n - 3)) : NaN;
    var iqr = prof.q3 - prof.q1, lo = prof.q1 - 1.5 * iqr, hi = prof.q3 + 1.5 * iqr, out = 0;
    for (i = 0; i < n; i++) if (s[i] < lo || s[i] > hi) out++;
    prof.outliers = out; prof.fences = [lo, hi];
    var bins = opt.bins || 20, span = prof.max - prof.min, edges = [], counts = new Array(bins).fill(0);
    for (i = 0; i <= bins; i++) edges.push(span ? prof.min + span * i / bins : prof.min + i);
    for (i = 0; i < n; i++) counts[span ? Math.min(bins - 1, Math.floor((s[i] - prof.min) / span * bins)) : 0]++;
    prof.hist = { edges: edges, counts: counts };
    var set = new Set(v); prof.unique = set.size;
  }

  function profile(frame, opt) {
    opt = opt || {}; var topN = opt.topN || 5, nrows = frame.nrows, flags = [], pen = [], cols = [];
    frame.cols.forEach(function (c) {
      var p = { name: c.name, type: c.type, n: 0, missing: 0, missingPct: 0, unique: 0, flags: [] }, i, miss = 0;
      if (F.isNumLike(c.type)) {
        for (i = 0; i < nrows; i++) if (c.data[i] !== c.data[i]) miss++;
        p.missing = miss; p.n = nrows - miss;
        if (c.type === "bool") { var t = 0; for (i = 0; i < nrows; i++) if (c.data[i] === 1) t++; p.trueCount = t; p.unique = (t > 0 ? 1 : 0) + (p.n - t > 0 ? 1 : 0); }
        else numStats(c, p, opt);
      } else {
        var counts = new Map(), tl = 0;
        for (i = 0; i < nrows; i++) {
          var v = c.type === "category" ? (c.data[i] < 0 ? null : c.levels[c.data[i]]) : c.data[i];
          if (v === null) { miss++; continue; }
          counts.set(v, (counts.get(v) || 0) + 1); if (c.type === "text") tl += v.length;
        }
        p.missing = miss; p.n = nrows - miss; p.unique = counts.size;
        p.top = Array.from(counts.entries()).sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); }).slice(0, topN).map(function (e) { return { value: e[0], count: e[1] }; });
        if (c.type === "text") p.avgLen = p.n ? tl / p.n : 0;
      }
      p.missingPct = nrows ? 100 * p.missing / nrows : 0;
      function flag(level, code, msg) { p.flags.push({ level: level, code: code, msg: msg }); }
      if (p.missingPct > 50) { flag("bad", "missing-high", p.missingPct.toFixed(1) + "% missing"); pen.push([c.name, "missing >50%", 8]); }
      else if (p.missingPct > 20) { flag("warn", "missing", p.missingPct.toFixed(1) + "% missing"); pen.push([c.name, "missing >20%", 5]); }
      else if (p.missingPct > 5) { flag("warn", "missing", p.missingPct.toFixed(1) + "% missing"); pen.push([c.name, "missing >5%", 2]); }
      if (p.unique === 1 && p.n > 1) { flag("warn", "constant", "constant column"); pen.push([c.name, "constant", 3]); }
      if (p.n < 30 && p.n > 0 && F.isNumLike(c.type)) flag("warn", "small-n", "n=" + p.n + " < 30: small sample");
      if (p.skew !== undefined && p.skew === p.skew && Math.abs(p.skew) > 1) flag("info", "skew", "skew " + p.skew.toFixed(2) + " (|skew|>1): prefer median / rank-based methods");
      if (p.outliers > 0) flag(p.outliers / Math.max(1, p.n) > 0.01 ? "warn" : "info", "outliers", p.outliers + " outliers (IQR x1.5)");
      if (c.type === "text" && p.n > 20 && p.unique / p.n > 0.95) flag("info", "id-like", "nearly unique: likely an identifier");
      p.coerced = c.coerced || 0;
      cols.push(p);
    });
    var dup = null;
    if (nrows && nrows <= 500000) {
      var seen = new Set(); dup = 0;
      for (var r = 0; r < nrows; r++) {
        var k = ""; for (var q = 0; q < frame.cols.length; q++) { var cc = frame.cols[q]; k += (cc.type === "text" ? cc.data[r] : cc.data[r]) + "\u0001"; }
        if (seen.has(k)) dup++; else seen.add(k);
      }
      if (dup) { var pct = 100 * dup / nrows; flags.push({ level: "warn", code: "dups", msg: dup + " duplicate rows (" + pct.toFixed(1) + "%)" }); pen.push(["(rows)", "duplicate rows", Math.min(10, 2 + pct * 10)]); }
    }
    if (opt.coerced) opt.coerced.forEach(function () {});
    var score = Math.max(0, 100 - pen.reduce(function (a, x) { return a + x[2]; }, 0));
    return { rows: nrows, cols: frame.ncols, columns: cols, duplicateRows: dup, flags: flags, quality: { score: Math.round(score), penalties: pen.map(function (x) { return { where: x[0], why: x[1], points: x[2] }; }) } };
  }

  /* attach ingest-coerced counts + penalties (call with Ingest result.columns) */
  function applyCoerced(prof, ingestCols, nrows) {
    ingestCols.forEach(function (ic, i) {
      var p = prof.columns[i]; p.coerced = ic.coerced || 0; if (!p.coerced) return;
      var pct = 100 * p.coerced / Math.max(1, nrows), pts = Math.min(5, 1 + pct * 10);
      p.flags.push({ level: "warn", code: "coerced", msg: p.coerced + " cells could not be parsed as " + p.type + " and became missing (e.g. " + (ic.examples || []).slice(0, 3).join(", ") + ")" });
      prof.quality.penalties.push({ where: p.name, why: "unparseable cells", points: pts }); prof.quality.score = Math.max(0, Math.round(prof.quality.score - pts));
    });
    return prof;
  }

  function defaultRole(p) {
    if (p.type === "datetime") return "time";
    if (p.type === "int" || p.type === "float") return "measure";
    if (p.type === "bool" || p.type === "category") return "dimension";
    return p.unique && p.n && p.unique / p.n > 0.95 ? "id" : "text";
  }

  function defaultSchema(prof, prev) {
    var byName = {}; (prev || []).forEach(function (s) { byName[s.name] = s; });
    return prof.columns.map(function (p) { var o = byName[p.name]; return { name: p.name, type: p.type, role: o && o.role ? o.role : defaultRole(p), include: o ? o.include !== false : true, label: o && o.label ? o.label : p.name }; });
  }

  function fmt(x) { if (x === undefined || x !== x) return "–"; var a = Math.abs(x); return a >= 1e6 || (a > 0 && a < 1e-3) ? x.toExponential(2) : String(+x.toPrecision(5)); }
  var TYPES = ["int", "float", "bool", "datetime", "category", "text"], ROLES = ["measure", "dimension", "time", "id", "text", "ignore"];

  function renderSchemaTable(el, prof, o) {
    o = o || {};
    var schema = (o.schema || prof.columns.map(function (p) { return { name: p.name, type: p.type, role: defaultRole(p), include: true, label: p.name }; })).map(function (s) { return Object.assign({}, s); });
    var h = '<div class="scroll"><table><thead><tr><th>Use</th><th>Column</th><th>Label</th><th>Type</th><th>Role</th><th class="n">Missing</th><th class="n">Unique</th><th>Completeness</th><th>Flags</th></tr></thead><tbody>';
    prof.columns.forEach(function (p, i) {
      var s = schema[i];
      h += "<tr data-i='" + i + "'><td><input type='checkbox' data-k='include' aria-label='Include " + esc(p.name) + "'" + (s.include ? " checked" : "") + "></td>" +
        "<td class='mono'>" + esc(p.name) + "</td><td><input data-k='label' value='" + esc(s.label) + "' style='width:9em'></td>" +
        "<td><select data-k='type'>" + TYPES.map(function (t) { return "<option" + (t === s.type ? " selected" : "") + ">" + t + "</option>"; }).join("") + "</select></td>" +
        "<td><select data-k='role'>" + ROLES.map(function (t) { return "<option" + (t === s.role ? " selected" : "") + ">" + t + "</option>"; }).join("") + "</select></td>" +
        "<td class='n'" + (p.missingPct > 20 ? " style='color:var(--warn)'" : "") + ">" + p.missing + "</td><td class='n'>" + p.unique + "</td>" +
        "<td><div class='bar'><i style='width:" + (100 - p.missingPct).toFixed(1) + "%" + (p.missingPct > 20 ? ";background:var(--warn)" : "") + "'></i></div></td>" +
        "<td>" + p.flags.map(function (f) { return "<span class='chip " + (f.level === "bad" ? "bad" : f.level === "warn" ? "warn" : "") + "' title='" + esc(f.msg) + "'>" + esc(f.code) + "</span>"; }).join(" ") + "</td></tr>";
    });
    el.innerHTML = h + "</tbody></table></div>";
    el.onchange = function (e) {
      var t = e.target, tr = t.closest && t.closest("tr"); if (!tr || !t.dataset.k) return;
      var i = +tr.dataset.i, k = t.dataset.k, v = k === "include" ? t.checked : t.value, prev = schema[i][k];
      schema[i][k] = v;
      if (o.onChange) o.onChange(schema.map(function (s) { return Object.assign({}, s); }), { column: schema[i].name, key: k, from: prev, to: v });
    };
    return { getSchema: function () { return schema.map(function (s) { return Object.assign({}, s); }); } };
  }

  function renderQuality(el, prof) {
    var lv = prof.quality.score >= 90 ? "ok" : prof.quality.score >= 70 ? "warn" : "bad", h = "<div class='chips'>" +
      "<span class='chip " + lv + "'>quality " + prof.quality.score + "/100</span><span class='chip'>" + prof.rows.toLocaleString() + " rows</span><span class='chip'>" + prof.cols + " columns</span>" +
      (prof.duplicateRows === null ? "<span class='chip'>duplicates: not checked (&gt;500k rows)</span>" : "<span class='chip" + (prof.duplicateRows ? " warn" : " ok") + "'>" + prof.duplicateRows + " duplicate rows</span>") + "</div>";
    var pen = prof.quality.penalties; if (pen.length) h += "<details class='how'><summary>How the score is computed</summary>100 minus: " + pen.map(function (p) { return esc(p.where) + " (" + esc(p.why) + ") −" + p.points.toFixed(1); }).join("; ") + ".</details>";
    el.innerHTML = h;
  }

  RH.register({ name: "rh-profile", version: "1.0.0", deps: ["rh-core", "rh-frame"],
    api: { defaultSchema: defaultSchema, profile: profile, applyCoerced: applyCoerced, quantile: quantile, defaultRole: defaultRole, renderSchemaTable: renderSchemaTable, renderQuality: renderQuality, fmt: fmt } });
})(typeof window !== "undefined" ? window : globalThis);
