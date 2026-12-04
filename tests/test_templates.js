// Templates: every templates/<name> builds a valid report package. Run from repo root: node tests/test_templates.js
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, ".."), comp = path.join(root, "components"), read = p => fs.readFileSync(p, "utf8");
const ORDER = JSON.parse(/const ORDER = (\[.*?\]);/.exec(read(path.join(root, "build", "build.js")))[1]);
assert(ORDER.includes("rh-templates"), "rh-templates missing from build ORDER");
for (const n of ORDER.slice(0, ORDER.indexOf("rh-templates") + 1)) vm.runInThisContext(read(path.join(comp, n + ".js")), { filename: n + ".js" });
const RH = globalThis.RH, T = RH.get("rh-templates"), Cfg = RH.get("rh-config"), tdir = path.join(root, "templates");
const names = fs.readdirSync(tdir).filter(n => fs.existsSync(path.join(tdir, n, "manifest.json"))).sort();
T.add(names.map(n => ({ id: n, manifest: JSON.parse(read(path.join(tdir, n, "manifest.json"))), csv: read(path.join(tdir, n, "sample.csv")) })));
(async () => {
  assert(names.includes("clinic") && names.includes("schedule"), "clinic and schedule templates expected");
  assert.deepStrictEqual(T.list().map(t => t.id), names);
  for (const n of names) {
    const p = await T.build(n), m = p.manifest;
    assert(Cfg.validate(m).ok, n + ": manifest invalid");
    assert(m.data[0].rows > 0 && m.data[0].file === "data/" + m.data[0].id + ".csv" && p.files[m.data[0].file].length > 0, n + ": data");
    assert(m.layout.length + m.summary.length > 0, n + ": starter panels");
    assert(m.data[0].schema.length > 0, n + ": schema");
    console.log("ok", n, m.data[0].rows + " rows", m.layout.length + " analysis panels");
  }
  assert.throws(() => T.build("nope"), /Unknown template/);
  console.log("test_templates: all passed");
})().catch(e => { console.error(e); process.exit(1); });
