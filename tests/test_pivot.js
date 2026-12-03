// Node runner: node tests/test_pivot.js   (DOM section needs jsdom; skipped with a note if missing)
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const dir = path.join(__dirname, "..", "components"), FILES = ["rh-core.js", "rh-frame.js", "rh-pivot.js"];
for (const f of FILES) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const RH = globalThis.RH, F = RH.get("rh-frame"), X = RH.get("rh-pivot");
const mk = (amt) => F.fromObject({ region: ["N", "N", "S", "S", "S", null], seg: ["a", "b", "a", "a", "b", "a"], amt: amt }, { region: "category", seg: "category", amt: "float" });
const fr = mk([1, 2, 3, 4, 5, 6]);

// count, no column binding: single 'All' column, missing category sorted last
let r = X.compute(fr, { row: "region" });
assert.deepStrictEqual(r.rows, ["S", "N", "(missing)"]);
assert.deepStrictEqual(r.cols, ["All"]);
assert.strictEqual(r.grand, 6); assert.strictEqual(r.rowTotals.S, 3); assert.strictEqual(r.cells.N.All, 2);

// sum across two categories; (missing) stays last even though its total (6) beats N (3)
r = X.compute(fr, { row: "region", col: "seg", value: "amt", agg: "sum" });
assert.deepStrictEqual(r.rows, ["S", "N", "(missing)"]);
assert.deepStrictEqual(r.cols, ["a", "b"]);
assert.strictEqual(r.cells.S.a, 7); assert.strictEqual(r.cells.S.b, 5); assert.strictEqual(r.cells.N.a, 1);
assert.strictEqual(r.cells["(missing)"].b, undefined);
assert.strictEqual(r.colTotals.a, 14); assert.strictEqual(r.colTotals.b, 7); assert.strictEqual(r.grand, 21);

// mean totals are true means, not means of cell means
r = X.compute(fr, { row: "region", col: "seg", value: "amt", agg: "mean" });
assert.strictEqual(r.grand, 3.5); assert.strictEqual(r.rowTotals.S, 4); assert.strictEqual(r.cells.S.a, 3.5);
r = X.compute(fr, { row: "region", value: "amt", agg: "min" }); assert.strictEqual(r.grand, 1);
r = X.compute(fr, { row: "region", value: "amt", agg: "max" }); assert.strictEqual(r.grand, 6);

// sort by label
r = X.compute(fr, { row: "region", sort: "label" });
assert.deepStrictEqual(r.rows, ["N", "S", "(missing)"]);

// missing values: skipped for sum, counted for count
const fm = mk([1, null, 3, 4, 5, 6]);
r = X.compute(fm, { row: "region", value: "amt", agg: "sum" }); assert.strictEqual(r.grand, 19); assert.strictEqual(r.n, 5);
r = X.compute(fm, { row: "region", value: "amt", agg: "count" }); assert.strictEqual(r.grand, 6);

// errors
assert.throws(() => X.compute(fr, { row: "region", agg: "sum" }), /needs a 'value' binding/);
assert.throws(() => X.compute(fr, { row: "region", agg: "median", value: "amt" }), /agg must be/);
assert.throws(() => X.compute(fr, {}), /'row' binding/);

// caps: hidden counts reported, totals still include hidden rows/cols
r = X.compute(fr, { row: "region", col: "seg", agg: "count", maxRows: 1, maxCols: 1 });
assert.deepStrictEqual(r.rows, ["S"]); assert.deepStrictEqual(r.cols, ["a"]);
assert.strictEqual(r.hiddenRows, 2); assert.strictEqual(r.hiddenCols, 1); assert.strictEqual(r.grand, 6);
console.log("PASS rh-pivot pure");

// ---- DOM ----
let JSDOM; try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("SKIP rh-pivot DOM (jsdom not installed: npm i jsdom)"); process.exit(0); }
const dom = new JSDOM("<!doctype html><div id=c></div>", { runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
for (const f of FILES) w.eval(fs.readFileSync(path.join(dir, f), "utf8"));
const WX = w.RH.get("rh-pivot"), el = w.document.getElementById("c");
const res = WX.compute(fr, { row: "region", col: "seg", value: "amt", agg: "sum" });
let h = WX.render(el, res, { rowLabel: "region", colLabel: "seg", valueLabel: "amt" });
assert.ok(el.classList.contains("rh-pivot"));
assert.strictEqual(el.querySelectorAll("tbody tr").length, 4);                     // 3 rows + totals row
assert.strictEqual(el.querySelectorAll("tbody td").length, 12);                    // 3 x (2 cells + total) + totals row (2 + grand)
assert.strictEqual(el.querySelectorAll("td i").length, 5);                         // heat on populated cells only
assert.match(el.querySelector(".note").textContent, /sum of amt/);
h.destroy(); assert.strictEqual(el.innerHTML, "");
h = WX.render(el, res, { totals: false, heat: false });
assert.strictEqual(el.querySelectorAll("tbody tr").length, 3); assert.strictEqual(el.querySelectorAll("td i").length, 0);
h.destroy();
const evil = { rows: ["<img src=x onerror=alert(1)>"], cols: ["All"], cells: { "<img src=x onerror=alert(1)>": { All: 3 } }, rowTotals: {}, colTotals: { All: 3 }, grand: 3, n: 3, agg: "count", hiddenRows: 0, hiddenCols: 0 };
WX.render(el, evil, {}); assert.strictEqual(el.querySelector("img"), null);       // labels escaped
console.log("PASS rh-pivot DOM");

// panel adapter self-registers when loaded after rh-panels (build ORDER)
const dom2 = new JSDOM("<!doctype html><div id=p></div>", { runScripts: "outside-only", pretendToBeVisual: true }), w2 = dom2.window;
for (const f of ["rh-core", "rh-math", "rh-frame", "rh-describe", "rh-chart", "rh-values", "rh-kpi", "rh-narrative", "rh-bind", "rh-panels", "rh-pivot"]) w2.eval(fs.readFileSync(path.join(dir, f + ".js"), "utf8"));
const P2 = w2.RH.get("rh-panels"), F2 = w2.RH.get("rh-frame");
assert.ok(P2.list().some(i => i.component === "rh-pivot"));
const pf = F2.fromObject({ region: ["N", "N", "S"], seg: ["a", "b", "a"], amt: [1, 2, 3] }, { region: "category", seg: "category", amt: "float" });
const pbody = w2.document.getElementById("p");
const ph = P2.render({ id: "pivot-1", component: "rh-pivot", options: P2.defaults("rh-pivot").options, bindings: { row: "region", col: "seg", value: "amt" } }, pbody,
  { update: () => {} }, { getFrame: () => pf, columns: () => pf.cols.map(c => ({ name: c.name, type: c.type })), autoBind: false });
assert.strictEqual(pbody.querySelectorAll(".rh-pivot tbody tr").length, 3);         // 2 regions + totals
ph.destroy();
console.log("PASS rh-pivot panel");
console.log("\nall rh-pivot tests passed");
