// Node runner: node test_map.js
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const dir = path.join(__dirname, "..", "components");
for (const f of ["rh-core.js", "rh-frame.js", "rh-map.js"]) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const RH = globalThis.RH, F = RH.get("rh-frame"), M = RH.get("rh-map");

const src = F.fromObject({
  "Patient ID": ["a", "b", "c", "d"],
  "Visit Date": ["2024-01-05", "2024-02-10", "bad", null],
  Cost: ["10.5", "x", "7", "3"],
  Region: ["N", "S", "N", "S"]
}, { "Patient ID": "text", "Visit Date": "text", Cost: "text", Region: "category" });

const spec = { frames: {
  visits: { fields: [
    { from: "patient_id", as: "id" },
    { from: "visit date", as: "date", type: "datetime" },
    { from: "Cost", as: "cost", type: "float", default: 0 },
    { from: "Nope" }
  ], dropna: ["date"] },
  regions: { fields: [{ from: "Region", type: "text" }] }
} };
const r = M.apply(src, spec), v = r.frames.visits;
assert.deepStrictEqual(v.names, ["id", "date", "cost"]);
assert.strictEqual(v.col("date").type, "datetime");
assert.strictEqual(v.nrows, 2);                                       // rows with bad/missing dates dropped
assert.deepStrictEqual(Array.from(v.col("cost").data), [10.5, 0]);   // "x" -> default
assert.deepStrictEqual(r.report.visits.missing, ["Nope"]);
assert.strictEqual(r.report.visits.coerced.cost, 1);
assert.strictEqual(r.report.visits.dropped, 2);
assert.strictEqual(r.frames.regions.col("Region").type, "text");
assert.throws(() => M.apply(src, { frames: { x: { fields: [{ from: "Nope", required: true }] } } }), /required/);
assert.throws(() => M.apply(src, { frames: { x: { fields: [{ from: "Cost", type: "money" }] } } }), /unknown type/);
const s = M.suggest(src, [{ as: "id", aliases: ["patientid"] }, { as: "cost", type: "float" }, { as: "zzz" }]);
assert.deepStrictEqual(s.frames.main.fields.map(f => f.from), ["Patient ID", "Cost"]);
// joins
const orders = F.fromObject({ oid: [1, 2, 3, 4], cid: [10, 10, 20, 99], amt: [5, 6, 7, 8] });
const custs = F.fromObject({ cid: [10, 20, 30], name: ["Ann", "Bob", "Cy"] });
const fr = { orders, custs };
const j = M.applyJoins(fr, { joins: [
  { left: "orders", right: "custs", on: "cid", how: "left", as: "enriched" },
  { left: "custs", right: "orders", on: ["cid"], how: "outer", as: "everything" }
] });
assert.strictEqual(j.frames.enriched.nrows, 4);
assert.deepStrictEqual(j.frames.enriched.col("name").data, ["Ann", "Ann", "Bob", null]);
assert.strictEqual(j.joins[0].leftKeysUnmatched, 1);                   // cid 99
assert.strictEqual(j.joins[0].rightKeysUnmatched, 1);                  // cid 30
assert.strictEqual(j.joins[0].leftDuplicateRows, 1);                   // cid 10 twice
assert.strictEqual(j.frames.everything.nrows, 5);
assert.strictEqual(M.applyJoins(fr, { joins: [{ left: "orders", right: "custs", on: "cid" }] }).frames.orders_custs.nrows, 3);
const textKey = F.fromObject({ cid: ["10", "20"] }, { cid: "text" });
assert.throws(() => M.applyJoins({ orders, textKey }, { joins: [{ left: "orders", right: "textKey", on: "cid" }] }), /left but text on the right/);
assert.throws(() => M.applyJoins(fr, { joins: [{ left: "orders", right: "nope", on: "cid" }] }), /unknown frame/);
assert.throws(() => M.applyJoins(fr, { joins: [{ left: "orders", right: "custs", on: "zzz" }] }), /must exist in both/);
// validate + preview
const v1 = M.validate(src, { frames: { a: { fields: [{ from: "Cost", type: "money" }, { from: "Cost" }, { from: "Nope", required: true }, { from: "Missing" }] } },
  joins: [{ left: "a", right: "zz", on: "Cost" }] });
