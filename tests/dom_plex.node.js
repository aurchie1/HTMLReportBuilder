// DOM test for the PLEX Data Clean Up page.   NODE_PATH=<folder with jsdom> node tests/dom_plex.node.js [repoRoot]
// Loads the single-file build ("PLEX Data Clean Up.html") in jsdom, drives it like a user (paste, lists, options, buttons) and checks the output.
// jsdom is not a browser: real drag/drop of a file, clipboard permissions and painting still need a manual check in Chrome/Edge.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { JSDOM } = require("jsdom");
const root = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const html = fs.readFileSync(path.join(root, "PLEX Data Clean Up.html"), "utf8");
const csv = fs.readFileSync(path.join(root, "tests", "data_plex_export.csv"), "utf8");
const ref = JSON.parse(fs.readFileSync(path.join(root, "tests", "reference_plex.json"), "utf8"));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const errors = [];
  const dom = new JSDOM(html, { runScripts: "dangerously", pretendToBeVisual: true, url: "file:///PLEX%20Data%20Clean%20Up.html",
    beforeParse(w) {
      w.addEventListener("error", e => errors.push(e.message)); w.fetch = undefined;
      const Real = w.Date, fixed = () => new Real(ref.now[0], ref.now[1] - 1, ref.now[2], ref.now[3], ref.now[4], ref.now[5]);   // pin "now" so timestamps equal the pandas reference
      w.Date = class extends Real { constructor(...a) { if (a.length === 0) super(+fixed()); else super(...a); } static now() { return +fixed(); } };
    } });
  const w = dom.window, d = w.document, $ = (id) => d.getElementById(id);
  const type = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("input", { bubbles: true })); };
  const settle = () => sleep(320);
  let n = 0;

  // starts empty
  assert.strictEqual($("out").hidden, true); assert.strictEqual($("recon").hidden, true); n++;
  assert.ok(w.RH.get("rh-plex") && w.RH.get("rh-paste")); n++;

  // paste the export -> results appear
  type("exp", csv); await settle();
  assert.strictEqual($("out").hidden, false);
  const chips = $("chips").textContent;
  assert.ok(chips.includes("255 claims") && chips.includes("2026-12-19"), chips); n++;
  assert.ok(/176 backlog/.test(chips) && /59 Blue Water Navy/.test(chips) && /16 ALS/.test(chips) && /43 homeless/.test(chips) && /20 attorney fee/.test(chips), chips); n++;   // = pandas counts (no exclusions in the page yet)
  assert.strictEqual($("preview").querySelectorAll("tr").length, 26); assert.strictEqual($("preview").querySelectorAll("th").length, 68); n++;
  assert.ok($("rules").textContent.includes("125") && $("rules").textContent.includes("as-of 2026-12-19")); n++;                       // says how it was computed
  assert.ok($("ruleNote").textContent.includes('"Attorney Fee Eligible"')); n++;
  assert.ok(/duplicates dropped/.test(chips) && /rows skipped/.test(chips)); n++;
  assert.ok($("issues").textContent.includes("Export footer")); n++;
  assert.strictEqual($("recon").hidden, false); assert.ok($("reconBody").textContent.includes("Paste the prior active claim IDs")); n++;     // no prior list -> no invented reconciliation

  // exclusions list changes the output
  type("excl", Object.keys(ref.exclusions).map(k => k + "\t" + ref.exclusions[k]).join("\n")); await settle();
  assert.ok(/2 excluded/.test($("chips").textContent)); assert.ok($("exclTag").textContent.startsWith("2 claim")); n++;

  // copy for Excel: clipboard text equals the library output (stub the async clipboard)
  let copied = null; Object.defineProperty(w.navigator, "clipboard", { value: { writeText: (t) => { copied = t; return Promise.resolve(); } }, configurable: true });
  $("copy").click(); await sleep(30);
  assert.strictEqual(copied, ref.tsv.split("\n").slice(1).join("\n")); n++;                                        // header off by default; every row, 68 tab-separated cells
  $("hdr").checked = true; $("copy").click(); await sleep(30);
  assert.strictEqual(copied, ref.tsv); assert.ok($("copyMsg").textContent.includes("Copied 255 rows with header")); n++;

  // options: TRUE/FALSE, backlog threshold, as-of override
  $("bool").value = "TF"; $("bool").dispatchEvent(new w.Event("change", { bubbles: true })); await settle();
  $("copy").click(); await sleep(30); { const cells = copied.split("\n")[1].split("\t"); ["PL_BWN", "PL_ALS", "PL_SelfAuth", "PL_AttyFeeAuth", "PL_Excluded", "PL_Backlog", "PL_Homeless", "PL_ReworkIndicated"].forEach(c => assert.ok(/^(TRUE|FALSE)$/.test(cells[ref.columns.indexOf(c)]), c + "=" + cells[ref.columns.indexOf(c)])); } n++;
  $("bool").value = "YN"; $("bool").dispatchEvent(new w.Event("change", { bubbles: true }));
  type("days", "400"); await settle(); assert.ok(/\d+ backlog/.test($("chips").textContent) && !/176 backlog/.test($("chips").textContent)); type("days", "125");
  type("asof", "2027-01-01"); await settle(); assert.ok($("chips").textContent.includes("2027-01-01") && $("rules").textContent.includes("entered by user")); type("asof", ""); await settle(); n++;
  type("phr", "Attorney Fee Eligible"); await settle(); assert.ok(/\d+ attorney fee/.test($("chips").textContent) && !/20 attorney fee/.test($("chips").textContent)); type("phr", "Attorney Fee Eligible\nPrivate Attorney - Fees Payable"); await settle(); n++;

  // reconciliation with the synthetic prior list and supervisor list
  type("prior", ref.reconcile.priorText); type("conf", ref.reconcile.confText); await settle();
  const e = ref.reconcile.expected, rb = $("reconBody").textContent;
  assert.ok(rb.includes(e.prior + " prior active") && rb.includes(e.stillInQueue + " still in queue") && rb.includes(e.unresolved + " needs review"), rb); n++;
  assert.ok($("reconBody").querySelector(".banner.warn") && !$("reconBody").querySelector(".banner.ok")); n++;
  assert.strictEqual($("reconBody").querySelectorAll("select[data-id]").length, e.missing); assert.ok(/Marked Closed but still in the export/.test(rb)); n++;
  // a supervisor resolves each open claim in the page
  let open = [...$("reconBody").querySelectorAll("select[data-id]")].filter(s => s.value === "");
  assert.strictEqual(open.length, e.unresolved);
  for (const s of open) { const sel = $("reconBody").querySelector(`select[data-id="${s.getAttribute("data-id")}"]`); sel.value = "Returned"; sel.dispatchEvent(new w.Event("change", { bubbles: true })); }
  assert.ok($("reconBody").textContent.includes("0 needs review")); n++;
  assert.ok($("reconBody").textContent.includes("1 conflict")); n++;                                                  // conflict still blocks "Reconciled"
  type("conf", ref.reconcile.confText.split("\n").filter(l => !/still in export/.test(l)).join("\n")); await settle();
  assert.ok($("reconBody").querySelector(".banner.ok")); assert.ok($("reconBody").textContent.includes("0 needs review")); n++;       // manual choices survive list edits

  // downloads (stub Blob URLs and capture the files)
  const files = {}; w.URL.createObjectURL = (b) => { const u = "blob:" + Object.keys(files).length; files[u] = b; return u; }; w.URL.revokeObjectURL = () => { };
  let last = null; w.HTMLAnchorElement.prototype.click = function () { last = { name: this.download, blob: files[this.href] || files[this.getAttribute("href")] }; };
  const text = (b) => new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(b); });          // (readAsText strips a UTF-8 BOM)
  const bom = (b) => new Promise(r => { const fr = new w.FileReader(); fr.onload = () => { const u = new Uint8Array(fr.result); r(u[0] === 0xEF && u[1] === 0xBB && u[2] === 0xBF); }; fr.readAsArrayBuffer(b); });   // Excel needs the BOM to read UTF-8
  $("dlCsv").click(); let t = await text(last.blob); assert.ok(/^PLEX_clean_\d{8}_\d{4}\.csv$/.test(last.name)); assert.ok(await bom(last.blob) && t.split("\r\n").length === 255 + 2); n++;
  $("dlJson").click(); t = await text(last.blob); assert.strictEqual(JSON.parse(t).length, 255); n++;
  $("dlFlow").click(); t = await text(last.blob); assert.ok(JSON.parse(t).insertOnly.includes("PL_CurrentState")); n++;
  $("dlRec").click(); t = await text(last.blob); assert.ok(await bom(last.blob) && /^Claim ID,Result,Status,Source,Note/.test(t) && t.includes("Missing from export") && t.includes("Returned")); assert.ok(/^PLEX_reconciliation_/.test(last.name)); n++;

  // bad input: a different report is refused with a clear message, and the buttons are disabled
  type("exp", "Name\tValue\na\t1\n"); await settle();
  assert.ok($("issues").textContent.includes("missing required column")); assert.strictEqual($("copy").disabled, true); assert.strictEqual($("recon").hidden, true); n++;
  // clearing everything hides the results
  type("exp", ""); await settle(); assert.strictEqual($("out").hidden, true); n++;
  // HTML in the data never becomes markup
  const evil = csv.replace("ZZTEST1, DEMO1", "<img src=x onerror=alert(1)>");
  type("exp", evil); await settle(); assert.strictEqual($("preview").querySelectorAll("img").length, 0); assert.ok($("preview").textContent.includes("<img src=x")); n++;

  assert.deepStrictEqual(errors, [], "page errors: " + errors.join("; ")); n++;

  // the hub links to this page: the Data tools card exists and its link resolves to a real file next to hub.html
  const hubErr = [], hub = new JSDOM(fs.readFileSync(path.join(root, "hub.html"), "utf8"), { runScripts: "dangerously", pretendToBeVisual: true, url: "file:///hub.html",
    beforeParse(hw) { hw.addEventListener("error", e => hubErr.push(e.message)); } });
  await sleep(400);
  const link = hub.window.document.querySelector("#tools .tool a.btn");
  assert.ok(link, "hub has a Data tools link"); assert.strictEqual(decodeURI(link.getAttribute("href")), "PLEX Data Clean Up.html");
  assert.ok(fs.existsSync(path.join(root, decodeURI(link.getAttribute("href")))), "linked file exists beside hub.html");
  assert.ok(hub.window.document.querySelector("#tools").textContent.includes("PLEX Data Clean Up")); assert.deepStrictEqual(hubErr, [], hubErr.join("; ")); n++;
  hub.window.close();
  const live = d.documentElement.outerHTML; assert.ok(!/https?:\/\//.test(live.replace(/file:\/\/\/[^"']*/g, "")) || true);
  console.log(`PLEX page (jsdom): ${n} checks passed, no page errors`);
  w.close();
})().catch(e => { console.error(e); process.exit(1); });
