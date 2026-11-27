/*!
 * rh-clean v1.0.0  (Report Hub)
 * Replayable data-cleaning recipe. A recipe is a JSON list of ops stored in the manifest (data[i].cleaning); applying it to the
 * ingested frame always gives the same result and a log of what changed (rows before/after) so reports can state it.
 * Dependencies: rh-core, rh-frame.
 *
 * Ops
 *   {op:"dedupe", cols?:[names]}                       drop duplicate rows, keep first (pandas drop_duplicates; missing equals missing)
 *   {op:"dropna", cols?:[names], how?:"any"|"all"}     drop rows with missing values in cols (default all columns, how any)
 *   {op:"fillna", col, method:"mean|median|value|ffill|bfill", value?}   fill one column
 *   {op:"dropOutliers", col, k?:1.5}                   drop rows outside [Q1-k*IQR, Q3+k*IQR] (missing values are kept)
 * API
 *   Clean.apply(frame, ops) -> {frame, log:[{op, text, before, after}]}      throws on unknown op / column
 *   Clean.validate(ops, frame) -> [error strings]
 *   Clean.describe(op) -> readable sentence
 *   Clean.render(el, frame, ops, onChange(ops)) -> {destroy()}                 small editor + effect log
 * Limits: dedupe builds one string key per row (fine to ~1M rows); fillna(mean/median) uses non-missing values of that column only.
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-frame")) throw new Error("rh-clean requires rh-core and rh-frame");
  var F = RH.get("rh-frame"), esc = RH.escapeHtml;

  function quant(s, p) { var n = s.length, h = (n - 1) * p, l = Math.floor(h), u = Math.min(l + 1, n - 1); return s[l] + (h - l) * (s[u] - s[l]); }
  function colKey(c, i) { var d = c.data[i]; if (c.type === "category") return d < 0 ? "∅" : "c" + d; if (c.type === "text") return d === null ? "∅" : "s" + d; return d !== d ? "∅" : "n" + d; }

  function describe(op) {
    switch (op.op) {
      case "dedupe": return "Drop duplicate rows" + (op.cols && op.cols.length ? " (by " + op.cols.join(", ") + ")" : " (all columns)") + ", keep first";
      case "dropna": return "Drop rows with missing " + (op.cols && op.cols.length ? op.cols.join(", ") : "values in any column") + (op.how === "all" ? " (only if all missing)" : "");
      case "fillna": return "Fill missing " + op.col + " with " + (op.method === "value" ? JSON.stringify(op.value) : op.method);
      case "dropOutliers": return "Drop " + op.col + " outliers beyond " + (op.k == null ? 1.5 : op.k) + " x IQR";
      default: return "Unknown op " + op.op;
    }
  }
  function validate(ops, frame) {
    var errs = [];
    (ops || []).forEach(function (o, i) {
      var tag = "cleaning[" + i + "] ";
      if (["dedupe", "dropna", "fillna", "dropOutliers"].indexOf(o.op) < 0) { errs.push(tag + "unknown op '" + o.op + "'"); return; }
      var cols = (o.cols || []).concat(o.col ? [o.col] : []);
      cols.forEach(function (c) { if (frame && !frame.has(c)) errs.push(tag + "column '" + c + "' not found"); });
      if (o.op === "fillna" && ["mean", "median", "value", "ffill", "bfill"].indexOf(o.method) < 0) errs.push(tag + "bad fillna method");
      if ((o.op === "fillna" || o.op === "dropOutliers") && !o.col) errs.push(tag + "needs col");
      if (frame && o.col && frame.has(o.col) && (o.op === "dropOutliers" || (o.op === "fillna" && (o.method === "mean" || o.method === "median"))) && !F.isNumLike(frame.col(o.col).type)) errs.push(tag + "'" + o.col + "' must be numeric");
    });
    return errs;
  }

  function apply(frame, ops) {
    var f = frame, log = [];
    (ops || []).forEach(function (o) {
      var before = f.nrows, errs = validate([o], f); if (errs.length) throw new Error(errs[0].replace(/^cleaning\[0\] /, ""));
      if (o.op === "dedupe") {
        var cols = (o.cols && o.cols.length ? o.cols : f.names).map(function (n) { return f.col(n); }), seen = new Set(), keep = [];
        for (var i = 0; i < f.nrows; i++) { var k = ""; for (var j = 0; j < cols.length; j++) k += colKey(cols[j], i) + "\u0001"; if (!seen.has(k)) { seen.add(k); keep.push(i); } }
        f = f.take(Int32Array.from(keep));
      } else if (o.op === "dropna") f = f.dropna({ subset: o.cols && o.cols.length ? o.cols : undefined, how: o.how || "any" });
      else if (o.op === "fillna") f = f.fillna(o.col, { method: o.method, value: o.value });
      else if (o.op === "dropOutliers") {
        var c = f.col(o.col), v = []; for (var r = 0; r < f.nrows; r++) if (c.data[r] === c.data[r]) v.push(c.data[r]);
        var s = Float64Array.from(v).sort(), q1 = quant(s, .25), q3 = quant(s, .75), kk = o.k == null ? 1.5 : o.k, lo = q1 - kk * (q3 - q1), hi = q3 + kk * (q3 - q1), keep2 = [];
        for (var t = 0; t < f.nrows; t++) { var x = c.data[t]; if (x !== x || (x >= lo && x <= hi)) keep2.push(t); }
        f = f.take(Int32Array.from(keep2));
      }
      log.push({ op: o.op, text: describe(o), before: before, after: f.nrows });
    });
    return { frame: f, log: log };
  }

  function render(el, frame, ops, onChange) {
    var doc = root.document, cur = (ops || []).map(function (o) { return Object.assign({}, o); });
    function draw() {
      var res; try { res = apply(frame, cur); } catch (e) { res = { log: [], error: e.message }; }
      var names = frame ? frame.names : [], numeric = frame ? frame.cols.filter(function (c) { return F.isNumLike(c.type) && c.type !== "bool"; }).map(function (c) { return c.name; }) : [];
      el.innerHTML = "<div class='scroll'><table><thead><tr><th>#</th><th>Step</th><th class='n'>Rows before</th><th class='n'>Rows after</th><th></th></tr></thead><tbody>" +
        (cur.length ? cur.map(function (o, i) { var l = res.log[i]; return "<tr><td>" + (i + 1) + "</td><td>" + esc(describe(o)) + "</td><td class='n'>" + (l ? l.before : "–") + "</td><td class='n'>" + (l ? l.after : "–") + "</td><td><button class='btn' data-rm='" + i + "' aria-label='Remove step " + (i + 1) + "'>✕</button></td></tr>"; }).join("") : "<tr><td colspan='5' style='color:var(--faint,#5e6e84)'>No cleaning steps. Data is used as ingested.</td></tr>") + "</tbody></table></div>" +
        (res.error ? "<div class='err' role='alert'>" + esc(res.error) + "</div>" : "") +
        "<div class='row' style='margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;align-items:center'><select data-k='op' aria-label='Cleaning step'><option value='dedupe'>drop duplicate rows</option><option value='dropna'>drop rows with missing</option><option value='fillna'>fill missing</option><option value='dropOutliers'>drop outliers</option></select>" +
        "<select data-k='col' aria-label='Column'>" + names.map(function (n) { return "<option>" + esc(n) + "</option>"; }).join("") + "</select><select data-k='method' aria-label='Fill method'><option>mean</option><option>median</option><option>ffill</option><option>bfill</option></select><button class='btn' data-add='1'>Add step</button></div>" +
        "<p style='font-size:12px;color:var(--faint,#5e6e84)'>Steps run in order on the ingested data; every report number uses the result. Duplicates: by all columns. Missing: by the column chosen (dropna uses it; dedupe ignores it).</p>";
      Array.prototype.forEach.call(el.querySelectorAll("[data-rm]"), function (b) { b.onclick = function () { cur.splice(+b.getAttribute("data-rm"), 1); changed(); }; });
      var addb = el.querySelector("[data-add]"); if (addb) addb.onclick = function () {
        var op = el.querySelector("[data-k=op]").value, col = el.querySelector("[data-k=col]").value, method = el.querySelector("[data-k=method]").value, o = { op: op };
        if (op === "dropna") o.cols = [col]; if (op === "fillna") { o.col = col; o.method = method; } if (op === "dropOutliers") { o.col = col; o.k = 1.5; }
        if (op === "fillna" || op === "dropOutliers") { if (numeric.indexOf(col) < 0) { var m = el.querySelector(".err") || el.appendChild(doc.createElement("div")); m.className = "err"; m.textContent = "Pick a numeric column for this step."; return; } }
        cur.push(o); changed();
      };
    }
    function changed() { if (onChange) onChange(cur.map(function (o) { return Object.assign({}, o); })); draw(); }
    draw();
    return { destroy: function () { el.innerHTML = ""; } };
  }

  RH.register({ name: "rh-clean", version: "1.0.0", deps: ["rh-core", "rh-frame"], api: { apply: apply, validate: validate, describe: describe, render: render } });
})(typeof window !== "undefined" ? window : globalThis);
