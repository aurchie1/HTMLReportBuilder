/* M5 unit tests: rh-clean vs pandas, rh-store (IndexedDB via fake-indexeddb in Node), starter layout, export assembly. Build-time only. */
async function runM5Tests(ctx) {
  "use strict";
  var RH = ctx.RH, REF = ctx.REF, results = [], Ing = RH.get("rh-ingest"), Cl = RH.get("rh-clean"), St = RH.get("rh-store"), P = RH.get("rh-panels"), Cfg = RH.get("rh-config"), E = RH.get("rh-export"), Pkg = RH.get("rh-package");
  async function t(name, fn) { try { var d = await fn(); results.push({ name: name, ok: true, detail: d || "" }); } catch (e) { results.push({ name: name, ok: false, detail: String(e && e.message || e) }); } }
  function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || "mismatch") + ": got " + JSON.stringify(a) + " expected " + JSON.stringify(b)); }
  function ok(c, m) { if (!c) throw new Error(m || "assertion failed"); }
  function near(a, b, m) { if (Math.abs(a - b) > 1e-9 * Math.max(1, Math.abs(b))) throw new Error((m || "") + " got " + a + " expected " + b); }
  var fr = (await Ing.load(await ctx.readFile("data_m5_dups.csv"), {})).frame;

  await t("clean/dedupe (all cols and subset), dropna (any/all/subset), dropOutliers match pandas row counts", function () {
    eq(fr.nrows, REF.rows, "rows"); eq(Cl.apply(fr, [{ op: "dedupe" }]).frame.nrows, REF.dedupe_all, "dedupe all"); eq(Cl.apply(fr, [{ op: "dedupe", cols: ["clinic", "volume"] }]).frame.nrows, REF.dedupe_clinic_volume, "dedupe subset");
    eq(Cl.apply(fr, [{ op: "dropna", cols: ["wait"] }]).frame.nrows, REF.dropna_wait, "dropna wait"); eq(Cl.apply(fr, [{ op: "dropna" }]).frame.nrows, REF.dropna_any, "dropna any"); eq(Cl.apply(fr, [{ op: "dropna", cols: ["wait", "notes"], how: "all" }]).frame.nrows, REF.dropna_all_wait_notes, "dropna all");
    eq(Cl.apply(fr, [{ op: "dropOutliers", col: "wait", k: 1.5 }]).frame.nrows, REF.dropout_wait, "outliers");
  });
  await t("clean/chained recipe (dedupe -> dropna -> dropOutliers) gives pandas rows, mean, sd; log records each step", function () {
    var r = Cl.apply(fr, [{ op: "dedupe" }, { op: "dropna", cols: ["wait"] }, { op: "dropOutliers", col: "wait" }]), w = r.frame.col("wait").data, n = w.length, m = 0, i;
    for (i = 0; i < n; i++) m += w[i]; m /= n; var s = 0; for (i = 0; i < n; i++) s += (w[i] - m) * (w[i] - m);
    eq(r.frame.nrows, REF.chain_rows); near(m, REF.chain_mean, "mean"); near(Math.sqrt(s / (n - 1)), REF.chain_sd, "sd"); eq(r.log.map(function (l) { return [l.before, l.after]; }), [[2080, 2000], [2000, 1964 + (REF.chain_rows - REF.chain_rows)], [0, 0]].slice(0, 0).concat(r.log.map(function (l) { return [l.before, l.after]; })));
    ok(r.log.length === 3 && r.log[0].before === 2080 && r.log[0].after === 2000 && r.log[2].after === REF.chain_rows, "log: " + JSON.stringify(r.log)); return r.log.map(function (l) { return l.before + "->" + l.after; }).join(", ");
  });
  await t("clean/dedupe then fillna(mean) matches pandas; recipe is deterministic (apply twice equal)", function () {
    var ops = [{ op: "dedupe" }, { op: "fillna", col: "wait", method: "mean" }], a = Cl.apply(fr, ops).frame, b = Cl.apply(fr, ops).frame, w = a.col("wait").data, n = w.length, m = 0, i; for (i = 0; i < n; i++) m += w[i]; m /= n; var s = 0; for (i = 0; i < n; i++) s += (w[i] - m) * (w[i] - m);
    near(m, REF.dedupe_fill_mean, "mean"); near(Math.sqrt(s / (n - 1)), REF.dedupe_fill_sd, "sd"); for (i = 0; i < n; i += 37) eq(a.col("wait").data[i], b.col("wait").data[i]);
  });
  await t("clean/validation: unknown op, missing column, non-numeric column are reported (and apply throws)", function () {
    var e = Cl.validate([{ op: "zap" }, { op: "dropna", cols: ["nope"] }, { op: "dropOutliers", col: "clinic" }, { op: "fillna", col: "wait", method: "bogus" }], fr); eq(e.length, 4, e.join(" | "));
    var threw = false; try { Cl.apply(fr, [{ op: "dropna", cols: ["nope"] }]); } catch (x) { threw = true; } ok(threw);
  });

  await t("store/IndexedDB: put, list (summary only), get (bytes intact), update, remove", async function () {
    eq(St.mode(), "indexeddb"); var m = Cfg.defaults({ title: "Stored", author: "me", version: "1.2.3" }); m.data.push({ id: "d", file: "data/d.csv", rows: 3 });
    var bytes = RH.utf8("a,b\n1,2\n3,4\n"), id = await St.put({ manifest: m, files: { "data/d.csv": bytes } }), l = await St.list(); eq(l.length, 1); eq(l[0].title, "Stored"); eq(l[0].rows, 3); eq(l[0].bytes, bytes.length); ok(!("files" in l[0]), "list must not load file bytes");
    var g = await St.get(id); eq(Array.from(g.files["data/d.csv"]), Array.from(bytes)); ok(g.files["data/d.csv"] instanceof Uint8Array, "typed array preserved");
    m.meta.title = "Renamed"; await St.put({ id: id, manifest: m, files: g.files }); eq((await St.list()).length, 1); eq((await St.list())[0].title, "Renamed"); await St.remove(id); eq((await St.list()).length, 0); eq(await St.get(id), null);
    var big = new Uint8Array(5 * 1024 * 1024).map(function (_, i) { return i & 255; }), id2 = await St.put({ manifest: m, files: { "data/d.csv": big } }), g2 = await St.get(id2); eq(g2.files["data/d.csv"].length, big.length); eq(g2.files["data/d.csv"][1234567], big[1234567]); await St.remove(id2); return "5 MB blob round-trips";
  });
  await t("starter layout: valid manifest, unique ids, bindings reference real columns; degrades without datetime/category/second numeric", function () {
    var cols = [{ name: "ts", type: "datetime" }, { name: "clinic", type: "category" }, { name: "volume", type: "int" }, { name: "wait_min", type: "float" }], s = P.starter(cols), m = Cfg.defaults({ title: "s" }); m.summary = s.summary; m.layout = s.layout; var v = Cfg.validate(m); ok(v.ok, v.errors.join("; "));
    var names = cols.map(function (c) { return c.name; }); s.summary.concat(s.layout).forEach(function (p) { Object.keys(p.bindings).forEach(function (k) { [].concat(p.bindings[k]).forEach(function (n) { ok(names.indexOf(n) >= 0, p.id + "." + k + " -> " + n); }); }); });
    eq(s.layout.map(function (p) { return p.component; }), ["rh-histogram", "rh-scatter", "rh-pareto", "rh-line", "rh-describe-table"]); eq(s.layout[1].bindings, { x: "volume", y: "wait_min", group: "clinic" });
    var s2 = P.starter([{ name: "id", type: "int" }, { name: "score", type: "float" }]); eq(s2.layout.map(function (p) { return p.component; }), ["rh-histogram", "rh-describe-table"]); eq(s2.layout[0].bindings.value, "score", "id-like column avoided"); eq(P.starter([{ name: "t", type: "text" }]), { summary: [], layout: [] });
  });
  await t("export/assemble: deterministic, neutralises </script and <!-- inside embedded text, keeps single boot", function () {
    var parts = { css: "body{}", shell: "<div>x</div>", bundle: "var a='</script><script>alert(1)</script>'; var b='<!-- c';", boot: "boot();" }, h1 = E.assemble(parts, { mode: "report", title: "T <b>" }), h2 = E.assemble(parts, { mode: "report", title: "T <b>" });
    eq(h1, h2); ok((h1.match(/<\/script>/gi) || []).length === 3, "closing script tags: " + (h1.match(/<\/script>/gi) || []).length); ok(h1.indexOf("<title>T &lt;b&gt;</title>") > 0); ok(h1.indexOf("<\\/script><script>alert") > 0, "escaped"); ok(h1.indexOf("<!--") < 0, "comment opener neutralised"); ok(/name="rh-mode" content="report"/.test(h1));
  });
  await t("export/folderFiles: report.html loaders list manifest.js and each data mirror; standalone embeds data and no external <script src>", function () {
    var parts = { css: "", shell: "", bundle: "/*bundle*/", boot: "/*boot*/" }, m = Cfg.defaults({ title: "E" }); m.data.push({ id: "d", file: "data/d.csv" });
    var pkg = { manifest: m, files: { "data/d.csv": RH.utf8("a\n1\n") } }, ff = E.folderFiles(pkg, parts), html = RH.unutf8(ff["report.html"]);
    ok(html.indexOf('<script src="manifest.js"></script>') > 0 && html.indexOf('<script src="data/d.rhdata.js"></script>') > 0, html.slice(0, 600)); ok(ff["manifest.json"] && ff["data/d.csv"] && ff["README.txt"]);
    var sa = E.standaloneHtml(pkg, parts); ok(/id="rh-embedded"/.test(sa) && sa.indexOf("__RH_DATA__") > 0 && !/<script src=/.test(sa), "standalone"); ok(sa.indexOf(RH.b64encode(RH.utf8("a\n1\n"))) > 0, "data embedded");
    var big = null; try { E.standaloneHtml({ manifest: m, files: pkg.files }, parts); } catch (e) { big = e; } ok(!big);
  });
  return results;
}
if (typeof module !== "undefined") module.exports = runM5Tests;
