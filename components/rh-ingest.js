/*!
 * rh-ingest v1.0.0  (Report Hub)
 * Streaming CSV/TSV/JSON/NDJSON ingestion into typed columns, in a Web Worker.
 * XLSX is NOT in this version (planned rh-xlsx; native ZIP+XML parser, flagged cost).
 * Dependencies: rh-core, rh-worker. Optional: rh-frame (load() returns a Frame when present).
 *
 * Type inference (from first `sampleRows`=5000 non-missing values per column):
 *   bool      all in {true,false,yes,no} (case-insens.)
 *   int/float >=98% parse as numbers; any value with a leading zero (e.g. 00123) => text (IDs/ZIP codes)
 *   datetime  >=98% match ISO 8601 (YYYY-MM-DD, YYYY/MM/DD, with optional THH:mm[:ss[.fff]][Z|+hh:mm]); no-zone = UTC
 *   category  strings with <=50 unique and unique <= 5% of sample rows (or <=12 unique)
 *   text      otherwise
 * Missing tokens (case-insens., trimmed): "", na, n/a, nan, null, none, #n/a   (option `missing`)
 * Values that fail to parse after inference become missing and are counted in column.coerced (+ up to 5 examples).
 *
 * API
 *   Ingest.load(file, {delimiter:"auto", header:true, sampleRows:5000, missing:[...], types:{col:type}, maxRows:Infinity},
 *               onProgress) -> Promise<{frame?, columns, meta}>
 *   Ingest.mountDropzone(el, {onLoad(result,file), onError(err), options}) -> {destroy()}
 *   Ingest.createIngestor(opts), Ingest.ingestTask   (exposed for tests / reuse)
 *   meta: {rows, delimiter, bytes, ragged, blankLines, truncated, ms, format, header:[names]}
 *   columns[i]: {name, type, data (Float64Array | Int32Array codes | Array of string|null), levels?, coerced, examples}
 *
 * Limits: whole columns held in memory. Practical ceiling about 1-2 million rows x 20 columns (text columns cost the most);
 * set `maxRows` to cap. Re-typing a column re-parses the original File (pass options.types).
 */

