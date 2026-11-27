// Node runner (build-time only). Needs `npm i fake-indexeddb` (dev only). Usage: node test_m5.js
const fs = require("fs"), vm = require("vm"), path = require("path");
try { const fi = require("fake-indexeddb"); globalThis.indexedDB = fi.indexedDB; globalThis.IDBKeyRange = fi.IDBKeyRange; } catch (e) { console.log("fake-indexeddb not installed: store tests will use the memory fallback and fail the mode check"); }
const dir = path.join(__dirname, "..", "components");
for (const f of ["rh-core.js", "rh-math.js", "rh-config.js", "rh-worker.js", "rh-ingest.js", "rh-frame.js", "rh-profile.js", "rh-clean.js", "rh-describe.js", "rh-chart.js", "rh-values.js", "rh-kpi.js", "rh-narrative.js", "rh-bind.js", "rh-panels.js", "rh-package.js", "rh-store.js", "rh-export.js"]) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
require("./m5_tests.js")({ RH: globalThis.RH, REF: JSON.parse(fs.readFileSync(path.join(__dirname, "reference_m5_clean.json"), "utf8")), readFile: async n => new File([fs.readFileSync(path.join(__dirname, n))], n) }).then(res => {
  let bad = 0; for (const r of res) { if (!r.ok) bad++; console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  [" + (typeof r.detail === "string" ? r.detail : JSON.stringify(r.detail)).slice(0, 300) + "]" : "")); }
  console.log(bad ? `\n${bad} FAILED` : `\nall ${res.length} passed`); process.exit(bad ? 1 : 0);
});
