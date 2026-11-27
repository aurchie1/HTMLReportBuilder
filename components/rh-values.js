/*!
 * rh-values v1.0.0  (Report Hub)
 * Live value registry: components publish named values (e.g. "wait.median"); KPI cards and narrative tokens subscribe.
 * Dependencies: rh-core.
 *
 * API
 *   Values.set(path, value, {label, unit, how})   publish / update (notifies subscribers if changed)
 *   Values.get(path) -> value | undefined         Values.meta(path) -> {label, unit, how}
 *   Values.subscribe(fn(path,value)) -> unsubscribe     Values.paths() -> sorted list
 *   Values.format(value, spec)  spec: "int" | "n0".."n6" (fixed decimals) | "sig3" (significant digits) | "pct0".."pct3" (x100 + %) | "ci" (needs [lo,hi]) | "date" | "text"
 *   Values.clear()
 * Usage:  Values.set("wait.median", 12.3, {label:"Median wait", unit:"min"}); Values.format(12.345, "n1") // "12.3"
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-values requires rh-core");
  var store = Object.create(null), metas = Object.create(null), subs = [];

  function set(path, value, meta) {
    var old = store[path], changed = JSON.stringify(old) !== JSON.stringify(value);
    store[path] = value; if (meta) metas[path] = meta;
    if (changed) subs.slice().forEach(function (f) { try { f(path, value); } catch (e) { if (root.console) console.error(e); } });
  }
  function fmtNum(x, spec) {
    if (x === null || x === undefined || (typeof x === "number" && x !== x)) return "–";
    var m;
    if (spec === "int") return Math.round(x).toLocaleString("en-US");
    if ((m = /^n(\d)$/.exec(spec))) return Number(x).toLocaleString("en-US", { minimumFractionDigits: +m[1], maximumFractionDigits: +m[1] });
    if ((m = /^sig(\d)$/.exec(spec))) return String(+Number(x).toPrecision(+m[1]));
    if ((m = /^pct(\d)$/.exec(spec))) return (x * 100).toFixed(+m[1]) + "%";
    return String(+Number(x).toPrecision(4));
  }
  function format(v, spec) {
    spec = spec || "";
    if (v === undefined) return "⟨no value⟩";
    if (spec === "text") return String(v);
    if (spec === "date") return typeof v === "number" ? new Date(v).toISOString().slice(0, 10) : String(v);
    if (spec.indexOf("ci") === 0 && Array.isArray(v)) { var sp = spec.slice(2).trim() || "sig3"; return "[" + fmtNum(v[0], sp) + ", " + fmtNum(v[1], sp) + "]"; }
    if (typeof v === "number") return fmtNum(v, spec);
    if (Array.isArray(v)) return "[" + v.map(function (x) { return typeof x === "number" ? fmtNum(x, spec) : String(x); }).join(", ") + "]";
    return String(v);
  }
  RH.register({ name: "rh-values", version: "1.0.0", deps: ["rh-core"],
    api: { set: set, get: function (p) { return store[p]; }, meta: function (p) { return metas[p]; }, subscribe: function (f) { subs.push(f); return function () { subs = subs.filter(function (g) { return g !== f; }); }; },
           paths: function () { return Object.keys(store).sort(); }, format: format, clear: function () { store = Object.create(null); metas = Object.create(null); } } });
})(typeof window !== "undefined" ? window : globalThis);
