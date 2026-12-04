/*!
 * rh-filters v1.0.0 (Report Hub)
 * Column-bound filter state shared by all panels. Deps: rh-core, rh-frame.
 * RH.filters.create() -> store
 *   set(col, spec) spec: {in:[v..]} | {range:[lo|null, hi|null]} | {eq:v}
 *   toggle(col, v) add/remove v in an {in} filter (click-to-filter)
 *   clear(col) clearAll() get() active(col) subscribe(fn)->unsubscribe
 *   apply(frame, {except:col}) -> filtered Frame (missing values fail an active filter)
 *   toJSON() / fromJSON(obj)   manifest-serializable: {col: spec}
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-filters requires rh-core");

  function check(spec) {
    var k = spec && Object.keys(spec);
    if (!k || k.length !== 1) throw new Error("filter spec needs exactly one of in|range|eq");
    if (k[0] === "in" && !Array.isArray(spec.in)) throw new Error("filter 'in' must be an array");
    if (k[0] === "range" && !(Array.isArray(spec.range) && spec.range.length === 2)) throw new Error("filter 'range' must be [lo,hi]");
    if (k[0] !== "in" && k[0] !== "range" && k[0] !== "eq") throw new Error("unknown filter type: " + k[0]);
  }
  function match(s, v) {
    if (v === null || v === undefined) return false;
    if (s.in) return s.in.indexOf(v) >= 0;
    if (s.range) return typeof v === "number" && (s.range[0] == null || v >= s.range[0]) && (s.range[1] == null || v <= s.range[1]);
    return v === s.eq;
  }

  function create() {
    var state = {}, subs = [];
    function emit() { subs.slice().forEach(function (fn) { fn(api.get()); }); }
    var api = {
      set: function (col, spec) { check(spec); state[col] = spec; emit(); },
      toggle: function (col, v) {
        var cur = state[col] && state[col].in ? state[col].in.slice() : [], i = cur.indexOf(v);
        if (i >= 0) cur.splice(i, 1); else cur.push(v);
        if (cur.length) state[col] = { in: cur }; else delete state[col];
        emit();
      },
      clear: function (col) { if (col in state) { delete state[col]; emit(); } },
      clearAll: function () { if (Object.keys(state).length) { state = {}; emit(); } },
      get: function () { return JSON.parse(JSON.stringify(state)); },
      active: function (col) { return col in state; },
      subscribe: function (fn) { subs.push(fn); return function () { var i = subs.indexOf(fn); if (i >= 0) subs.splice(i, 1); }; },
      apply: function (frame, o) {
        var ex = o && o.except, keys = Object.keys(state).filter(function (k) { return k !== ex && frame.has(k); });
        if (!keys.length) return frame;
        return frame.filter(function (get) {
          for (var i = 0; i < keys.length; i++) if (!match(state[keys[i]], get(keys[i]))) return false;
          return true;
        });
      },
      toJSON: function () { return api.get(); },
      fromJSON: function (obj) {
        var next = {};
        Object.keys(obj || {}).forEach(function (k) { check(obj[k]); next[k] = obj[k]; });
        state = next; emit();
      }
    };
    return api;
  }

  RH.register({ name: "rh-filters", version: "1.0.0", deps: ["rh-core", "rh-frame"], api: { create: create } });
})(typeof window !== "undefined" ? window : globalThis);
