/*!
 * rh-export v1.0.0  (Report Hub)
 * Builds the shippable report page text and the export artifacts: folder package (report.html + manifest + data), standalone single
 * HTML (manifest and data embedded), config JSON, data CSV, print. The page text is assembled from the running page's own inert parts
 * (<style id=rh-app-css>, <script type=text/html id=rh-shell>, <script id=rh-bundle>, <script id=rh-boot>), so no fetch is needed.
 * Dependencies: rh-core, rh-config, rh-package. Optional: rh-sqljs (sqliteBytes).
 *
 * API
 *   Export.readParts(document) -> {css, shell, bundle, boot}          from the live page
 *   Export.assemble(parts, {mode:"hub"|"report", title, loaders:"", ...}) -> html string (deterministic)
 *   Export.folderHtml(parts, manifest, files) -> report.html text with <script src> loaders for manifest.js and data mirrors
 *   Export.standaloneHtml(pkg, parts) -> single-file html with manifest + data embedded (throws if a dataset exceeds the mirror cap)
 *   Export.folderFiles(pkg, parts) -> {path: Uint8Array}              report.html + manifest.json + manifest.js + data/ + README.txt
 *   Export.sqliteBytes(frame, {table:"data", schema?}) -> Promise<Uint8Array>   cleaned frame as a .sqlite file (schema include/label honoured; datetime = ISO-8601 UTC text; bool = 0/1; missing = NULL)
 *   Export.download(name, dataOrString, mime) / Export.print()
 * Escaping: any "</script" or "<!--" inside embedded text is neutralised so the page can never terminate early.
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-package")) throw new Error("rh-export requires rh-core, rh-config and rh-package");
  var Cfg = RH.get("rh-config"), Pkg = RH.get("rh-package"), esc = RH.escapeHtml;

  function safe(t) { return String(t).replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--"); }
  function readParts(doc) {
    function txt(id) { var e = doc.getElementById(id); if (!e) throw new Error("page part missing: " + id); return e.textContent; }
    return { css: txt("rh-app-css"), shell: txt("rh-shell"), bundle: txt("rh-bundle"), boot: txt("rh-boot") };
  }
  function assemble(parts, o) {
    o = o || {};
    return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light">' +
      '<meta name="rh-mode" content="' + (o.mode === "report" ? "report" : "hub") + '"><title>' + esc(o.title || "Report Hub") + '</title>\n<style id="rh-app-css">' + safe(parts.css) + '</style></head><body><div id="app"></div>\n' +
      '<script type="text/html" id="rh-shell">' + safe(parts.shell) + '</script>\n' + (o.loaders || "") + '\n<script id="rh-bundle">' + safe(parts.bundle) + '</script>\n<script id="rh-boot">' + safe(parts.boot) + '</script>\n</body></html>\n';
  }
  function folderHtml(parts, m, files) {
    var tags = ['<script src="manifest.js"></script>'];
    m.data.forEach(function (d) { if (d.mirror && files[d.mirror]) tags.push('<script src="' + esc(d.mirror) + '"></script>'); });
    return assemble(parts, { mode: "report", title: m.meta.title, loaders: tags.join("\n") });
  }
  function folderFiles(pkg, parts) { return Pkg.buildFiles(pkg, { appHtml: function (m, files) { return folderHtml(parts, m, files); } }); }

  function standaloneHtml(pkg, parts) {
    var files = Pkg.buildFiles(pkg), m = JSON.parse(RH.unutf8(files["manifest.json"])), js = [Cfg.toMirrorJs(m)];
    m.data.forEach(function (d) { if (!files[d.mirror || ""]) throw new Error("Dataset '" + d.id + "' is too large to embed in a single HTML file; export the folder instead."); js.push(RH.unutf8(files[d.mirror])); });
    return assemble(parts, { mode: "report", title: m.meta.title, loaders: '<script id="rh-embedded">' + safe(js.join("\n")) + "</script>" });
  }

  function sqliteBytes(frame, o) {
    o = o || {};
    var Eng = RH.get("rh-sqljs"); if (!Eng) return Promise.reject(new Error("This build has no SQLite engine (rh-sqljs)."));
    function q(n) { return '"' + String(n).replace(/"/g, '""') + '"'; }
    var sch = {}; (o.schema || []).forEach(function (s) { sch[s.name] = s; });
    var cols = frame.cols.filter(function (c) { return !sch[c.name] || sch[c.name].include !== false; });
    var name = function (c) { return (sch[c.name] && sch[c.name].label) || c.name; };
    var seen = {}; for (var k = 0; k < cols.length; k++) { var nm = name(cols[k]).toLowerCase(); if (seen[nm]) return Promise.reject(new Error("Duplicate column name '" + name(cols[k]) + "': rename one in the schema editor.")); seen[nm] = 1; }
    var TY = { int: "INTEGER", float: "REAL", bool: "INTEGER", datetime: "TEXT" };
    function val(c, i) {
      var v = c.data[i];
      if (c.type === "category") return v < 0 ? null : c.levels[v];
      if (c.type === "text") return v == null ? null : v;
      if (v !== v) return null;
      return c.type === "datetime" ? new Date(v).toISOString() : v;
    }
    return Eng.init().then(function (SQL) {
      var db = new SQL.Database(), t = q(o.table || "data");
      db.run("CREATE TABLE " + t + " (" + cols.map(function (c) { return q(name(c)) + " " + (TY[c.type] || "TEXT"); }).join(", ") + ")");
      var st = db.prepare("INSERT INTO " + t + " VALUES (" + cols.map(function () { return "?"; }).join(",") + ")");
      db.run("BEGIN");
      try { for (var i = 0; i < frame.nrows; i++) st.run(cols.map(function (c) { return val(c, i); })); db.run("COMMIT"); }
      catch (e) { db.run("ROLLBACK"); throw e; }
      finally { st.free(); }
      var out = db.export(); db.close(); return out;
    });
  }

  function download(name, data, mime) {
    var a = root.document.createElement("a"), url = root.URL.createObjectURL(new root.Blob([data], { type: mime || "application/octet-stream" }));
    a.href = url; a.download = name; root.document.body.appendChild(a); a.click(); setTimeout(function () { root.URL.revokeObjectURL(url); a.remove(); }, 1000);
  }
  RH.register({ name: "rh-export", version: "1.0.0", deps: ["rh-core", "rh-config", "rh-package"],
    api: { readParts: readParts, assemble: assemble, folderHtml: folderHtml, standaloneHtml: standaloneHtml, folderFiles: folderFiles, sqliteBytes: sqliteBytes, download: download, print: function () { root.print(); } } });
})(typeof window !== "undefined" ? window : globalThis);
