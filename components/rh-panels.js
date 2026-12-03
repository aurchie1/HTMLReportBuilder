/*!
 * rh-panels v1.3.0  (Report Hub)
 * Component adapters that connect the grid and the binding slots to the analysis/chart components. Each adapter declares its
 * slots (what columns it needs, by type), options, and how to draw. Also publishes statistics to rh-values so narrative tokens
 * (and drag-in value chips) always have something to point at.
 * Dependencies: rh-core, rh-describe, rh-chart, rh-values, rh-kpi, rh-narrative, rh-bind, rh-frame.
 *
 * API
 *   Panels.list()                       -> palette items [{component,label,desc}]
 *   Panels.starter(columns)             -> {summary, layout} starter report in manifest shape (explicit bindings, deterministic ids)
 *   Panels.defaults(component)          -> {span, options, bindings:{}}   (for Grid.mount defaults)
 *   Panels.title(panel)                 -> display title
 *   Panels.render(panel, body, api, env) -> {refresh(), destroy()}        (pass as Grid.mount render)
 *        env: {getFrame:(exceptCol?)=>Frame|null, columns:()=>[{name,type}], autoBind:true}
 *        adapter.filterBy: slot role whose bound column is exempt from cross-panel filters (passed to env.getFrame)
 *   Panels.publish(frame, valueCol, xCol?) -> publishes <col>.n/.mean/.meanCI/.median/.medianCI/.sd/.skew and <y>~<x>.rho/.slope/...
 *   Panels.ADAPTERS
 * Binding rules: slots filled by drag-drop or select; required slots empty => the panel shows what is missing instead of a blank chart.
 */
