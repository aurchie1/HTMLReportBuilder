/*!
 * rh-frame v1.0.0  (Report Hub)
 * Columnar DataFrame (pandas as functional spec): typed arrays, selection, sort, missing values,
 * groupby/agg, pivot, merge, resample, rolling, CSV export.
 * Dependencies: rh-core.
 *
 * Column types and storage (missing value representation):
 *   int|float|bool|datetime  Float64Array   (NaN)      bool = 0/1, datetime = epoch ms UTC
 *   category                 Int32Array codes + levels[] (-1)
 *   text                     Array<string|null>   (null)
 *
 * API (all methods return NEW frames; frames are immutable)
 *   Frame.fromColumns(cols) | Frame.fromRows(objs) | Frame.fromObject({name: values[]}, types?)
 *   f.nrows f.ncols f.names f.col(name) f.has(name) f.value(name,i) f.toRows(limit) f.toCSV()
 *   f.select(names) f.drop(names) f.rename({old:new}) f.head(n) f.tail(n) f.take(idx) f.filter(fn(get,i)) f.sortBy(names, desc)
 *   f.isna() -> {name: count}   f.dropna({subset, how:"any"|"all"})   f.fillna(name,{method:"mean|median|value|ffill|bfill", value})
 *   f.assign(name, type, values|Float64Array)
 *   f.groupby(keys).agg({out: [col, fn]})   fn: size count sum mean median min max std var nunique first last
 *   f.pivot({index, columns, values, agg})  pandas pivot_table semantics (cells without data are NaN)
 *   f.merge(right, {on, how:"inner|left|outer", suffixes:["_x","_y"]})   (right join: swap arguments)
 *   f.resample(timeCol, rule, {out:[col,fn]})  rule: "H" | "D" | "W" (Mon-start weeks) | "MS" (month start); empty bins kept
 *   f.rolling(col, window, fn, {minPeriods})   -> Float64Array (trailing window; fn: mean sum min max std)
 * Conventions follow pandas: skipna aggregations, std/var ddof=1, groups sorted by key, missing group keys dropped,
 * min_periods defaults to window, NaN last when sorting.
 * Limits: single-threaded; groupby gathers values per group (memory ~ rows x 8 B per aggregated column).
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-frame requires rh-core");

  var NUMLIKE = { int: 1, float: 1, bool: 1, datetime: 1 };
  function isNumLike(t) { return NUMLIKE[t] === 1; }
  function len(c) { return c.data.length; }

  /* ---- scalar accessors ---- */
  function val(c, i) {
    var d = c.data[i];
    if (c.type === "category") return d < 0 ? null : c.levels[d];
    if (c.type === "text") return d;
    if (d !== d) return null;
    return c.type === "bool" ? d === 1 : d;
  }
  function fromValues(name, type, values) {
    var n = values.length, i, v;
    if (type === "text") return { name: name, type: type, data: values.map(function (x) { return x == null ? null : String(x); }) };
    if (type === "category") {
      var map = Object.create(null), levels = [], data = new Int32Array(n);
      for (i = 0; i < n; i++) { v = values[i]; if (v == null) { data[i] = -1; continue; } v = String(v); if (map[v] === undefined) { map[v] = levels.length; levels.push(v); } data[i] = map[v]; }
      return { name: name, type: type, data: data, levels: levels };
    }
    var f = new Float64Array(n);
    for (i = 0; i < n; i++) { v = values[i]; f[i] = v == null ? NaN : (v === true ? 1 : v === false ? 0 : +v); }
    return { name: name, type: type, data: f };
  }
  function cmpVals(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  /* ---- column kernels over arrays of valid numbers ---- */
  function aSum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
  function aMean(a) { return a.length ? aSum(a) / a.length : NaN; }
  function aVar(a) { var n = a.length; if (n < 2) return NaN; var m = aMean(a), s = 0; for (var i = 0; i < n; i++) s += (a[i] - m) * (a[i] - m); return s / (n - 1); }
  function aMedian(a) { var n = a.length; if (!n) return NaN; var b = Float64Array.from(a).sort(); return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; }
  function aMin(a) { if (!a.length) return NaN; var m = a[0]; for (var i = 1; i < a.length; i++) if (a[i] < m) m = a[i]; return m; }
  function aMax(a) { if (!a.length) return NaN; var m = a[0]; for (var i = 1; i < a.length; i++) if (a[i] > m) m = a[i]; return m; }
  var NUMFN = { sum: aSum, mean: aMean, median: aMedian, min: aMin, max: aMax, var: aVar, std: function (a) { return Math.sqrt(aVar(a)); } };

  function Frame(cols) {
    this.cols = cols; this.nrows = cols.length ? len(cols[0]) : 0; this.ncols = cols.length;
    this.names = cols.map(function (c) { return c.name; });
    this._ix = Object.create(null); var self = this; cols.forEach(function (c, i) { self._ix[c.name] = i; });
  }
  var P = Frame.prototype;

  Frame.fromColumns = function (cols) {
    cols.forEach(function (c) { if (len(c) !== len(cols[0])) throw new Error("column length mismatch: " + c.name); });
    return new Frame(cols.map(function (c) { return { name: c.name, type: c.type, data: c.data, levels: c.levels }; }));
  };
  Frame.fromObject = function (obj, types) {
    types = types || {};
    return new Frame(Object.keys(obj).map(function (k) { return fromValues(k, types[k] || guess(obj[k]), obj[k]); }));
  };
  function guess(vals) {
    var ty = "int";
    for (var i = 0; i < vals.length; i++) { var v = vals[i]; if (v == null) continue; if (typeof v === "number") { if (v % 1 !== 0) ty = "float"; } else if (typeof v === "boolean") { if (ty === "int") ty = "bool"; } else return "text"; }
    return ty;
  }
  Frame.fromRows = function (rows) {
    var keys = []; rows.forEach(function (r) { Object.keys(r).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); }); });
    var o = {}; keys.forEach(function (k) { o[k] = rows.map(function (r) { return r[k]; }); });
    return Frame.fromObject(o);
  };

  P.has = function (n) { return this._ix[n] !== undefined; };
  P.col = function (n) { var i = this._ix[n]; if (i === undefined) throw new Error("no such column: " + n); return this.cols[i]; };
  P.value = function (n, i) { return val(this.col(n), i); };
  P.toRows = function (limit) {
    var out = [], n = Math.min(this.nrows, limit == null ? this.nrows : limit), self = this;
    for (var i = 0; i < n; i++) { var r = {}; self.cols.forEach(function (c) { r[c.name] = val(c, i); }); out.push(r); }
    return out;
  };
  P.select = function (names) { var s = this; return new Frame(names.map(function (n) { return s.col(n); })); };
  P.drop = function (names) { return new Frame(this.cols.filter(function (c) { return names.indexOf(c.name) < 0; })); };
  P.rename = function (map) { return new Frame(this.cols.map(function (c) { return { name: map[c.name] || c.name, type: c.type, data: c.data, levels: c.levels }; })); };
  P.assign = function (name, type, values) {
    var c = fromValues(name, type, values), cols = this.cols.filter(function (x) { return x.name !== name; });
    if (this.ncols && len(c) !== this.nrows) throw new Error("assign: length mismatch");
    var ix = this._ix[name]; if (ix !== undefined) cols.splice(ix, 0, c); else cols.push(c);
    return new Frame(cols);
  };

  /* take(idx): idx may contain -1 -> missing row (used by merge) */
  function takeCol(c, idx) {
    var n = idx.length, i, j;
    if (c.type === "text") { var t = new Array(n); for (i = 0; i < n; i++) { j = idx[i]; t[i] = j < 0 ? null : c.data[j]; } return { name: c.name, type: c.type, data: t }; }
    if (c.type === "category") { var d = new Int32Array(n); for (i = 0; i < n; i++) { j = idx[i]; d[i] = j < 0 ? -1 : c.data[j]; } return { name: c.name, type: c.type, data: d, levels: c.levels }; }
    var f = new Float64Array(n); for (i = 0; i < n; i++) { j = idx[i]; f[i] = j < 0 ? NaN : c.data[j]; }
    return { name: c.name, type: c.type, data: f };
  }
  P.take = function (idx) { return new Frame(this.cols.map(function (c) { return takeCol(c, idx); })); };
  P.head = function (n) { var k = Math.min(n == null ? 5 : n, this.nrows), idx = new Int32Array(k); for (var i = 0; i < k; i++) idx[i] = i; return this.take(idx); };
  P.tail = function (n) { var k = Math.min(n == null ? 5 : n, this.nrows), idx = new Int32Array(k), o = this.nrows - k; for (var i = 0; i < k; i++) idx[i] = o + i; return this.take(idx); };
  P.filter = function (fn) {
    var self = this, keep = [], get = null, i = 0;
    get = function (name) { return val(self.col(name), i); };
    for (; i < this.nrows; i++) if (fn(get, i)) keep.push(i);
    return this.take(Int32Array.from(keep));
  };
  P.sortBy = function (names, desc) {
    var self = this, cs = names.map(function (n) { return self.col(n); }), idx = new Int32Array(this.nrows), i;
    for (i = 0; i < idx.length; i++) idx[i] = i;
    var arr = Array.prototype.slice.call(idx);
    arr.sort(function (a, b) {
      for (var k = 0; k < cs.length; k++) {
        var va = val(cs[k], a), vb = val(cs[k], b), ma = va === null, mb = vb === null;
        if (ma || mb) { if (ma && mb) continue; return ma ? 1 : -1; }                 // missing last regardless of direction
        var c = cmpVals(va, vb); if (c) return desc ? -c : c;
      }
      return a - b;                                                                    // stable
    });
    return this.take(Int32Array.from(arr));
  };

  /* ---- missing values ---- */
  function isMissingAt(c, i) { var d = c.data[i]; return c.type === "text" ? d === null : c.type === "category" ? d < 0 : d !== d; }
  P.isna = function () { var o = {}, self = this; this.cols.forEach(function (c) { var n = 0; for (var i = 0; i < self.nrows; i++) if (isMissingAt(c, i)) n++; o[c.name] = n; }); return o; };
  P.dropna = function (o) {
    o = o || {}; var self = this, cs = (o.subset || this.names).map(function (n) { return self.col(n); }), all = o.how === "all", keep = [];
    for (var i = 0; i < this.nrows; i++) {
      var m = 0; for (var k = 0; k < cs.length; k++) if (isMissingAt(cs[k], i)) m++;
      if (all ? m < cs.length : m === 0) keep.push(i);
    }
    return this.take(Int32Array.from(keep));
  };
  P.fillna = function (name, o) {
    var c = this.col(name), n = this.nrows, i, out;
    if (o.method === "ffill" || o.method === "bfill") {
      var idx = new Int32Array(n), last = -1;
      if (o.method === "ffill") for (i = 0; i < n; i++) { if (!isMissingAt(c, i)) last = i; idx[i] = isMissingAt(c, i) ? last : i; }
      else { for (i = n - 1; i >= 0; i--) { if (!isMissingAt(c, i)) last = i; idx[i] = isMissingAt(c, i) ? last : i; } }
      out = takeCol(c, idx);
    } else {
      var fillv = o.value;
      if (o.method === "mean" || o.method === "median") {
        if (!isNumLike(c.type)) throw new Error("fillna " + o.method + " needs a numeric column");
        var vals = []; for (i = 0; i < n; i++) if (c.data[i] === c.data[i]) vals.push(c.data[i]);
        fillv = o.method === "mean" ? aMean(vals) : aMedian(vals);
      }
      var vs = new Array(n); for (i = 0; i < n; i++) vs[i] = isMissingAt(c, i) ? fillv : val(c, i);
      out = fromValues(name, c.type, vs);
    }
    out.name = name;
    var cols = this.cols.slice(); cols[this._ix[name]] = out; return new Frame(cols);
  };

  /* ---- groupby ---- */
  function keyOf(c, i) { var d = c.data[i]; if (c.type === "category") return d < 0 ? null : c.levels[d]; if (c.type === "text") return d; return d !== d ? null : d; }
  function GroupBy(frame, keys) {
    var cs = keys.map(function (k) { return frame.col(k); }), map = new Map(), groups = [], n = frame.nrows;
    for (var i = 0; i < n; i++) {
      var tuple = [], miss = false, sk = "";
      for (var k = 0; k < cs.length; k++) { var v = keyOf(cs[k], i); if (v === null) { miss = true; break; } tuple.push(v); sk += (typeof v) + ":" + v + "\u0001"; }
      if (miss) continue;
      var g = map.get(sk); if (!g) { g = { tuple: tuple, rows: [] }; map.set(sk, g); groups.push(g); }
      g.rows.push(i);
    }
    groups.sort(function (a, b) { for (var k = 0; k < a.tuple.length; k++) { var c = cmpVals(a.tuple[k], b.tuple[k]); if (c) return c; } return 0; });
    this.frame = frame; this.keys = keys; this.cs = cs; this.groups = groups;
  }
  P.groupby = function (keys) { return new GroupBy(this, typeof keys === "string" ? [keys] : keys); };

  function aggregate(c, rows, fn) {
    if (fn === "size") return rows.length;
    var vals = [], i, j, v;
    if (fn === "nunique") { var s = new Set(); for (i = 0; i < rows.length; i++) { v = keyOf(c, rows[i]); if (v !== null) s.add(v); } return s.size; }
    if (fn === "first" || fn === "last") {
      if (fn === "first") { for (i = 0; i < rows.length; i++) if (!isMissingAt(c, rows[i])) return val(c, rows[i]); }
      else for (i = rows.length - 1; i >= 0; i--) if (!isMissingAt(c, rows[i])) return val(c, rows[i]);
      return null;
    }
    if (fn === "count") { var k = 0; for (i = 0; i < rows.length; i++) if (!isMissingAt(c, rows[i])) k++; return k; }
    if (!isNumLike(c.type)) {
      if (fn === "min" || fn === "max") { var best = null; for (i = 0; i < rows.length; i++) { v = val(c, rows[i]); if (v === null) continue; if (best === null || (fn === "min" ? v < best : v > best)) best = v; } return best; }
      throw new Error("aggregation '" + fn + "' needs a numeric column (" + c.name + ")");
    }
    for (j = 0; j < rows.length; j++) { v = c.data[rows[j]]; if (v === v) vals.push(v); }
    if (!NUMFN[fn]) throw new Error("unknown aggregation: " + fn);
    if (!vals.length && fn === "sum") return 0;                                       // pandas: sum of empty = 0
    var r = NUMFN[fn](vals); return r !== r ? null : r;
  }
  function aggType(c, fn) {
    if (fn === "size" || fn === "count" || fn === "nunique") return "int";
    if (fn === "mean" || fn === "median" || fn === "std" || fn === "var") return "float";
    if (isNumLike(c.type)) return c.type === "bool" && (fn === "sum") ? "int" : (c.type === "bool" ? "bool" : c.type);
    return c.type === "category" ? "text" : c.type;
  }
  GroupBy.prototype.agg = function (spec) {
    var self = this, out = [], outNames = Object.keys(spec);
    this.keys.forEach(function (k, ki) {
      var kc = self.cs[ki];
      out.push(fromValues(k, kc.type === "category" ? "text" : kc.type, self.groups.map(function (g) { return g.tuple[ki]; })));
    });
    outNames.forEach(function (on) {
      var cf = spec[on], c = cf[0] === null ? self.cs[0] : self.frame.col(cf[0]), fn = cf[1];
      out.push(fromValues(on, aggType(c, fn), self.groups.map(function (g) { return aggregate(c, g.rows, fn); })));
    });
    return new Frame(out);
  };

  P.pivot = function (o) {
    var g = this.groupby([o.index, o.columns]).agg({ _v: [o.values, o.agg || "mean"] });
    var ic = g.col(o.index), cc = g.col(o.columns), vc = g.col("_v"), n = g.nrows, i;
    var rowKeys = [], rmap = new Map(), colKeys = [], cmap = new Map();
    for (i = 0; i < n; i++) {
      var rk = val(ic, i), ck = val(cc, i);
      if (!rmap.has(rk)) { rmap.set(rk, rowKeys.length); rowKeys.push(rk); }
      if (!cmap.has(ck)) { cmap.set(ck, colKeys.length); colKeys.push(ck); }
    }
    rowKeys.sort(cmpVals); colKeys.sort(cmpVals);
    var rpos = new Map(), cpos = new Map(); rowKeys.forEach(function (k, j) { rpos.set(k, j); }); colKeys.forEach(function (k, j) { cpos.set(k, j); });
    var mats = colKeys.map(function () { return new Float64Array(rowKeys.length).fill(NaN); });
    for (i = 0; i < n; i++) { var v = val(vc, i); mats[cpos.get(val(cc, i))][rpos.get(val(ic, i))] = v === null ? NaN : +v; }
    var cols = [fromValues(o.index, ic.type, rowKeys)];
    colKeys.forEach(function (k, j) { cols.push({ name: String(k), type: "float", data: mats[j] }); });
    return new Frame(cols);
  };

  /* ---- merge ---- */
  P.merge = function (right, o) {
    var on = typeof o.on === "string" ? [o.on] : o.on, how = o.how || "inner", suf = o.suffixes || ["_x", "_y"], L = this, R = right;
    var lc = on.map(function (k) { return L.col(k); }), rc = on.map(function (k) { return R.col(k); });
    function ks(cs, i) { var s = ""; for (var k = 0; k < cs.length; k++) { var v = keyOf(cs[k], i); if (v === null) return null; s += (typeof v) + ":" + v + "\u0001"; } return s; }
    // numeric keys of different int/float types compare by value (typeof number), strings by text
    var rmap = new Map(), i;
    for (i = 0; i < R.nrows; i++) { var k = ks(rc, i); if (k === null) continue; var a = rmap.get(k); if (a) a.push(i); else rmap.set(k, [i]); }
    var li = [], ri = [], matchedR = new Uint8Array(R.nrows);
    for (i = 0; i < L.nrows; i++) {
      var kk = ks(lc, i), m = kk === null ? null : rmap.get(kk);
      if (m) m.forEach(function (j) { li.push(i); ri.push(j); matchedR[j] = 1; });
      else if (how !== "inner") { li.push(i); ri.push(-1); }
    }
    if (how === "outer") for (i = 0; i < R.nrows; i++) if (!matchedR[i]) { li.push(-1); ri.push(i); }
    if (how === "outer") {                                           // pandas sorts outer-join result lexicographically by key (stable)
      var ord = li.map(function (_, p) { return p; }), kv = ord.map(function (p) { return on.map(function (k, q) { return li[p] >= 0 ? keyOf(lc[q], li[p]) : keyOf(rc[q], ri[p]); }); });
      ord.sort(function (a, b) { for (var q = 0; q < on.length; q++) { var c = cmpVals(kv[a][q], kv[b][q]); if (c) return c; } return a - b; });
      li = ord.map(function (p) { return li[p]; }); ri = ord.map(function (p) { return ri[p]; });
    }
    var lidx = Int32Array.from(li), ridx = Int32Array.from(ri), cols = [], lnames = {}, rnames = {};
    L.names.forEach(function (nm) { lnames[nm] = 1; }); R.names.forEach(function (nm) { rnames[nm] = 1; });
    L.cols.forEach(function (c) {
      var t = takeCol(c, lidx), pos = on.indexOf(c.name);
      if (pos >= 0 && how === "outer") {                              // coalesce key from the right where left is missing
        var rcol = rc[pos], vs = new Array(lidx.length);
        for (var p = 0; p < lidx.length; p++) vs[p] = lidx[p] >= 0 ? val(c, lidx[p]) : val(rcol, ridx[p]);
        t = fromValues(c.name, c.type === "category" ? "category" : c.type, vs);
      } else if (pos < 0 && rnames[c.name]) t.name = c.name + suf[0];
      cols.push(t);
    });
    R.cols.forEach(function (c) {
      if (on.indexOf(c.name) >= 0) return;
      var t = takeCol(c, ridx); if (lnames[c.name]) t.name = c.name + suf[1]; cols.push(t);
    });
    return new Frame(cols);
  };

  /* ---- resample (time bins; empty bins kept like pandas) ---- */
  var DAY = 86400000, HOUR = 3600000;
  function binStart(t, rule) {
    if (rule === "H") return Math.floor(t / HOUR) * HOUR;
    if (rule === "D") return Math.floor(t / DAY) * DAY;
    if (rule === "W") { var d = Math.floor(t / DAY), dow = (d + 3) % 7; return (d - dow) * DAY; }    // 1970-01-01 = Thursday; Monday-start
    if (rule === "MS") { var dt = new Date(t); return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1); }
    throw new Error("unsupported resample rule: " + rule);
  }
  function binNext(t, rule) {
    if (rule === "H") return t + HOUR; if (rule === "D") return t + DAY; if (rule === "W") return t + 7 * DAY;
    var dt = new Date(t); return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1);
  }
  P.resample = function (timeCol, rule, spec) {
    var tc = this.col(timeCol), starts = new Map(), i, lo = Infinity, hi = -Infinity;
    for (i = 0; i < this.nrows; i++) { var t = tc.data[i]; if (t !== t) continue; var b = binStart(t, rule); if (!starts.has(b)) starts.set(b, []); starts.get(b).push(i); if (b < lo) lo = b; if (b > hi) hi = b; }
    var labels = []; if (lo !== Infinity) for (var s = lo; s <= hi; s = binNext(s, rule)) labels.push(s);
    var self = this, out = [fromValues(timeCol, "datetime", labels)];
    Object.keys(spec).forEach(function (on) {
      var cf = spec[on], c = self.col(cf[0]), fn = cf[1];
      out.push(fromValues(on, aggType(c, fn), labels.map(function (l) { var rows = starts.get(l) || []; return aggregate(c, rows, fn); })));
    });
    return new Frame(out);
  };

  /* ---- rolling (trailing window, pandas min_periods default = window) ---- */
  P.rolling = function (colName, window, fn, o) {
    var c = this.col(colName); if (!isNumLike(c.type)) throw new Error("rolling needs a numeric column");
    var mp = o && o.minPeriods != null ? o.minPeriods : window, n = this.nrows, out = new Float64Array(n), f = NUMFN[fn];
    if (!f || fn === "median") throw new Error("rolling fn must be one of mean,sum,min,max,std");
    for (var i = 0; i < n; i++) {
      var w = []; for (var j = Math.max(0, i - window + 1); j <= i; j++) { var v = c.data[j]; if (v === v) w.push(v); }
      out[i] = w.length >= mp ? f(w) : NaN;
    }
    return out;
  };

  /* ---- export ---- */
  function iso(ms) { return new Date(ms).toISOString().replace(/\.000Z$/, "Z").replace(/T00:00:00Z$/, ""); }
  P.toCSV = function () {
    var self = this, lines = [this.names.map(q).join(",")];
    function q(s) { s = String(s); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
    for (var i = 0; i < this.nrows; i++) {
      lines.push(this.cols.map(function (c) { var v = val(c, i); if (v === null) return ""; if (c.type === "datetime") return iso(v); if (c.type === "bool") return v ? "true" : "false"; return q(v); }).join(","));
    }
    return lines.join("\n") + "\n";
  };

  RH.register({ name: "rh-frame", version: "1.0.0", deps: ["rh-core"], api: { fromColumns: Frame.fromColumns, fromObject: Frame.fromObject, fromRows: Frame.fromRows, Frame: Frame, isNumLike: isNumLike, valueAt: val } });
})(typeof window !== "undefined" ? window : globalThis);
