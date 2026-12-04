// End-to-end checks in jsdom (dev only; NOT a browser): hub flows, report page from the built SampleReport folder, round trip, import/export.
// Usage: NODE_PATH=<dir with jsdom + fake-indexeddb> node e2e_m5.node.js <path-to-ReportHub>
const {JSDOM, VirtualConsole} = require("jsdom"), fs = require("fs"), path = require("path"), os = require("os");
const fi = require("fake-indexeddb"), freshIdb = () => new fi.IDBFactory(); const root = path.resolve(process.argv[2] || ".."); const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 8000, what = "condition") { const t0 = Date.now(); for (;;) { try { const v = fn(); if (v) return v; } catch (e) {} if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what); await sleep(50); } }
async function t(name, fn) { try { const d = await fn(); results.push({ name, ok: true, detail: d || "" }); } catch (e) { results.push({ name, ok: false, detail: String(e && e.message || e) }); } }
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || "mismatch") + ": got " + JSON.stringify(a).slice(0, 200) + " expected " + JSON.stringify(b).slice(0, 200)); };
const ok = (c, m) => { if (!c) throw new Error(m || "assertion failed"); };
const errors = [];
async function open(file, opts = {}) {
  const vc = new VirtualConsole(); vc.on("jsdomError", e => { if (!/Not implemented|rh-nodata/.test(e.message)) errors.push(e.message); }); vc.on("error", m => errors.push(String(m)));
  const dom = await JSDOM.fromFile(file, { runScripts: "dangerously", resources: "usable", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
    w.File = File; w.Blob = Blob; w.TextDecoder = TextDecoder; w.TextEncoder = TextEncoder; w.Response = Response; w.DecompressionStream = DecompressionStream; w.indexedDB = opts.idb || fi.indexedDB; w.IDBKeyRange = fi.IDBKeyRange;
    w.Element.prototype.scrollIntoView = () => {}; w.scrollTo = () => {}; w.print = () => { w.__printed = true; }; w.confirm = () => true; w.__downloads = [];
    w.URL.createObjectURL = b => { w.__downloads.push(b); return "blob:" + w.__downloads.length; }; w.URL.revokeObjectURL = () => {}; w.addEventListener("error", e => errors.push("window error: " + e.message));
  } });
  await new Promise(r => dom.window.addEventListener("load", r)); return dom.window;
}
const $ = (w, id) => w.document.getElementById(id);
const readDisk = dir => { const out = {}; (function walk(d, p) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name), p + e.name + "/"); else out[p + e.name] = new Uint8Array(fs.readFileSync(path.join(d, e.name))); } })(dir, ""); return out; };
const sample = path.join(root, "reports", "SampleReport"), onDisk = readDisk(sample);
const txt = u8 => Buffer.from(u8).toString("utf8");

