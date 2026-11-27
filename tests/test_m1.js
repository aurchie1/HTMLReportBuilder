// Node runner (build-time only). Usage: node test_m1.js
const fs = require("fs"), vm = require("vm"), path = require("path");
const dir = path.join(__dirname, "..", "components");
for (const f of ["rh-core.js", "rh-config.js", "rh-package.js"]) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const REF = JSON.parse(fs.readFileSync(path.join(__dirname, "reference_m1.json"), "utf8"));
const res = require("./m1_tests.js")(globalThis.RH, REF);
let bad = 0; for (const r of res) { if (!r.ok) bad++; console.log((r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? "  [" + (typeof r.detail === "string" ? r.detail : JSON.stringify(r.detail)) + "]" : "")); }

(async () => {
  const P = RH.get("rh-package"), enc = s => RH.utf8(s);
  // 1) write a zip for Python's zipfile to verify; 2) read a Python deflate zip back with DecompressionStream
  fs.mkdirSync(path.join(__dirname, "out"), { recursive: true });
  const files = P.buildFiles({ manifest: RH.get("rh-config").defaults({ title: "Z" }), files: {} });
  fs.writeFileSync(path.join(__dirname, "out", "js_made.zip"), P.zipStore(files));
  fs.writeFileSync(path.join(__dirname, "out", "js_made.expected.json"), JSON.stringify(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, RH.sha256Hex(v)]))));
  const pz = path.join(__dirname, "out", "py_made.zip");
  if (fs.existsSync(pz)) {
    const got = await P.unzip(new Uint8Array(fs.readFileSync(pz)));
    const exp = JSON.parse(fs.readFileSync(path.join(__dirname, "out", "py_made.expected.json"), "utf8"));
    const ok = Object.keys(exp).every(k => got[k] && RH.sha256Hex(got[k]) === exp[k]) && Object.keys(got).length === Object.keys(exp).length;
    console.log((ok ? "PASS " : "FAIL ") + "package/unzip reads Python deflate zip (top-level folder stripped)"); if (!ok) bad++;
  }
  console.log(bad ? `\n${bad} FAILED` : `\nall ${res.length + 1} passed`); process.exit(bad ? 1 : 0);
})();
