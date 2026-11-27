// Node runner: node tests/test_sources.js   (DOM section needs jsdom; skipped with a note if missing)
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const dir = path.join(__dirname, "..", "components"), FILES = ["rh-core.js", "rh-sources.js"];
for (const f of FILES) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const S = globalThis.RH.get("rh-sources");

const rep = (o) => Object.assign({ rows: 3, matchedKeys: 2, leftKeysUnmatched: 0, rightKeysUnmatched: 0, leftDuplicateRows: 0, rightDuplicateRows: 0, leftMissingKeys: 0, rightMissingKeys: 0 }, o);
let d = S.describe({ rowsBefore: 3, rowsAfter: 3, report: rep({ leftKeysUnmatched: 1 }), renamed: { name: "name_people" } }, "people.csv");
assert.strictEqual(d.level, "ok");
assert.strictEqual(d.text, "3 → 3 rows · 1 key above had no match in people.csv · renamed to avoid clashes: name → name_people");
d = S.describe({ rowsBefore: 3, rowsAfter: 5, report: rep({ rightDuplicateRows: 2 }) }, "p");
assert.strictEqual(d.level, "warn"); assert.match(d.text, /2 repeated keys in p/);
d = S.describe({ rowsBefore: 3, rowsAfter: 3, report: rep({ matchedKeys: 0, leftKeysUnmatched: 3 }) }, "p");
assert.strictEqual(d.level, "bad"); assert.match(d.text, /^Nothing matched/);
assert.deepStrictEqual(S.describe({ error: "choose a key column to join on" }, "p"), { level: "bad", text: "Not joined: choose a key column to join on" });
assert.strictEqual(S.describe(undefined, "p").level, "bad");
console.log("PASS rh-sources pure");

let JSDOM; try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("SKIP rh-sources DOM (jsdom not installed: npm i jsdom)"); process.exit(0); }
const dom = new JSDOM("<!doctype html><div id=b></div>", { runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
for (const f of FILES) w.eval(fs.readFileSync(path.join(dir, f), "utf8"));
const WS = w.RH.get("rh-sources"), el = w.document.getElementById("b"), joins = [], removed = [];
const L = [{ name: "cid", type: "text" }, { name: "region", type: "category" }], R = [{ name: "customer_id", type: "text" }, { name: "seg", type: "text" }];
const XSS = "<img src=x onerror=alert(1)>.csv";
function draw(join) {
  return WS.render(el, { primary: { id: "data", label: "orders.csv", rows: 3, cols: 2 },
    extras: [{ id: "people", label: XSS, rows: 2, cols: 2, join: join }],
    steps: [{ id: "people", leftColumns: L, rightColumns: R, rowsBefore: 3, rowsAfter: 3, report: rep({}), renamed: {} }],
    result: { rows: 3, cols: 3 }, onJoin: (id, j) => joins.push(JSON.parse(JSON.stringify([id, j]))), onRemove: (id) => removed.push(id) });
}
const fire = (n, t) => n.dispatchEvent(new w.Event(t, { bubbles: true }));
let api = draw({ on: [{ left: "cid", right: "customer_id" }], how: "left" });
assert.ok(!el.querySelector("img"), "labels are escaped");
assert.match(el.textContent, /orders\.csv/); assert.match(el.textContent, /Combined table used by every panel: 3 rows × 3 columns/);
const card = el.querySelector("[data-id=people]");
assert.strictEqual(card.querySelector("[data-side=left]").value, "cid");
assert.strictEqual(card.querySelector("[data-side=right]").value, "customer_id");

// join type change -> onJoin with the same keys
const how = card.querySelector("[data-act=how]"); how.value = "inner"; fire(how, "change");
assert.deepStrictEqual(joins.pop(), ["people", { on: [{ left: "cid", right: "customer_id" }], how: "inner" }]);

// "+ another key column": nothing is committed until both sides of the new row are chosen
card.querySelector("[data-act=addkey]").click();
const rows = card.querySelectorAll(".kr[data-k]"); assert.strictEqual(rows.length, 2);
const nl = rows[1].querySelector("[data-side=left]"), nr = rows[1].querySelector("[data-side=right]");
assert.strictEqual(nl.value, ""); nl.value = "region"; fire(nl, "change"); assert.strictEqual(joins.length, 0);
nr.value = "seg"; fire(nr, "change");
assert.deepStrictEqual(joins.pop()[1].on, [{ left: "cid", right: "customer_id" }, { left: "region", right: "seg" }]);

// delete a key (✕ shows only with 2+ keys)
api = draw({ on: [{ left: "cid", right: "customer_id" }, { left: "region", right: "seg" }], how: "left" });
el.querySelectorAll("[data-act=delkey]")[0].click();
assert.deepStrictEqual(joins.pop(), ["people", { on: [{ left: "region", right: "seg" }], how: "left" }]);

// a saved key that no longer exists stays visible as "(missing)"
draw({ on: [{ left: "gone", right: "customer_id" }] });
assert.match(el.querySelector("[data-side=left]").selectedOptions[0].textContent, /gone \(missing\)/);

// no keys yet: blank selects; remove button
draw({ on: [] });
assert.strictEqual(el.querySelector("[data-side=left]").value, "");
el.querySelector("[data-act=rm]").click(); assert.deepStrictEqual(removed, ["people"]);

// re-render replaces the old listeners (one event = one callback), destroy clears
draw({ on: [{ left: "cid", right: "customer_id" }] }); api = draw({ on: [{ left: "cid", right: "customer_id" }] });
const h2 = el.querySelector("[data-act=how]"); h2.value = "outer"; fire(h2, "change"); assert.strictEqual(joins.length, 1);
api.destroy(); assert.strictEqual(el.innerHTML, ""); fire(el, "change"); assert.strictEqual(joins.length, 1);
// SQLite sources show their query and an "Edit query" button (primary and extras) only when onSql is given
const sqls = [];
WS.render(el, { primary: { id: "data", label: "shop.db", rows: 3, cols: 2, sql: "SELECT * FROM t WHERE x = '" + XSS + "'" }, extras: [{ id: "people", label: "p.db", rows: 2, cols: 2, join: { on: [] }, sql: "select 1" }],
  steps: [{ id: "people", error: "choose a key column to join on" }], onJoin: () => {}, onRemove: () => {}, onSql: (id) => sqls.push(id) });
assert.ok(!el.querySelector("img")); assert.match(el.querySelector("[data-pid=data] .sql").textContent, /^SQL: SELECT \* FROM t WHERE/);
el.querySelector("[data-pid=data] [data-act=sql]").click(); el.querySelector("[data-id=people] [data-act=sql]").click(); assert.deepStrictEqual(sqls, ["data", "people"]);
WS.render(el, { primary: { id: "data", label: "a", rows: 1, cols: 1, sql: "select 1" }, extras: [] }); assert.ok(!el.querySelector("[data-act=sql]") && el.querySelector(".sql"), "no button without onSql");
console.log("PASS rh-sources DOM");
