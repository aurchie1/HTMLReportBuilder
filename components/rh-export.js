/*!
 * rh-export v1.0.0  (Report Hub)
 * Builds the shippable report page text and the export artifacts: folder package (report.html + manifest + data), standalone single
 * HTML (manifest and data embedded), config JSON, data CSV, print. The page text is assembled from the running page's own inert parts
 * (<style id=rh-app-css>, <script type=text/html id=rh-shell>, <script id=rh-bundle>, <script id=rh-boot>), so no fetch is needed.
 * Dependencies: rh-core, rh-config, rh-package.
 *
 * API
 *   Export.readParts(document) -> {css, shell, bundle, boot}          from the live page
 *   Export.assemble(parts, {mode:"hub"|"report", title, loaders:"", ...}) -> html string (deterministic)
 *   Export.folderHtml(parts, manifest, files) -> report.html text with <script src> loaders for manifest.js and data mirrors
 *   Export.standaloneHtml(pkg, parts) -> single-file html with manifest + data embedded (throws if a dataset exceeds the mirror cap)
 *   Export.folderFiles(pkg, parts) -> {path: Uint8Array}              report.html + manifest.json + manifest.js + data/ + README.txt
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

  function download(name, data, mime) {
    var a = root.document.createElement("a"), url = root.URL.createObjectURL(new root.Blob([data], { type: mime || "application/octet-stream" }));
    a.href = url; a.download = name; root.document.body.appendChild(a); a.click(); setTimeout(function () { root.URL.revokeObjectURL(url); a.remove(); }, 1000);
  }
  RH.register({ name: "rh-export", version: "1.0.0", deps: ["rh-core", "rh-config", "rh-package"],
    api: { readParts: readParts, assemble: assemble, folderHtml: folderHtml, standaloneHtml: standaloneHtml, folderFiles: folderFiles, download: download, print: function () { root.print(); } } });
})(typeof window !== "undefined" ? window : globalThis);
