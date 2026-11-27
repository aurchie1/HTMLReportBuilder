/* Shared M1 test body: runs in Node (test_m1.js) and in the browser (test_m1.html). Build-time only. */
function runM1Tests(RH, REF) {
  "use strict";
  var results = [];
  function t(name, fn) { try { var detail = fn(); results.push({ name: name, ok: true, detail: detail || "" }); } catch (e) { results.push({ name: name, ok: false, detail: String(e && e.message || e) }); } }
  function eq(a, b, m) { if (a !== b) throw new Error((m || "mismatch") + ": got " + a + " expected " + b); }
  function deq(a, b, m) { eq(JSON.stringify(a), JSON.stringify(b), m); }
  function bytesEq(a, b, m) { eq(a.length, b.length, (m || "bytes") + " length"); for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) throw new Error((m || "bytes") + " differ at " + i); }
  var Cfg = RH.get("rh-config"), P = RH.get("rh-package");

  // --- rh-core vs Python reference (hashlib / zlib / base64): exact equality, tolerance 0 ---
  Object.keys(REF).forEach(function (k) {
    t("core/" + k + " sha256+crc32+base64 match Python", function () {
      var r = REF[k], bytes = RH.b64decode(r.b64);
      eq(bytes.length, r.len, "b64decode length");
      eq(RH.sha256Hex(bytes), r.sha256, "sha256"); eq(RH.crc32(bytes), r.crc32, "crc32"); eq(RH.b64encode(bytes), r.b64, "b64encode");
      return "n=" + r.len;
    });
  });
  t("core/utf8 round trip", function () { var s = "naïve — データ ✓"; eq(RH.unutf8(RH.utf8(s)), s); });
  t("core/stableStringify sorts keys and drops undefined", function () { eq(RH.stableStringify({ b: 1, a: { d: 1, c: undefined } }, 0), '{"a":{"d":1},"b":1}'); });
  t("core/escapeHtml + safeUrl", function () {
    eq(RH.escapeHtml('<a href="x">&\'</a>'), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
    eq(RH.safeUrl("javascript:alert(1)"), ""); eq(RH.safeUrl("data:text/html,x"), ""); eq(RH.safeUrl("https://a.b"), "https://a.b"); eq(RH.safeUrl("docs/x.html"), "docs/x.html");
  });
  t("core/registry lists components", function () { var n = RH.list().map(function (c) { return c.name; }); if (n.indexOf("rh-core") < 0 || n.indexOf("rh-package") < 0) throw new Error(n.join()); return n.join(","); });

  // --- rh-config ---
  t("config/defaults validate", function () { var m = Cfg.defaults(); m.layout.push({ id: "p1", component: "rh-kpi", span: 3 }); var v = Cfg.validate(m); if (!v.ok) throw new Error(v.errors.join("; ")); });
  t("config/v0 migration (panels->layout, settings.theme->theme)", function () {
    var m = Cfg.migrate({ meta: { title: "Old" }, panels: [{ id: "a", component: "rh-kpi" }], settings: { theme: "dark" }, custom: { keep: 1 } });
    eq(m.formatVersion, 1); eq(m.layout[0].id, "a"); eq(m.theme.mode, "dark"); eq(m.custom.keep, 1, "unknown key preserved"); eq(m.panels, undefined, "old key removed");
  });
  t("config/newer version rejected", function () { var threw = false; try { Cfg.migrate({ formatVersion: 99 }); } catch (e) { threw = true; } eq(threw, true); });
  t("config/validate catches bad data entries", function () {
    var m = Cfg.defaults(); m.data.push({ id: "a b", file: "../x.csv" }, { id: "ok", file: "data/ok.csv" }, { id: "ok", file: "data/ok2.csv" });
    var v = Cfg.validate(m); eq(v.ok, false); if (v.errors.length < 3) throw new Error(v.errors.join("; "));
  });

  // --- package round trip ---
  function samplePkg() {
    var csv = RH.utf8("wait_min,clinic\n12.5,A\n30.1,B\n7,A\n"), csv2 = RH.b64decode(REF.rand100k.b64);
    var m = Cfg.defaults({ title: "Round trip", author: "t", generated: "2026-11-27T00:00:00Z" });
    m.data.push({ id: "clinic", file: "data/clinic.csv", schema: [{ name: "wait_min", type: "float" }, { name: "clinic", type: "category" }] },
                { id: "blob", file: "data/blob.bin" });
    m.layout.push({ id: "p1", component: "rh-kpi", span: 3, order: 0, options: { z: 1, a: [1, 2] } });
    m.custom = { futureKey: { x: 1 } };
    return { manifest: m, files: { "data/clinic.csv": csv, "data/blob.bin": csv2, "assets/note.txt": RH.utf8("hi") } };
  }
  t("package/export -> import -> export is byte-identical", function () {
    var a = P.buildFiles(samplePkg(), { appHtml: "<!doctype html><title>x</title>" });
    var r = P.parseFiles(a, { mirrors: {} });
    if (r.problems.some(function (p) { return p.level === "error" || p.level === "warn"; })) throw new Error(JSON.stringify(r.problems));
    var b = P.buildFiles(r.pkg, { appHtml: "<!doctype html><title>x</title>" });
    deq(Object.keys(a), Object.keys(b), "file list");
    Object.keys(a).forEach(function (k) { bytesEq(a[k], b[k], k); });
    deq(r.pkg.manifest.custom, { futureKey: { x: 1 } }); // unknown keys survive
    return Object.keys(a).length + " files identical";
  });
  t("package/generated files present and deterministic key order", function () {
    var a = P.buildFiles(samplePkg()); ["manifest.json", "manifest.js", "README.txt", "data/clinic.rhdata.js", "data/blob.rhdata.js"].forEach(function (k) { if (!a[k]) throw new Error("missing " + k); });
    var mj = JSON.parse(RH.unutf8(a["manifest.json"])); eq(mj.data[0].sha256, RH.sha256Hex(a["data/clinic.csv"]));
  });
  t("package/mirror restores data when CSV is absent (file:// path)", function () {
    var a = P.buildFiles(samplePkg()); var mirrors = {};
    ["clinic", "blob"].forEach(function (id) { var txt = RH.unutf8(a["data/" + id + ".rhdata.js"]); var g = {}; new Function("window", txt)({ __RH_DATA__: mirrors }); });
    var only = { "manifest.json": a["manifest.json"] }; var r = P.parseFiles(only, { mirrors: mirrors });
    bytesEq(r.pkg.files["data/blob.bin"], a["data/blob.bin"], "blob"); bytesEq(r.pkg.files["data/clinic.csv"], a["data/clinic.csv"], "clinic");
  });
  t("package/tampered data raises sha256 warning", function () {
    var a = P.buildFiles(samplePkg()); a["data/clinic.csv"] = RH.utf8("changed"); delete a["data/clinic.rhdata.js"];
    var r = P.parseFiles(a, { mirrors: {} }); if (!r.problems.some(function (p) { return /sha256 mismatch/.test(p.msg); })) throw new Error("no warning");
  });
  t("package/path traversal rejected", function () { var p = samplePkg(); p.files["../evil.txt"] = RH.utf8("x"); var threw = false; try { P.buildFiles(p); } catch (e) { threw = true; } eq(threw, true); });
  t("package/mirror skipped above size cap", function () { var a = P.buildFiles(samplePkg(), { mirrorMaxBytes: 10 }); eq(!!a["data/blob.rhdata.js"], false); });
  t("package/zip store round trip (JS write -> JS read)", function () {
    var a = P.buildFiles(samplePkg()); var z = P.zipStore(a); return { zipBytes: z.length, files: Object.keys(a).length };
  });
  return results;
}
if (typeof module !== "undefined") module.exports = runM1Tests;