(function (root) {
  "use strict";
  var RH = root.RH, need = ["rh-describe", "rh-chart", "rh-values", "rh-kpi", "rh-narrative", "rh-bind", "rh-frame"];
  need.forEach(function (n) { if (!RH || !RH.get(n)) throw new Error("rh-panels requires " + n); });
  var D = RH.get("rh-describe"), C = RH.get("rh-chart"), V = RH.get("rh-values"), K = RH.get("rh-kpi"), N = RH.get("rh-narrative"), B = RH.get("rh-bind"), esc = RH.escapeHtml;

  function colData(frame, name) { return frame.col(name).data; }
  function groupLabels(frame, name) { var c = frame.col(name); return Array.prototype.map.call(c.data, function (v) { return c.type === "category" ? (v < 0 ? null : c.levels[v]) : (v !== v ? null : String(v === 1)); }); }

  function publish(frame, v, x) {
    var s = D.summarize(colData(frame, v));
    V.set(v + ".n", s.n, { label: "n (" + v + ")", how: s.how }); V.set(v + ".mean", s.mean, { label: "Mean " + v, how: "arithmetic mean" }); V.set(v + ".median", s.median, { label: "Median " + v, how: "linear-interpolated" });
    V.set(v + ".sd", s.sd, { label: "SD " + v, how: "n-1" }); V.set(v + ".skew", s.skew, { label: "Skew " + v, how: "G1" });
    if (s.ci) V.set(v + ".meanCI", [s.ci.lo, s.ci.hi], { label: "Mean CI " + v, how: "t interval" }); if (s.medianCI) V.set(v + ".medianCI", [s.medianCI.lo, s.medianCI.hi], { label: "Median CI " + v, how: "order statistics" });
    if (x && x !== v && frame.col(x).type !== "datetime") {
      var k = v + "~" + x, sp = D.correlation(colData(frame, x), colData(frame, v), { method: "spearman" }), fit = D.linreg(colData(frame, x), colData(frame, v));
      V.set(k + ".rho", sp.r, { label: "Spearman ρ " + k, how: sp.how }); if (sp.ci) V.set(k + ".rhoCI", [sp.ci.lo, sp.ci.hi]); V.set(k + ".n", sp.n); V.set(k + ".slope", fit.slope, { label: "Slope " + k, how: fit.how }); V.set(k + ".slopeCI", [fit.ciSlope.lo, fit.ciSlope.hi]);
    }
    return s;
  }

  var ADAPTERS = {
    "rh-histogram": {
      label: "Histogram", desc: "distribution of one numeric column", span: 6,
      slots: [{ role: "value", label: "Value", accept: ["numeric"], required: true }],
      options: { bins: "fd", density: false, level: 0.95 },
      schema: [{ key: "bins", label: "bins", type: "select", choices: ["fd", "sturges", "scott", "sqrt", "rice", "10", "20", "40"] }, { key: "density", label: "density", type: "checkbox" },
        { key: "level", label: "confidence level · higher widens intervals", type: "range", min: 80, max: 99, suffix: "%" }],
      draw: function (el, c) { publish(c.frame, c.bindings.value); var b = c.options.bins; return C.histogram(el, { values: colData(c.frame, c.bindings.value), bins: /^\d+$/.test(b) ? +b : b, density: !!c.options.density, level: c.options.level, xLabel: c.bindings.value }); }
    },
    "rh-pareto": {
      label: "Pareto", desc: "sorted categories with cumulative percentage", span: 12, filterBy: "category",
      slots: [{ role: "category", label: "Category", accept: ["category", "bool"], required: true }, { role: "value", label: "Value", accept: ["numeric"] }],
      options: { topN: 10, threshold: 80 },
      schema: [{ key: "topN", label: "top categories (0=all)", type: "number" }, { key: "threshold", label: "cumulative target %", type: "number" }],
      draw: function (el, c) {
        var b = c.bindings, f = c.frame, labels = b.category ? groupLabels(f, b.category) : [];
        var values = b.value ? Array.from(colData(f, b.value)) : null;
        return C.pareto(el, { labels: labels, values: values, xLabel: b.category, yLabel: b.value || "Count", cumulativeLabel: "Cumulative %", topN: +c.options.topN || 0, threshold: +c.options.threshold || 80 });
      }
    },
    "rh-scatter": {
      label: "Scatter", desc: "association, OLS fit + CI band", span: 6,
      slots: [{ role: "x", label: "X", accept: ["numeric"], required: true }, { role: "y", label: "Y", accept: ["numeric"], required: true }, { role: "group", label: "Group", accept: ["category", "bool"] }],
      options: { fit: true, level: 0.95 },
      schema: [{ key: "fit", label: "fit line", type: "checkbox" }, { key: "level", label: "confidence level · higher widens intervals", type: "range", min: 80, max: 99, suffix: "%" }],
      draw: function (el, c) { var b = c.bindings; publish(c.frame, b.y, b.x); return C.scatter(el, { x: colData(c.frame, b.x), y: colData(c.frame, b.y), group: b.group ? groupLabels(c.frame, b.group) : undefined, xLabel: b.x, yLabel: b.y, fit: c.options.fit !== false, level: c.options.level }); }
    },
    "rh-box": {
      label: "Box plot", desc: "quartiles, whiskers, outliers by group", span: 6, filterBy: "group",
      slots: [{ role: "value", label: "Value", accept: ["numeric"], required: true }, { role: "group", label: "Group by", accept: ["category", "bool"] }],
      options: { whisker: "1.5" },
      schema: [{ key: "whisker", label: "whisker reach (×IQR)", type: "select", choices: ["1.5", "2", "3"] }],
      draw: function (el, c) {
        var b = c.bindings, v = b.value; publish(c.frame, v);
        var h = C.box(el, { values: Array.from(colData(c.frame, v)), group: b.group ? groupLabels(c.frame, b.group) : undefined, xLabel: b.group || "", yLabel: v, whisker: +c.options.whisker || 1.5 }), it = h.model.items;
        if (it.length === 1 && it[0].n) {
          var g = it[0];
          V.set(v + ".q1", g.q1, { label: "Q1 " + v, how: "linear-interpolated" });
          V.set(v + ".q3", g.q3, { label: "Q3 " + v, how: "linear-interpolated" });
          V.set(v + ".iqr", g.q3 - g.q1, { label: "IQR " + v, how: "Q3 − Q1" });
          V.set(v + ".outliers", g.out.length, { label: "Outliers " + v, how: "beyond " + h.model.k + "×IQR" });
        }
        return h;
      }
    },
    "rh-line": {
      label: "Line / trend", desc: "time or ordered x, rolling mean", span: 12,
      slots: [{ role: "x", label: "X (time)", accept: ["datetime", "numeric"], required: true }, { role: "y", label: "Y", accept: ["numeric"], required: true, multiple: true }],
      options: { resample: "D", rolling: 7 },
      schema: [{ key: "resample", label: "bin", type: "select", choices: ["none", "H", "D", "W", "MS"] }, { key: "rolling", label: "rolling window (0=off)", type: "number" }],
      draw: function (el, c) {
        var b = c.bindings, ys = [].concat(b.y), f = c.frame, xt = f.col(b.x).type, time = xt === "datetime", rs = c.options.resample, x, series;
        if (time && rs && rs !== "none") { var spec = {}; ys.forEach(function (y, i) { spec["y" + i] = [y, "mean"]; }); var r = f.resample(b.x, rs, spec); x = Array.from(r.col(b.x).data); series = ys.map(function (y, i) { return { name: (rs ? rs + " mean " : "") + y, y: Array.from(r.col("y" + i).data) }; }); }
        else { x = Array.from(colData(f, b.x)); series = ys.map(function (y) { return { name: y, y: Array.from(colData(f, y)) }; }); }
        var w = +c.options.rolling; return C.line(el, { x: x, series: series, xType: time ? "time" : "number", xLabel: b.x, yLabel: ys.join(", "), rolling: w > 1 ? { series: 0, window: w } : undefined });
      }
    },
    "rh-kpi": {
      label: "KPI card", desc: "one statistic with its CI", span: 3,
      slots: [{ role: "value", label: "Value", accept: ["numeric"], required: true }],
      options: { stat: "median", level: 0.95 },
      schema: [{ key: "stat", label: "statistic", type: "select", choices: ["median", "mean", "sd", "n", "skew"] },
        { key: "level", label: "confidence level · higher widens intervals", type: "range", min: 80, max: 99, suffix: "%", showIf: { key: "stat", values: ["median", "mean"] } }],
      draw: function (el, c) {
        var v = c.bindings.value, st = c.options.stat || "median", level = c.options.level, s = D.summarize(colData(c.frame, v), { level: level }), ci = st === "median" ? s.medianCI : st === "mean" ? s.ci : null;
        publish(c.frame, v);
        K.render(el, { label: st + " " + v, value: s[st], format: st === "n" ? "int" : "sig4", caption: ci ? Math.round(level * 100) + "% CI " + V.format([ci.lo, ci.hi], "ci sig3") : (s.missing + " missing dropped") });
        return { destroy: function () { el.innerHTML = ""; } };
      }
    },
    "rh-describe-table": {
      label: "Summary table", desc: "stats + CIs by group", span: 12,
      slots: [{ role: "value", label: "Value", accept: ["numeric"], required: true }, { role: "group", label: "Group by", accept: ["category", "bool"] }],
      options: { level: 0.95 }, schema: [{ key: "level", label: "confidence level · higher widens intervals", type: "range", min: 80, max: 99, suffix: "%" }],
      draw: function (el, c) {
        var v = c.bindings.value, g = c.bindings.group, s = publish(c.frame, v), rows = g ? D.byGroup(c.frame, v, g, { level: c.options.level }) : [Object.assign({ group: "All" }, D.summarize(colData(c.frame, v), { level: c.options.level }))];
        var t = root.document.createElement("div"), ch = root.document.createElement("div"); el.innerHTML = ""; el.appendChild(t); el.appendChild(ch);
        D.renderTable(t, rows, { groupLabel: g || "Group", level: c.options.level }); D.renderChips(ch, D.assumptionChips(s));
        var how = root.document.createElement("p"); how.style.cssText = "font-size:12px;color:var(--faint,#5e6e84)"; how.textContent = s.how; el.appendChild(how);
        return { destroy: function () { el.innerHTML = ""; } };
      }
    },
    "rh-profile": {
      label: "Data profile", desc: "per-column quality: types, missing, uniques", span: 12, slots: [], options: {}, schema: [], noConfig: true,
      draw: function (el, c) {
        var Pr = RH.get("rh-profile"); if (!Pr) throw new Error("rh-profile is not in this build");
        el.innerHTML = ""; Pr.renderQuality(el, Pr.profile(c.frame));
        return { destroy: function () { el.innerHTML = ""; } };
      }
    },
    "rh-narrative": {
      label: "Narrative", desc: "editable text with live {{tokens}}", span: 12, slots: [], options: { template: "" }, schema: [], noConfig: true,
      draw: function (el, c) { var h = N.render(el, { title: "Narrative", template: c.options.template, onChange: function (t) { c.setOptions({ template: t }); } }); el.__narr = h; return h; }
    }
  };


  /* Starter layout for a set of columns [{name,type}] -> {summary:[...], layout:[...]} in manifest shape (ids deterministic) */
  function starter(cols) {
    var isNum = function (c) { return c.type === "int" || c.type === "float"; }, idLike = /(^|_)id$|^id$|index|^row/i;
    var num = cols.filter(isNum).map(function (c) { return c.name; }), cand = num.filter(function (n) { return !idLike.test(n); }); if (!cand.length) cand = num;
    var cat = cols.filter(function (c) { return c.type === "category" || c.type === "bool"; }).map(function (c) { return c.name; }), tm = cols.filter(function (c) { return c.type === "datetime"; }).map(function (c) { return c.name; });
    if (!cand.length) return { summary: [], layout: [] };
    var v = cand.indexOf("wait_min") >= 0 ? "wait_min" : cand[cand.length > 1 && cand[0] === "volume" ? 1 : 0], x = cand.filter(function (n) { return n !== v; })[0], g = cat[0], t = tm[0], count = {};
    function item(component, bindings, options, span) { var base = component.replace(/^rh-/, ""); count[base] = (count[base] || 0) + 1; var d = defaults(component); return { id: base + "-" + count[base], component: component, span: span || d.span, options: Object.assign(d.options, options || {}), bindings: bindings }; }
    var tpl = "Median " + v + " was {{" + v + ".median|sig3}} (95% CI {{" + v + ".medianCI|ci sig3}}) against a mean of {{" + v + ".mean|sig3}}; skew is {{" + v + ".skew|n2}}" + (x ? ", so the median is the safer summary. Each panel states how it was computed; tokens update live." : ".");
    var summary = [item("rh-kpi", { value: v }, { stat: "median" }), item("rh-kpi", { value: v }, { stat: "mean" }), item("rh-kpi", { value: v }, { stat: "n" }), item("rh-kpi", { value: v }, { stat: "skew" }), item("rh-narrative", {}, { template: tpl })];
    var layout = [item("rh-histogram", { value: v })];
    if (x) layout.push(item("rh-scatter", g ? { x: x, y: v, group: g } : { x: x, y: v }));
    if (g) layout.push(item("rh-pareto", { category: g, value: v }));
    if (t) layout.push(item("rh-line", { x: t, y: [v] }));
    layout.push(item("rh-describe-table", g ? { value: v, group: g } : { value: v }));
    return { summary: summary.map(function (p, i) { return Object.assign(p, { order: i }); }), layout: layout.map(function (p, i) { return Object.assign(p, { order: i }); }) };
  }

  function list() { return Object.keys(ADAPTERS).map(function (k) { return { component: k, label: ADAPTERS[k].label, desc: ADAPTERS[k].desc }; }); }
  function defaults(component) { var a = ADAPTERS[component]; if (!a) throw new Error("unknown component: " + component); return { span: a.span, options: JSON.parse(JSON.stringify(a.options)), bindings: {} }; }
  function title(p) { var a = ADAPTERS[p.component]; return (a ? a.label : p.component) + " · " + p.id; }

  function render(panel, body, api, env) {
    var a = ADAPTERS[panel.component], inst = null, bindings = Object.assign({}, panel.bindings), options = Object.assign({}, a && a.options, panel.options), slots = {};
    if (!a) { body.textContent = "Unknown component: " + panel.component; return null; }
    var cfg = root.document.createElement("div"), viz = root.document.createElement("div"); cfg.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:flex-start"; body.appendChild(cfg); body.appendChild(viz);
    function frame() { return env.getFrame ? env.getFrame(a.filterBy ? bindings[a.filterBy] : undefined) : null; }
    function cols() { return env.columns ? env.columns() : []; }
    var lastSaved = JSON.stringify([panel.bindings || {}, panel.options || {}]);
    function persist() { var now = JSON.stringify([bindings, options]); if (now === lastSaved) return; lastSaved = now; api.update(panel.id, { bindings: Object.assign({}, bindings), options: Object.assign({}, options) }); }   // only real changes mark a report dirty
    function missing() { return a.slots.filter(function (s) { return s.required && (s.multiple ? !(bindings[s.role] && bindings[s.role].length) : !bindings[s.role]); }).map(function (s) { return s.label; }); }
    function draw() {
      if (inst && inst.destroy) { try { inst.destroy(); } catch (e) { /* ignore */ } } inst = null; viz.innerHTML = "";
      var f = frame(); if (!f) { viz.innerHTML = "<p class='meta' style='color:var(--faint,#5e6e84)'>Load data to draw this panel.</p>"; return; }
      var m = missing(); if (m.length) { viz.innerHTML = "<p style='color:var(--warn,#fbbf24);font:13px var(--sans,system-ui)'>Drag a column into: " + m.map(esc).join(", ") + "</p>"; return; }
      var names = f.names; for (var role in bindings) { var v = [].concat(bindings[role]).filter(Boolean); for (var i = 0; i < v.length; i++) if (names.indexOf(v[i]) < 0) { viz.innerHTML = "<p style='color:var(--warn,#fbbf24);font:13px var(--sans,system-ui)'>Column <b>" + esc(v[i]) + "</b> is not in the current data. Rebind it.</p>"; return; } }
      try { inst = a.draw(viz, { frame: f, bindings: bindings, options: options, setOptions: function (p) { Object.assign(options, p); persist(); } }); }
      catch (e) { viz.innerHTML = "<p style='color:var(--bad,#f87171);font:13px var(--mono,monospace)'>" + esc(e.message) + "</p>"; }
    }
    a.slots.forEach(function (s) {
      var d = root.document.createElement("div"); cfg.appendChild(d);
      slots[s.role] = B.slot(d, { role: s.role, label: s.label, accept: s.accept, multiple: s.multiple, required: s.required, columns: cols, value: bindings[s.role], onChange: function (v) { bindings[s.role] = v; persist(); draw(); } });
    });
    var optionControls = [];
    function updateOptionVisibility() {
      optionControls.forEach(function (c) { c.el.hidden = !!(c.schema.showIf && c.schema.showIf.values.indexOf(options[c.schema.showIf.key]) < 0); });
    }
    (a.schema || []).forEach(function (o) {
      var w = root.document.createElement("label"); w.style.cssText = "display:flex;flex-direction:column;font:10px var(--mono,monospace);color:var(--muted,#93a3b8);gap:3px;text-transform:uppercase;letter-spacing:.08em"; w.appendChild(root.document.createTextNode(o.label));
      var inp, valueText = null; if (o.type === "select") { inp = root.document.createElement("select"); o.choices.forEach(function (ch) { var op = root.document.createElement("option"); op.textContent = ch; op.value = ch; inp.appendChild(op); }); inp.value = String(options[o.key]); }
      else if (o.type === "checkbox") { inp = root.document.createElement("input"); inp.type = "checkbox"; inp.checked = options[o.key] !== false && !!options[o.key]; }
      else if (o.type === "range") {
        inp = root.document.createElement("input"); inp.type = "range"; inp.min = o.min; inp.max = o.max; inp.step = o.step || 1; inp.value = String(Math.round(options[o.key] * 100)); inp.style.width = "10em";
        valueText = root.document.createElement("span"); valueText.textContent = inp.value + (o.suffix || ""); inp.addEventListener("input", function () { valueText.textContent = inp.value + (o.suffix || ""); });
      }
      else { inp = root.document.createElement("input"); inp.type = "number"; inp.min = 0; inp.value = options[o.key]; inp.style.width = "6em"; }
      inp.style.cssText += ";background:var(--raised,#1a2332);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:6px;padding:3px 6px;font:12px var(--mono,monospace)";
      inp.setAttribute("aria-label", o.label);
      inp.onchange = function () { options[o.key] = o.type === "checkbox" ? inp.checked : o.type === "number" ? +inp.value : o.type === "range" ? +inp.value / 100 : inp.value; if (valueText) valueText.textContent = inp.value + (o.suffix || ""); updateOptionVisibility(); persist(); draw(); };
      w.appendChild(inp); if (valueText) w.appendChild(valueText); cfg.appendChild(w); optionControls.push({ el: w, schema: o });
    });
    updateOptionVisibility();
    if (env.autoBind !== false && !Object.keys(bindings).length && frame()) { bindings = B.autoBind(a.slots, cols()); persist(); a.slots.forEach(function (s) { if (bindings[s.role]) slots[s.role].set(bindings[s.role]); }); }
    draw();
    return {
      refresh: function () {
        if (env.autoBind !== false && frame()) { var fresh = B.autoBind(a.slots, cols()); a.slots.forEach(function (s) { var cur = bindings[s.role]; var valid = [].concat(cur).filter(Boolean).every(function (n) { return frame().names.indexOf(n) >= 0; }); if (!cur || !valid) { if (fresh[s.role]) bindings[s.role] = fresh[s.role]; else delete bindings[s.role]; } }); persist(); }
        a.slots.forEach(function (s) { slots[s.role].set(bindings[s.role]); slots[s.role].refresh(); }); draw();
      },
      destroy: function () { if (inst && inst.destroy) { try { inst.destroy(); } catch (e) { /* ignore */ } } Object.keys(slots).forEach(function (k) { slots[k].destroy(); }); body.innerHTML = ""; }
    };
  }

  RH.register({ name: "rh-panels", version: "1.3.0", deps: need.concat("rh-core"), api: { list: list, starter: starter, defaults: defaults, title: title, render: render, publish: publish, ADAPTERS: ADAPTERS } });
})(typeof window !== "undefined" ? window : globalThis);
