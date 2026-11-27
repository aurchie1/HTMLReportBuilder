#!/usr/bin/env node
// Refresh SQLite-backed data in an exported report folder. Runs on YOUR machine (Node 22.5+, built-in node:sqlite, no npm packages).
// It is a separate tool, never shipped inside reports: reports only ever contain the saved query results.
//
// Usage
//   node tools/refresh_sqlite.js <report folder> [--connection "<conn>"] [--connection <sourceId>=<conn>] [--dry-run]
//
// <conn> is a SQLite connection string or path:  C:\data\sales.db   "Data Source=C:\data\sales.db;Version=3;"   file:///C:/data/sales.db
// Which database each source uses (first match wins):
//   1. --connection <sourceId>=<conn>      2. --connection <conn> (all SQLite sources)
//   3. the connection string saved in the report (SQLite dialog in the hub)
//   4. <report folder>/<db file name>, then the folder above it
// For each data source that has a saved query, the query is re-run read-only and data/<id>.csv, manifest.json, manifest.js and
// the data/*.rhdata.js mirror are rewritten (report.html is unchanged). Standalone single-file HTML exports cannot be refreshed: re-export them.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
function fail(msg) { console.error("refresh_sqlite: " + msg); process.exit(1); }
let DatabaseSync;
try { ({ DatabaseSync } = require("node:sqlite")); } catch (e) { fail("This needs Node.js 22.5 or newer (built-in node:sqlite). You have " + process.version + "."); }

const comp = path.join(__dirname, "..", "components");
for (const f of ["rh-core.js", "rh-config.js", "rh-package.js", "rh-sqlite.js"]) vm.runInThisContext(fs.readFileSync(path.join(comp, f), "utf8"), { filename: f });
const RH = globalThis.RH, Pkg = RH.get("rh-package"), Sq = RH.get("rh-sqlite");

const args = process.argv.slice(2), conns = {}, opts = { dry: false, folder: null };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--dry-run") opts.dry = true;
  else if (a === "--connection" || a === "-c") {
    const v = args[++i]; if (v == null) fail("--connection needs a value");
    const m = /^([A-Za-z0-9_-]+)=(.+)$/.exec(v);
    if (m && !/^(data source|datasource|filename|file|uri)$/i.test(m[1])) conns[m[1]] = m[2]; else conns["*"] = v;
  } else if (a === "--help" || a === "-h") { console.log(fs.readFileSync(__filename, "utf8").split("\n").filter(l => l.startsWith("//")).map(l => l.slice(3)).join("\n")); process.exit(0); }
  else if (!opts.folder) opts.folder = a; else fail("unexpected argument: " + a);
}
if (!opts.folder) fail("give the report folder, e.g.  node tools/refresh_sqlite.js reports/MyReport");
const folder = path.resolve(opts.folder);
if (!fs.existsSync(path.join(folder, "manifest.json")) && !fs.existsSync(path.join(folder, "manifest.js"))) fail("no manifest.json in " + folder + " (is this an exported report folder?)");

const files = {};
(function walk(dir, rel) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name), r = rel + e.name; if (e.isDirectory()) walk(p, r + "/"); else files[r] = new Uint8Array(fs.readFileSync(p)); } })(folder, "");
const { pkg, problems } = Pkg.parseFiles(files, { mirrors: {} });
problems.filter(p => p.level === "error").forEach(p => console.warn("warning: " + p.msg));

function resolveDb(e) {
  const c = conns[e.id] || conns["*"] || e.sqlite.connection;
  if (c) { const p = Sq.parseConnection(c).path; return path.isAbsolute(p) ? p : path.resolve(folder, p); }
  for (const p of [path.join(folder, e.sqlite.db), path.join(folder, "..", e.sqlite.db)]) if (fs.existsSync(p)) return p;
  throw new Error("cannot find " + e.sqlite.db + "; pass --connection " + e.id + "=\"Data Source=<path to " + e.sqlite.db + ">\"");
}
function runQuery(dbPath, query) {
  if (!fs.existsSync(dbPath)) throw new Error("database not found: " + dbPath);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("PRAGMA query_only = ON");
    const st = db.prepare(Sq.checkQuery(query)); st.setReturnArrays(true);
    const rows = st.all().map(r => r.map(v => typeof v === "bigint" ? (Number.isSafeInteger(Number(v)) ? Number(v) : v.toString()) : v));
    return { names: st.columns().map(c => c.name), rows };
  } finally { db.close(); }
}

const targets = pkg.manifest.data.filter(e => e.sqlite && e.sqlite.query);
if (!targets.length) { console.log("No SQLite sources in this report; nothing to refresh."); process.exit(0); }
let failed = 0;
for (const e of targets) {
  try {
    const dbPath = resolveDb(e), r = runQuery(dbPath, e.sqlite.query), before = e.rows;
    pkg.files[e.file] = RH.utf8(Sq.toCSV(r)); e.rows = r.rows.length;
    console.log("ok   " + e.id + ": " + (before == null ? "?" : before) + " -> " + r.rows.length + " rows × " + r.names.length + " columns from " + dbPath);
  } catch (err) { failed++; console.error("FAIL " + e.id + ": " + err.message); }
}
if (failed === targets.length) fail("nothing refreshed");
if (opts.dry) { console.log("dry run: no files written"); process.exit(failed ? 1 : 0); }
const out = Pkg.buildFiles(pkg);
for (const [rel, bytes] of Object.entries(out)) { const p = path.join(folder, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, bytes); }
console.log("wrote " + Object.keys(out).length + " files in " + folder + (failed ? " (" + failed + " source(s) failed and kept their previous data)" : ""));
process.exit(failed ? 1 : 0);
