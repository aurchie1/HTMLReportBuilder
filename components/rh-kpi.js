/*!
 * rh-kpi v1.0.0  (Report Hub)
 * KPI card with optional delta, sparkline and caption; live-bound to rh-values.
 * Dependencies: rh-core, rh-values.
 *
 * API
 *   KPI.render(el, {label, value|path, format:"n1", unit, delta, deltaGoodWhen:"up"|"down", spark:[numbers], caption, level}) -> {update(opts), destroy()}
 *     value: number|string literal, or `path` to follow in rh-values (card re-renders when the value changes).
 *     delta: number (shown as signed %, pass fraction e.g. -0.042) or {text, dir:"up"|"down"|"flat"}.
 *   KPI.sparkSvg(values, W=100, H=34) -> svg string (min-max scaled, missing values break the line)
 *   KPI.CSS / KPI.injectCss()
 * Usage:  RH.get("rh-kpi").render(div, {label:"Median wait", path:"wait.median", format:"n1", unit:"min"});
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-values")) throw new Error("rh-kpi requires rh-core and rh-values");
  var V = RH.get("rh-values"), esc = RH.escapeHtml;
  var CSS = ".rh-kpi{font-family:var(--sans,system-ui)}.rh-kpi .lbl{font-size:12px;color:var(--muted,#93a3b8)}.rh-kpi .val{font:600 clamp(1.5rem,3vw,2rem)/1.1 var(--mono,monospace);margin:6px 0 4px;letter-spacing:-.02em;color:var(--ink,#e6edf5)}" +
    ".rh-kpi .val small{font-size:.5em;color:var(--muted,#93a3b8);margin-left:4px}.rh-kpi .delta{font:12px var(--mono,monospace);color:var(--muted,#93a3b8)}.rh-kpi .delta.good{color:var(--ok,#34d399)}.rh-kpi .delta.bad{color:var(--bad,#f87171)}" +
    ".rh-kpi .cap{font-size:12px;color:var(--faint,#5e6e84);margin-top:4px}.rh-kpi svg{width:100%;height:34px;margin-top:6px}";
  function injectCss() { if (root.document && !root.document.getElementById("rh-kpi-css")) { var s = root.document.createElement("style"); s.id = "rh-kpi-css"; s.textContent = CSS; root.document.head.appendChild(s); } }

  function sparkSvg(vals, W, H) {
    W = W || 100; H = H || 34; var lo = Infinity, hi = -Infinity, i, n = vals.length;
    for (i = 0; i < n; i++) { var v = vals[i]; if (v === v && v !== null) { if (v < lo) lo = v; if (v > hi) hi = v; } }
    if (lo === Infinity) return ""; var span = hi - lo || 1, d = "", pen = false;
    for (i = 0; i < n; i++) { var y = vals[i]; if (y !== y || y === null) { pen = false; continue; } d += (pen ? "L" : "M") + (n > 1 ? (i * W / (n - 1)).toFixed(1) : W / 2) + " " + (H - 3 - (y - lo) / span * (H - 6)).toFixed(1); pen = true; }
    return "<svg viewBox='0 0 " + W + " " + H + "' preserveAspectRatio='none' aria-hidden='true'><path d='" + d + "' style='fill:none;stroke:var(--s1,#56b4e9);stroke-width:1.8;vector-effect:non-scaling-stroke'/></svg>";
  }

  function render(el, opts) {
    injectCss(); var cur = Object.assign({}, opts), unsub = null; el.classList.add("rh-kpi");
    function value() { return cur.path ? V.get(cur.path) : cur.value; }
    function draw() {
      var v = value(), txt = typeof v === "string" ? v : V.format(v, cur.format || "sig4"), meta = cur.path ? V.meta(cur.path) : null;
      var unit = cur.unit || (meta && meta.unit) || "", label = cur.label || (meta && meta.label) || cur.path || "";
      var d = cur.delta, dh = "";
      if (d !== undefined && d !== null) {
        var dir, text; if (typeof d === "number") { dir = d > 0 ? "up" : d < 0 ? "down" : "flat"; text = (d > 0 ? "▲ +" : d < 0 ? "▼ " : "■ ") + (d * 100).toFixed(1) + "%"; } else { dir = d.dir || "flat"; text = (dir === "up" ? "▲ " : dir === "down" ? "▼ " : "■ ") + d.text; }
        var good = cur.deltaGoodWhen ? (dir === cur.deltaGoodWhen ? "good" : dir === "flat" ? "" : "bad") : "";
        dh = "<div class='delta " + good + "'>" + esc(text) + "</div>";
      }
      el.innerHTML = "<div class='lbl'>" + esc(label) + "</div><div class='val'>" + esc(txt) + (unit ? "<small>" + esc(unit) + "</small>" : "") + "</div>" + dh +
        (cur.spark ? sparkSvg(cur.spark) : "") + (cur.caption ? "<div class='cap'>" + esc(cur.caption) + "</div>" : "");
      el.setAttribute("aria-label", label + ": " + txt + (unit ? " " + unit : ""));
    }
    if (cur.path) unsub = V.subscribe(function (p) { if (p === cur.path) draw(); });
    draw();
    return { update: function (o) { Object.assign(cur, o); draw(); }, destroy: function () { if (unsub) unsub(); el.innerHTML = ""; } };
  }
  RH.register({ name: "rh-kpi", version: "1.0.0", deps: ["rh-core", "rh-values"], api: { render: render, sparkSvg: sparkSvg, injectCss: injectCss, CSS: CSS } });
})(typeof window !== "undefined" ? window : globalThis);
