/*!
 * rh-map v1.2.0  (Report Hub)
 * Field mapping: turn one parsed CSV (a Frame) into one or more named, typed Frames.
 * Dependencies: rh-core, rh-frame. Optional: rh-ingest (Map.loadCSV).
 *
 * Spec (JSON-serialisable, so it can be saved in a report config):
 *   { frames: { <frameName>: { fields: [ {from, as?, type?, default?, required?} ], dropna?: [as...] } } }
 *     from      source CSV column (matched exactly, then case/punctuation-insensitively)
 *     as        output column name (default: from)
 *     type      int|float|bool|datetime|category|text (default: the source column's type)
 *     default   used where the value is missing or fails to convert
 *     required  throw if the source column is absent (otherwise it is skipped and reported)
 *     dropna    drop rows that are missing in any of these output columns
 *
 * API
 *   Map.apply(frame, spec) -> {frames:{name:Frame}, report:{name:{missing:[from], coerced:{as:n}, dropped:n}}}
 *   Map.suggest(frame, targets) -> spec with one frame; targets: [{as, type?, aliases?:[...]}]; unmatched targets are omitted
 *   Map.loadCSV(file, spec, ingestOptions, onProgress) -> Promise<{frames, report, source}>
 *   Map.applyJoins(frames, spec) -> {frames (inputs + join outputs), joins:[report]}
 *     spec.joins: [{left, right, on: name|[names|{left,right}], how?: "inner"|"left"|"outer", as?, suffixes?}] run in order; later joins may use earlier outputs.
 *     {left, right} key pairs join columns with different names (the right key is renamed to the left name).
 *     Key types must both be numeric-like or both text/category (else throws). Report per join: rows, unmatched keys per side,
 *     duplicate-key rows per side (>0 on the right means rows multiplied), missing keys per side.
 *   Map.join(frames, joinDef) -> {frame, report}
 *   Map.loadMany({name: File}, {sources:{name: mappingSpec}, joins:[...]}, ingestOptions, onProgress(name,p)) -> Promise<{frames, joins, report, meta}>
 *     A source without a mapping spec keeps its parsed frame under the source name.
 *   Map.validate(frame, spec) -> {ok, errors[], warnings[], columns:{frameName:{col:type}}}   all problems at once, no data processed
 *   Map.previewJoin(frames, joinDef, limit=20) -> {rows, names, report}
 *   Map.combine({id, frame}, [{id, frame, join:{on:[{left,right}], how:"left"}, missing?}]) -> {frame, steps:[{id, leftColumns, rightColumns,
 *       rowsBefore, rowsAfter, report, error, renamed}], origin:{column:{source, column}}}
 *     Joins each extra source onto the running result in order. A step that can't join (no key, bad key, missing data) is skipped with
 *     `error` set, so the rest of the report keeps working. Clashing non-key names get "_<id>" (no _x/_y suffixes).
 *   Map.suggestKeys(left, right, {sample:2000}) -> [{left, right, score, matched}] likely key pairs, best first (value overlap + name match)
 *   Map.convert(value, type) -> value|null   (text -> typed; used by apply)
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-frame")) throw new Error("rh-map requires rh-core and rh-frame");
  var F = RH.get("rh-frame"), TYPES = { int: 1, float: 1, bool: 1, datetime: 1, category: 1, text: 1 };
  var NUM = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

  function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ""); }

  function convert(v, type) {
    if (v == null) return null;
    if (type === "text" || type === "category") return String(v);
    if (type === "bool") {
      if (typeof v === "boolean") return v;
      if (typeof v === "number") return v === 1 ? true : v === 0 ? false : null;
      var b = String(v).trim().toLowerCase();
      return b === "true" || b === "yes" || b === "1" ? true : b === "false" || b === "no" || b === "0" ? false : null;
    }
    if (type === "datetime") {
      if (typeof v === "number") return v;
      var t = Date.parse(String(v).trim()); return t !== t ? null : t;
    }
    if (typeof v === "boolean") v = v ? 1 : 0;
    var n = typeof v === "number" ? v : NUM.test(String(v).trim()) ? +String(v).trim() : NaN;
    if (n !== n) return null;
    return type === "int" ? (n % 1 === 0 ? n : null) : n;
  }

  function findCol(frame, from) {
    if (frame.has(from)) return from;
    var k = norm(from), hit = frame.names.filter(function (n) { return norm(n) === k; });
    return hit.length === 1 ? hit[0] : null;
  }

  function buildFrame(frame, name, def, rep) {
    var values = {}, types = {}, outNames = [], seen = {}, i;
    (def.fields || []).forEach(function (fd) {
      var as = fd.as || fd.from;
      if (fd.type && !TYPES[fd.type]) throw new Error("frame '" + name + "': unknown type '" + fd.type + "' for " + as);
      if (seen[as]) throw new Error("frame '" + name + "': duplicate output column '" + as + "'");
      seen[as] = 1;
      var src = findCol(frame, fd.from);
      if (src === null) {
        if (fd.required) throw new Error("frame '" + name + "': required column '" + fd.from + "' not found");
        rep.missing.push(fd.from); return;
      }
      var col = frame.col(src), type = fd.type || col.type, out = new Array(frame.nrows), coerced = 0, hasDef = fd.default !== undefined;
      var same = type === col.type;
      for (i = 0; i < frame.nrows; i++) {
        var raw = F.valueAt(col, i), v = same ? raw : convert(raw, type);
        if (v == null) { if (raw != null && !same) coerced++; if (hasDef) v = convert(fd.default, type); }
        out[i] = v;
      }
      if (coerced) rep.coerced[as] = coerced;
      values[as] = out; types[as] = type; outNames.push(as);
    });
    var f = F.fromObject(values, types);
    if (def.dropna && def.dropna.length) {
      var keys = def.dropna.filter(function (n) { return f.has(n); }), before = f.nrows;
      f = f.filter(function (get, r) { return keys.every(function (k) { return get(k, r) != null; }); });
      rep.dropped = before - f.nrows;
    }
    return f;
  }

  function apply(frame, spec) {
    if (!spec || !spec.frames) throw new Error("mapping spec needs a 'frames' object");
    var frames = {}, report = {};
    Object.keys(spec.frames).forEach(function (name) {
      var rep = { missing: [], coerced: {}, dropped: 0 };
      frames[name] = buildFrame(frame, name, spec.frames[name], rep); report[name] = rep;
    });
    return { frames: frames, report: report };
  }

  function suggest(frame, targets) {
    var used = {}, fields = [];
    targets.forEach(function (t) {
      var cands = [t.as].concat(t.aliases || []), hit = null;
      for (var i = 0; i < cands.length && !hit; i++) { var c = findCol(frame, cands[i]); if (c && !used[c]) hit = c; }
      if (hit) { used[hit] = 1; var fd = { from: hit, as: t.as }; if (t.type) fd.type = t.type; fields.push(fd); }
    });
    return { frames: { main: { fields: fields } } };
  }

  async function loadCSV(file, spec, options, onProgress) {
    var Ing = RH.get("rh-ingest");
    if (!Ing) throw new Error("Map.loadCSV requires rh-ingest");
    var res = await Ing.load(file, options, onProgress), out = apply(res.frame, spec);
    out.source = res.frame; out.meta = res.meta;
    return out;
  }

  /* ---- joins ---- */
  function keyKind(t) { return F.isNumLike(t) ? "num" : "str"; }
  function keySet(f, on) {
    var set = new Set(), dups = 0, nulls = 0;
    for (var i = 0; i < f.nrows; i++) {
      var k = "", miss = false;
      for (var j = 0; j < on.length; j++) { var v = f.value(on[j], i); if (v == null) { miss = true; break; } k += String(v) + "\u0001"; }
      if (miss) { nulls++; continue; }
      if (set.has(k)) dups++; else set.add(k);
    }
    return { set: set, dups: dups, nulls: nulls };
  }

  function join(frames, j) {
    var L = frames[j.left], R = frames[j.right], tag = "join " + j.left + "+" + j.right;
    if (!L) throw new Error(tag + ": unknown frame '" + j.left + "'");
    if (!R) throw new Error(tag + ": unknown frame '" + j.right + "'");
    var on = typeof j.on === "string" ? [j.on] : (j.on || []);
    if (!on.length) throw new Error(tag + ": 'on' is required");
    var ren = {};                                                              // {left, right} pairs: rename the right key to the left name
    on = on.map(function (k) {
      if (typeof k === "string") return k;
      if (!k || !k.left || !k.right) throw new Error(tag + ": each key needs 'left' and 'right'");
      if (!L.has(k.left)) throw new Error(tag + ": key '" + k.left + "' not found on the left");
      if (!R.has(k.right)) throw new Error(tag + ": key '" + k.right + "' not found on the right");
      if (k.left !== k.right) { if (R.has(k.left)) throw new Error(tag + ": the right side already has a column named '" + k.left + "'; rename it or join on '" + k.left + "'"); ren[k.right] = k.left; }
      return k.left;
    });
    if (Object.keys(ren).length) R = R.rename(ren);
    on.forEach(function (k) {
      if (!L.has(k) || !R.has(k)) throw new Error(tag + ": key '" + k + "' must exist in both frames");
      if (keyKind(L.col(k).type) !== keyKind(R.col(k).type)) throw new Error(tag + ": key '" + k + "' is " + L.col(k).type + " on the left but " + R.col(k).type + " on the right; set a type in the mapping");
    });
    var how = j.how || "inner";
    if (["inner", "left", "outer"].indexOf(how) < 0) throw new Error(tag + ": how must be inner, left or outer");
    var lk = keySet(L, on), rk = keySet(R, on), matched = 0;
    lk.set.forEach(function (k) { if (rk.set.has(k)) matched++; });
    var out = L.merge(R, { on: on, how: how, suffixes: j.suffixes });
    return { frame: out, report: { rows: out.nrows, matchedKeys: matched, leftKeysUnmatched: lk.set.size - matched, rightKeysUnmatched: rk.set.size - matched, leftDuplicateRows: lk.dups, rightDuplicateRows: rk.dups, leftMissingKeys: lk.nulls, rightMissingKeys: rk.nulls } };
  }

  /* spec.joins run in order; each result is added under `as`, so later joins can use it */
  function applyAll(frames, spec) {
    var all = Object.assign({}, frames), reports = [];
    (spec.joins || []).forEach(function (j) {
      var r = join(all, j), name = j.as || (j.left + "_" + j.right);
      if (all[name]) throw new Error("join output name '" + name + "' already exists");
      all[name] = r.frame; reports.push(Object.assign({ as: name }, r.report));
    });
    return { frames: all, joins: reports };
  }

  /* sources: {name: File}; spec.sources[name] is a mapping spec ({frames:{...}}) or omitted to keep the parsed frame as-is */
  async function loadMany(sources, spec, options, onProgress) {
    var Ing = RH.get("rh-ingest");
    if (!Ing) throw new Error("Map.loadMany requires rh-ingest");
    var names = Object.keys(sources), frames = {}, reports = {}, meta = {};
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      var res = await Ing.load(sources[n], options, onProgress ? function (p) { onProgress(n, p); } : null);
      meta[n] = res.meta;
      var m = spec && spec.sources && spec.sources[n];
      if (m) {
        var a = apply(res.frame, m);
        Object.keys(a.frames).forEach(function (fn) {
          if (frames[fn]) throw new Error("frame name '" + fn + "' defined twice");
          frames[fn] = a.frames[fn]; reports[fn] = a.report[fn];
        });
      } else frames[n] = res.frame;
    }
    var out = applyAll(frames, spec || {});
    return { frames: out.frames, joins: out.joins, report: reports, meta: meta };
  }

  /* Collects every problem instead of stopping at the first. frame: the source Frame (or {name: Frame} when spec.sources is used). */
  function validate(frame, spec) {
    var errors = [], warnings = [], names = {};
    if (!spec || !spec.frames) return { ok: false, errors: ["mapping spec needs a 'frames' object"], warnings: warnings };
    Object.keys(spec.frames).forEach(function (fn) {
      names[fn] = {}; var seen = {};
      ((spec.frames[fn] || {}).fields || []).forEach(function (fd) {
        var as = fd.as || fd.from, src = findCol(frame, fd.from);
        if (seen[as]) errors.push(fn + ": duplicate output column '" + as + "'");
        seen[as] = 1;
        if (fd.type && !TYPES[fd.type]) errors.push(fn + "." + as + ": unknown type '" + fd.type + "'");
        if (src === null) (fd.required ? errors : warnings).push(fn + "." + as + ": source column '" + fd.from + "' not found");
        else names[fn][as] = fd.type || frame.col(src).type;
      });
    });
    var avail = Object.assign({}, names);
    (spec.joins || []).forEach(function (j, i) {
      var tag = "join " + (i + 1) + " (" + j.left + "+" + j.right + ")", L = avail[j.left], R = avail[j.right];
      if (!L) errors.push(tag + ": unknown frame '" + j.left + "'");
      if (!R) errors.push(tag + ": unknown frame '" + j.right + "'");
      var on = typeof j.on === "string" ? [j.on] : (j.on || []);
      if (!on.length) errors.push(tag + ": 'on' is required");
      if (j.how && ["inner", "left", "outer"].indexOf(j.how) < 0) errors.push(tag + ": how must be inner, left or outer");
      if (L && R) {
        on.forEach(function (k) {
          if (!L[k] || !R[k]) errors.push(tag + ": key '" + k + "' must exist in both frames");
          else if (keyKind(L[k]) !== keyKind(R[k])) errors.push(tag + ": key '" + k + "' is " + L[k] + " on the left but " + R[k] + " on the right");
        });
        var out = j.as || (j.left + "_" + j.right);
        if (avail[out]) errors.push(tag + ": output name '" + out + "' already exists");
        else { var cols = Object.assign({}, R, L); avail[out] = cols; }
      }
    });
    return { ok: !errors.length, errors: errors, warnings: warnings, columns: avail };
  }

  /* first `limit` rows of a join plus its report, for showing before the user commits */
  function previewJoin(frames, j, limit) {
    var r = join(frames, j);
    return { rows: r.frame.toRows(limit == null ? 20 : limit), names: r.frame.names, report: r.report };
  }

  /* ---- combine: one primary source + extra sources joined onto it in order (the report's "combined table") ---- */
  function combine(base, steps) {
    var acc = base.frame, origin = {}, out = [];
    acc.names.forEach(function (n) { origin[n] = { source: base.id, column: n }; });
    (steps || []).forEach(function (s) {
      var st = { id: s.id, leftColumns: cols(acc), rightColumns: s.frame ? cols(s.frame) : [], rowsBefore: acc.nrows, rowsAfter: acc.nrows, report: null, error: null, renamed: {} };
      out.push(st);
      try {
        if (!s.frame) throw new Error(s.missing || "data not loaded");
        var jd = s.join || {}, on = (jd.on || []).filter(function (k) { return k && k.left && k.right; });
        if (!on.length) throw new Error("choose a key column to join on");
        var keyR = {}, R = s.frame, ren = {}, taken = {};
        on.forEach(function (k) { keyR[k.right] = k.left; });
        acc.names.forEach(function (n) { taken[n] = 1; });
        R.names.forEach(function (n) {                                         // pre-resolve collisions so origins stay exact
          if (keyR[n] !== undefined) return;
          if (!taken[n]) { taken[n] = 1; return; }
          var nm = n + "_" + s.id, k = 2; while (taken[nm]) nm = n + "_" + s.id + "_" + k++;
          ren[n] = nm; taken[nm] = 1;
        });
        if (Object.keys(ren).length) R = R.rename(ren);
        var r = join({ L: acc, R: R }, { left: "L", right: "R", on: on, how: jd.how || "left" });
        R.names.forEach(function (n) { if (keyR[n] === undefined && !origin[n]) { var src = n; Object.keys(ren).forEach(function (o) { if (ren[o] === n) src = o; }); origin[n] = { source: s.id, column: src }; } });
        acc = r.frame; st.report = r.report; st.rowsAfter = acc.nrows; st.renamed = ren;
      } catch (e) { st.error = e.message.replace(/^join L\+R: /, "").replace(/; set a type in the mapping$/, ": change one column's type so both are numbers or both are text"); }
    });
    return { frame: acc, steps: out, origin: origin };
    function cols(f) { return f.cols.map(function (c) { return { name: c.name, type: c.type }; }); }
  }

  /* likely key pairs between two frames, best first: [{left, right, score, matched}] (score = share of right keys found on the left) */
  function suggestKeys(L, R, o) {
    o = o || {}; var sample = o.sample || 2000, out = [];
    function distinct(f, n) { var s = new Set(), m = Math.min(f.nrows, sample); for (var i = 0; i < m; i++) { var v = f.value(n, i); if (v != null && v !== "") s.add(String(v)); } return s; }
    var cacheL = {}, cacheR = {};
    function keyish(c) { return c.type === "text" || c.type === "category" || c.type === "int"; }
    var lc = L.cols.filter(keyish).slice(0, 60), rc = R.cols.filter(keyish).slice(0, 60);
    lc.forEach(function (a) {
      rc.forEach(function (b) {
        if (keyKind(a.type) !== keyKind(b.type)) return;
        var sameName = norm(a.name) === norm(b.name);
        if (!sameName && lc.length * rc.length > 400) return;                // wide tables: only compare like-named columns
        var dl = cacheL[a.name] || (cacheL[a.name] = distinct(L, a.name)), dr = cacheR[b.name] || (cacheR[b.name] = distinct(R, b.name));
        if (!dr.size || !dl.size) return;
        var hit = 0; dr.forEach(function (v) { if (dl.has(v)) hit++; });
        var score = hit / dr.size; if (!hit || (!sameName && score < 0.5)) return;
        out.push({ left: a.name, right: b.name, score: Math.round((score + (sameName ? 0.25 : 0) + (dr.size / Math.max(1, Math.min(R.nrows, sample))) * 0.1) * 1000) / 1000, matched: hit });
      });
    });
    return out.sort(function (x, y) { return y.score - x.score; });
  }

  RH.register({ name: "rh-map", version: "1.2.0", deps: ["rh-core", "rh-frame"], api: { apply: apply, suggest: suggest, loadCSV: loadCSV, loadMany: loadMany, join: join, applyJoins: applyAll, validate: validate, previewJoin: previewJoin, combine: combine, suggestKeys: suggestKeys, convert: convert } });
})(typeof window !== "undefined" ? window : globalThis);