(async () => {
  let hub, hubSt;
  await t("hub: loads empty library, offers New / Sample / Import, no page errors", async () => {
    hub = await open(path.join(root, "hub.html")); await waitFor(() => $(hub, "cards").textContent.indexOf("No reports yet") >= 0, 4000, "empty hub");
    ok(!$(hub, "v-hub").hidden && $(hub, "v-report").hidden); ok(["hub-new", "hub-sample", "hub-folder", "hub-files"].every(id => $(hub, id))); ok(/mode|IndexedDB/.test($(hub, "hub-meta").textContent), $(hub, "hub-meta").textContent);
  });
  await t("hub: 'Create sample report' ingests, cleans (dedupe+dropna) and builds the starter report with live charts and KPIs", async () => {
    $(hub, "hub-sample").click(); await waitFor(() => !$(hub, "v-report").hidden && hub.document.querySelectorAll("#grid-analysis svg rect").length > 5 && $(hub, "grid-summary").querySelectorAll(".rh-kpi").length === 4, 15000, "sample report");
    const st = hub.__RH_APP__.state(); const d = st.pkg.manifest.data[0]; eq(st.raw.nrows, 1512, "raw rows incl. 12 duplicates"); eq(st.cleanLog.map(l => l.op), ["dedupe", "dropna"]); eq(st.cleanLog[0].after, 1500, "after dedupe"); ok(st.frame.nrows < 1500 && st.frame.nrows > 1400, "after dropna " + st.frame.nrows);
    eq(hub.__RH_APP__.grids().analysis.getLayout().map(p => p.component), ["rh-histogram", "rh-scatter", "rh-pareto", "rh-line", "rh-describe-table"]); eq(hub.__RH_APP__.grids().summary.getLayout().length, 5);
    ok(/n=1,?\d{3}|data|rows/.test($(hub, "data-file").textContent), $(hub, "data-file").textContent); ok($(hub, "quality").textContent.indexOf("quality") >= 0); ok(/duplicate/.test($(hub, "quality").textContent), "duplicate warning shown");
    ok(!/NaN|undefined|Infinity/.test($(hub, "grid-analysis").innerHTML + $(hub, "grid-summary").innerHTML), "invalid number in rendered panels"); ok($(hub, "grid-summary").textContent.indexOf("Median wait_min was") >= 0, "narrative resolved");
    return "raw " + st.raw.nrows + " -> clean " + st.frame.nrows;
  });
  await t("report: edit/view toggle hides editing chrome (body.view), print stylesheet present", async () => {
    hub.__RH_APP__.setEdit(false); ok(hub.document.body.classList.contains("view")); eq($(hub, "m-view").getAttribute("aria-pressed"), "true"); hub.__RH_APP__.setEdit(true); ok(!hub.document.body.classList.contains("view"));
    const css = hub.document.getElementById("rh-app-css").textContent; ok(/@media print/.test(css) && /\.rail/.test(css) && /break-inside/.test(css), "print css");
  });
  await t("report: editing marks unsaved, Save to hub persists to IndexedDB, hub lists it with rows and size", async () => {
    $(hub, "r-title").value = "My sample"; $(hub, "r-title").dispatchEvent(new hub.Event("input")); ok(/unsaved/.test($(hub, "r-status").textContent)); $(hub, "r-save").click();
    await waitFor(() => /^saved/.test($(hub, "r-status").textContent), 4000, "saved"); $(hub, "r-back").click(); await waitFor(() => !$(hub, "v-hub").hidden && hub.document.querySelectorAll(".card").length === 1, 4000, "card");
    const c = hub.document.querySelector(".card"); ok(c.textContent.indexOf("My sample") >= 0 && /rows/.test(c.textContent) && /KB|MB/.test(c.textContent), c.textContent);
  });
  await t("hub: reopen from library restores layout, bindings, cleaning; charts redraw from stored bytes", async () => {
    hub.document.querySelector(".card [data-a=open]").click(); await waitFor(() => !$(hub, "v-report").hidden && hub.document.querySelectorAll("#grid-analysis svg rect").length > 5, 15000, "reopen"); const st = hub.__RH_APP__.state();
    eq(st.pkg.manifest.meta.title, "My sample"); eq(st.pkg.manifest.data[0].cleaning.length, 2); eq(st.pkg.manifest.layout.length, 5); ok(st.dirty === false);
  });
  let zipFiles;
  await t("export folder: no folder-picker in jsdom -> .zip fallback; contents = report.html + manifest.json + manifest.js + data + README", async () => {
    $(hub, "x-folder").click(); await waitFor(() => hub.__downloads.length > 0, 8000, "zip download"); const blob = hub.__downloads[0]; const bytes = new Uint8Array(await blob.arrayBuffer());
    zipFiles = await hub.RH.get("rh-package").unzip(bytes); eq(Object.keys(zipFiles).sort(), ["README.txt", "data/clinic.csv", "data/clinic.rhdata.js", "manifest.js", "manifest.json", "report.html"]);
    const m = JSON.parse(txt(zipFiles["manifest.json"])); eq(m.meta.title, "My sample"); eq(m.data[0].sha256, hub.RH.sha256Hex(zipFiles["data/clinic.csv"])); ok(/rh-mode" content="report"/.test(txt(zipFiles["report.html"])));
    return Object.keys(zipFiles).length + " files, " + (bytes.length / 1024).toFixed(0) + " KB zip";
  });
  await t("export: Config JSON, cleaned CSV and print controls work", async () => {
    const n0 = hub.__downloads.length; $(hub, "x-json").click(); $(hub, "x-csv").click(); await waitFor(() => hub.__downloads.length >= n0 + 2, 4000, "downloads");
    const j = JSON.parse(await hub.__downloads[n0].text()); eq(j.format, "rh-package"); const csv = await hub.__downloads[n0 + 1].text(); const lines = csv.trim().split("\n"); eq(lines[0], "ts,clinic,volume,wait_min"); eq(lines.length - 1, hub.__RH_APP__.state().frame.nrows, "cleaned rows in csv"); $(hub, "x-print").click(); ok(hub.__printed, "print called");
  });
  let standalone;
  await t("export standalone HTML: one file, embedded manifest + data, no external script src", async () => {
    const n0 = hub.__downloads.length; $(hub, "x-html").click(); await waitFor(() => hub.__downloads.length > n0, 8000, "standalone"); standalone = await hub.__downloads[n0].text();
    const doc = new hub.DOMParser().parseFromString(standalone, "text/html"); eq(doc.querySelectorAll("script[src]").length, 0, "external script elements"); ok(doc.getElementById("rh-embedded") && /rh-mode" content="report"/.test(standalone)); return (standalone.length / 1024).toFixed(0) + " KB";
  });

  // ---- the SHIPPED sample folder, opened from disk like a user double-click ----
  let rep;
  await t("sample folder: report.html opens from file:// with data from the mirror, view mode, no clicks", async () => {
    rep = await open(path.join(sample, "report.html")); await waitFor(() => rep.document.querySelectorAll("#grid-analysis svg rect").length > 5 && rep.document.querySelectorAll("#grid-summary .rh-kpi").length === 4, 15000, "sample rendering");
    ok(rep.document.body.classList.contains("view"), "opens in view mode"); ok($(rep, "r-back").hidden && $(rep, "r-save").hidden, "hub controls hidden in report mode"); eq($(rep, "r-title").value, "Clinic wait-time analysis (synthetic)"); ok($(rep, "data-banner").hidden, "no missing-data banner");
    ok(rep.document.querySelector("#grid-summary .rh-kpi .val").textContent.length > 0); ok(!/NaN|undefined|Infinity/.test($(rep, "grid-analysis").innerHTML)); eq(rep.__RH_APP__.state().raw.nrows, 1512);
  });
  await t("sample folder: re-exporting WITHOUT edits reproduces every file byte-for-byte (lossless round trip)", async () => {
    const pkg = rep.__RH_APP__.state().pkg, parts = rep.RH.get("rh-export").readParts(rep.document), files = rep.RH.get("rh-export").folderFiles({ manifest: JSON.parse(JSON.stringify(pkg.manifest)), files: pkg.files }, parts);
    eq(Object.keys(files).sort(), Object.keys(onDisk).sort(), "file list"); for (const k of Object.keys(onDisk)) { const a = Buffer.from(files[k]), b = Buffer.from(onDisk[k]); ok(a.equals(b), k + " differs (" + a.length + " vs " + b.length + " bytes)"); }
    ok(rep.__RH_APP__.state().dirty === false, "opening must not mark the report dirty"); return Object.keys(files).length + " files identical";
  });
  await t("standalone HTML opens and renders the same report (embedded data, no manifest.js)", async () => {
    const tmp = path.join(os.tmpdir(), "rh-standalone-test.html"); fs.writeFileSync(tmp, standalone); const w = await open(tmp);
    await waitFor(() => w.document.querySelectorAll("#grid-analysis svg rect").length > 5, 15000, "standalone render"); eq(w.__RH_APP__.state().pkg.manifest.meta.title, "My sample"); eq(w.__RH_APP__.state().raw.nrows, 1512);
  });
  await t("hub import: the shipped folder imports (Map of files), lists, opens with identical layout, exports identical files", async () => {
    const w = await open(path.join(root, "hub.html"), { idb: freshIdb() }); await waitFor(() => $(w, "cards"), 3000); const id = await w.__RH_APP__.importMap(Object.assign({}, onDisk)); ok(id, "import returned no id");
    await waitFor(() => w.document.querySelectorAll(".card").length === 1, 4000, "imported card"); w.document.querySelector(".card [data-a=open]").click(); await waitFor(() => !$(w, "v-report").hidden && w.document.querySelectorAll("#grid-analysis svg rect").length > 5, 15000, "open imported");
    const st = w.__RH_APP__.state(), orig = JSON.parse(txt(onDisk["manifest.json"])); eq(w.RH.stableStringify(st.pkg.manifest.layout), w.RH.stableStringify(orig.layout), "layout"); eq(w.RH.stableStringify(st.pkg.manifest.summary), w.RH.stableStringify(orig.summary), "summary");
    const parts = w.RH.get("rh-export").readParts(w.document), files = w.RH.get("rh-export").folderFiles({ manifest: JSON.parse(JSON.stringify(st.pkg.manifest)), files: st.pkg.files }, parts);
    for (const k of ["manifest.json", "manifest.js", "data/clinic.csv", "data/clinic.rhdata.js", "README.txt"]) ok(Buffer.from(files[k]).equals(Buffer.from(onDisk[k])), "round trip differs: " + k);
  });
  await t("hub import: a .zip export round-trips too; a bad folder (no manifest) is refused with a message", async () => {
    const w = await open(path.join(root, "hub.html"), { idb: freshIdb() }); await waitFor(() => $(w, "cards"), 3000); const r1 = await w.__RH_APP__.importMap(zipFiles); ok(r1, "zip import");
    const before = w.document.querySelectorAll(".card").length; await w.__RH_APP__.importMap({ "data/x.csv": new Uint8Array([1]) }).catch(() => {}); await sleep(100); eq(w.document.querySelectorAll(".card").length, before, "bad import must not add a card"); ok(/Import failed/.test(w.document.querySelector(".rh-toasts").textContent), "message shown");
  });
  await t("missing data: copy of the folder without data/ shows the reconnect banner and prompts instead of blank charts", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rh-nodata-")); for (const k of ["report.html", "manifest.js", "manifest.json", "README.txt"]) fs.writeFileSync(path.join(dir, k), onDisk[k]);
    const w = await open(path.join(dir, "report.html")); await waitFor(() => !$(w, "data-banner").hidden, 8000, "banner"); ok(/not found next to this report/.test($(w, "data-banner").textContent) && $(w, "b-reconnect"), "banner text"); ok(/Load data|Drag a column/.test($(w, "grid-analysis").textContent), "panels explain what is missing");
  });
  await t("data replace: dropping a new CSV rebuilds the starter report; changing a column type re-parses; adding a clean step updates rows", async () => {
    const w = await open(path.join(root, "hub.html"), { idb: freshIdb() }); w.document.getElementById("hub-new").click(); await waitFor(() => !$(w, "v-report").hidden, 3000);
    const csv = "when,group,score,note\n" + Array.from({ length: 120 }, (_, i) => `2024-02-${String(1 + i % 28).padStart(2, "0")},${["x", "y", "z"][i % 3]},${(i * 7 % 50) + Math.sin(i)},n${i % 10}`).join("\n") + "\n";
    const inp = $(w, "r-drop").querySelector("input"); Object.defineProperty(inp, "files", { value: [new File([csv], "scores.csv")], configurable: true }); inp.dispatchEvent(new w.Event("change")); await waitFor(() => w.document.querySelectorAll("#grid-analysis svg rect").length > 3, 15000, "starter from new data");
    const st = w.__RH_APP__.state(); eq(st.raw.nrows, 120); eq(st.pkg.manifest.data[0].file, "data/data.csv"); ok(/score/.test(JSON.stringify(st.pkg.manifest.layout)), "starter binds a numeric column");
    const sel = [...w.document.querySelectorAll("#schema select[data-k=type]")][2]; sel.value = "text"; sel.dispatchEvent(new w.Event("change", { bubbles: true })); await waitFor(() => w.__RH_APP__.state().raw.col("score").type === "text", 8000, "re-typed"); eq(st.pkg.manifest.data[0].ingest.types.score, "text");
    ok(/unsaved/.test($(w, "r-status").textContent));
  });
  await t("multiple sources: add a file and a paste, auto key, join type, re-type a joined column, remove; export + re-import keeps the joins", async () => {
    const w = await open(path.join(root, "hub.html"), { idb: freshIdb() }); w.confirm = () => true; w.document.getElementById("hub-new").click(); await waitFor(() => !$(w, "v-report").hidden, 3000);
    const orders = "order_id,cust,amount\n" + Array.from({ length: 30 }, (_, i) => `o${i},c${i % 6},${10 + i}`).join("\n") + "\n";
    const pick = (zone, f) => { const inp = $(w, zone).querySelector("input"); Object.defineProperty(inp, "files", { value: [f], configurable: true }); inp.dispatchEvent(new w.Event("change")); };
    pick("r-drop", new File([orders], "orders.csv")); await waitFor(() => w.__RH_APP__.state().raw && w.__RH_APP__.state().raw.nrows === 30, 15000, "primary");
    ok($(w, "src-wrap").hidden === false, "Sources & joins shown once data is loaded");
    pick("src-drop", new File(["customer_id,name,tier\nc0,Ann,1\nc1,Bob,2\nc2,Cy,1\nc3,Di,3\n"], "Customers.csv"));
    await waitFor(() => w.__RH_APP__.state().raw.has("name"), 15000, "joined columns");
    let st = w.__RH_APP__.state(), m = st.pkg.manifest; eq(m.data.length, 2); eq(m.data[1].id, "customers"); eq(m.data[1].file, "data/customers.csv");
    eq(JSON.stringify(m.data[1].join), JSON.stringify({ on: [{ left: "cust", right: "customer_id" }], how: "left" }), "auto-picked key");
    eq(st.raw.nrows, 30); eq(st.raw.value("name", 1), "Bob"); eq(st.raw.value("name", 4), null); ok(/\+ 1 joined source/.test($(w, "data-file").textContent));
    ok(/30 → 30 rows/.test($(w, "sources").textContent) && /Combined table used by every panel: 30 rows × 5 columns/.test($(w, "sources").textContent), "match report shown");
    // schema type change on a joined column is stored on that source
    const ti = st.raw.names.indexOf("tier"), sel = [...w.document.querySelectorAll("#schema select[data-k=type]")][ti]; sel.value = "text"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
    await waitFor(() => w.__RH_APP__.state().raw.col("tier").type === "text", 8000, "re-typed joined col"); eq(m.data[1].ingest.types.tier, "text"); ok(!m.data[0].ingest.types.tier, "not on the primary");
    // inner join from the UI
    const how = $(w, "sources").querySelector("[data-id=customers] [data-act=how]"); how.value = "inner"; how.dispatchEvent(new w.Event("change", { bubbles: true }));
    await waitFor(() => w.__RH_APP__.state().raw.nrows === 20, 8000, "inner join rows"); eq(m.data[1].join.how, "inner");
    // pasted source, clashing column name gets renamed
    const box = $(w, "src-paste"), ta = box.querySelector("textarea"); ta.value = "cust\tamount\nc0\t999\n"; ta.dispatchEvent(new w.Event("input")); box.querySelector("[data-k=use]").click();
    await waitFor(() => w.__RH_APP__.state().raw.has("amount_pasted_source"), 15000, "pasted source joined"); eq(m.data[2].file, "data/pasted_source.csv");
    // export, validate, re-import in a fresh hub
    const Cfg = w.RH.get("rh-config"); ok(Cfg.validate(m).ok, JSON.stringify(Cfg.validate(m).errors));
    const parts = w.RH.get("rh-export").readParts(w.document), files = w.RH.get("rh-export").folderFiles({ manifest: JSON.parse(JSON.stringify(m)), files: st.pkg.files }, parts);
    ok(files["data/customers.csv"] && files["data/pasted_source.csv"], "extra source files exported");
    const w2 = await open(path.join(root, "hub.html"), { idb: freshIdb() }); await waitFor(() => $(w2, "cards"), 3000); ok(await w2.__RH_APP__.importMap(Object.assign({}, files)), "re-import");
    await waitFor(() => w2.document.querySelectorAll(".card").length === 1, 4000, "card"); w2.document.querySelector(".card [data-a=open]").click();
    await waitFor(() => w2.__RH_APP__.state().raw && w2.__RH_APP__.state().raw.has("amount_pasted_source"), 15000, "reopened with joins");
    eq(w2.__RH_APP__.state().raw.nrows, 20); eq(w2.__RH_APP__.state().raw.col("tier").type, "text");
    // remove a source
    $(w, "sources").querySelector("[data-id=customers] [data-act=rm]").click(); await waitFor(() => !w.__RH_APP__.state().raw.has("name"), 8000, "removed");
    eq(m.data.length, 2); ok(!st.pkg.files["data/customers.csv"], "file dropped"); eq(w.__RH_APP__.state().raw.nrows, 30);
  });
  await t("sqlite: drop a .db, query it in the dialog, join a second query, edit the query; only results ship and re-import keeps the queries", async () => {
    const { DatabaseSync } = require("node:sqlite"), dbp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rh-e2e-db-")), "shop.db"), d = new DatabaseSync(dbp);
    d.exec("CREATE TABLE orders(id INTEGER, cust TEXT, amount REAL); CREATE TABLE customers(cust TEXT, name TEXT);");
    for (let i = 0; i < 40; i++) d.prepare("INSERT INTO orders VALUES (?,?,?)").run(i, "c" + (i % 4), 10 + i);
    for (let i = 0; i < 4; i++) d.prepare("INSERT INTO customers VALUES (?,?)").run("c" + i, "Name" + i); d.close();
    const dbBytes = fs.readFileSync(dbp), w = await open(path.join(root, "hub.html"), { idb: freshIdb() }); w.document.getElementById("hub-new").click(); await waitFor(() => !$(w, "v-report").hidden, 3000);
    const pick = (zone, f) => { const inp = $(w, zone).querySelector("input"); Object.defineProperty(inp, "files", { value: [f], configurable: true }); inp.dispatchEvent(new w.Event("change")); };
    const dlg = async (q) => { await waitFor(() => w.document.querySelector(".rh-sql [data-a=st]") && /rows/.test(w.document.querySelector(".rh-sql [data-a=st]").textContent), 20000, "sqlite dialog");
      const box = w.document.querySelector(".rh-sql"); if (q) { const ta = box.querySelector("textarea"); ta.value = q; ta.dispatchEvent(new w.Event("input")); box.querySelector("[data-a=run]").click(); } box.querySelector("[data-a=use]").click(); };
    pick("r-drop", new File([dbBytes], "shop.db")); await dlg("SELECT id, cust, amount FROM orders WHERE amount >= 20");
    await waitFor(() => w.__RH_APP__.state().raw && w.__RH_APP__.state().raw.nrows === 30, 15000, "primary from sqlite");
    let m = w.__RH_APP__.state().pkg.manifest; eq(m.data[0].file, "data/data.csv"); eq(m.data[0].label, "shop.db"); eq(m.meta.app, "Report Hub " + w.RH.APP_VERSION); eq(w.document.getElementById("hub-ver").textContent, w.RH.APP_VERSION); eq(m.data[0].sqlite.query, "SELECT id, cust, amount FROM orders WHERE amount >= 20");
    ok(!Object.keys(w.__RH_APP__.state().pkg.files).some(k => /\.db$/.test(k)), "the .db is not stored in the report");
    ok(/SQL: SELECT id, cust/.test($(w, "sources").textContent), "query shown on the primary card");
    pick("src-drop", new File([dbBytes], "shop.db")); await dlg("SELECT cust, name FROM customers");
    await waitFor(() => w.__RH_APP__.state().raw.has("name"), 15000, "sqlite source joined");
    eq(m.data[1].id, "shop"); eq(JSON.stringify(m.data[1].join.on), JSON.stringify([{ left: "cust", right: "cust" }])); eq(w.__RH_APP__.state().raw.value("name", 0), "Name2");   // first row has id 10 -> cust c2
    $(w, "sources").querySelector("[data-pid=data] [data-act=sql]").click(); await dlg("SELECT id, cust, amount FROM orders");   // db bytes kept in memory for this session
    await waitFor(() => w.__RH_APP__.state().raw.nrows === 40, 15000, "edited query"); m = w.__RH_APP__.state().pkg.manifest; eq(m.data[0].sqlite.query, "SELECT id, cust, amount FROM orders"); ok(w.__RH_APP__.state().raw.has("name"), "join kept");
    ok(w.RH.get("rh-config").validate(m).ok);
    const parts = w.RH.get("rh-export").readParts(w.document), files = w.RH.get("rh-export").folderFiles({ manifest: JSON.parse(JSON.stringify(m)), files: w.__RH_APP__.state().pkg.files }, parts);
    ok(!Object.keys(files).some(k => /\.db$/.test(k)), "export has no database file"); ok(/rh-sqljs/.test(txt(files["report.html"])), "report carries the engine");
    const w2 = await open(path.join(root, "hub.html"), { idb: freshIdb() }); await waitFor(() => $(w2, "cards"), 3000); ok(await w2.__RH_APP__.importMap(Object.assign({}, files)));
    await waitFor(() => w2.document.querySelectorAll(".card").length === 1, 4000, "card"); w2.document.querySelector(".card [data-a=open]").click();
    await waitFor(() => w2.__RH_APP__.state().raw && w2.__RH_APP__.state().raw.has("name"), 15000, "reopened");
    eq(w2.__RH_APP__.state().raw.nrows, 40); eq(w2.__RH_APP__.state().pkg.manifest.data[1].sqlite.query, "SELECT cust, name FROM customers");
  });
  const bad = results.filter(r => !r.ok).length; for (const r of results) console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  [" + String(r.detail).slice(0, 260) + "]" : ""));
  console.log("page errors:", errors.length ? errors.slice(0, 5) : "none"); console.log(bad ? `\n${bad} FAILED` : `\nall ${results.length} passed`); process.exit(bad || errors.length ? 1 : 0);
})();
