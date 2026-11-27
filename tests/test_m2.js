// Node runner (build-time only). Usage: node test_m2.js [--perf]
const fs = require("fs"), vm = require("vm"), path = require("path");
const dir = path.join(__dirname, "..", "components");
for (const f of ["rh-core.js", "rh-worker.js", "rh-ingest.js", "rh-frame.js", "rh-profile.js"]) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const REF = JSON.parse(fs.readFileSync(path.join(__dirname, "reference_m2.json"), "utf8"));
const ctx = {
  RH: globalThis.RH, REF, perf: process.argv.includes("--perf"),
  readFile: async n => new File([fs.readFileSync(path.join(__dirname, n))], n),
  // Runs the exact worker source (RH.worker.buildSource) in an isolated scope with a stubbed `self`, like a real Blob worker.
  emulateWorker: (fn, deps, args) => new Promise((resolve, reject) => {
    const src = RH.get("rh-worker").buildSource(fn, deps), progress = [];
    const self = { postMessage: (m) => { if (m.progress !== undefined) progress.push(m.progress); else if (m.error) reject(new Error(m.error)); else if (m.done) { if (!progress.length) reject(new Error("no progress msgs")); resolve(m.value); } } };
    vm.runInNewContext(src, { self, TextDecoder, Date, Math, JSON, Float64Array, Int32Array, Object, String, Array, Number, Error, Promise, isNaN });
    self.onmessage({ data: args });
  })
};
require("./m2_tests.js")(ctx).then(res => {
  let bad = 0; for (const r of res) { if (!r.ok) bad++; console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  [" + (typeof r.detail === "string" ? r.detail : JSON.stringify(r.detail)) + "]" : "")); }
  console.log(bad ? `\n${bad} FAILED` : `\nall ${res.length} passed`); process.exit(bad ? 1 : 0);
});
