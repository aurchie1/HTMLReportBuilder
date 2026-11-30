// Node runner: node tests/test_paste.js   (DOM section needs jsdom; skipped with a note if missing)
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const dir = path.join(__dirname, "..", "components"), FILES = ["rh-core.js", "rh-worker.js", "rh-ingest.js", "rh-paste.js"];
for (const f of FILES) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const RH = globalThis.RH, P = RH.get("rh-paste");

(async () => {
  // Excel copy: tabs, CRLF, trailing newline, a quoted multi-line cell with "" escapes, commas inside cells
  const xl = 'Region\tNote\tSales\r\nEast\t"line one\r\nsaid ""hi"""\t1,200.50\r\nWest\tplain, with comma\t$3,400\r\n';
  let p = P.parse(xl);
  assert.strictEqual(p.delimiter, "\t");
  assert.deepStrictEqual(p.rows, [["Region", "Note", "Sales"], ["East", 'line one\r\nsaid "hi"', "1,200.50"], ["West", "plain, with comma", "$3,400"]]);

  let t = P.toTable(xl);
  assert.deepStrictEqual(t.names, ["Region", "Note", "Sales"]);
  assert.deepStrictEqual(t.rows.map(r => r[2]), ["1200.50", "3400"]);              // formatted numbers unformatted for ingest
  assert.strictEqual(t.cleaned, 2);
  assert.strictEqual(P.toTable(xl, { cleanNumbers: false }).rows[0][2], "1,200.50");

  // unformatNumber: only clear-cut formatted numbers; ambiguous text untouched
  assert.strictEqual(P.unformatNumber("1,234"), "1234");
  assert.strictEqual(P.unformatNumber("-1,234,567.8"), "-1234567.8");
  assert.strictEqual(P.unformatNumber("(350)"), "-350");                              // accounting negative
  assert.strictEqual(P.unformatNumber("($1,200.00)"), "-1200.00");
  assert.strictEqual(P.unformatNumber("€ 99.5"), "99.5");
  for (const s of ["1,2", "12,34", "00123", "12.5%", "1.234,56", "abc", "", "2026-01-05", "1234"]) assert.strictEqual(P.unformatNumber(s), null, s);

  // other delimiters (text tables, not Excel) and single column
  assert.strictEqual(P.parse("a,b\n1,2\n3,4").delimiter, ",");
  assert.strictEqual(P.parse("a;b\n1;2").delimiter, ";");
  assert.deepStrictEqual(P.toTable("only\nx\ny").rows, [["x"], ["y"]]);
  assert.strictEqual(P.toTable("a,b\n1,2", { format: "csv" }).delimiter, ",");
  assert.strictEqual(P.toTable("a,b\n1,2", { format: "tsv" }).delimiter, "\t");

  const json = '[{"name":"East","sales":1200,"extra":{"active":true}},{"name":"West","sales":900}]';
  t = P.toTable(json);
  assert.deepStrictEqual(t.names, ["name", "sales", "extra"]);
  assert.deepStrictEqual(t.rows, [["East", "1200", '{"active":true}'], ["West", "900", ""]]);
  assert.strictEqual(t.delimiter, "json");
  assert.deepStrictEqual(P.toTable('{"data":[{"x":1},{"y":2}]}').names, ["x", "y"]);
  const jr = P.toFile(json, { format: "json" });
  assert.strictEqual(jr.file.name, "pasted.json");
  assert.strictEqual(await jr.file.text(), json);
  const ingested = await RH.get("rh-ingest").load(jr.file, {});
  assert.strictEqual(ingested.meta.rows, 2);
  assert.deepStrictEqual(ingested.columns.map(c => c.name), ["name", "sales", "extra"]);
  assert.deepStrictEqual(Array.from(ingested.columns[1].data), [1200, 900]);
  assert.throws(() => P.toTable('{"x":'), /Invalid JSON/);
  assert.throws(() => P.toFile('[{"x":1}]', { format: "csv" }), /Only a header row/);
  assert.throws(() => P.toFile('[1,2]', { format: "json" }), /array of objects/);

  // blank rows dropped, trailing empty columns trimmed, ragged rows padded, blank/duplicate headers named
  t = P.toTable("a\t\ta\t\t\n1\t2\t3\t\t\n\t\t\t\t\n4\n");
  assert.deepStrictEqual(t.names, ["a", "Column 2", "a_2"]);
  assert.deepStrictEqual(t.rows, [["1", "2", "3"], ["4", "", ""]]);
  assert.strictEqual(t.dropped, 1); assert.ok(t.warnings.some(w => /blank row/.test(w)));

  // header off -> generated names, first row kept as data; numeric-looking header row warns
  t = P.toTable("1\t2\n3\t4", { header: false });
  assert.deepStrictEqual(t.names, ["Column 1", "Column 2"]); assert.strictEqual(t.rows.length, 2);
  assert.ok(P.toTable("1\t2\n3\t4").warnings.some(w => /looks like numbers/.test(w)));

  // CSV output: quoting for commas, quotes, newlines, edge spaces; LF endings
  const csv = P.toCSV({ names: ["n", "v"], rows: [['a,"b"', "x\ny"], [" pad", "ok"]] });
  assert.strictEqual(csv, 'n,v\n"a,""b""","x\ny"\n" pad",ok\n');

  // round trip through toFile: parsing the CSV again yields the same table
  const r = P.toFile(xl), text = await r.file.text();
  assert.strictEqual(r.file.name, "pasted.csv");
  assert.deepStrictEqual(P.toTable(text).rows, P.toTable(xl).rows);
  assert.throws(() => P.toFile("   \n\n"), /Nothing to load/);
  assert.throws(() => P.toFile("a\tb\n"), /Only a header row/);
  console.log("PASS rh-paste pure");

  let JSDOM; try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("SKIP rh-paste DOM (jsdom not installed: npm i jsdom)"); return; }
  const dom = new JSDOM("<!doctype html><div id=b></div><div id=z tabindex=0></div>", { runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  for (const f of FILES) w.eval(fs.readFileSync(path.join(dir, f), "utf8"));
  const WP = w.RH.get("rh-paste"), el = w.document.getElementById("b"), got = [];
  const h = WP.box(el, { onData: (file, tb) => got.push([file.name, tb.names.length, tb.rows.length]) });
  const ta = el.querySelector("textarea"), use = el.querySelector("[data-k=use]"), st = el.querySelector(".st"), hdr = el.querySelector("[data-k=hdr]"), fmt = el.querySelector("[data-k=format]");
  assert.ok(use.disabled);
  ta.value = "Name\tQty\nA\t1,000\nB\t2\n"; ta.dispatchEvent(new w.Event("input"));
  assert.ok(!use.disabled); assert.match(st.textContent, /^2 rows × 2 columns · tab-separated · 1 formatted numbers cleaned$/);
  hdr.checked = false; hdr.dispatchEvent(new w.Event("change"));
  assert.match(st.textContent, /^3 rows × 2 columns/);
  hdr.checked = true; hdr.dispatchEvent(new w.Event("change"));
  use.click(); assert.deepStrictEqual(got.pop(), ["pasted.csv", 2, 2]);
  ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true })); assert.strictEqual(got.length, 1);   // Ctrl+Enter submits
  h.setText("Name\tQty\n"); use.click(); assert.strictEqual(got.length, 1);               // header only: disabled, nothing sent
  fmt.value = "json"; fmt.dispatchEvent(new w.Event("change"));
  h.setText('[{"name":"A","qty":1}]'); assert.ok(!use.disabled); assert.match(st.textContent, /^1 row × 2 columns · JSON$/);
  el.querySelector("[data-k=pretty]").click(); assert.match(ta.value, /^\[\n  \{/);
  use.click(); assert.deepStrictEqual(got.pop(), ["pasted.json", 2, 1]);
  h.setText('{"name":'); assert.ok(use.disabled); assert.match(el.querySelector(".warn").textContent, /Invalid JSON/);
  fmt.value = "auto"; fmt.dispatchEvent(new w.Event("change"));
  el.querySelector("[data-k=clear]").click(); assert.strictEqual(ta.value, ""); assert.ok(use.disabled);
  h.setText("<img src=x onerror=alert(1)>\tb\n1\t2"); assert.ok(!el.querySelector("img"));  // pasted text never becomes markup

  // Ctrl+V straight onto a focused dropzone
  const z = w.document.getElementById("z"), zgot = [];
  WP.listen(z, (file, tb) => zgot.push(tb.rows.length));
  const ev = new w.Event("paste", { bubbles: true, cancelable: true }); ev.clipboardData = { getData: (k) => k === "text/plain" ? "a\tb\n1\t2\n3\t4" : "" };
  z.dispatchEvent(ev); assert.deepStrictEqual(zgot, [2]); assert.ok(ev.defaultPrevented);
  const ev2 = new w.Event("paste", { cancelable: true }); ev2.clipboardData = { getData: () => "" };
  z.dispatchEvent(ev2); assert.strictEqual(zgot.length, 1); assert.ok(!ev2.defaultPrevented); // non-text paste (e.g. image) left alone
  console.log("PASS rh-paste DOM");
  console.log("\nall rh-paste tests passed");
})().catch(e => { console.error(e); process.exit(1); });
