/*!
 * rh-plex v1.0.0  (Report Hub)  "PLEX Data Clean Up"
 * Turns a WorkQueueExport CSV (or text pasted from Excel) into rows shaped like the A&A Log Production table,
 * applies the PL_ business rules that Tableau used to apply, and reconciles claims that left the queue against
 * supervisor-confirmed closure statuses. Pure logic: no DOM, no network, nothing is stored.
 * Dependencies: rh-core, rh-paste (load rh-paste first; only Paste.parse is used).
 *
 * Column ownership (see COLUMNS / flowNotes):
 *   source   copied from the export, cleaned and typed; overwritten on every run.
 *   derived  recomputed from the export every run (backlog, BWN, ALS, homeless, attorney fee, days pending, PL-Date).
 *   seed     starting value for a NEW claim only; after insert the Power Automate flow owns it (state machine).
 *   input    set only by an input list (exclusions); the flow keeps the stored value otherwise.
 *   flow     always blank here; written by the flow (assignment, reservation, leases, rework reason, ...).
 *
 * API
 *   Plex.COLUMNS               -> [{name, kind, header?, type?}]  in A&ALogProd order (68 columns)
 *   Plex.RULES                 -> [{column, rule}]  plain-language rules (shown next to the counts in the UI)
 *   Plex.STATUSES              -> ["Closed","Continued at Auth","Deferred","Returned"]
 *   Plex.parseExport(text)     -> {headers, rows, delimiter, warnings}   CSV or Excel-pasted TSV, BOM/CRLF safe
 *   Plex.clean(table, opts)    -> {records, columns, issues, stats, asOf, rules, phraseMatches, ids}
 *        opts: now (Date), asOf ("YYYY-MM-DD"), backlogDays (125), boolStyle ("YN"|"TF"), seedState (true),
 *              attyPhrases ([...]), attyExcludeEp ([110,10]), exclusions ({"<claimId>": "reason"})
 *   Plex.run(text, opts)       -> parseExport + clean in one call
 *   Plex.parseList(text)       -> {entries:[{id,status,note}], issues}   claim-id lists (id[, status[, note]])
 *   Plex.normalizeStatus(s)    -> canonical status or null
 *   Plex.reconcile({ids, prior, confirmations, manual}) -> counts, missing[], conflicts[], unknown[], reconciled
 *   Plex.toTSV(records, {header}) / toCSV(records, {header}) / toJSON(records) -> text (Excel formula injection neutralised)
 *   Plex.injectionCount(records) -> number of text cells that start with = + - @ (prefixed with ' in TSV/CSV)
 *   Plex.flowNotes(result)     -> object describing which columns the flow may refresh vs insert-only
 * Limits: whole file in memory (a work queue export is a few hundred rows; tens of thousands are fine).
 *         Dates are read as m/d/yyyy or yyyy-mm-dd; day counts use UTC calendar days (no DST drift).
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-plex requires rh-core");
  var Paste = RH.get("rh-paste");
  if (!Paste) throw new Error("rh-plex requires rh-paste (load it before rh-plex)");

  var VERSION = "1.0.0";
  var STATUSES = ["Closed", "Continued at Auth", "Deferred", "Returned"];
  var MAX_ISSUES = 500;

  /* ---------- column specification: [log name, kind, export header, type] ---------- */
  function S(n, h, t) { return [n, "source", h || n, t || "text"]; }
  var SPEC = [
    S("Claim ID", null, "int"),
    ["PL_InOrOut", "derived"], ["PL_AssignmentStatus", "seed"], ["Month, Day, Year of PL_Date_Default", "seed"],
    ["PL_CurrentStatusTime", "seed"], ["PL_ReadyToAssign", "seed"], ["PL_GAPAssigned", "flow"], ["PL_AuthAssigned", "flow"],
    ["PL_CurrentState", "seed"], ["PL_BWN", "derived"], ["PL_ALS", "derived"], ["PL_SelfAuth", "seed"],
    ["PL_AttyFeeAuth", "derived"], ["PL_Excluded", "input"], ["PL_ExcludedReason", "input"], ["PL_Throughput", "seed"],
    ["PL_ReworkIndicated", "seed"], ["PL_ReworkCount", "seed"], ["PL_ReworkReason", "flow"], ["PL_Sensitive", "seed"],
    ["PL_Backlog", "derived"], ["PL_GAPerOfRecord", "flow"], ["PL_AUTHOfRecord", "flow"], ["PL_Homeless", "derived"],
    ["PL_GappedByTeam", "flow"], ["PL_AuthByTeam", "flow"],
    S("Caused By RO"), S("Caused By User"), S("Contentions", null, "int"), S("Created By RO"), S("Created By User"),
    S("Date of Claim", null, "date"), S("Days Assigned to RO", null, "int"), S("Days Assigned to Team", null, "int"),
    S("Days Assigned to User", null, "int"), S("Days Pending", null, "int"), S("Deferral Avoidable"), S("Deferral Reason"),
    S("Division"), S("EP Claim Label"), S("EP Code", null, "int"), S("Lifecycle Phase"),
    ["PL-Date", "derived"], ["PL-Date (copy)", "derived"], ["PL_Extra1", "flow"], ["PL_Extra2", "flow"], ["PL_Extra3", "flow"],
    ["PL_KeywordPriority", "flow"], S("Rating Locked By"), S("Ready to Assign"), S("Ready to Recall"), S("Self Auth Eligible"),
    S("Special Issues"), S("Suspense Date", null, "date"), S("Suspense Reason"), S("Suspense Reason Comments"), S("Team"),
    S("Terminal Digit", null, "int"), S("User ID"), S("VA Priority"), S("Veteran Flash"), S("VeteranName", "Veteran Name"),
    ["Days Pending Meas", "derived"], ["LeaseExpiresAt", "flow"], ["LastActivityAt", "flow"], ["PreviousAssignee", "flow"],
    ["ReleaseReason", "flow"], ["WarnedAt", "flow"]
  ];
  var COLUMNS = SPEC.map(function (s) { var c = { name: s[0], kind: s[1] }; if (s[2]) c.header = s[2]; if (s[3]) c.type = s[3]; return c; });
  var NAMES = COLUMNS.map(function (c) { return c.name; });
  var REQUIRED = ["Claim ID", "Date of Claim", "Lifecycle Phase", "EP Code", "Special Issues", "Veteran Flash", "Self Auth Eligible", "Ready to Assign"];

  var RULES = [
    { column: "PL_InOrOut", rule: "IN for every claim present in the export; OUT when the claim is on the exclusion list." },
    { column: "PL_CurrentState", rule: "New claims only. Lifecycle Phase \"Awaiting Award\" -> Award; \"Awaiting Authorization\" -> PromAwaitAuth. The flow advances it afterwards." },
    { column: "PL_Throughput", rule: "New claims only. \"Awaiting Award\" -> pendingAward; \"Awaiting Authorization\" -> pendingAuthorization." },
    { column: "PL_AssignmentStatus", rule: "New claims only. Starts as \"pending\"; the flow moves it pending -> reserved -> assigned (and back) to avoid collisions." },
    { column: "PL_ReadyToAssign", rule: "New claims only. Copied from the export's Ready to Assign (Yes -> Y, anything else -> N). ASSUMPTION: confirm this is not the 3-step state column." },
    { column: "PL_SelfAuth", rule: "New claims only. Matches Self Auth Eligible (Yes -> true, No or blank -> false). After insert only the flow / employees change it." },
    { column: "PL_Backlog", rule: "true when (as-of date - Date of Claim) >= the backlog threshold (default 125 days). As-of date is the export date." },
    { column: "PL_BWN", rule: "true when EP Code is 335 OR Special Issues contains \"Blue Water Navy\" (case-insensitive)." },
    { column: "PL_ALS", rule: "true when Special Issues or Veteran Flash contains \"Amyotrophic\" (case-insensitive)." },
    { column: "PL_Homeless", rule: "true when Veteran Flash contains \"Homeless\" after removing the phrase \"Formerly Homeless\"." },
    { column: "PL_AttyFeeAuth", rule: "true when the claim is pending authorization (PL_CurrentState = PromAwaitAuth), Special Issues or Veteran Flash contains an attorney-fee phrase, and EP Code is not 110 or 010." },
    { column: "PL_Sensitive", rule: "New claims only. Starts at 0; the flow advances it 0 -> 6 -> 7 on the application's response." },
    { column: "PL_Excluded", rule: "true only for claims on the exclusion list; otherwise false for new claims." },
    { column: "PL_ReworkIndicated / PL_ReworkCount", rule: "New claims only. Start at false / 0; the flow counts each return for additional work." },
    { column: "Days Pending Meas", rule: "as-of date - Date of Claim, in calendar days." },
    { column: "PL-Date / PL-Date (copy)", rule: "Extract date and time of this run, written MM/DD/YYYY HHMM. ASSUMPTION based on the existing log." }
  ];

  /* ---------- small helpers ---------- */
  function norm(s) { return String(s == null ? "" : s).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim(); }
  function unwrap(s) {                                                         // ="317" (Excel keep-as-text) -> 317
    var t = norm(s), m = /^="([\s\S]*)"$/.exec(t);
    return m ? norm(m[1].replace(/""/g, '"')) : t;
  }
  function headerKey(s) { return norm(s).toLowerCase(); }
  function pad(n, w) { var s = String(n); while (s.length < (w || 2)) s = "0" + s; return s; }
  function isoDate(y, m, d) { return pad(y, 4) + "-" + pad(m) + "-" + pad(d); }
  function dayNum(y, m, d) { return Math.floor(Date.UTC(y, m - 1, d) / 86400000); }
  function fromDayNum(n) { var t = new Date(n * 86400000); return isoDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
  function parseDate(s) {                                                      // m/d/yyyy | yyyy-mm-dd [time] -> {iso, day} | null
    var t = unwrap(s), m, y, mo, d;
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/.exec(t))) { mo = +m[1]; d = +m[2]; y = +m[3]; }
    else if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(t))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else return null;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var n = dayNum(y, mo, d); if (fromDayNum(n) !== isoDate(y, mo, d)) return null;   // rejects 2/30/2026
    return { iso: isoDate(y, mo, d), day: n };
  }
  function parseIntStrict(s) { var t = unwrap(s); return /^-?\d+$/.test(t) && Math.abs(+t) <= 9007199254740991 ? +t : null; }
  function stamp(d) { return pad(d.getFullYear(), 4) + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds()); }
  function plDate(d) { return pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + "/" + pad(d.getFullYear(), 4) + " " + pad(d.getHours()) + pad(d.getMinutes()); }
  function contains(hay, needle) { return hay.toLowerCase().indexOf(String(needle).toLowerCase()) >= 0; }

  /* ---------- parse the export ---------- */
  function parseExport(text) {
    var p = Paste.parse(String(text == null ? "" : text)), rows = p.rows || [], warnings = [], hi = -1, i;
    for (i = 0; i < rows.length; i++) { if (rows[i].some(function (c) { return norm(c) !== ""; })) { hi = i; break; } }
    if (hi < 0) return { headers: [], rows: [], delimiter: p.delimiter, warnings: ["No data found. Paste the export (including its header row) or drop the CSV file."] };
    var headers = rows[hi].map(norm), last = headers.length;
    while (last > 0 && headers[last - 1] === "") last--;                       // the export ends with a header-less empty column
    headers = headers.slice(0, last);
    var body = [], blank = 0, long = 0, footers = [];
    for (i = hi + 1; i < rows.length; i++) {
      var r = rows[i];
      if (!r.some(function (c) { return norm(c) !== ""; })) { blank++; continue; }
      if (norm(r[0]).charAt(0) === "*" && r.slice(1).every(function (c) { return norm(c) === ""; })) { footers.push(norm(r[0])); continue; }   // "* 0 work items were removed due to policies"
      if (r.length > last && r.slice(last).some(function (c) { return norm(c) !== ""; })) long++;
      body.push(r.slice(0, last));
    }
    if (long) warnings.push(long + " row(s) have more cells than the header; extra cells were ignored.");
    return { headers: headers, rows: body, delimiter: p.delimiter, warnings: warnings, blankRows: blank, footers: footers };
  }

  /* ---------- clean ---------- */
  function clean(table, opts) {
    opts = opts || {};
    var now = opts.now instanceof Date ? opts.now : new Date();
    var backlogDays = opts.backlogDays != null ? +opts.backlogDays : 125;
    var tf = opts.boolStyle === "TF", seed = opts.seedState !== false;
    var phrases = (opts.attyPhrases || ["Attorney Fee Eligible", "Private Attorney - Fees Payable"]).map(norm).filter(Boolean);
    var attyEx = (opts.attyExcludeEp || [110, 10]).map(Number);
    var excl = opts.exclusions || {};
    var issues = [], overflow = 0;
    function issue(level, row, claim, code, msg) { if (issues.length >= MAX_ISSUES) { overflow++; return; } issues.push({ level: level, row: row, claimId: claim, code: code, message: msg }); }
    function B(f) { return f ? (tf ? "TRUE" : "Y") : (tf ? "FALSE" : "N"); }

    // map columns by normalised header
    var pos = {}, hmap = {}, missing = [], unmapped = [], k, c;
    (table.headers || []).forEach(function (h, i) { if (h && !(headerKey(h) in pos)) pos[headerKey(h)] = i; });
    COLUMNS.forEach(function (col) { if (col.kind === "source") { var i = pos[headerKey(col.header)]; if (i === undefined) missing.push(col.header); else hmap[col.name] = i; } });
    var used = {}; Object.keys(hmap).forEach(function (n) { used[hmap[n]] = 1; });
    (table.headers || []).forEach(function (h, i) { if (h && !used[i]) unmapped.push(h); });
    var blocked = REQUIRED.filter(function (n) { return hmap[n] === undefined; });
    var stats = { rowsIn: (table.rows || []).length, rowsOut: 0, skipped: 0, duplicates: 0, missingHeaders: missing, unmappedHeaders: unmapped, blankRows: table.blankRows || 0,
      neutralized: 0, blankSelfAuth: 0, staleDaysPending: 0 };
    if (blocked.length) {
      issue("error", null, null, "missing-columns", "The export is missing required column(s): " + blocked.join(", ") + ". Check that the header row was included.");
      return { records: [], columns: NAMES.slice(), issues: issues, stats: stats, asOf: null, rules: [], phraseMatches: {}, ids: [], ok: false };
    }
    missing.filter(function (h) { return REQUIRED.indexOf(h) < 0; }).forEach(function (h) { issue("warn", null, null, "missing-column", "Column \"" + h + "\" is not in the export; it is left blank."); });

    // pass 1: read + type each row, drop unusable ids, keep the LAST of duplicate ids (pandas drop_duplicates(keep="last"))
    var parsed = [], lastAt = {};
    (table.rows || []).forEach(function (r, ri) {
      var rowNo = ri + 2, rec = {}, id = parseIntStrict(r[hmap["Claim ID"]]);
      if (id === null) { stats.skipped++; issue("error", rowNo, null, "bad-claim-id", "Row " + rowNo + " skipped: Claim ID \"" + unwrap(r[hmap["Claim ID"]]) + "\" is not a number."); return; }
      COLUMNS.forEach(function (col) {
        if (col.kind !== "source") return;
        var raw = unwrap(r[hmap[col.name]] == null ? "" : r[hmap[col.name]]);
        if (col.type === "int") { if (raw === "") rec[col.name] = ""; else { var v = parseIntStrict(raw); if (v === null) { rec[col.name] = ""; issue("warn", rowNo, id, "bad-number", col.name + " \"" + raw + "\" is not a whole number; left blank."); } else rec[col.name] = v; } }
        else if (col.type === "date") { if (raw === "") rec[col.name] = ""; else { var d = parseDate(raw); if (!d) { rec[col.name] = ""; issue("warn", rowNo, id, "bad-date", col.name + " \"" + raw + "\" is not a recognised date; left blank."); } else rec[col.name] = d.iso; } }
        else rec[col.name] = raw;
      });
      lastAt[id] = parsed.length; parsed.push({ id: id, rec: rec, row: rowNo });
    });
    var rowsKept = [];
    parsed.forEach(function (p, i) { if (lastAt[p.id] === i) rowsKept.push(p); else { stats.duplicates++; issue("warn", p.row, p.id, "duplicate-claim", "Claim " + p.id + " appears more than once; the last occurrence was kept."); } });

    // as-of date = the export's own date: most common (Date of Claim + Days Pending); override with opts.asOf
    var asOf = null, asOfSource = "";
    if (opts.asOf) { var ao = parseDate(opts.asOf); if (ao) { asOf = ao.day; asOfSource = "entered by user"; } }
    if (asOf === null) {
      var tally = {}, best = null, bestN = 0;
      rowsKept.forEach(function (p) { var d = p.rec["Date of Claim"], dp = p.rec["Days Pending"]; if (d !== "" && dp !== "") { var n = parseDate(d).day + dp; tally[n] = (tally[n] || 0) + 1; } });
      Object.keys(tally).forEach(function (n) { n = +n; if (tally[n] > bestN || (tally[n] === bestN && n > best)) { best = n; bestN = tally[n]; } });
      if (best !== null) { asOf = best; asOfSource = "Date of Claim + Days Pending (" + bestN + " of " + rowsKept.length + " rows agree)"; }
      else { asOf = dayNum(now.getFullYear(), now.getMonth() + 1, now.getDate()); asOfSource = "run date (export has no usable Days Pending)"; issue("warn", null, null, "asof-fallback", "Could not infer the export date from the data; using today's date."); }
    }

    // pass 2: derived + seed columns
    var counts = { backlog: 0, bwn: 0, als: 0, homeless: 0, atty: 0, selfAuth: 0, excluded: 0, awaitingAward: 0, awaitingAuth: 0, unknownLifecycle: 0 };
    var phraseMatches = {}; phrases.forEach(function (p) { phraseMatches[p] = 0; });
    var stampNow = stamp(now), dateNow = stampNow.slice(0, 10), plNow = plDate(now), records = [], ids = [];
    rowsKept.forEach(function (p) {
      var rec = p.rec, id = p.id, out = {};
      var si = rec["Special Issues"], flash = rec["Veteran Flash"], ep = rec["EP Code"], life = rec["Lifecycle Phase"].toLowerCase();
      var doc = rec["Date of Claim"] === "" ? null : parseDate(rec["Date of Claim"]);
      var dm = doc ? asOf - doc.day : null;
      if (!doc) issue("warn", p.row, id, "no-doc", "No usable Date of Claim: PL_Backlog and Days Pending Meas left blank.");
      if (doc && rec["Days Pending"] !== "" && rec["Days Pending"] !== dm) stats.staleDaysPending++;
      var state = "", thr = "";
      if (life === "awaiting award") { state = "Award"; thr = "pendingAward"; counts.awaitingAward++; }
      else if (life === "awaiting authorization") { state = "PromAwaitAuth"; thr = "pendingAuthorization"; counts.awaitingAuth++; }
      else { counts.unknownLifecycle++; issue("warn", p.row, id, "lifecycle", "Lifecycle Phase \"" + rec["Lifecycle Phase"] + "\" is not Awaiting Award / Awaiting Authorization; PL_CurrentState and PL_Throughput left blank."); }
      var backlog = dm !== null && dm >= backlogDays;
      var bwn = ep === 335 || contains(si, "blue water navy");
      var als = contains(si, "amyotrophic") || contains(flash, "amyotrophic");
      var homeless = contains(flash.replace(/formerly\s+homeless/gi, " "), "homeless");
      var attyHit = false; phrases.forEach(function (ph) { if (contains(si, ph) || contains(flash, ph)) { phraseMatches[ph]++; attyHit = true; } });
      var atty = state === "PromAwaitAuth" && attyHit && attyEx.indexOf(ep) < 0;
      var sa = rec["Self Auth Eligible"].toLowerCase(); if (sa === "") stats.blankSelfAuth++;
      var selfAuth = sa === "yes", ex = Object.prototype.hasOwnProperty.call(excl, String(id));
      if (backlog) counts.backlog++; if (bwn) counts.bwn++; if (als) counts.als++; if (homeless) counts.homeless++; if (atty) counts.atty++; if (selfAuth) counts.selfAuth++; if (ex) counts.excluded++;
      COLUMNS.forEach(function (col) {
        var n = col.name, v = "";
        if (col.kind === "source") v = rec[n];
        else switch (n) {
          case "PL_InOrOut": v = ex ? "OUT" : "IN"; break;
          case "PL_BWN": v = B(bwn); break;
          case "PL_ALS": v = B(als); break;
          case "PL_AttyFeeAuth": v = B(atty); break;
          case "PL_Backlog": v = dm === null ? "" : B(backlog); break;
          case "PL_Homeless": v = B(homeless); break;
          case "Days Pending Meas": v = dm === null ? "" : dm; break;
          case "PL-Date": case "PL-Date (copy)": v = plNow; break;
          case "PL_Excluded": v = ex ? B(true) : (seed ? B(false) : ""); break;
          case "PL_ExcludedReason": v = ex ? norm(excl[String(id)]) : ""; break;
          default: if (col.kind === "seed" && seed) {
            if (n === "PL_AssignmentStatus") v = "pending";
            else if (n === "Month, Day, Year of PL_Date_Default") v = dateNow;
            else if (n === "PL_CurrentStatusTime") v = stampNow;
            else if (n === "PL_ReadyToAssign") v = rec["Ready to Assign"].toLowerCase() === "yes" ? "Y" : "N";
            else if (n === "PL_CurrentState") v = state;
            else if (n === "PL_Throughput") v = thr;
            else if (n === "PL_SelfAuth") v = B(selfAuth);
            else if (n === "PL_ReworkIndicated") v = B(false);
            else if (n === "PL_ReworkCount") v = 0;
            else if (n === "PL_Sensitive") v = 0;
          }
        }
        out[n] = v;
      });
      records.push(out); ids.push(id);
    });
    stats.rowsOut = records.length;
    stats.footers = (table.footers || []).slice();
    stats.neutralized = injectionCount(records);
    stats.footers.forEach(function (f) {
      var m = /(\d+)\s+work items? (?:was|were) removed/i.exec(f);
      if (m && +m[1] > 0) issue("warn", null, null, "policy-removed", m[1] + " work item(s) were removed from the export by policy (\"" + f + "\"). They cannot appear here, so they may show up as missing in the reconciliation.");
      else issue("info", null, null, "export-footer", "Export footer: " + f);
    });
    if (stats.staleDaysPending) issue("info", null, null, "stale-days-pending", stats.staleDaysPending + " row(s) have a Days Pending value that differs from (as-of date - Date of Claim); the computed value is used for PL_Backlog and Days Pending Meas.");
    if (stats.blankSelfAuth) issue("info", null, null, "blank-selfauth", stats.blankSelfAuth + " row(s) have a blank Self Auth Eligible; treated as No.");
    if (phrases.length && !Object.keys(phraseMatches).some(function (ph) { return phraseMatches[ph] > 0; })) issue("warn", null, null, "atty-phrases", "None of the attorney-fee phrases were found in Special Issues or Veteran Flash; PL_AttyFeeAuth is false for every claim. Check the phrase list.");
    if (overflow) issues.push({ level: "info", row: null, claimId: null, code: "overflow", message: overflow + " more issue(s) not listed." });

    var ruleRows = [
      { column: "PL_Backlog", matched: counts.backlog, how: "as-of " + fromDayNum(asOf) + " (" + asOfSource + "); true when days pending >= " + backlogDays },
      { column: "PL_BWN", matched: counts.bwn, how: "EP 335 or \"Blue Water Navy\" in Special Issues" },
      { column: "PL_ALS", matched: counts.als, how: "\"Amyotrophic\" in Special Issues or Veteran Flash" },
      { column: "PL_Homeless", matched: counts.homeless, how: "\"Homeless\" in Veteran Flash after removing \"Formerly Homeless\"" },
      { column: "PL_AttyFeeAuth", matched: counts.atty, how: "Awaiting Authorization + phrase (" + phrases.join(" | ") + ") + EP not in " + attyEx.map(function (e) { return pad(e, 3); }).join(", ") },
      { column: "PL_SelfAuth", matched: counts.selfAuth, how: "Self Auth Eligible = Yes (new claims only)" },
      { column: "PL_Excluded", matched: counts.excluded, how: "claim is on the exclusion list" }
    ];
    return { records: records, columns: NAMES.slice(), issues: issues, stats: stats, counts: counts, asOf: { date: fromDayNum(asOf), source: asOfSource },
      rules: ruleRows, phraseMatches: phraseMatches, ids: ids, ok: true, options: { backlogDays: backlogDays, boolStyle: tf ? "TF" : "YN", seedState: seed, attyPhrases: phrases, attyExcludeEp: attyEx } };
  }

  function run(text, opts) { var t = parseExport(text), r = clean(t, opts); r.parseWarnings = t.warnings; r.delimiter = t.delimiter; return r; }

  /* ---------- id lists and reconciliation ---------- */
  function normalizeStatus(s) {
    var k = norm(s).toLowerCase().replace(/[^a-z]/g, "");
    if (k === "closed" || k === "close") return "Closed";
    if (k === "continuedatauth" || k === "continuedatauthorization" || k === "continuedauth" || k === "continueatauth" || k === "caa") return "Continued at Auth";
    if (k === "deferred" || k === "defer") return "Deferred";
    if (k === "returned" || k === "return") return "Returned";
    return null;
  }
  function parseList(text, o) {
    o = o || {};                                                               // {noStatus:true}: 2nd+ cells are a free-text note (exclusion reasons)
    var p = Paste.parse(String(text == null ? "" : text)), entries = [], issues = [], seen = {};
    (p.rows || []).forEach(function (row, i) {
      var cells = row.map(unwrap); if (!cells.some(function (c) { return c !== ""; })) return;
      if (cells.length === 1 && /[\s,;|]/.test(cells[0])) { var toks = cells[0].split(/[\s,;|]+/).filter(Boolean); cells = o.noStatus ? [toks[0], toks.slice(1).join(" ")] : (toks.length > 2 ? [toks[0], toks[1], toks.slice(2).join(" ")] : toks); }   // "id status note" on one line, any separator
      var idText = cells[0];
      if (!/^\d+$/.test(idText)) { if (i === 0 || entries.length === 0 && !/\d{5,}/.test(idText)) return; issues.push("Line " + (i + 1) + " skipped: \"" + idText + "\" is not a claim id."); return; }
      var id = +idText, status = !o.noStatus && cells[1] ? normalizeStatus(cells[1]) : null;
      if (!o.noStatus && cells[1] && !status) issues.push("Claim " + id + ": status \"" + cells[1] + "\" is not one of " + STATUSES.join(", ") + ".");
      if (seen[id] !== undefined) { issues.push("Claim " + id + " is listed more than once; the last line wins."); entries[seen[id]] = null; }
      seen[id] = entries.length;
      entries.push({ id: id, status: status, note: o.noStatus ? cells.slice(1).join(" ").trim() : cells.slice(2).join(" ").trim(), rawStatus: o.noStatus ? "" : (cells[1] || "") });
    });
    return { entries: entries.filter(Boolean), issues: issues };
  }
  function reconcile(o) {
    o = o || {};
    var ids = o.ids || [], prior = o.prior || null, conf = {}, inExport = {}, manual = o.manual || {};
    ids.forEach(function (i) { inExport[i] = 1; });
    (o.confirmations || []).forEach(function (e) { if (e.status) conf[e.id] = { status: e.status, note: e.note || "", source: "list" }; });
    Object.keys(manual).forEach(function (k) { var s = manual[k] && normalizeStatus(manual[k]); if (s) conf[k] = { status: s, note: (conf[k] && conf[k].note) || "", source: "manual" }; else if (conf[k] && conf[k].source === "manual") delete conf[k]; });
    var res = { available: !!prior, counts: { prior: 0, stillInQueue: 0, newClaims: 0, missing: 0, confirmed: 0, unresolved: 0, conflicts: 0, unknown: 0, inExport: ids.length, byStatus: {} },
      missing: [], conflicts: [], unknown: [], reconciled: false, equation: "" };
    STATUSES.forEach(function (s) { res.counts.byStatus[s] = 0; });
    var priorSet = {};
    if (prior) {
      var seenP = {}; prior.forEach(function (i) { if (!seenP[i]) { seenP[i] = 1; priorSet[i] = 1; } });
      var list = Object.keys(priorSet).map(Number).sort(function (a, b) { return a - b; });
      res.counts.prior = list.length;
      list.forEach(function (i) {
        if (inExport[i]) res.counts.stillInQueue++;
        else { var c = conf[i]; res.missing.push({ id: i, status: c ? c.status : null, note: c ? c.note : "", source: c ? c.source : "needs review" }); res.counts.missing++; if (c) { res.counts.confirmed++; res.counts.byStatus[c.status]++; } else res.counts.unresolved++; }
      });
      ids.forEach(function (i) { if (!priorSet[i]) res.counts.newClaims++; });
    }
    Object.keys(conf).forEach(function (k) {
      var i = +k, c = conf[k];
      if (inExport[i] && c.status === "Closed") { res.conflicts.push({ id: i, status: c.status, note: c.note, message: "Marked Closed but still in the export." }); res.counts.conflicts++; }
      else if (prior && !priorSet[i] && !inExport[i]) { res.unknown.push({ id: i, status: c.status, note: c.note, message: "Not in the prior active list or the export." }); res.counts.unknown++; }
    });
    if (prior) {
      res.equation = res.counts.prior + " prior active = " + res.counts.stillInQueue + " still in queue + " + res.counts.confirmed + " confirmed (" +
        STATUSES.map(function (s) { return res.counts.byStatus[s] + " " + s; }).join(", ") + ") + " + res.counts.unresolved + " needing review";
      res.reconciled = res.counts.prior > 0 && res.counts.unresolved === 0 && res.counts.conflicts === 0;
    }
    return res;
  }

  /* ---------- serialisation ---------- */
  function isRisky(v) { return typeof v === "string" && /^[=+\-@]/.test(v); }
  function injectionCount(records) { var n = 0; (records || []).forEach(function (r) { NAMES.forEach(function (c) { if (isRisky(r[c])) n++; }); }); return n; }
  function cell(v, sep) {
    if (v === null || v === undefined || v === "") return "";
    if (typeof v === "number") return String(v);
    var s = String(v); if (isRisky(s)) s = "'" + s;                           // stops Excel treating pasted text as a formula
    return (s.indexOf(sep) >= 0 || /["\r\n]/.test(s)) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toDelimited(records, sep, nl, o) {
    o = o || {}; var lines = [];
    if (o.header !== false) lines.push(NAMES.map(function (n) { return cell(n, sep); }).join(sep));
    (records || []).forEach(function (r) { lines.push(NAMES.map(function (n) { return cell(r[n], sep); }).join(sep)); });
    return lines.join(nl);
  }
  function toTSV(records, o) { return toDelimited(records, "\t", "\n", o); }                      // clipboard for Excel / Excel Online
  function toCSV(records, o) { var t = toDelimited(records, ",", "\r\n", o); return t ? t + "\r\n" : t; }
  function toJSON(records) { return JSON.stringify(records || [], null, 2); }

  function flowNotes(result) {
    var by = function (k) { return COLUMNS.filter(function (c) { return c.kind === k; }).map(function (c) { return c.name; }); };
    return {
      tool: "rh-plex", version: VERSION, key: "Claim ID",
      refreshOnUpdate: by("source").concat(by("derived")),
      insertOnly: by("seed"),
      inputListOnly: by("input"),
      flowOwned: by("flow"),
      notes: [
        "Update branch: overwrite only refreshOnUpdate columns. Never overwrite insertOnly or flowOwned columns on an existing claim.",
        "inputListOnly: apply PL_Excluded / PL_ExcludedReason / PL_InOrOut on update only when PL_Excluded is true (Y/TRUE).",
        "PL_AttyFeeAuth uses the seeded state; if the flow has advanced PL_CurrentState, recompute it from the stored state.",
        "Claims in the prior-active list but absent from the export are reported by the reconciliation panel, not changed by this file."
      ],
      options: result && result.options || null, asOf: result && result.asOf || null
    };
  }

  RH.register({ name: "rh-plex", version: VERSION, deps: ["rh-core", "rh-paste"],
    api: { COLUMNS: COLUMNS, RULES: RULES, STATUSES: STATUSES, REQUIRED: REQUIRED, parseExport: parseExport, clean: clean, run: run, parseList: parseList,
      normalizeStatus: normalizeStatus, reconcile: reconcile, toTSV: toTSV, toCSV: toCSV, toJSON: toJSON, injectionCount: injectionCount, flowNotes: flowNotes,
      _unwrap: unwrap, _parseDate: parseDate } });
})(typeof window !== "undefined" ? window : globalThis);
