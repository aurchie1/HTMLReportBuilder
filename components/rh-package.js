/*!
 * rh-package v1.1.0  (Report Hub)
 * Report folder package: build/parse the file set, store-only ZIP writer, ZIP reader,
 * File System Access folder read/write, download fallback.
 * Dependencies: rh-core, rh-config.  Browser-native I/O only (File API, Blob, showDirectoryPicker, IndexedDB).
 *
 * In-memory package:  pkg = { manifest: {...}, files: { "data/clinic.csv": Uint8Array, ... } }
 *   `files` holds only USER files (data/*, assets/*). Generated files are rebuilt on export.
 *
 * API (pure, sync -> testable in Node)
 *   Package.buildFiles(pkg, {appHtml?: string | fn(manifest, files)->string, mirrorMaxBytes?}) -> {path: Uint8Array}   deterministic order/bytes
 *   Package.parseFiles(files, {mirrors?})                -> {pkg, problems[]}
 *   Package.zipStore(files)                              -> Uint8Array (.zip, store-only, deterministic)
 *   Package.isGenerated(path)                            -> bool
 * API (async, browser)
 *   Package.unzip(bytes)                                 -> {path: Uint8Array}   (store + deflate)
 *   Package.readFolder(dirHandle)                        -> {path: Uint8Array}
 *   Package.writeFolder(dirHandle, files)                -> void
 *   Package.saveFolder(pkg, opts)                        -> "folder" | "zip"      (picker, else zip download)
 *   Package.openFolder()                                 -> {pkg, problems}       (picker)
 *   Package.openFiles(FileList|File[])                   -> {pkg, problems}       (drag-drop / <input>)
 *
 * Usage
 *   var P = RH.get("rh-package"); var files = P.buildFiles(pkg); var r = P.parseFiles(files);
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.get("rh-config")) throw new Error("rh-package requires rh-core and rh-config");
  var Cfg = RH.get("rh-config");

  var MIRROR_MAX = 100 * 1024 * 1024;           // bytes of raw data above which no .rhdata.js mirror is written
  var GENERATED = [/^manifest\.json$/, /^manifest\.js$/, /^README\.txt$/, /^report\.html$/, /\.rhdata\.js$/];
  function isGenerated(p) { return GENERATED.some(function (r) { return r.test(p); }); }

  function safePath(p) { return !(/(^|\/)\.\.(\/|$)|^\/|\\|^[A-Za-z]:/.test(p)); }

  function readme(m) {
    return "Report Hub package: " + m.meta.title + " (v" + m.meta.version + ")\n\n" +
      "Open report.html in Chrome or Edge (double-click; no server or install needed).\n" +
      "If data does not load automatically, click 'Reconnect folder' and choose this folder,\n" +
      "or drag data/*.csv onto the report.\n\n" +
      "manifest.json is the canonical settings file. manifest.js and data/*.rhdata.js are generated copies\n" +
      "that let the browser read them from file://. Do not edit generated files.\n";
  }

  /* ---------- build ---------- */
  function buildFiles(pkg, opts) {
    opts = opts || {};
    var max = opts.mirrorMaxBytes == null ? MIRROR_MAX : opts.mirrorMaxBytes;
    var m = JSON.parse(JSON.stringify(Cfg.migrate(pkg.manifest)));
    var out = {};
    // user files first (copy refs, sorted later)
    Object.keys(pkg.files || {}).forEach(function (p) {
      if (!safePath(p)) throw new Error("unsafe path: " + p);
      if (!isGenerated(p)) out[p] = pkg.files[p];
    });
    m.data.forEach(function (d) {
      var bytes = out[d.file];
      if (!bytes) throw new Error("data file missing for '" + d.id + "': " + d.file);
      d.sha256 = RH.sha256Hex(bytes);
      d.bytes = bytes.length;
      if (bytes.length <= max) {
        d.mirror = "data/" + d.id + ".rhdata.js";
        out[d.mirror] = RH.utf8('(window.__RH_DATA__=window.__RH_DATA__||{})[' + JSON.stringify(d.id) + ']=' +
          JSON.stringify({ file: d.file, sha256: d.sha256, b64: RH.b64encode(bytes) }) + ';\n');
      } else delete d.mirror;
    });
    out["manifest.json"] = RH.utf8(Cfg.serialize(m));
    out["manifest.js"] = RH.utf8(Cfg.toMirrorJs(m));
    out["README.txt"] = RH.utf8(readme(m));
    if (opts.appHtml != null) out["report.html"] = RH.utf8(typeof opts.appHtml === "function" ? opts.appHtml(m, out) : opts.appHtml);
    var sorted = {}; Object.keys(out).sort().forEach(function (k) { sorted[k] = out[k]; });
    return sorted;
  }

  /* ---------- parse ---------- */
  function parseFiles(files, opts) {
    opts = opts || {};
    var problems = [], manifest;
    if (files["manifest.json"]) manifest = JSON.parse(RH.unutf8(files["manifest.json"]));
    else if (files["manifest.js"]) {
      var t = RH.unutf8(files["manifest.js"]), i = t.indexOf("{"), j = t.lastIndexOf("}");
      manifest = JSON.parse(t.slice(i, j + 1));
      problems.push({ level: "warn", msg: "manifest.json missing; read manifest.js instead" });
    } else throw new Error("no manifest.json or manifest.js in package");
    manifest = Cfg.migrate(manifest);
    var v = Cfg.validate(manifest);
    v.errors.forEach(function (e) { problems.push({ level: "error", msg: e }); });
    var user = {};
    Object.keys(files).forEach(function (p) { if (!isGenerated(p) && safePath(p)) user[p] = files[p]; });
    var mirrors = opts.mirrors || root.__RH_DATA__ || {};
    manifest.data.forEach(function (d) {
      if (!user[d.file]) {
        var mir = mirrors[d.id];
        if (mir && mir.b64) { user[d.file] = RH.b64decode(mir.b64); problems.push({ level: "info", msg: "'" + d.id + "' restored from mirror" }); }
        else { problems.push({ level: "error", msg: "data file missing: " + d.file }); return; }
      }
      if (d.sha256 && RH.sha256Hex(user[d.file]) !== d.sha256)
        problems.push({ level: "warn", msg: "sha256 mismatch for " + d.file + " (file changed since export)" });
    });
    return { pkg: { manifest: manifest, files: user }, problems: problems };
  }

  /* ---------- ZIP (store-only writer; DecompressionStream reader) ---------- */
  function u16(v, n) { v.push(n & 255, n >> 8 & 255); }
  function u32(v, n) { v.push(n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24 & 255); }
  function zipStore(files) {
    var names = Object.keys(files).sort(), chunks = [], central = [], offset = 0;
    names.forEach(function (name) {
      var data = files[name], nb = RH.utf8(name), crc = RH.crc32(data), h = [];
      u32(h, 0x04034b50); u16(h, 20); u16(h, 0x0800); u16(h, 0); u16(h, 0); u16(h, 0x21);   // dos date 1980-01-01, time 0
      u32(h, crc); u32(h, data.length); u32(h, data.length); u16(h, nb.length); u16(h, 0);
      var hb = new Uint8Array(h); chunks.push(hb, nb, data);
      var c = [];
      u32(c, 0x02014b50); u16(c, 20); u16(c, 20); u16(c, 0x0800); u16(c, 0); u16(c, 0); u16(c, 0x21);
      u32(c, crc); u32(c, data.length); u32(c, data.length); u16(c, nb.length); u16(c, 0); u16(c, 0); u16(c, 0); u16(c, 0); u32(c, 0); u32(c, offset);
      central.push(new Uint8Array(c), nb);
      offset += hb.length + nb.length + data.length;
    });
    var csize = central.reduce(function (s, a) { return s + a.length; }, 0);
    var e = []; u32(e, 0x06054b50); u16(e, 0); u16(e, 0); u16(e, names.length); u16(e, names.length); u32(e, csize); u32(e, offset); u16(e, 0);
    var parts = chunks.concat(central, [new Uint8Array(e)]), total = parts.reduce(function (s, a) { return s + a.length; }, 0);
    var out = new Uint8Array(total), o = 0; parts.forEach(function (a) { out.set(a, o); o += a.length; });
    return out;
  }

  async function inflateRaw(bytes) {
    var ds = new DecompressionStream("deflate-raw");
    var res = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(res);
  }
  async function unzip(bytes) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), i = bytes.length - 22;
    while (i >= 0 && dv.getUint32(i, true) !== 0x06054b50) i--;
    if (i < 0) throw new Error("not a zip file");
    var n = dv.getUint16(i + 10, true), p = dv.getUint32(i + 16, true), out = {};
    for (var k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("bad zip central directory");
      var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true),
          el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      var name = RH.unutf8(bytes.subarray(p + 46, p + 46 + nl));
      var lnl = dv.getUint16(lo + 26, true), lel = dv.getUint16(lo + 28, true), start = lo + 30 + lnl + lel;
      var raw = bytes.subarray(start, start + csize);
      if (!/\/$/.test(name)) {
        if (!safePath(name)) throw new Error("unsafe path in zip: " + name);
        out[name] = method === 0 ? raw.slice() : method === 8 ? await inflateRaw(raw) : (function () { throw new Error("unsupported zip method " + method); })();
      }
      p += 46 + nl + el + cl;
    }
    // strip a single top-level folder if every entry shares it
    var keys = Object.keys(out), top = keys.length && keys[0].split("/")[0];
    if (top && keys.every(function (k) { return k.indexOf("/") > 0 && k.split("/")[0] === top; })) {
      var s = {}; keys.forEach(function (k) { s[k.slice(top.length + 1)] = out[k]; }); out = s;
    }
    return out;
  }

  /* ---------- File System Access ---------- */
  async function readDir(dir, prefix, out) {
    for await (var entry of dir.values()) {
      var path = prefix + entry.name;
      if (entry.kind === "directory") await readDir(entry, path + "/", out);
      else out[path] = new Uint8Array(await (await entry.getFile()).arrayBuffer());
    }
    return out;
  }
  function readFolder(dir) { return readDir(dir, "", {}); }

  async function writeFolder(dir, files) {
    for (var path of Object.keys(files)) {
      var parts = path.split("/"), d = dir;
      for (var i = 0; i < parts.length - 1; i++) d = await d.getDirectoryHandle(parts[i], { create: true });
      var fh = await d.getFileHandle(parts[parts.length - 1], { create: true });
      var w = await fh.createWritable(); await w.write(files[path]); await w.close();
    }
  }

  function download(name, bytes, type) {
    var a = document.createElement("a"), url = URL.createObjectURL(new Blob([bytes], { type: type || "application/zip" }));
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }

  async function saveFolder(pkg, opts) {
    opts = opts || {};
    var files = buildFiles(pkg, opts);
    if (root.showDirectoryPicker && !opts.forceZip) {
      try { var dir = await root.showDirectoryPicker({ mode: "readwrite" }); await writeFolder(dir, files); RH.emit("package:saved", { mode: "folder" }); return "folder"; }
      catch (e) { if (e && e.name === "AbortError") throw e; /* else fall through to zip */ }
    }
    var title = (pkg.manifest.meta.title || "report").replace(/[^\w.-]+/g, "_");
    download(title + ".zip", zipStore(files)); RH.emit("package:saved", { mode: "zip" }); return "zip";
  }

  async function openFolder() {
    var dir = await root.showDirectoryPicker({ mode: "read" });
    return parseFiles(await readFolder(dir));
  }

  // FileList from drag-drop or <input multiple>/<input webkitdirectory>. Accepts a .zip, a folder, or loose files.
  async function openFiles(list) {
    var arr = Array.prototype.slice.call(list), files = {};
    if (arr.length === 1 && /\.zip$/i.test(arr[0].name)) return parseFiles(await unzip(new Uint8Array(await arr[0].arrayBuffer())));
    for (var f of arr) {
      var rel = f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name;
      files[rel || f.name] = new Uint8Array(await f.arrayBuffer());
    }
    if (!files["manifest.json"] && !files["manifest.js"]) throw new Error("no manifest.json in dropped files");
    return parseFiles(files);
  }

  RH.register({
    name: "rh-package", version: "1.1.0", deps: ["rh-core", "rh-config"],
    api: { buildFiles: buildFiles, parseFiles: parseFiles, zipStore: zipStore, unzip: unzip, isGenerated: isGenerated,
           readFolder: readFolder, writeFolder: writeFolder, saveFolder: saveFolder, openFolder: openFolder, openFiles: openFiles }
  });
})(typeof window !== "undefined" ? window : globalThis);
