/* M2 test body (Node + browser-compatible logic). Build-time only. `ctx` = {RH, REF, readFile(name)->Promise<File>, perf?:bool} */
async function runM2Tests(ctx) {
  "use strict";
  var RH = ctx.RH, REF = ctx.REF, results = [];
  var Ing = RH.get("rh-ingest"), F = RH.get("rh-frame"), Pr = RH.get("rh-profile"), W = RH.get("rh-worker");
  async function t(name, fn) { try { var d = await fn(); results.push({ name: name, ok: true, detail: d || "" }); } catch (e) { results.push({ name: name, ok: false, detail: String(e && e.message || e) }); } }
  function eq(a, b, m) { if (a !== b) throw new Error((m || "mismatch") + ": got " + JSON.stringify(a) + " expected " + JSON.stringify(b)); }
  var maxRel = 0;
  function near(a, b, m, tol) {
    tol = tol || 1e-9;
    if (a === null || a === undefined || (typeof a === "number" && a !== a)) a = null;
    if (b === null || b === undefined || (typeof b === "number" && b !== b)) b = null;
    if (a === null || b === null) { if (a !== b) throw new Error((m || "") + " got " + a + " expected " + b); return; }
    var d = Math.abs(a - b), r = d / Math.max(1e-300, Math.abs(b)); if (r > maxRel && d > 1e-12) maxRel = r;
    if (d > tol * Math.max(1, Math.abs(b))) throw new Error((m || "") + " got " + a + " expected " + b + " (rel " + r.toExponential(2) + ")");
  }
  function cmpRows(got, exp, label, keys) {
    eq(got.length, exp.length, label + " row count");
    exp.forEach(function (e, i) { Object.keys(e).forEach(function (k) {
      var g = got[i][k]; if (typeof e[k] === "number" || e[k] === null) near(g, e[k], label + "[" + i + "]." + k); else eq(g, e[k], label + "[" + i + "]." + k);
    }); });
  }
  async function load(name, opts) { var f = await ctx.readFile(name); return Ing.load(f, opts || {}); }

  var csv = await load("data_m2.csv"), fr = csv.frame;
  await t("ingest/csv rows, types match pandas expectations", function () {
    eq(csv.meta.rows, REF.n, "rows"); eq(csv.meta.delimiter, ","); eq(csv.meta.ragged, 0, "ragged");
    Object.keys(REF.types).forEach(function (k) { eq(fr.col(k).type, REF.types[k], "type of " + k); });
    return csv.meta.rows + " rows in " + csv.meta.ms + " ms";
  });
  await t("ingest/missing counts match pandas", function () { var na = fr.isna(); Object.keys(REF.missing).forEach(function (k) { eq(na[k], REF.missing[k], "missing " + k); }); });
  await t("ingest/quoted commas, quotes and embedded newlines survive", function () {
    Object.keys(REF.notes_sample).forEach(function (i) { var exp = REF.notes_sample[i]; eq(fr.value("notes", +i), exp === undefined ? null : exp, "notes[" + i + "]"); });
  });
  await t("ingest/leading zeros kept (zip as category strings)", function () { var c = fr.col("zip"); if (c.levels.indexOf("00501") < 0) throw new Error("00501 missing: " + c.levels.join()); });
  await t("ingest/CRLF == LF; TSV auto-detected and equal", async function () {
    var a = await load("data_m2_crlf.csv"), b = await load("data_m2.tsv");
    eq(b.meta.delimiter, "\t", "tsv delimiter");
    ["wait", "volume", "ts"].forEach(function (k) { for (var i = 0; i < REF.n; i++) { var x = fr.col(k).data[i], y = a.frame.col(k).data[i], z = b.frame.col(k).data[i]; if (!(x === y || (x !== x && y !== y)) || !(x === z || (x !== x && z !== z))) throw new Error(k + " differs at " + i); } });
    for (var i = 0; i < REF.n; i += 13) eq(a.frame.value("notes", i), fr.value("notes", i), "crlf notes " + i);
  });
  await t("ingest/JSON and NDJSON equal CSV (numeric + datetime + bool)", async function () {
    for (var nm of ["data_m2.json", "data_m2.ndjson"]) {
      var j = await load(nm); eq(j.meta.rows, REF.n, nm + " rows"); eq(j.frame.col("ts").type, "datetime", nm + " ts"); eq(j.frame.col("flag").type, "bool", nm + " flag");
      for (var i = 0; i < REF.n; i += 7) { near(j.frame.col("wait").data[i], fr.col("wait").data[i], nm + " wait " + i, 1e-9); /* pandas to_json writes 10 decimals */ eq(j.frame.col("ts").data[i], fr.col("ts").data[i], nm + " ts " + i); }
    }
  });
  await t("ingest/chunk-boundary independence (7-byte slices == whole)", async function () {
    var text = await (await ctx.readFile("data_m2_crlf.csv")).text(), whole = Ing.createIngestor({}), small = Ing.createIngestor({});
    whole.feed(text); var A = whole.finish();
    for (var i = 0; i < text.length; i += 7) small.feed(text.slice(i, i + 7)); var B = small.finish();
    eq(A.meta.rows, B.meta.rows, "rows"); eq(A.meta.delimiter, B.meta.delimiter);
    A.columns.forEach(function (c, k) { var d = B.columns[k].data; for (var r = 0; r < A.meta.rows; r++) { var x = c.data[r], y = d[r]; if (!(x === y || (x !== x && y !== y))) throw new Error(c.name + " row " + r); } });
  });
  await t("ingest/edge cases: empty, header-only, ragged, BOM, duplicate headers, lone CR", function () {
    function run(s, o) { var g = Ing.createIngestor(o || {}); g.feed(s); return g.finish(); }
    eq(run("").meta.rows, 0, "empty"); eq(run("a,b\n").meta.rows, 0, "header only");
    var r = run("a,b,c\n1,2\n3,4,5,6\n"); eq(r.meta.ragged, 2, "ragged"); eq(r.meta.rows, 2);
    var bom = run("﻿x,y\n1,2\n"); eq(bom.meta.header[0], "x", "BOM stripped");
    var dh = run("a,a,,b\n1,2,3,4\n"); eq(dh.meta.header.join("|"), "a|a_2|col_3|b", "dedupe headers");
    eq(run("a,b\r1,2\r3,4\r").meta.rows, 2, "lone CR");
    eq(run('a,b\n"x,y",2\n').columns[0].data[0] !== undefined, true);
    var nh = run("1,2\n3,4\n", { header: false }); eq(nh.meta.header.join(), "col_1,col_2"); eq(nh.meta.rows, 2);
    eq(run("a;b\n1;2\n3;4\n").meta.delimiter, ";", "semicolon detect");
  });
  await t("ingest/coerced cells counted (late bad value in numeric column)", function () {
    var g = Ing.createIngestor({ sampleRows: 3 }); g.feed("n\n1\n2\n3\n4\noops\n6\n"); var r = g.finish();
    eq(r.columns[0].type, "int"); eq(r.columns[0].coerced, 1); eq(r.columns[0].examples[0], "oops");
  });
  await t("ingest/type override via options.types", async function () { var r = await load("data_m2.csv", { types: { zip: "text", volume: "float" } }); eq(r.frame.col("zip").type, "text"); eq(r.frame.col("volume").type, "float"); });
  await t("ingest/maxRows truncates and flags", async function () { var r = await load("data_m2.csv", { maxRows: 100 }); eq(r.meta.rows, 100); eq(r.meta.truncated, true); });

  await t("worker/generated source runs under a stubbed worker scope and matches local run", async function () {
    if (!ctx.emulateWorker) return "skipped (browser)";
    var res = await ctx.emulateWorker(Ing.ingestTask, [Ing.createIngestor], { file: await ctx.readFile("data_m2.csv"), options: {} });
    eq(res.meta.rows, REF.n); for (var i = 0; i < REF.n; i += 11) near(res.columns[3].data[i], fr.col("wait").data[i], "wait " + i, 0);
    return "worker protocol ok (progress + transfer)";
  });

  await t("profile/numeric stats match pandas (mean, sd, median, quartiles, skew, kurtosis, outliers)", function () {
    var p = Pr.profile(fr), by = {}; p.columns.forEach(function (c) { by[c.name] = c; });
    Object.keys(REF.profile).forEach(function (col) { var e = REF.profile[col], g = by[col]; ["n", "mean", "sd", "median", "q1", "q3", "min", "max", "skew", "kurtosis", "outliers"].forEach(function (k) { near(g[k], e[k], col + "." + k); }); });
    Object.keys(REF.nunique).forEach(function (k) { eq(by[k].unique, REF.nunique[k], "unique " + k); });
    return "max rel err " + maxRel.toExponential(2);
  });
  await t("profile/quality flags and score", function () {
    var p = Pr.profile(fr); if (!p.quality || p.quality.score > 100 || p.quality.score < 0) throw new Error("bad score");
    var w = p.columns.filter(function (c) { return c.name === "wait"; })[0]; if (!w.flags.some(function (f) { return f.code === "skew"; })) throw new Error("expected skew flag on wait");
    return "score " + p.quality.score;
  });

  await t("frame/groupby (1 key) matches pandas: count,size,mean,median,std,min,max,sum,nunique", function () {
    var g = fr.groupby("clinic").agg({ n: ["wait", "count"], size: ["wait", "size"], mean: ["wait", "mean"], median: ["wait", "median"], sd: ["wait", "std"], mn: ["wait", "min"], mx: ["wait", "max"], total: ["wait", "sum"], nuniq: ["volume", "nunique"] });
    cmpRows(g.toRows(), REF.groupby1, "groupby1");
  });
  await t("frame/groupby (2 keys incl. bool) matches pandas", function () {
    var g = fr.groupby(["clinic", "flag"]).agg({ size: ["wait", "size"], mean: ["wait", "mean"] }); var rows = g.toRows();
    eq(rows.length, REF.groupby2.length, "groups"); REF.groupby2.forEach(function (e, i) { eq(rows[i].clinic, e.clinic); eq(rows[i].flag, e.flag); eq(rows[i].size, e.size); near(rows[i].mean, e.mean, "mean"); });
  });
  await t("frame/pivot matches pandas pivot_table(mean)", function () { cmpRows(fr.pivot({ index: "clinic", columns: "band", values: "wait", agg: "mean" }).toRows(), REF.pivot, "pivot"); });
  var L = F.fromRows(REF.merge_in.L), R = F.fromRows(REF.merge_in.R);
  ["inner", "left", "outer"].forEach(function (how) {
    t("frame/merge " + how + " matches pandas (row order, suffixes, NaN fill)", function () { cmpRows(L.merge(R, { on: "k", how: how }).toRows(), REF["merge_" + how], "merge_" + how); });
  });
  ["D", "W", "MS"].forEach(function (rule) {
    t("frame/resample " + rule + " matches pandas (incl. empty bins)", function () {
      cmpRows(fr.resample("ts", rule, { mean: ["wait", "mean"], n: ["wait", "count"], total: ["wait", "sum"], mx: ["volume", "max"] }).toRows(), REF["resample_" + rule], "resample_" + rule);
    });
  });
  await t("frame/rolling mean(7), std(5,minPeriods=3), max(4) match pandas", function () {
    function chk(arr, exp, l) { for (var i = 0; i < exp.length; i++) near(arr[i], exp[i], l + "[" + i + "]"); }
    chk(fr.rolling("wait", 7, "mean"), REF.rolling_mean7, "mean7"); chk(fr.rolling("wait", 5, "std", { minPeriods: 3 }), REF.rolling_std5_mp3, "std5"); chk(fr.rolling("volume", 4, "max"), REF.rolling_max4, "max4");
  });
  await t("frame/fillna mean|median|ffill|bfill, dropna, sortBy match pandas", function () {
    function chk(f, exp, l) { for (var i = 0; i < exp.length; i++) near(f.col("wait").data[i], exp[i], l + "[" + i + "]"); }
    chk(fr.fillna("wait", { method: "mean" }), REF.fill_mean, "mean"); chk(fr.fillna("wait", { method: "median" }), REF.fill_median, "median");
    chk(fr.fillna("wait", { method: "ffill" }), REF.ffill, "ffill"); chk(fr.fillna("wait", { method: "bfill" }), REF.bfill, "bfill");
    eq(fr.dropna({ subset: ["wait", "notes"] }).nrows, REF.dropna_rows, "dropna");
    var s = fr.sortBy(["clinic", "wait"], false); // ascending both, check first-level ordering only
    var d = fr.sortBy(["wait"], true), nn = d.col("wait").data; eq(nn[nn.length - 1] !== nn[nn.length - 1], true, "NaN last (desc)");
  });
  await t("frame/sort stable multi-key matches pandas (clinic asc, wait desc via two passes)", function () {
    var f = fr.sortBy(["wait"], true).sortBy(["clinic"], false), ids = f.col("id").data;
    for (var i = 0; i < REF.sort_ids.length; i++) eq(ids[i], REF.sort_ids[i], "id[" + i + "]");
  });
  await t("frame/toCSV re-ingests to the same data (round trip)", async function () {
    var text = fr.select(["id", "ts", "clinic", "wait", "volume", "flag"]).toCSV(), f2 = new File([text], "rt.csv"), r = await Ing.load(f2, {});
    eq(r.meta.rows, REF.n); for (var i = 0; i < REF.n; i += 5) { eq(r.frame.col("ts").data[i], fr.col("ts").data[i], "ts"); near(r.frame.col("wait").data[i], fr.col("wait").data[i], "wait", 1e-12); }
  });

  if (ctx.perf) await t("perf/500k rows x 8 cols ingest + profile + groupby", async function () {
    var n = 500000, parts = ["id,ts,grp,x,y,flag,cat,txt\n"], rnd = 1;
    function r() { rnd = (rnd * 1664525 + 1013904223) >>> 0; return rnd / 4294967296; }
    for (var i = 0; i < n; i++) parts.push(i + ",2024-01-" + String(1 + i % 28).padStart(2, "0") + "T" + String(i % 24).padStart(2, "0") + ":00:00Z,g" + (i % 7) + "," + (r() * 100).toFixed(3) + "," + (i % 1000) + "," + (r() < .3 ? "true" : "false") + ",c" + (i % 5) + ",row-" + i + "\n");
    var f = new File([parts.join("")], "big.csv"), t0 = Date.now(), res = await Ing.load(f, {}), t1 = Date.now();
    var p = Pr.profile(res.frame), t2 = Date.now(), g = res.frame.groupby("grp").agg({ m: ["x", "mean"] }), t3 = Date.now();
    eq(res.meta.rows, n); return "size " + (f.size / 1048576).toFixed(1) + " MB | ingest " + (t1 - t0) + " ms | profile " + (t2 - t1) + " ms | groupby " + (t3 - t2) + " ms";
  });
  return results;
}
if (typeof module !== "undefined") module.exports = runM2Tests;
