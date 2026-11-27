// Node runner: node tests/test_bind.js   rh-bind 1.1 additions: column filter + edge auto-scroll while dragging (DOM part needs jsdom)
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const dir = path.join(__dirname, "..", "components"), FILES = ["rh-core.js", "rh-bind.js"];
for (const f of FILES) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const B = globalThis.RH.get("rh-bind");

(async () => {
  // scrollStep: 0 in the middle, negative near the top, positive near the bottom, faster closer to the edge, capped
  assert.strictEqual(B.scrollStep(400, 800), 0);
  assert.strictEqual(B.scrollStep(80, 800), 0); assert.strictEqual(B.scrollStep(720, 800), 0);
  assert.ok(B.scrollStep(60, 800) < 0 && B.scrollStep(10, 800) < B.scrollStep(60, 800));
  assert.ok(B.scrollStep(740, 800) > 0 && B.scrollStep(790, 800) > B.scrollStep(740, 800));
  assert.strictEqual(B.scrollStep(0, 800), -28); assert.strictEqual(B.scrollStep(800, 800), 28);
  assert.strictEqual(B.scrollStep(-50, 800), -28); assert.strictEqual(B.scrollStep(900, 800), 28);   // pointer outside the viewport
  assert.strictEqual(B.scrollStep(5, 800, 40, 10), -9);
  console.log("PASS rh-bind pure");

  let JSDOM; try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("SKIP rh-bind DOM (jsdom not installed: npm i jsdom)"); return; }
  const dom = new JSDOM("<!doctype html><div id=few></div><div id=many></div>", { runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window, doc = w.document;
  for (const f of FILES) w.eval(fs.readFileSync(path.join(dir, f), "utf8"));
  const WB = w.RH.get("rh-bind");

  // filter box only for long lists; filters by name or type prefix; survives a re-render
  WB.columnChips(doc.getElementById("few"), [{ name: "a", type: "int" }]);
  assert.ok(!doc.querySelector("#few .rh-colfilter"));
  const cols = []; for (let i = 0; i < 30; i++) cols.push({ name: (i % 3 ? "metric_" : "Revenue_") + i, type: i % 2 ? "float" : "category" });
  const many = doc.getElementById("many"); WB.columnChips(many, cols);
  const vis = () => [...many.querySelectorAll(".rh-chip")].filter(c => !c.hidden).length;
  let inp = many.querySelector(".rh-colfilter"); assert.ok(inp); assert.strictEqual(inp.placeholder, "filter 30 columns…"); assert.strictEqual(vis(), 30);
  inp.value = "revenue"; inp.dispatchEvent(new w.Event("input"));
  assert.strictEqual(vis(), 10); assert.strictEqual(many.querySelector(".rh-colcount").textContent, "10 of 30");
  inp.value = "float"; inp.dispatchEvent(new w.Event("input")); assert.strictEqual(vis(), 15);
  inp.value = "rev"; inp.dispatchEvent(new w.Event("input")); inp.focus();
  WB.columnChips(many, cols);                                                         // app re-renders tools on every value change
  inp = many.querySelector(".rh-colfilter"); assert.strictEqual(inp.value, "rev"); assert.strictEqual(vis(), 10); assert.strictEqual(doc.activeElement, inp);
  inp.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape" })); assert.strictEqual(vis(), 30);
  assert.strictEqual(many.querySelectorAll(".rh-chip").length, 30);                  // existing chip queries still work

  // auto-scroll: installed by drag sources, only scrolls during a drag, only near the edges, stops on dragend
  const sc = WB.autoScroll(); assert.ok(sc); assert.strictEqual(WB.autoScroll(), sc);   // one per window
  const scrolled = []; w.scrollBy = (x, y) => scrolled.push(y); w.innerHeight = 800;
  const frames = (n) => new Promise(r => setTimeout(r, 17 * n + 20));
  const drag = (type, y) => { const e = new w.MouseEvent(type, { bubbles: true, clientY: y }); doc.body.dispatchEvent(e); };
  drag("dragover", 790); await frames(3); assert.strictEqual(scrolled.length, 0);      // no drag active: nothing
  drag("dragstart", 300); assert.ok(sc.active());
  drag("dragover", 400); await frames(3); assert.strictEqual(scrolled.length, 0);      // middle of the window
  drag("dragover", 790); await frames(4); assert.ok(scrolled.length >= 2 && scrolled.every(d => d > 0), "scrolls down near the bottom");
  scrolled.length = 0; drag("dragover", 5); await frames(3); assert.ok(scrolled.length && scrolled.every(d => d < 0), "scrolls up near the top");
  drag("dragend", 5); assert.ok(!sc.active()); scrolled.length = 0; await frames(3); assert.strictEqual(scrolled.length, 0);
  drag("dragstart", 5); drag("dragover", 5); doc.body.dispatchEvent(new w.MouseEvent("drop", { bubbles: true })); assert.ok(!sc.active());
  sc.destroy(); drag("dragstart", 5); assert.ok(!sc.active());
  console.log("PASS rh-bind DOM");
  console.log("\nall rh-bind tests passed");
})().catch(e => { console.error(e); process.exit(1); });