/* ---- SELF-CONTAINED (runs inside the worker): must not reference anything outside itself ---- */
function createIngestor(opts) {
  "use strict";
  opts = opts || {};
  var SAMPLE = opts.sampleRows || 5000, MAXROWS = opts.maxRows || Infinity, WANT_HEADER = opts.header !== false;
  var overrides = opts.types || {};
  var missingSet = {};
  (opts.missing || ["", "na", "n/a", "nan", "null", "none", "#n/a"]).forEach(function (m) { missingSet[String(m).toLowerCase()] = 1; });
  var NUM = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/, LEAD0 = /^[+-]?0\d+/;
  var ISO = /^(\d{4})[-\/](\d{2})[-\/](\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/;
  var TRUEY = { "true": 1, "yes": 1 }, FALSEY = { "false": 0, "no": 0 };

  var delim = opts.delimiter && opts.delimiter !== "auto" ? opts.delimiter : null;
  var pre = "", started = false;
  var inQ = false, quoteSeen = false, field = "", row = [], rows = 0, ragged = 0, blank = 0, truncated = false;
  var header = null, ncol = 0, buffered = [], builders = null, bytes = 0;

  var maxMiss = 0, firstCh = {};
  for (var mk in missingSet) { if (mk.length > maxMiss) maxMiss = mk.length; if (mk.length) { firstCh[mk.charCodeAt(0)] = 1; firstCh[mk.toUpperCase().charCodeAt(0)] = 1; } }
  function isMissing(s) {
    if (s.length === 0) return missingSet[""] === 1;
    var c = s.charCodeAt(0);
    if (c > 32 && firstCh[c] !== 1) return false;                                     // fast reject: first char cannot start a missing token
    if (s.length > maxMiss + 8) return false;
    return missingSet[s.trim().toLowerCase()] === 1;
  }

  function parseDate(s) {
    var m = ISO.exec(s.trim()); if (!m) return NaN;
    var mo = +m[2], d = +m[3]; if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
    var t = Date.UTC(+m[1], mo - 1, d, +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), m[7] ? Math.round(+("0." + m[7]) * 1000) : 0);
    if (m[8] && m[8] !== "Z") { var sg = m[8][0] === "-" ? -1 : 1, hh = +m[8].slice(1, 3), mm = +m[8].slice(-2); t -= sg * (hh * 60 + mm) * 60000; }
    return t;
  }

  function inferType(vals) {
    var n = vals.length; if (!n) return "text";
    var nums = 0, ints = 0, dates = 0, bools = 0, lead0 = 0, uniq = {}, nu = 0, i, s, k;
    for (i = 0; i < n; i++) {
      s = vals[i].trim(); k = s.toLowerCase();
      if (NUM.test(s)) { nums++; if (/^[+-]?\d+$/.test(s)) ints++; if (LEAD0.test(s)) lead0++; }
      else if (ISO.test(s) && !isNaN(parseDate(s))) dates++;
      if (TRUEY[k] === 1 || FALSEY[k] === 0) bools++;
      if (nu <= 1000 && uniq[s] === undefined) { uniq[s] = 1; nu++; }
    }
    if (bools === n) return "bool";
    if (nums >= 0.98 * n && lead0 === 0) return ints === nums ? "int" : "float";
    if (dates >= 0.98 * n) return "datetime";
    if (nu <= 12 || (nu <= 50 && nu <= 0.05 * n)) return "category";
    return "text";
  }

  function makeBuilder(name, type) {
    var b = { name: name, type: type, n: 0, coerced: 0, examples: [], nonInt: false };
    if (type === "category") { b.map = Object.create(null); b.levels = []; b.data = new Int32Array(65536); }
    else if (type === "text") b.data = [];
    else b.data = new Float64Array(65536);
    return b;
  }
  function grow(b) {
    if (b.n < b.data.length) return;
    var nd = new (b.type === "category" ? Int32Array : Float64Array)(b.data.length * 2); nd.set(b.data); b.data = nd;
  }
  function bad(b, s) { b.coerced++; if (b.examples.length < 5) b.examples.push(s); }
  function put(b, raw) {
    var s = raw, t = b.type, miss = isMissing(raw);
    if (t === "text") { b.data.push(miss ? null : raw); b.n++; return; }
    grow(b);
    if (t === "category") {
      if (miss) b.data[b.n++] = -1;
      else {
        var v = raw.trim(), c = b.map[v];
        if (c === undefined) { c = b.levels.length; b.levels.push(v); b.map[v] = c; }
        b.data[b.n++] = c;
        if (b.levels.length > 2000) toText(b);          // runaway cardinality: demote to text
      }
      return;
    }
    if (miss) { b.data[b.n++] = NaN; return; }
    s = raw.trim();
    if (t === "int" || t === "float") {
      if (NUM.test(s)) { var x = +s; if (t === "int" && x % 1 !== 0) b.nonInt = true; b.data[b.n++] = x; }
      else { bad(b, s); b.data[b.n++] = NaN; }
    } else if (t === "datetime") {
      var d = parseDate(s); if (d !== d) bad(b, s); b.data[b.n++] = d;
    } else if (t === "bool") {
      var k = s.toLowerCase();
      if (TRUEY[k] === 1) b.data[b.n++] = 1; else if (FALSEY[k] === 0) b.data[b.n++] = 0; else { bad(b, s); b.data[b.n++] = NaN; }
    }
  }
  function toText(b) {
    var out = new Array(b.n);
    for (var i = 0; i < b.n; i++) out[i] = b.data[i] < 0 ? null : b.levels[b.data[i]];
    b.type = "text"; b.data = out; delete b.map; delete b.levels;
  }

  function startBuilders() {
    builders = [];
    for (var j = 0; j < ncol; j++) {
      var vals = [];
      for (var i = 0; i < buffered.length; i++) { var v = buffered[i][j]; if (!isMissing(v)) vals.push(v); }
      var type = overrides[header[j]] || inferType(vals);
      builders.push(makeBuilder(header[j], type));
    }
    for (var r = 0; r < buffered.length; r++) for (var c = 0; c < ncol; c++) put(builders[c], buffered[r][c]);
    buffered = null;
  }

  function addRow(f) {
    if (!header) {
      if (WANT_HEADER) {
        var seen = {}; header = f.map(function (h, i) {
          var nm = h.trim() || "col_" + (i + 1), base = nm, k = 2; while (seen[nm]) nm = base + "_" + k++; seen[nm] = 1; return nm;
        });
        ncol = header.length; return;
      }
      ncol = f.length; header = []; for (var i = 0; i < ncol; i++) header.push("col_" + (i + 1));
    }
    if (f.length === 1 && f[0] === "" && ncol > 1) { blank++; return; }          // blank line
    if (f.length !== ncol) { ragged++; while (f.length < ncol) f.push(""); if (f.length > ncol) f.length = ncol; }
    if (rows >= MAXROWS) { truncated = true; return; }
    rows++;
    if (builders) { for (var c = 0; c < ncol; c++) put(builders[c], f[c]); }
    else { buffered.push(f); if (buffered.length >= SAMPLE) startBuilders(); }
  }

  function detectDelimiter(text) {
    var cands = [",", "\t", ";", "|"], best = ",", bestScore = -1, lines = [], cur = "", q = false, i, ch;
    for (i = 0; i < text.length && lines.length < 20; i++) {
      ch = text[i]; if (ch === '"') q = !q;
      if (!q && (ch === "\n" || ch === "\r")) { if (cur) lines.push(cur); cur = ""; if (ch === "\r" && text[i + 1] === "\n") i++; } else cur += ch;
    }
    if (cur) lines.push(cur);
    cands.forEach(function (c) {
      var counts = lines.map(function (l) { var n = 0, qq = false; for (var k = 0; k < l.length; k++) { if (l[k] === '"') qq = !qq; else if (!qq && l[k] === c) n++; } return n; });
      var min = Math.min.apply(null, counts), max = Math.max.apply(null, counts);
      var score = min > 0 ? min * 10 + (min === max ? 5 : 0) : 0;
      if (score > bestScore) { bestScore = score; best = c; }
    });
    return best;
  }

  function parseChunk(s) {
    var Dc = delim.charCodeAt(0), i = 0, n = s.length, seg = 0, ch;
    for (; i < n; i++) {
      ch = s.charCodeAt(i);
      if (inQ) {
        if (ch === 34) { field += s.slice(seg, i); inQ = false; quoteSeen = true; seg = i + 1; }
        continue;
      }
      if (ch === 34) {
        if (quoteSeen) { field += '"'; inQ = true; quoteSeen = false; seg = i + 1; }   // "" escape: quote closed, then reopened
        else if (field === "" && seg === i) { inQ = true; seg = i + 1; }
        continue;                                                                       // stray quote inside unquoted text stays literal
      }
      quoteSeen = false;
      if (ch === Dc) { row.push(field + s.slice(seg, i)); field = ""; seg = i + 1; }
      else if (ch === 10 || ch === 13) {
        var end = i;
        if (ch === 13 && s.charCodeAt(i + 1) === 10) i++;                               // CRLF
        else if (ch === 13 && i === n - 1) pendingCR = true;                            // CR at chunk end: LF may lead next chunk
        row.push(field + s.slice(seg, end)); field = ""; seg = i + 1;
        var r = row; row = []; addRow(r);
      }
    }
    field += s.slice(seg);                                                              // carry partial field to next chunk
  }
  var pendingCR = false;

  function feed(text) {
    bytes += text.length;
    if (pendingCR) { pendingCR = false; if (text.charCodeAt(0) === 10) text = text.slice(1); }
    if (!started) {
      if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);              // BOM
      pre += text;
      if (!delim && pre.length < 65536) return;
      started = true; if (!delim) delim = detectDelimiter(pre); text = pre; pre = "";
    }
    parseChunk(text);
  }

  function finish() {
    if (!started) { started = true; if (!delim) delim = detectDelimiter(pre); var t = pre; pre = ""; parseChunk(t); }
    if (field !== "" || row.length) { row.push(field); field = ""; var r = row; row = []; addRow(r); }
    return finalize();
  }

  /* JSON / NDJSON path: records are objects; strings are fed through the same typed builders */
  function fromRecords(records) {
    var keys = [], seen = {}, i, k;
    for (i = 0; i < records.length; i++) { var o = records[i]; if (o && typeof o === "object") for (k in o) if (!seen[k]) { seen[k] = 1; keys.push(k); } }
    header = keys; ncol = keys.length; delim = "json";
    for (i = 0; i < records.length; i++) {
      var rec = records[i] || {}, f = new Array(ncol);
      for (var j = 0; j < ncol; j++) { var v = rec[keys[j]]; f[j] = v == null ? "" : (typeof v === "object" ? JSON.stringify(v) : String(v)); }
      if (rows >= MAXROWS) { truncated = true; break; }
      rows++;
      if (builders) for (var c = 0; c < ncol; c++) put(builders[c], f[c]);
      else { buffered.push(f); if (buffered.length >= SAMPLE) startBuilders(); }
    }
    return finalize();
  }

  function finalize() {
    if (!header) header = [];
    if (!builders) startBuilders();
    var cols = builders.map(function (b) {
      var data, type = b.type;
      if (type === "int" && b.nonInt) type = "float";
      if (type === "text") data = b.data;
      else data = b.data.slice(0, b.n);                                     // exact-size copy, transferable
      return { name: b.name, type: type, data: data, levels: b.levels, coerced: b.coerced, examples: b.examples };
    });
    return { columns: cols, meta: { rows: rows, delimiter: delim, bytes: bytes, ragged: ragged, blankLines: blank, truncated: truncated, header: header.slice() } };
  }

  return { feed: feed, finish: finish, fromRecords: fromRecords };
}

