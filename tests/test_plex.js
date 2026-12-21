// Node runner: node tests/test_plex.js      (pure logic; no jsdom needed)
// Compares rh-plex against tests/reference_plex.json, which tests/make_reference_plex.py computes with pandas on SYNTHETIC data.
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const comp = path.join(__dirname, "..", "components");
for (const f of ["rh-core.js", "rh-paste.js", "rh-plex.js"]) vm.runInThisContext(fs.readFileSync(path.join(comp, f), "utf8"), { filename: f });
const RH = globalThis.RH, X = RH.get("rh-plex");
const ref = JSON.parse(fs.readFileSync(path.join(__dirname, "reference_plex.json"), "utf8"));
const csvText = fs.readFileSync(path.join(__dirname, "data_plex_export.csv"), "utf8");
const NOW = new Date(ref.now[0], ref.now[1] - 1, ref.now[2], ref.now[3], ref.now[4], ref.now[5]);
let n = 0; const ok = (name) => { n++; };

// 1. column spec ------------------------------------------------------------------------------------------------
assert.deepStrictEqual(X.COLUMNS.map(c => c.name), ref.columns); ok();                      // exact A&ALogProd order (68)
assert.strictEqual(ref.columns.length, 68); ok();
assert.strictEqual(new Set(ref.columns).size, 68); ok();
const kinds = new Set(X.COLUMNS.map(c => c.kind)); assert.deepStrictEqual([...kinds].sort(), ["derived", "flow", "input", "seed", "source"]); ok();

// 2. full comparison against pandas ------------------------------------------------------------------------------
const opts = { now: NOW, exclusions: ref.exclusions };
const res = X.run(csvText, opts);
assert.strictEqual(res.ok, true); ok();
assert.strictEqual(res.records.length, ref.records.length, "row count"); ok();
assert.strictEqual(res.asOf.date, ref.asOf); ok();
assert.strictEqual(res.stats.duplicates, ref.duplicatesDropped); ok();
let cells = 0;
res.records.forEach((r, i) => {
  assert.deepStrictEqual(Object.keys(r), ref.columns, "column order, row " + i);
  for (const c of ref.columns) { assert.strictEqual(r[c], ref.records[i][c], `row ${i} (${r["Claim ID"]}) column ${c}: js=${JSON.stringify(r[c])} pandas=${JSON.stringify(ref.records[i][c])}`); cells++; }
});
ok();
for (const k of Object.keys(ref.counts)) assert.strictEqual(res.counts[k], ref.counts[k], "count " + k);
ok();
assert.strictEqual(X.toTSV(res.records), ref.tsv); ok();                                    // clipboard text identical to the independent builder

