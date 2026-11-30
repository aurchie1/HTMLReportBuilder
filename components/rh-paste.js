/*!
 * rh-paste v1.1.0  (Report Hub)
 * Enter or paste CSV, TSV, or JSON instead of loading a file.
 * Excel copies cells as tab-separated text (cells containing tabs, quotes or line breaks are quoted with "").
 * The pasted text is parsed here and re-emitted as clean CSV, so the normal ingest pipeline (types, cleaning, package)
 * handles it exactly like a dropped file. Formatted numbers ("1,234.50", "$1,200", "(350)") are unformatted by default
 * so ingest can type them as numbers.
 * Dependencies: rh-core.
 *
 * Pure
 *   Paste.parse(text, {delimiter:"auto"|"\t"|","|";"|"|"}) -> {rows:[[cell]], delimiter}
 *   Paste.toTable(text, {format:"auto"|"csv"|"tsv"|"json", header:true, cleanNumbers:true}) -> {names, rows, delimiter, cleaned, dropped, warnings}
 *       drops blank rows and trailing empty columns; blank/duplicate header names become "Column N" / "name_2"
 *   Paste.toCSV(table) -> CSV text (LF line ends, RFC 4180 quoting)
 *   Paste.unformatNumber(s) -> plain number text, or null if s is not a formatted number
 *   Paste.toFile(text, opts) -> {file: File("pasted.csv"|"pasted.json"), table}   throws if nothing usable was entered
 * DOM
 *   Paste.box(el, {onData(file, table), header:true, label}) -> {destroy(), setText(s)}
 *       format selector + editable textarea + live row/column summary + Use / Clear buttons
 *   Paste.listen(el, onData(file, table)) -> {destroy()}  Ctrl+V of text while el (e.g. a dropzone) has focus
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-paste requires rh-core");
  var esc = RH.escapeHtml;

  /* ---------- pure ---------- */
  function sniff(text) {
    var lines = [], cur = "", q = false, i, ch;                                // logical lines: newlines inside quotes don't split
    for (i = 0; i < text.length && lines.length < 20; i++) {
      ch = text[i]; if (ch === '"') q = !q;
      if (!q && (ch === "\n" || ch === "\r")) { if (cur.trim()) lines.push(cur); cur = ""; if (ch === "\r" && text[i + 1] === "\n") i++; } else cur += ch;
    }
    if (cur.trim() && lines.length < 20) lines.push(cur);
    if (!lines.length) return "\t";
    var count = function (l, d) { var n = 0, qq = false; for (var k = 0; k < l.length; k++) { if (l[k] === '"') qq = !qq; else if (!qq && l[k] === d) n++; } return n; };
    if (count(lines[0], "\t")) return "\t";                                   // spreadsheet copy: tabs win even if cells hold commas
    var best = null, bestN = 0;
    [",", ";", "|"].forEach(function (d) { var min = Math.min.apply(null, lines.map(function (l) { return count(l, d); })); if (min > bestN) { bestN = min; best = d; } });
    return best || "\t";                                                       // single column
  }

  function parse(text, o) {
    o = o || {}; text = String(text == null ? "" : text); if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var d = o.delimiter && o.delimiter !== "auto" ? o.delimiter : sniff(text), rows = [], row = [], f = "", i = 0, n = text.length, ch;
    while (i < n) {
      ch = text[i];
      if (ch === '"' && f === "") {                                            // quoted field (only when the quote opens the field)
        i++;
        for (;;) {
          if (i >= n) break;
          if (text[i] === '"') { if (text[i + 1] === '"') { f += '"'; i += 2; continue; } i++; break; }
          f += text[i++];
        }
        while (i < n && text[i] !== d && text[i] !== "\n" && text[i] !== "\r") f += text[i++];   // junk after closing quote stays literal
        continue;
      }
      if (ch === d) { row.push(f); f = ""; i++; continue; }
      if (ch === "\r" || ch === "\n") { row.push(f); rows.push(row); row = []; f = ""; i += (ch === "\r" && text[i + 1] === "\n") ? 2 : 1; continue; }
      f += ch; i++;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    return { rows: rows, delimiter: d };
  }

  var THOUSANDS = /^\(?-?[$€£¥]?\s?\d{1,3}(,\d{3})+(\.\d+)?\)?$/, CURRENCY = /^\(?-?[$€£¥]\s?\d+(\.\d+)?\)?$/, PAREN = /^\(\d+(\.\d+)?\)$/;
  function unformatNumber(s) {
    var t = String(s).trim(); if (!t || !(THOUSANDS.test(t) || CURRENCY.test(t) || PAREN.test(t))) return null;
    var neg = /^\(.*\)$/.test(t); t = t.replace(/[()$€£¥,\s]/g, "");
    if (neg) t = t.charAt(0) === "-" ? t.slice(1) : "-" + t;
    return isFinite(+t) ? t : null;
  }

  function formatOf(text, o) {
    var format = o.format || "auto";
    if (format !== "auto" && format !== "csv" && format !== "tsv" && format !== "json") throw new Error("Choose CSV, TSV, JSON, or automatic format detection.");
    if (format !== "auto") return format;
    return /^[\[{]/.test(String(text).replace(/^\uFEFF/, "").trim()) ? "json" : "delimited";
  }

  function jsonTable(text) {
    var value;
    try { value = JSON.parse(String(text).replace(/^\uFEFF/, "")); }
    catch (e) { throw new Error("Invalid JSON: " + e.message); }
    var records = Array.isArray(value) ? value : value && Array.isArray(value.data) ? value.data : value && Array.isArray(value.records) ? value.records : null;
    if (!records || records.some(function (r) { return !r || typeof r !== "object" || Array.isArray(r); }))
      throw new Error("JSON must be an array of objects (or {data:[...]} / {records:[...]})");
    var names = [], seen = Object.create(null);
    records.forEach(function (record) {
      Object.keys(record).forEach(function (name) { if (!seen[name]) { seen[name] = true; names.push(name); } });
    });
    var rows = records.map(function (record) {
      return names.map(function (name) {
        var value = record[name];
        return value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
      });
    });
    return { names: names, rows: rows, delimiter: "json", cleaned: 0, dropped: 0, warnings: [] };
  }

  function toTable(text, o) {
    o = o || {};
    if (formatOf(text, o) === "json") return jsonTable(text);
    var header = o.header !== false, clean = o.cleanNumbers !== false;
    var delimiter = o.format === "csv" ? "," : o.format === "tsv" ? "\t" : o.delimiter;
    var p = parse(text, { delimiter: delimiter || "auto" }), warnings = [], dropped = 0, cleaned = 0;
    var rows = p.rows.filter(function (r) { var blank = r.every(function (c) { return !String(c).trim(); }); if (blank) dropped++; return !blank; });
    var width = 0; rows.forEach(function (r) { for (var k = r.length - 1; k >= 0; k--) if (String(r[k]).trim()) { width = Math.max(width, k + 1); break; } });
    rows = rows.map(function (r) { r = r.slice(0, width); while (r.length < width) r.push(""); return r; });
    var names, body;
    if (header && rows.length) { names = rows[0].map(function (c) { return String(c).trim(); }); body = rows.slice(1); }
    else { names = []; for (var c = 0; c < width; c++) names.push(""); body = rows; }
    var seen = {};
    names = names.map(function (nm, i) {
      if (!nm) nm = "Column " + (i + 1);
      var base = nm, k = 2; while (seen[nm.toLowerCase()]) nm = base + "_" + k++; seen[nm.toLowerCase()] = 1; return nm;
    });
    if (clean) body = body.map(function (r) { return r.map(function (v) { var u = unformatNumber(v); if (u !== null) { cleaned++; return u; } return v; }); });
    if (header && rows.length && body.length && names.every(function (nm, i) { return unformatNumber(rows[0][i]) !== null || /^-?\d+(\.\d+)?$/.test(String(rows[0][i]).trim()); }))
      warnings.push("The first row looks like numbers: untick 'First row is headers' if it is data.");
    if (dropped) warnings.push(dropped + " blank row" + (dropped > 1 ? "s" : "") + " ignored.");
    return { names: names, rows: body, delimiter: p.delimiter, cleaned: cleaned, dropped: dropped, warnings: warnings };
  }

  function csvCell(v) { v = String(v == null ? "" : v); return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function toCSV(t) { return [t.names].concat(t.rows).map(function (r) { return r.map(csvCell).join(","); }).join("\n") + "\n"; }

  function toFile(text, o) {
    o = o || {};
    var format = formatOf(text, o), F = root.File, file, contents, type, name;
    var t = toTable(text, o);
    if (!t.names.length) throw new Error("Nothing to load: paste some cells first.");
    if (!t.rows.length) throw new Error("Only a header row was pasted: include at least one row of data.");
    if (format === "json") { contents = String(text).replace(/^\uFEFF/, ""); name = "pasted.json"; type = "application/json"; }
    else { contents = toCSV(t); name = "pasted.csv"; type = "text/csv"; }
    file = F ? new F([contents], name, { type: type }) : { name: name, text: contents };
    return { file: file, table: t };
  }

  /* ---------- DOM ---------- */
  var CSS = ".rh-paste textarea{width:100%;min-height:180px;resize:vertical;background:var(--raised,#1a2332);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:8px;padding:8px;font:12px/1.4 var(--mono,monospace);tab-size:12;white-space:pre;overflow:auto}" +
    ".rh-paste textarea:focus{border-color:var(--accent,#2dd4bf);outline:none}.rh-paste .pr{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px;font:12px var(--sans,system-ui);color:var(--muted,#93a3b8)}" +
    ".rh-paste .st{flex:1;font-family:var(--mono,monospace)}.rh-paste .warn{color:var(--warn,#fbbf24);font:12px var(--sans,system-ui);margin-top:4px}" +
    ".rh-paste button{font:600 13px var(--sans,system-ui);padding:6px 12px;border-radius:8px;border:1px solid var(--line-2,#33425a);background:var(--raised,#1a2332);color:var(--ink,#e6edf5);cursor:pointer}.rh-paste button.pri{background:var(--accent,#2dd4bf);border-color:var(--accent,#2dd4bf);color:var(--accent-ink,#04201c)}.rh-paste button:disabled{opacity:.5;cursor:not-allowed}";
  function injectCss(doc) { if (!doc.getElementById("rh-paste-css")) { var s = doc.createElement("style"); s.id = "rh-paste-css"; s.textContent = CSS; doc.head.appendChild(s); } }
  var NAMES = { "\t": "tab-separated", ",": "comma-separated", ";": "semicolon-separated", "|": "pipe-separated", json: "JSON" };

  function box(el, o) {
    o = o || {}; var doc = el.ownerDocument || root.document; injectCss(doc);
    var uid = "rhp-" + Math.random().toString(36).slice(2, 7);
    el.classList.add("rh-paste");
    el.innerHTML = "<label for='" + uid + "' class='lb' style='display:block;font:12px var(--sans,system-ui);color:var(--muted,#93a3b8);margin-bottom:6px'>" + esc(o.label || "Type or paste CSV, TSV, or JSON. Edit the text before loading it.") + "</label>" +
      "<div class='pr' style='margin:0 0 8px'><label>Format <select data-k='format' aria-label='Input format'><option value='auto'>Auto detect</option><option value='csv'>CSV</option><option value='tsv'>TSV</option><option value='json'>JSON</option></select></label><button type='button' data-k='pretty' hidden>Format JSON</button></div>" +
      "<textarea id='" + uid + "' spellcheck='false' wrap='off' placeholder='CSV: Region,Month,Sales&#10;East,2026-01,1200&#10;&#10;JSON: [{\"Region\":\"East\",\"Sales\":1200}]'></textarea>" +
      "<div class='pr'><label data-k='header-wrap'><input type='checkbox' data-k='hdr'" + (o.header === false ? "" : " checked") + "> First row is headers</label><span class='st' role='status' aria-live='polite'></span>" +
      "<button type='button' data-k='clear'>Clear</button><button type='button' class='pri' data-k='use' disabled>Use entered data</button></div><div class='warn' role='status' aria-live='polite'></div>";
    var ta = el.querySelector("textarea"), hdr = el.querySelector("[data-k=hdr]"), fmt = el.querySelector("[data-k=format]"), headWrap = el.querySelector("[data-k=header-wrap]"), pretty = el.querySelector("[data-k=pretty]"), st = el.querySelector(".st"), warn = el.querySelector(".warn"), use = el.querySelector("[data-k=use]"), clr = el.querySelector("[data-k=clear]");
    function opts() { return { header: hdr.checked, format: fmt.value }; }
    function update() {
      var isJson = fmt.value === "json" || (fmt.value === "auto" && /^[\[{]/.test(ta.value.replace(/^\uFEFF/, "").trim()));
      headWrap.hidden = isJson; pretty.hidden = !isJson;
      if (!ta.value.trim()) { st.textContent = ""; warn.textContent = ""; use.disabled = true; pretty.disabled = true; return; }
      try {
        var t = toTable(ta.value, opts());
        st.textContent = t.rows.length.toLocaleString() + " row" + (t.rows.length === 1 ? "" : "s") + " × " + t.names.length + " column" + (t.names.length === 1 ? "" : "s") + " · " + NAMES[t.delimiter] + (t.cleaned ? " · " + t.cleaned + " formatted numbers cleaned" : "");
        warn.textContent = t.warnings.join(" "); use.disabled = !t.rows.length || !t.names.length; pretty.disabled = !isJson;
      } catch (e) { st.textContent = ""; warn.textContent = e.message; use.disabled = true; pretty.disabled = true; }
    }
    function submit() {
      try { var r = toFile(ta.value, opts()); if (o.onData) o.onData(r.file, r.table); RH.emit("paste:data", { rows: r.table.rows.length, cols: r.table.names.length }); }
      catch (e) { warn.textContent = e.message; }
    }
    function onKey(e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!use.disabled) submit(); } }
    ta.addEventListener("input", update); hdr.addEventListener("change", update); fmt.addEventListener("change", update); ta.addEventListener("keydown", onKey);
    use.addEventListener("click", submit); clr.addEventListener("click", function () { ta.value = ""; update(); ta.focus(); });
    pretty.addEventListener("click", function () { try { ta.value = JSON.stringify(JSON.parse(ta.value.replace(/^\uFEFF/, "")), null, 2); update(); } catch (e) { warn.textContent = "Invalid JSON: " + e.message; } });
    update();
    return { setText: function (s) { ta.value = s; update(); }, submit: submit,
             destroy: function () { ta.removeEventListener("input", update); ta.removeEventListener("keydown", onKey); fmt.removeEventListener("change", update); el.innerHTML = ""; el.classList.remove("rh-paste"); } };
  }

  function listen(el, onData) {
    function onPaste(e) {
      var cd = e.clipboardData || root.clipboardData, text = cd && cd.getData ? cd.getData("text/plain") || cd.getData("Text") : "";
      if (!text || !text.trim()) return; e.preventDefault();
      try { var r = toFile(text, {}); onData(r.file, r.table); } catch (err) { var ui = RH.get && RH.get("rh-ui"); if (ui) ui.toast(err.message, { kind: "warn" }); }
    }
    el.addEventListener("paste", onPaste);
    return { destroy: function () { el.removeEventListener("paste", onPaste); } };
  }

  RH.register({ name: "rh-paste", version: "1.1.0", deps: ["rh-core"],
    api: { parse: parse, toTable: toTable, toCSV: toCSV, toFile: toFile, unformatNumber: unformatNumber, box: box, listen: listen, CSS: CSS } });
})(typeof window !== "undefined" ? window : globalThis);