/* Worker task: reads a File/Blob in chunks, picks parser by extension/content. SELF-CONTAINED apart from createIngestor. */
async function ingestTask(args, progress) {
  var file = args.file, o = args.options || {}, t0 = Date.now(), name = (file.name || "").toLowerCase();
  var fmt = /\.(json)$/.test(name) ? "json" : /\.(ndjson|jsonl)$/.test(name) ? "ndjson" : "delimited";
  var ing = createIngestor(o), res;
  var reader = file.stream().getReader(), dec = new TextDecoder("utf-8"), read = 0, size = file.size || 1, text = "", chunk;
  if (fmt === "delimited") {
    for (;;) {
      chunk = await reader.read(); if (chunk.done) break;
      read += chunk.value.length; ing.feed(dec.decode(chunk.value, { stream: true }));
      progress(Math.min(0.99, read / size));
    }
    ing.feed(dec.decode()); res = ing.finish();
  } else {
    for (;;) { chunk = await reader.read(); if (chunk.done) break; read += chunk.value.length; text += dec.decode(chunk.value, { stream: true }); progress(Math.min(0.9, read / size)); }
    text += dec.decode();
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var recs;
    if (fmt === "json") {
      var j = JSON.parse(text); recs = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : (j && Array.isArray(j.records) ? j.records : null));
      if (!recs) throw new Error("JSON must be an array of objects (or {data:[...]} / {records:[...]})");
    } else recs = text.split(/\r?\n/).filter(function (l) { return l.trim(); }).map(function (l) { return JSON.parse(l); });
    res = ing.fromRecords(recs);
  }
  res.meta.ms = Date.now() - t0; res.meta.format = fmt;
  var tr = []; res.columns.forEach(function (c) { if (c.data.buffer) tr.push(c.data.buffer); });
  progress(1);
  return { __transfer: tr, value: res };
}

