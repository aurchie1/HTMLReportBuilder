// Build-time tool (Node 20+). Assembles hub.html and reports/SampleReport/ from components + src. Not shipped; needs no npm packages.
// Usage: node build.js   (run from ReportHub/build)
const fs = require("fs"), vm = require("vm"), path = require("path");
const root = path.join(__dirname, ".."), comp = path.join(root, "components");
const ORDER = ["rh-core", "rh-math", "rh-config", "rh-worker", "rh-ingest", "rh-paste", "rh-sqljs", "rh-sqlite", "rh-frame", "rh-filters", "rh-map", "rh-sources", "rh-profile", "rh-clean", "rh-describe", "rh-chart", "rh-values", "rh-kpi", "rh-narrative", "rh-ui", "rh-grid", "rh-bind", "rh-panels", "rh-calendar", "rh-pivot", "rh-personal", "rh-package", "rh-store", "rh-templates", "rh-sample", "rh-export"];
const read = p => fs.readFileSync(p, "utf8");
for (const n of ORDER) vm.runInThisContext(read(path.join(comp, n + ".js")), { filename: n + ".js" });   // same sources the page will run
const RH = globalThis.RH, E = RH.get("rh-export"), Cfg = RH.get("rh-config"), Ing = RH.get("rh-ingest"), P = RH.get("rh-panels"), Pr = RH.get("rh-profile"), Sm = RH.get("rh-sample"), Pkg = RH.get("rh-package");
const parts = { css: read(path.join(root, "src/app.css")), shell: read(path.join(root, "src/shell.html")), bundle: ORDER.map(n => read(path.join(comp, n + ".js")).trimEnd()).join("\n;\n"), boot: read(path.join(root, "src/app-boot.js")) };
for (const [k, v] of Object.entries(parts)) { if (/<\/script/i.test(v) || /<!--/.test(v)) console.log(`note: '${k}' contains </script or <!-- ; the assembler escapes them`); }
// templates/<name>/{manifest.json,sample.csv} -> list baked into the hub bundle (rh-templates.add)
const tdir = path.join(root, "templates");
const TPL = fs.existsSync(tdir) ? fs.readdirSync(tdir).filter(n => fs.existsSync(path.join(tdir, n, "manifest.json"))).sort().map(n => ({ id: n, manifest: JSON.parse(read(path.join(tdir, n, "manifest.json"))), csv: read(path.join(tdir, n, "sample.csv")) })) : [];
const hubParts = Object.assign({}, parts, { bundle: parts.bundle + "\n;\nRH.get(\"rh-templates\").add(" + JSON.stringify(TPL) + ");" });
function write(p, data) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); }
// 1) hub
const hub = E.assemble(hubParts, { mode: "hub", title: "Report Hub" });
write(path.join(root, "hub.html"), hub);
// 2) sample report folder package (deterministic)
(async () => {
  const csv = Buffer.from(Sm.csv()), res = await Ing.load(new File([csv], "clinic.csv"), {}), cols = res.frame.cols.map(c => ({ name: c.name, type: c.type })), st = P.starter(cols);
  const prof = Pr.applyCoerced(Pr.profile(res.frame), res.columns, res.frame.nrows);
  const m = Cfg.defaults({ title: "Clinic wait-time analysis (synthetic)", version: "1.0.0", author: "Report Hub sample", generated: "2026-11-27T00:00:00.000Z", source: "synthetic_clinic.csv (seeded, no real data)", app: "Report Hub " + RH.APP_VERSION });
  m.theme = { mode: "auto", tokens: {} };
  m.data.push({ id: "clinic", file: "data/clinic.csv", rows: res.frame.nrows, ingest: { types: {} }, cleaning: [{ op: "dedupe" }, { op: "dropna", cols: ["wait_min"] }], schema: Pr.defaultSchema(prof) });
  m.summary = st.summary; m.layout = st.layout;
  m.components = Object.fromEntries(RH.list().map(c => [c.name, c.version]));
  const v = Cfg.validate(m); if (!v.ok) throw new Error(v.errors.join("; "));
  const files = E.folderFiles({ manifest: m, files: { "data/clinic.csv": new Uint8Array(csv) } }, parts), out = path.join(root, "reports", "SampleReport");
  fs.rmSync(out, { recursive: true, force: true });
  for (const [p, b] of Object.entries(files)) write(path.join(out, p), Buffer.from(b));
  console.log("hub.html", (hub.length / 1024).toFixed(0) + " KB", "templates:", TPL.map(t => t.id).join(", ") || "none");
  console.log("reports/SampleReport:", Object.entries(files).map(([p, b]) => p + " (" + (b.length / 1024).toFixed(0) + " KB)").join(", "));
})().catch(e => { console.error(e); process.exit(1); });