// 3. input variants give identical records -----------------------------------------------------------------------
const table = X.parseExport(csvText);
const asTsv = [table.headers.join("\t")].concat(table.rows.map(r => r.map(c => /[\t\n"]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c).join("\t"))).join("\r\n");   // what Excel puts on the clipboard
const variants = { "Excel paste (TSV, CRLF)": asTsv, "CSV with BOM and CRLF": "\ufeff" + csvText.replace(/\n/g, "\r\n"), "CSV without trailing blank lines": csvText.replace(/\n+$/, "") };
for (const [label, text] of Object.entries(variants)) assert.deepStrictEqual(X.run(text, opts).records, res.records, label);
ok();
assert.strictEqual(X.parseExport(csvText).delimiter, ","); assert.strictEqual(X.parseExport(asTsv).delimiter, "\t"); ok();
assert.deepStrictEqual(X.run(csvText, opts).records, X.run(csvText, opts).records); ok();   // deterministic

// 4. rule boundaries (direct, one claim at a time) --------------------------------------------------------------
const H = ["Claim ID", "Date of Claim", "Days Pending", "Lifecycle Phase", "EP Code", "Special Issues", "Veteran Flash", "Self Auth Eligible", "Ready to Assign"];
function one(over, o) {
  const row = Object.assign({ "Claim ID": "1", "Date of Claim": "12/01/2026", "Days Pending": "18", "Lifecycle Phase": "Awaiting Award", "EP Code": "040", "Special Issues": "", "Veteran Flash": "", "Self Auth Eligible": "No", "Ready to Assign": "Yes" }, over);
  return X.clean({ headers: H, rows: [H.map(h => row[h])] }, Object.assign({ now: NOW, asOf: "2026-12-19" }, o)).records[0];
}
assert.strictEqual(one({ "Date of Claim": "08/16/2026" })["PL_Backlog"], "Y");              // 125 days exactly
assert.strictEqual(one({ "Date of Claim": "08/17/2026" })["PL_Backlog"], "N");              // 124 days
assert.strictEqual(one({ "Date of Claim": "08/17/2026" }, { backlogDays: 124 })["PL_Backlog"], "Y");
assert.strictEqual(one({ "Date of Claim": "08/16/2026" })["Days Pending Meas"], 125);
assert.strictEqual(one({ "Date of Claim": "12/19/2025" })["Days Pending Meas"], 365);        // crosses a year end
assert.strictEqual(one({ "Date of Claim": "02/30/2026" })["PL_Backlog"], ""); ok();         // impossible date -> blank, not a guess
assert.strictEqual(one({ "EP Code": "335" })["PL_BWN"], "Y"); assert.strictEqual(one({ "EP Code": "=\"335\"" })["PL_BWN"], "Y");
assert.strictEqual(one({ "Special Issues": "xx BLUE water NAVY xx" })["PL_BWN"], "Y"); assert.strictEqual(one({ "Veteran Flash": "Blue Water Navy" })["PL_BWN"], "N"); ok();   // flash alone does not trigger BWN
assert.strictEqual(one({ "Veteran Flash": "x Amyotrophic y" })["PL_ALS"], "Y"); assert.strictEqual(one({ "Special Issues": "AMYOTROPHIC" })["PL_ALS"], "Y"); assert.strictEqual(one({})["PL_ALS"], "N"); ok();
assert.strictEqual(one({ "Veteran Flash": "Homeless" })["PL_Homeless"], "Y");
assert.strictEqual(one({ "Veteran Flash": "Formerly Homeless" })["PL_Homeless"], "N");
assert.strictEqual(one({ "Veteran Flash": "Formerly   homeless" })["PL_Homeless"], "N");
assert.strictEqual(one({ "Veteran Flash": "Formerly Homeless; Homeless" })["PL_Homeless"], "Y");   // documented: a separate "Homeless" flash still counts
assert.strictEqual(one({ "Special Issues": "Homeless" })["PL_Homeless"], "N"); ok();               // flash column only
const auth = { "Lifecycle Phase": "Awaiting Authorization", "Special Issues": "Attorney Fee Eligible" };
assert.strictEqual(one(auth)["PL_AttyFeeAuth"], "Y");
assert.strictEqual(one(Object.assign({}, auth, { "EP Code": "110" }))["PL_AttyFeeAuth"], "N");
assert.strictEqual(one(Object.assign({}, auth, { "EP Code": "010" }))["PL_AttyFeeAuth"], "N");
assert.strictEqual(one(Object.assign({}, auth, { "Lifecycle Phase": "Awaiting Award" }))["PL_AttyFeeAuth"], "N");
assert.strictEqual(one(Object.assign({}, auth, { "Special Issues": "", "Veteran Flash": "Private Attorney - Fees Payable" }))["PL_AttyFeeAuth"], "Y");
assert.strictEqual(one(Object.assign({}, auth, { "Special Issues": "", "Veteran Flash": "Private Attorney - Fees Payable" }), { attyPhrases: ["Attorney Fee Eligible"] })["PL_AttyFeeAuth"], "N"); ok();
assert.strictEqual(one({ "Self Auth Eligible": "Yes" })["PL_SelfAuth"], "Y"); assert.strictEqual(one({ "Self Auth Eligible": "" })["PL_SelfAuth"], "N"); ok();
assert.strictEqual(one({ "Lifecycle Phase": "Awaiting Authorization" })["PL_CurrentState"], "PromAwaitAuth");
assert.strictEqual(one({ "Lifecycle Phase": "Awaiting Authorization" })["PL_Throughput"], "pendingAuthorization");
assert.strictEqual(one({ "Lifecycle Phase": "Awaiting Award" })["PL_Throughput"], "pendingAward"); ok();
const d = one({});
assert.strictEqual(d["PL_Sensitive"], 0); assert.strictEqual(d["PL_ReworkCount"], 0); assert.strictEqual(d["PL_ReworkIndicated"], "N"); assert.strictEqual(d["PL_AssignmentStatus"], "pending");
assert.strictEqual(d["PL_GAPAssigned"], ""); assert.strictEqual(d["LeaseExpiresAt"], ""); assert.strictEqual(d["PL-Date"], "12/21/2026 0905"); assert.strictEqual(d["PL_CurrentStatusTime"], "2026-12-21 09:05:07"); ok();
const tfRec = one({ "Special Issues": "Blue Water Navy" }, { boolStyle: "TF" });
assert.strictEqual(tfRec["PL_BWN"], "TRUE"); assert.strictEqual(tfRec["PL_ALS"], "FALSE"); assert.strictEqual(tfRec["PL_SelfAuth"], "FALSE"); assert.strictEqual(tfRec["PL_Excluded"], "FALSE"); ok();
const noSeed = one({ "Special Issues": "Blue Water Navy" }, { seedState: false });
["PL_AssignmentStatus", "PL_CurrentState", "PL_Throughput", "PL_SelfAuth", "PL_Sensitive", "PL_ReworkCount", "PL_Excluded", "PL_CurrentStatusTime", "PL_ReadyToAssign"].forEach(c => assert.strictEqual(noSeed[c], "", c));
assert.strictEqual(noSeed["PL_BWN"], "Y"); assert.strictEqual(noSeed["PL_InOrOut"], "IN"); ok();   // derived columns stay; seeds blank
const exRec = one({}, { exclusions: { "1": "special handling" } });
assert.strictEqual(exRec["PL_Excluded"], "Y"); assert.strictEqual(exRec["PL_ExcludedReason"], "special handling"); assert.strictEqual(exRec["PL_InOrOut"], "OUT"); ok();

// 5. as-of date, headers, bad input ------------------------------------------------------------------------------
const inferred = X.clean({ headers: H, rows: [["1", "12/01/2026", "18", "Awaiting Award", "40", "", "", "No", "Yes"], ["2", "11/01/2026", "48", "Awaiting Award", "40", "", "", "No", "Yes"], ["3", "11/01/2026", "40", "Awaiting Award", "40", "", "", "No", "Yes"]] }, { now: NOW });
assert.strictEqual(inferred.asOf.date, "2026-12-19"); assert.ok(/2 of 3/.test(inferred.asOf.source)); assert.strictEqual(inferred.stats.staleDaysPending, 1); ok();
const bad = X.run("Claim ID,Date of Claim\n1,01/01/2026\n", { now: NOW });
assert.strictEqual(bad.ok, false); assert.ok(bad.issues[0].level === "error" && /Lifecycle Phase/.test(bad.issues[0].message)); assert.strictEqual(bad.records.length, 0); ok();
assert.strictEqual(X.run("", {}).ok, false); assert.ok(X.run("", {}).parseWarnings.length === 1); ok();
const hdrCase = X.run("claim id , DATE OF CLAIM,days pending,lifecycle phase,ep code,special issues,veteran flash,self auth eligible,ready to assign\n=\"5\",=\"01/02/2026\",=\"10\",=\"Awaiting Award\",=\"040\",,,Yes,No\n", { now: NOW });
assert.strictEqual(hdrCase.ok, true); assert.strictEqual(hdrCase.records[0]["Claim ID"], 5); assert.strictEqual(hdrCase.records[0]["PL_SelfAuth"], "Y"); assert.strictEqual(hdrCase.records[0]["PL_ReadyToAssign"], "N"); ok();   // headers match ignoring case/space
assert.strictEqual(X._unwrap('="a""b"'), 'a"b'); assert.strictEqual(X._unwrap('=""'), ""); assert.strictEqual(X._unwrap("  x\u00a0 y "), "x y");
assert.strictEqual(X._parseDate("1/2/2026").iso, "2026-01-02"); assert.strictEqual(X._parseDate("2026-01-02 13:45").iso, "2026-01-02"); assert.strictEqual(X._parseDate("13/01/2026"), null); assert.strictEqual(X._parseDate("2026-02-29"), null); assert.strictEqual(X._parseDate("2028-02-29").iso, "2028-02-29"); ok();
assert.ok(res.issues.some(i => i.code === "bad-claim-id") && res.issues.some(i => i.code === "duplicate-claim") && res.issues.some(i => i.code === "lifecycle")); ok();
assert.strictEqual(res.stats.skipped, 2); ok();                                                       // N/A and blank claim ids; the footer is not a row
assert.deepStrictEqual(res.stats.footers, ["* 0 work items were removed due to policies"]); assert.ok(res.issues.some(i => i.code === "export-footer")); ok();
const pol = X.run(csvText.replace("* 0 work items", "* 7 work items"), opts);
assert.strictEqual(pol.records.length, res.records.length); assert.ok(pol.issues.some(i => i.code === "policy-removed" && /7 work item/.test(i.message))); ok();   // a non-zero count is a warning

// 6. reconciliation ----------------------------------------------------------------------------------------------
const prior = X.parseList(ref.reconcile.priorText).entries.map(e => e.id);
const conf = X.parseList(ref.reconcile.confText);
const e = ref.reconcile.expected;
assert.strictEqual(conf.entries.length, 8); assert.ok(conf.issues.some(i => /Waiting/.test(i))); ok();      // unknown status text is reported, not guessed
let rc = X.reconcile({ ids: res.ids, prior, confirmations: conf.entries });
assert.strictEqual(rc.counts.prior, e.prior); assert.strictEqual(rc.counts.stillInQueue, e.stillInQueue); assert.strictEqual(rc.counts.newClaims, e.newClaims);
assert.strictEqual(rc.counts.missing, e.missing); assert.strictEqual(rc.counts.confirmed, e.confirmed); assert.strictEqual(rc.counts.unresolved, e.unresolved);
assert.strictEqual(rc.counts.conflicts, e.conflicts); assert.strictEqual(rc.counts.unknown, e.unknown); assert.deepStrictEqual(rc.counts.byStatus, e.byStatus);
assert.deepStrictEqual(rc.missing.map(m => m.id), e.missingIds); assert.strictEqual(rc.reconciled, false); ok();
assert.strictEqual(rc.counts.prior, rc.counts.stillInQueue + rc.counts.confirmed + rc.counts.unresolved); ok();   // the books balance
const open = rc.missing.filter(m => !m.status).map(m => m.id); assert.strictEqual(open.length, 3);
const manual = {}; open.forEach(i => manual[i] = "Closed");
rc = X.reconcile({ ids: res.ids, prior, confirmations: conf.entries.filter(x => x.id !== res.ids[5]), manual });                // resolve the open ones and drop the conflict
assert.strictEqual(rc.counts.unresolved, 0); assert.strictEqual(rc.counts.conflicts, 0); assert.strictEqual(rc.reconciled, true); assert.strictEqual(rc.counts.byStatus["Closed"], 4); ok();
assert.strictEqual(X.reconcile({ ids: res.ids, confirmations: conf.entries }).available, false); ok();                      // no prior list: no false claims
["closed", "CLOSED", " Closed "].forEach(s => assert.strictEqual(X.normalizeStatus(s), "Closed"));
["caa", "Continued at Auth", "continued at authorization", "Continued-At-Auth"].forEach(s => assert.strictEqual(X.normalizeStatus(s), "Continued at Auth"));
assert.strictEqual(X.normalizeStatus("deferred"), "Deferred"); assert.strictEqual(X.normalizeStatus("Returned"), "Returned"); assert.strictEqual(X.normalizeStatus("pending"), null); ok();
const pl = X.parseList('Claim ID\tStatus\n="126000001"\tClosed\n126000002 Deferred\n126000003\n126000001,Returned,later\nabc,Closed');
assert.deepStrictEqual(pl.entries.map(x => [x.id, x.status]), [[126000002, "Deferred"], [126000003, null], [126000001, "Returned"]]);
assert.ok(pl.issues.some(i => /more than once/.test(i)) && pl.issues.some(i => /abc/.test(i))); ok();

// 7. serialisation -----------------------------------------------------------------------------------------------
const rec = { "Claim ID": 7, "Special Issues": '=SUM(1,2)', "Veteran Flash": '"quoted", comma', "Team": "line1\nline2", "Caused By User": "+1", "Division": "@x", "Contentions": -3, "PL_Sensitive": 0 };
assert.strictEqual(X.injectionCount([rec]), 3); ok();
const t1 = X.toTSV([rec], { header: false }).split("\t");
assert.strictEqual(t1[0], "7"); assert.ok(t1.includes("'=SUM(1,2)")); ok();
assert.ok(X.toTSV([rec], { header: false }).includes('"""quoted"", comma"')); assert.ok(X.toTSV([rec], { header: false }).includes('"line1\nline2"')); ok();
const csv = X.toCSV([rec]); assert.ok(csv.startsWith("Claim ID,PL_InOrOut,") && csv.endsWith("\r\n")); assert.ok(csv.includes('"\'=SUM(1,2)"')); assert.ok(csv.includes("-3")); ok();   // numbers stay numbers, text is neutralised
assert.strictEqual(X.toTSV([], {}).split("\t").length, 68); assert.strictEqual(X.toCSV([], { header: false }), ""); ok();
assert.deepStrictEqual(JSON.parse(X.toJSON(res.records)), res.records); ok();
assert.strictEqual(res.stats.neutralized, 3); ok();                                                    // the three risky cells in the synthetic export

// 8. flow notes: each column belongs to exactly one list ------------------------------------------------------------
const fn = X.flowNotes(res), all = [].concat(fn.refreshOnUpdate, fn.insertOnly, fn.inputListOnly, fn.flowOwned);
assert.strictEqual(all.length, 68); assert.strictEqual(new Set(all).size, 68); assert.ok(fn.refreshOnUpdate.includes("PL_Backlog") && fn.insertOnly.includes("PL_CurrentState") && fn.flowOwned.includes("PL_GAPAssigned")); ok();

// 9. shipping hygiene for this component ---------------------------------------------------------------------------
const src = fs.readFileSync(path.join(comp, "rh-plex.js"), "utf8");
assert.ok(!/https?:\/\/|\/\/cdn|fetch\s*\(|XMLHttpRequest|WebSocket|import\s*\(|\brequire\s*\(|localStorage|indexedDB|eval\s*\(|new Function/.test(src), "no network, storage or dynamic code");
assert.ok(!src.includes("\r"), "LF line endings only"); ok();

console.log(`rh-plex: ${n} test groups passed; ${res.records.length} rows x ${ref.columns.length} columns = ${cells} cells identical to pandas ${ref.meta.pandas}`);
