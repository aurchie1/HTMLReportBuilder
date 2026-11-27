/*!
 * rh-sqlite v1.0.0  (Report Hub)
 * Read a local SQLite file (.sqlite/.db) as a data source with real SQL, using the embedded engine (rh-sqljs).
 * The file is opened in memory and read-only (PRAGMA query_only); the original is never modified. Only the query
 * RESULT is stored in the report (as data/<id>.csv), with {db, query, connection} so tools/refresh_sqlite.js can re-run it.
 * Dependencies: rh-core (pure helpers); rh-sqljs for open()/dialog().
 *
 * Pure
 *   Sqlite.isSqlite(bytes) -> bool            "SQLite format 3\0" header
 *   Sqlite.isSqliteName(name) -> bool         .sqlite .sqlite3 .db .db3 .s3db .sl3
 *   Sqlite.checkQuery(sql) -> sql             one read-only SELECT / WITH / VALUES statement (comments and a trailing ; allowed); throws otherwise
 *   Sqlite.quoteIdent(name) -> "\"name\""
 *   Sqlite.parseConnection(str) -> {path}     plain path, Data Source=/DataSource=/Filename=/File=, file:... URI, sqlite:///path; throws for server databases
 *   Sqlite.toCSV({names, rows}) -> string     RFC 4180, null -> empty, blobs -> "[blob N bytes]"
 * Async
 *   Sqlite.open(bytes) -> Promise<{tables(), query(sql, {limit}), close()}>
 *       tables() -> [{name, kind:"table"|"view", rows, columns:[{name, type}]}]
 *       query()  -> {names, rows:[[...]], more}     (more = true when limit cut it short)
 * DOM
 *   Sqlite.dialog({name, bytes, query?, connection?}) -> Promise<null | {result, query, connection, file}>   modal: tables, SQL box, preview, connection string
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-sqlite requires rh-core");
  var esc = RH.escapeHtml, PREVIEW = 20;

  function isSqlite(b) { var h = "SQLite format 3\u0000"; if (!b || b.length < 16) return false; for (var i = 0; i < 16; i++) if (b[i] !== h.charCodeAt(i)) return false; return true; }
  function isSqliteName(n) { return /\.(sqlite3?|db3?|s3db|sl3)$/i.test(String(n || "")); }
  function quoteIdent(n) { return '"' + String(n).replace(/"/g, '""') + '"'; }

  // strip comments and string/identifier literals so keyword and ";" checks only see SQL structure
  function skeleton(sql) {
    var out = "", i = 0, s = String(sql), c;
    while (i < s.length) {
      c = s[i];
      if (c === "-" && s[i + 1] === "-") { while (i < s.length && s[i] !== "\n") i++; out += " "; continue; }
      if (c === "/" && s[i + 1] === "*") { var e = s.indexOf("*/", i + 2); i = e < 0 ? s.length : e + 2; out += " "; continue; }
      if (c === "'" || c === '"' || c === "`" || c === "[") {
        var close = c === "[" ? "]" : c; i++;
        while (i < s.length) { if (s[i] === close) { if (close !== "]" && s[i + 1] === close) { i += 2; continue; } break; } i++; }
        if (i >= s.length) throw new Error("Unclosed quote in the query.");
        i++; out += " x "; continue;
      }
      out += c; i++;
    }
    return out;
  }
  function checkQuery(sql) {
    var q = String(sql == null ? "" : sql).trim(), sk = skeleton(q).trim();
    while (/;\s*$/.test(sk)) { sk = sk.replace(/;\s*$/, "").trim(); q = q.replace(/;\s*$/, "").trim(); }
    if (!sk) throw new Error("Enter a query, e.g. SELECT * FROM my_table");
    if (sk.indexOf(";") >= 0) throw new Error("Only one statement is allowed.");
    if (!/^(select|with|values)\b/i.test(sk)) throw new Error("Only read-only queries are allowed: start with SELECT, WITH or VALUES.");
    if (/^with\b/i.test(sk) && /\b(insert|update|delete|replace)\b/i.test(sk)) throw new Error("Only read-only queries are allowed (no INSERT/UPDATE/DELETE).");   // query_only also blocks writes
    return q;
  }

  function parseConnection(str) {
    var s = String(str == null ? "" : str).trim();
    if (!s) throw new Error("Connection string is empty.");
    var m = /^sqlite:\/\/\/?(.*)$/i.exec(s); if (m) return { path: decodeURIComponent(m[1]).replace(/^\/(?=[A-Za-z]:)/, "") };
    if (/^file:/i.test(s)) { var p = s.replace(/^file:(\/\/)?/i, "").replace(/\?.*$/, ""); return { path: decodeURIComponent(p).replace(/^\/(?=[A-Za-z]:)/, "") }; }
    if (/[=;]/.test(s) && /^\s*[A-Za-z ]+\s*=/.test(s)) {
      var kv = {}; s.split(";").forEach(function (part) { var i = part.indexOf("="); if (i > 0) kv[part.slice(0, i).trim().toLowerCase().replace(/\s+/g, " ")] = part.slice(i + 1).trim().replace(/^"(.*)"$/, "$1"); });
      if (kv.server || kv.host || kv.hostname || kv["initial catalog"] || kv.database && !kv["data source"]) throw new Error("This looks like a server database connection string. Browsers cannot connect to database servers; export a CSV (or use a SQLite file) instead.");
      var path = kv["data source"] || kv.datasource || kv.filename || kv.file || kv.uri;
      if (!path) throw new Error("No 'Data Source=' in the connection string.");
      return parseConnection(path);
    }
    return { path: s.replace(/^"(.*)"$/, "$1") };
  }

  function cell(v) {
    if (v == null) return "";
    if (v instanceof Uint8Array) v = "[blob " + v.length + " bytes]";
    var s = String(v);
    return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(r) { return [r.names.map(cell).join(",")].concat(r.rows.map(function (row) { return row.map(cell).join(","); })).join("\n") + "\n"; }

  async function open(bytes) {
    var Eng = RH.get("rh-sqljs"); if (!Eng) throw new Error("This build has no SQLite engine (rh-sqljs).");
    if (!isSqlite(bytes)) throw new Error("Not a SQLite database file (missing the 'SQLite format 3' header).");
    var SQL = await Eng.init(), db = new SQL.Database(bytes);
    try { db.run("PRAGMA query_only = ON"); } catch (e) { db.close(); throw e; }
    function all(sql, params) { var st = db.prepare(sql), out = []; try { if (params) st.bind(params); while (st.step()) out.push(st.get()); } finally { st.free(); } return out; }
    return {
      tables: function () {
        return all("SELECT name, type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name").map(function (r) {
          var cols = all("SELECT name, type FROM pragma_table_info(?)", [r[0]]).map(function (c) { return { name: c[0], type: c[1] || "" }; }), n = null;
          try { n = all("SELECT count(*) FROM " + quoteIdent(r[0]))[0][0]; } catch (e) { n = null; }
          return { name: r[0], kind: r[1], rows: n, columns: cols };
        });
      },
      query: function (sql, o) {
        var q = checkQuery(sql), limit = o && o.limit, st = db.prepare(q), rows = [], more = false;
        try { while (st.step()) { if (limit != null && rows.length >= limit) { more = true; break; } rows.push(st.get()); } return { names: st.getColumnNames(), rows: rows, more: more }; }
        finally { st.free(); }
      },
      close: function () { db.close(); }
    };
  }

  var CSS = ".rh-sql{width:min(920px,calc(100% - 32px))!important;max-height:calc(100vh - 48px);overflow:auto}.rh-sql .cols{display:grid;grid-template-columns:200px 1fr;gap:12px}" +
    ".rh-sql .tl{display:flex;flex-direction:column;gap:4px;max-height:300px;overflow:auto}.rh-sql .tl button{text-align:left;font:12px var(--mono,monospace);padding:5px 8px;border-radius:6px;border:1px solid var(--line,#243044);background:var(--raised,#1a2332);color:var(--ink,#e6edf5);cursor:pointer}" +
    ".rh-sql .tl button:hover,.rh-sql .tl button:focus{border-color:var(--accent,#2dd4bf)}.rh-sql .tl small{color:var(--muted,#93a3b8)}" +
    ".rh-sql textarea{width:100%;box-sizing:border-box;min-height:110px;font:13px var(--mono,monospace);background:var(--panel,#121923);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:8px;padding:8px}" +
    ".rh-sql input{width:100%;box-sizing:border-box;font:12px var(--mono,monospace);background:var(--panel,#121923);color:var(--ink,#e6edf5);border:1px solid var(--line-2,#33425a);border-radius:6px;padding:6px}" +
    ".rh-sql label{display:block;font:12px var(--sans,system-ui);color:var(--muted,#93a3b8);margin:10px 0 4px}.rh-sql .st{font:12px var(--mono,monospace);color:var(--muted,#93a3b8);margin:6px 0}.rh-sql .er{color:var(--bad,#f87171);font:12px var(--sans,system-ui);min-height:1em}" +
    ".rh-sql .pv{overflow:auto;max-height:240px;border:1px solid var(--line,#243044);border-radius:8px}.rh-sql table{border-collapse:collapse;font:12px var(--mono,monospace)}.rh-sql th,.rh-sql td{padding:3px 8px;border-bottom:1px solid var(--line,#243044);white-space:nowrap;text-align:left}" +
    ".rh-sql .rh-row{margin-top:12px}@media(max-width:640px){.rh-sql .cols{grid-template-columns:1fr}}";

  function dialog(o) {
    var doc = root.document, UI = RH.get("rh-ui"); if (UI) UI.injectCss();
    if (!doc.getElementById("rh-sqlite-css")) { var s = doc.createElement("style"); s.id = "rh-sqlite-css"; s.textContent = CSS; doc.head.appendChild(s); }
    return open(o.bytes).then(function (db) {
      return new Promise(function (resolve) {
        var tables = db.tables(), last = null, uid = "rhsql" + Math.random().toString(36).slice(2, 8);
        var first = tables.filter(function (t) { return t.kind === "table"; })[0] || tables[0];
        var bg = doc.createElement("div"); bg.className = "rh-modal-bg";
        bg.innerHTML = "<div class='rh-modal rh-sql' role='dialog' aria-modal='true' aria-labelledby='" + uid + "h'><h2 id='" + uid + "h'>SQLite: " + esc(o.name) + "</h2>" +
          "<p>Pick a table or write a read-only query. Only the result is saved in the report; the database file stays where it is.</p>" +
          "<div class='cols'><div><div class='st'>" + tables.length + " tables / views</div><div class='tl'>" +
          (tables.length ? tables.map(function (t, i) { return "<button type='button' data-t='" + i + "' title='" + esc(t.columns.map(function (c) { return c.name + (c.type ? " " + c.type : ""); }).join(", ")) + "'>" + esc(t.name) + " <small>" + (t.kind === "view" ? "view" : "") + (t.rows == null ? "" : " " + Number(t.rows).toLocaleString() + " rows") + "</small></button>"; }).join("") : "<span class='st'>No tables found.</span>") +
          "</div></div><div><label for='" + uid + "q'>SQL query (Ctrl+Enter to run)</label><textarea id='" + uid + "q' spellcheck='false'></textarea>" +
          "<div class='rh-row' style='justify-content:flex-start'><button class='btn' data-a='run'>Run</button><span class='st' data-a='st'></span></div><div class='er' role='alert'></div><div class='pv'></div></div></div>" +
          "<label for='" + uid + "c'>Connection string for the refresh script (optional, stored in the report; e.g. Data Source=C:\\data\\" + esc(o.name) + ")</label><input id='" + uid + "c' spellcheck='false'>" +
          "<div class='rh-row'><button class='btn' data-a='cancel'>Cancel</button><button class='btn pri' data-a='use' disabled>Use this result</button></div></div>";
        var ta = bg.querySelector("textarea"), cn = bg.querySelector("input"), er = bg.querySelector(".er"), st = bg.querySelector("[data-a=st]"), pv = bg.querySelector(".pv"), use = bg.querySelector("[data-a=use]");
        ta.value = o.query || (first ? "SELECT * FROM " + quoteIdent(first.name) : ""); cn.value = o.connection || "";
        function run() {
          er.textContent = ""; last = null; use.disabled = true;
          try {
            var r = db.query(ta.value); last = { result: r, query: checkQuery(ta.value) };
            st.textContent = r.rows.length.toLocaleString() + " rows × " + r.names.length + " columns";
            pv.innerHTML = "<table><thead><tr>" + r.names.map(function (n) { return "<th>" + esc(n) + "</th>"; }).join("") + "</tr></thead><tbody>" +
              r.rows.slice(0, PREVIEW).map(function (row) { return "<tr>" + row.map(function (v) { return "<td>" + esc(v == null ? "" : v instanceof Uint8Array ? "[blob " + v.length + " bytes]" : String(v)) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table>";
            use.disabled = !r.names.length;
          } catch (e) { st.textContent = ""; pv.innerHTML = ""; er.textContent = String(e.message || e).replace(/^Error: /, ""); }
        }
        function done(v) { doc.removeEventListener("keydown", key); bg.remove(); db.close(); resolve(v); }
        function key(e) { if (e.key === "Escape") done(null); }
        bg.addEventListener("click", function (e) {
          var t = e.target.closest("[data-t]"), a = e.target.closest("[data-a]");
          if (t) { ta.value = "SELECT * FROM " + quoteIdent(tables[+t.getAttribute("data-t")].name); run(); return; }
          if (!a) { if (e.target === bg) done(null); return; }
          var act = a.getAttribute("data-a");
          if (act === "run") run(); else if (act === "cancel") done(null);
          else if (act === "use" && last) {
            var conn = cn.value.trim();
            if (conn) { try { parseConnection(conn); } catch (err) { er.textContent = err.message; cn.focus(); return; } }
            var base = String(o.name).replace(/\.[A-Za-z0-9]+$/, "") || "sqlite";
            done({ result: last.result, query: last.query, connection: conn, file: new File([toCSV(last.result)], base + ".csv", { type: "text/csv" }) });
          }
        });
        ta.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
        ta.addEventListener("input", function () { use.disabled = true; last = null; });
        doc.addEventListener("keydown", key); doc.body.appendChild(bg); if (ta.value) run(); ta.focus();
      });
    });
  }

  RH.register({ name: "rh-sqlite", version: "1.0.0", deps: ["rh-core"], api: { isSqlite: isSqlite, isSqliteName: isSqliteName, checkQuery: checkQuery, quoteIdent: quoteIdent, parseConnection: parseConnection, toCSV: toCSV, open: open, dialog: dialog } });
})(typeof window !== "undefined" ? window : globalThis);
