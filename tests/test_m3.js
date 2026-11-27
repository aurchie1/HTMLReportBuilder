// Node runner (build-time only). Usage: node test_m3.js
const fs = require("fs"), vm = require("vm"), path = require("path");
const dir = path.join(__dirname, "..", "components");
for (const f of ["rh-core.js", "rh-math.js", "rh-worker.js", "rh-ingest.js", "rh-frame.js", "rh-describe.js", "rh-chart.js", "rh-values.js", "rh-kpi.js", "rh-narrative.js"]) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const J = n => JSON.parse(fs.readFileSync(path.join(__dirname, n), "utf8"));
require("./m3_tests.js")({ RH: globalThis.RH, REF: J("reference_m3.json"), MATH: J("reference_m3_math.json"), readFile: async n => new File([fs.readFileSync(path.join(__dirname, n))], n) }).then(res => {
  let bad = 0; for (const r of res) { if (!r.ok) bad++; console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  [" + (typeof r.detail === "string" ? r.detail : JSON.stringify(r.detail)) + "]" : "")); }
  console.log(bad ? `\n${bad} FAILED` : `\nall ${res.length} passed`); process.exit(bad ? 1 : 0);
});