/* ---- main-thread API ---- */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-worker")) throw new Error("rh-ingest requires rh-core and rh-worker");

  async function load(file, options, onProgress) {
    var res = await RH.get("rh-worker").run(ingestTask, { file: file, options: options || {} }, { deps: [createIngestor], onProgress: onProgress });
    var F = RH.get("rh-frame");
    if (F) res.frame = F.fromColumns(res.columns);
    RH.emit("ingest:loaded", { name: file.name, rows: res.meta.rows });
    return res;
  }

  function mountDropzone(el, cfg) {
    cfg = cfg || {};
    var input = document.createElement("input"); input.type = "file"; input.multiple = false; input.hidden = true;
    input.accept = ".csv,.tsv,.txt,.json,.ndjson,.jsonl"; el.appendChild(input);
    var bar = el.querySelector("[data-rh-progress]");
    function over(e) { e.preventDefault(); el.classList.add("over"); }
    function out(e) { e.preventDefault(); el.classList.remove("over"); }
    async function go(file) {
      if (!file) return;
      try {
        if (bar) bar.style.width = "0%";
        var r = await load(file, cfg.options, function (p) { if (bar) bar.style.width = Math.round(p * 100) + "%"; });
        if (cfg.onLoad) cfg.onLoad(r, file);
      } catch (e) { if (cfg.onError) cfg.onError(e); else throw e; }
    }
    function drop(e) { out(e); go(e.dataTransfer && e.dataTransfer.files[0]); }
    function click(e) { if (e.target !== input) input.click(); }
    function key(e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } }
    function change() { go(input.files[0]); input.value = ""; }
    el.tabIndex = 0; el.setAttribute("role", "button");
    el.addEventListener("dragenter", over); el.addEventListener("dragover", over); el.addEventListener("dragleave", out);
    el.addEventListener("drop", drop); el.addEventListener("click", click); el.addEventListener("keydown", key); input.addEventListener("change", change);
    return { destroy: function () { ["dragenter", "dragover"].forEach(function (t) { el.removeEventListener(t, over); }); el.removeEventListener("dragleave", out); el.removeEventListener("drop", drop); el.removeEventListener("click", click); el.removeEventListener("keydown", key); input.remove(); } };
  }

  RH.register({ name: "rh-ingest", version: "1.0.0", deps: ["rh-core", "rh-worker"],
    api: { load: load, mountDropzone: mountDropzone, createIngestor: createIngestor, ingestTask: ingestTask } });
})(typeof window !== "undefined" ? window : globalThis);