assert.strictEqual(v1.ok, false);
assert.strictEqual(v1.errors.length, 4);       // bad type, duplicate output, required missing, unknown join frame
assert.strictEqual(v1.warnings.length, 1);
assert.strictEqual(M.validate(src, spec).ok, true);
const pv = M.previewJoin(fr, { left: "orders", right: "custs", on: "cid", how: "left" }, 2);
assert.strictEqual(pv.rows.length, 2);
assert.strictEqual(pv.report.rows, 4);
// combine: primary + extra sources joined on (possibly differently named) keys
{
  const prim = F.fromObject({ cid: ["1", "2", "3"], amount: [10, 20, 30], name: ["x", "y", "z"] }, { cid: "text", amount: "float", name: "text" });
  const people = F.fromObject({ customer_id: ["1", "2", "9"], name: ["Ann", "Bob", "Zed"] }, { customer_id: "text", name: "text" });
  const regions = F.fromObject({ cid: ["1", "3"], region: ["N", "S"] }, { cid: "text", region: "category" });
  const c = M.combine({ id: "data", frame: prim }, [
    { id: "people", frame: people, join: { on: [{ left: "cid", right: "customer_id" }] } },
    { id: "regions", frame: regions, join: { on: [{ left: "cid", right: "cid" }], how: "inner" } },
    { id: "nokey", frame: regions, join: { on: [] } },
    { id: "gone", frame: null, missing: "file data/gone.csv not found" }
  ]);
  assert.deepStrictEqual(c.frame.names, ["cid", "amount", "name", "name_people", "region"]);
  assert.strictEqual(c.frame.nrows, 2);                                              // inner join with regions keeps cid 1 and 3
  assert.deepStrictEqual(c.frame.col("name_people").data, ["Ann", null]);
  assert.deepStrictEqual(c.origin.name_people, { source: "people", column: "name" });
  assert.deepStrictEqual(c.origin.region, { source: "regions", column: "region" });
  assert.deepStrictEqual(c.origin.cid, { source: "data", column: "cid" });
  assert.deepStrictEqual(c.steps[0].renamed, { name: "name_people" });
  assert.strictEqual(c.steps[0].report.matchedKeys, 2);
  assert.strictEqual(c.steps[0].rowsBefore, 3); assert.strictEqual(c.steps[1].rowsAfter, 2);
  assert.match(c.steps[2].error, /choose a key/);
  assert.match(c.steps[3].error, /gone\.csv not found/);
  const bad = M.combine({ id: "data", frame: prim }, [{ id: "n", frame: F.fromObject({ cid: [1, 2] }, { cid: "int" }), join: { on: [{ left: "cid", right: "cid" }] } }]);
  assert.match(bad.steps[0].error, /change one column's type/);
  assert.strictEqual(bad.frame, prim);                                               // failed step leaves the table unchanged
  // the right key renamed to the left name must not collide with an existing right column
  assert.throws(() => M.join({ L: prim, R: F.fromObject({ k: ["1"], cid: ["q"] }, { k: "text", cid: "text" }) }, { left: "L", right: "R", on: [{ left: "cid", right: "k" }] }), /already has a column named 'cid'/);
  // suggestKeys finds the differently named id column first and ignores unrelated text
  const sk = M.suggestKeys(prim, people);
  assert.deepStrictEqual([sk[0].left, sk[0].right], ["cid", "customer_id"]);
  assert.ok(!sk.some(s => s.right === "name" && s.left === "name"));                // x/y/z vs Ann/Bob share no values
  assert.deepStrictEqual(M.suggestKeys(prim, F.fromObject({ q: ["no", "match"] }, { q: "text" })), []);
}
// loadMany with a stubbed ingest (real ingest needs a browser worker)
RH.register({ name: "rh-ingest", version: "0.0.0", deps: ["rh-core"], api: { load: async (file) => ({ frame: file.frame, meta: { rows: file.frame.nrows } }) } });
globalThis.__loadManyDone = M.loadMany({ orders: { frame: orders }, custs: { frame: custs } },
  { sources: { custs: { frames: { customers: { fields: [{ from: "cid" }, { from: "name", as: "customer" }] } } } },
    joins: [{ left: "orders", right: "customers", on: "cid", how: "left", as: "enriched" }] }).then(r => {
  assert.deepStrictEqual(Object.keys(r.frames), ["orders", "customers", "enriched"]);
  assert.deepStrictEqual(r.frames.enriched.col("customer").data, ["Ann", "Ann", "Bob", null]);
  console.log("all rh-map tests passed");
});
