/*!
 * rh-pivot v1.0.0  (Report Hub)
 * Cross-tab: row category x column category, aggregated value, optional totals + heat shading.
 * Dependencies: rh-core. Optional: rh-values (formatting), rh-panels (adds the "rh-pivot" panel).
 *
 * Pure
 *   Pivot.compute(frame, {row, col?, value?, agg:"count", sort:"total"|"label", maxRows:200, maxCols:20})
 *     -> {rows:[label], cols:[label], cells:{r:{c:num}}, rowTotals:{r:num}, colTotals:{c:num}, grand:num, n, agg, hiddenRows, hiddenCols}
 *     agg: count | sum | mean | min | max. Totals are computed from the raw rows (a mean total is the true mean, not a mean of means).
 *     Missing category -> "(missing)" (always sorted last). Missing value rows are skipped for non-count aggregates; count counts every row.
 * DOM
 *   Pivot.render(el, result, {heat:true, totals:true, format, rowLabel, colLabel, valueLabel}) -> {destroy()}
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-pivot requires rh-core");
  var esc = RH.escapeHtml, AGG = ["count", "sum", "mean", "min", "max"], MISSING = "(missing)";

  function labelAt(c, i) {
    var v = c.data[i];
    if (c.type === "category") return v < 0 ? MISSING : c.levels[v];
    return v !== v ? MISSING : String(v === 1);
  }
  function acc() { return { n: 0, s: 0, min: Infinity, max: -Infinity, k: 0 }; }
  function add(a, v) { a.n++; if (v != null) { a.k++; a.s += v; if (v < a.min) a.min = v; if (v > a.max) a.max = v; } }
  function fin(a, agg) {
    if (!a) return null;
    if (agg === "count") return a.n;
    if (!a.k) return null;
    return agg === "sum" ? a.s : agg === "mean" ? a.s / a.k : agg === "min" ? a.min : a.max;
  }

  function compute(frame, o) {
    if (!o || !o.row) throw new Error("pivot needs a 'row' binding");
    var agg = o.agg || "count"; if (AGG.indexOf(agg) < 0) throw new Error("pivot agg must be one of " + AGG.join(", "));
    if (agg !== "count" && !o.value) throw new Error("pivot agg '" + agg + "' needs a 'value' binding");
    var rc = frame.col(o.row), cc = o.col ? frame.col(o.col) : null, vc = o.value ? frame.col(o.value) : null;
    var cells = {}, rt = {}, ct = {}, grand = acc(), n = frame.nrows, ALL = "All";
    for (var i = 0; i < n; i++) {
      var r = labelAt(rc, i), c = cc ? labelAt(cc, i) : ALL, v = null;
      if (vc) { v = vc.data[i]; if (v !== v) v = null; }
      if (agg !== "count" && v == null) continue;
      if (!cells[r]) cells[r] = {};
      if (!cells[r][c]) cells[r][c] = acc();
      add(cells[r][c], v);
      add(rt[r] || (rt[r] = acc()), v); add(ct[c] || (ct[c] = acc()), v); add(grand, v);
    }
    var rows = Object.keys(rt), cols = Object.keys(ct), maxR = o.maxRows || 200, maxC = o.maxCols || 20;
    var rv = {}, cv = {}; rows.forEach(function (k) { rv[k] = fin(rt[k], agg); }); cols.forEach(function (k) { cv[k] = fin(ct[k], agg); });
    function by(vals, sort) {
      return function (a, b) {
        if (a === MISSING) return 1; if (b === MISSING) return -1;
        if (sort === "label") return a < b ? -1 : a > b ? 1 : 0;
        return (vals[b] || 0) - (vals[a] || 0) || (a < b ? -1 : 1);
      };
    }
    rows.sort(by(rv, o.sort || "total")); cols.sort(by(cv, o.sort || "total"));
    var hr = Math.max(0, rows.length - maxR), hc = Math.max(0, cols.length - maxC);
    rows = rows.slice(0, maxR); cols = cols.slice(0, maxC);
    var out = {};
    rows.forEach(function (r) { out[r] = {}; cols.forEach(function (c) { var a = cells[r] && cells[r][c]; if (a) out[r][c] = fin(a, agg); }); });
    return { rows: rows, cols: cols, cells: out, rowTotals: rv, colTotals: cv, grand: fin(grand, agg), n: grand.n, agg: agg, hiddenRows: hr, hiddenCols: hc };
  }

  function fmt(v, f) {
    if (v == null) return "";
    var V = RH.get("rh-values"); return V && V.format ? V.format(v, f || "sig4") : String(Math.round(v * 1000) / 1000);
  }
  var CSS = ".rh-pivot{overflow:auto;max-height:min(70vh,640px)}.rh-pivot table{border-collapse:collapse;font:12px var(--mono,monospace);color:var(--ink,#e6edf5)}" +
    ".rh-pivot th,.rh-pivot td{padding:4px 10px;border:1px solid var(--line,#243044);text-align:right;white-space:nowrap}" +
    ".rh-pivot thead th{position:sticky;top:0;z-index:2;background:var(--panel,#121923);color:var(--muted,#93a3b8)}" +
    ".rh-pivot tbody th{position:sticky;left:0;z-index:1;background:var(--panel,#121923);text-align:left;font-weight:600}" +
    ".rh-pivot td{position:relative}.rh-pivot td i{position:absolute;inset:0;background:var(--s1,#56b4e9);pointer-events:none}.rh-pivot td b{position:relative;font-weight:400}" +
    ".rh-pivot .tot{font-weight:600;background:var(--raised,#1a2332)}.rh-pivot .note{font:11px var(--mono,monospace);color:var(--muted,#93a3b8);margin-top:6px}";
  function injectCss() { if (root.document && !root.document.getElementById("rh-pivot-css")) { var s = root.document.createElement("style"); s.id = "rh-pivot-css"; s.textContent = CSS; root.document.head.appendChild(s); } }

  function render(el, res, o) {
    injectCss(); o = o || {}; el.classList.add("rh-pivot");
    var heat = o.heat !== false, tot = o.totals !== false, hi = -Infinity, lo = Infinity, single = res.cols.length === 1 && res.cols[0] === "All";
    res.rows.forEach(function (r) { res.cols.forEach(function (c) { var v = res.cells[r][c]; if (v != null) { if (v > hi) hi = v; if (v < lo) lo = v; } }); });
    if (lo > 0) lo = 0;
    var h = "<table role='table'><thead><tr><th>" + esc(o.rowLabel || "") + (o.colLabel ? " / " + esc(o.colLabel) : "") + "</th>";
    res.cols.forEach(function (c) { h += "<th scope='col'>" + esc(single ? res.agg : c) + "</th>"; });
    if (tot && !single) h += "<th class='tot'>Total</th>";
    h += "</tr></thead><tbody>";
    res.rows.forEach(function (r) {
      h += "<tr><th scope='row'>" + esc(r) + "</th>";
      res.cols.forEach(function (c) {
        var v = res.cells[r][c], op = heat && v != null && hi > lo ? (0.08 + 0.7 * (v - lo) / (hi - lo)).toFixed(3) : 0;
        h += "<td>" + (op ? "<i style='opacity:" + op + "'></i>" : "") + "<b>" + esc(fmt(v, o.format)) + "</b></td>";
      });
      if (tot && !single) h += "<td class='tot'>" + esc(fmt(res.rowTotals[r], o.format)) + "</td>";
      h += "</tr>";
    });
    if (tot) {
      h += "<tr><th scope='row' class='tot'>Total</th>";
      res.cols.forEach(function (c) { h += "<td class='tot'>" + esc(fmt(res.colTotals[c], o.format)) + "</td>"; });
      if (!single) h += "<td class='tot'>" + esc(fmt(res.grand, o.format)) + "</td>";
      h += "</tr>";
    }
    h += "</tbody></table>";
    var notes = []; if (res.hiddenRows) notes.push(res.hiddenRows + " more rows hidden"); if (res.hiddenCols) notes.push(res.hiddenCols + " more columns hidden");
    h += "<div class='note'>" + esc(res.agg) + (o.valueLabel ? " of " + esc(o.valueLabel) : "") + " · " + res.n + " rows" + (notes.length ? " · " + esc(notes.join(", ")) + " (totals include them)" : "") + "</div>";
    el.innerHTML = h;
    return { destroy: function () { el.classList.remove("rh-pivot"); el.innerHTML = ""; } };
  }

  var ADAPTER = {
    label: "Pivot", desc: "cross-tab of two categories with an aggregate", span: 12,
    slots: [{ role: "row", label: "Rows", accept: ["category", "bool"], required: true }, { role: "col", label: "Columns", accept: ["category", "bool"] }, { role: "value", label: "Value", accept: ["numeric"] }],
    options: { agg: "count", sort: "total", totals: true, heat: true, maxRows: 200, maxCols: 20 },
    schema: [{ key: "agg", label: "aggregate", type: "select", choices: AGG }, { key: "sort", label: "sort", type: "select", choices: ["total", "label"] },
      { key: "totals", label: "totals", type: "checkbox" }, { key: "heat", label: "heat shading", type: "checkbox" }, { key: "maxRows", label: "max rows", type: "number" }, { key: "maxCols", label: "max columns", type: "number" }],
    draw: function (el, c) {
      var b = c.bindings, o = c.options, res = compute(c.frame, { row: b.row, col: b.col, value: b.value, agg: b.value ? o.agg : "count", sort: o.sort, maxRows: +o.maxRows || 200, maxCols: +o.maxCols || 20 });
      return render(el, res, { heat: o.heat !== false, totals: o.totals !== false, rowLabel: b.row, colLabel: b.col, valueLabel: b.value });
    }
  };
  var P = RH.get("rh-panels"); if (P && P.ADAPTERS && !P.ADAPTERS["rh-pivot"]) P.ADAPTERS["rh-pivot"] = ADAPTER;

  RH.register({ name: "rh-pivot", version: "1.0.0", deps: ["rh-core"], api: { compute: compute, render: render, injectCss: injectCss, ADAPTER: ADAPTER, CSS: CSS, AGG: AGG } });
})(typeof window !== "undefined" ? window : globalThis);
