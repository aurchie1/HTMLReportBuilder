// Node runner: node tests/test_calendar.js   (DOM section needs jsdom, same as dom_m4.node.js; skipped with a note if missing)
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const dir = path.join(__dirname, "..", "components"), FILES = ["rh-core.js", "rh-frame.js", "rh-calendar.js"];
for (const f of FILES) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const RH = globalThis.RH, F = RH.get("rh-frame"), C = RH.get("rh-calendar");
const D = (s) => Date.parse(s + (s.length === 10 ? "T00:00:00Z" : "Z")), DAY = 86400000;

// dates are UTC days
assert.strictEqual(C.dayKey(D("2026-11-27T23:59:59")), "2026-11-27");
assert.strictEqual(C.weekStart(D("2026-11-27T15:00:00")), D("2026-11-23"));        // Friday -> Monday
assert.strictEqual(C.weekStart(D("2026-11-27"), 0), D("2026-11-22"));             // Sunday start
assert.strictEqual(C.weekStart(D("2026-11-23"), 1), D("2026-11-23"));             // already on week start
assert.strictEqual(C.addMonths(D("2026-01-31"), 1), D("2026-02-01"));             // clamps to day 1, no overflow into March

// month range covers whole weeks; Feb 2026 starts on a Sunday -> Mon-start grid begins Jan 26
let r = C.range("month", D("2026-02-14"));
assert.strictEqual(r.start, D("2026-01-26")); assert.strictEqual(r.end, D("2026-03-02"));
assert.strictEqual(r.days.length, 35); assert.strictEqual(r.title, "February 2026");
assert.strictEqual(C.range("month", D("2026-02-14"), { weekStart: 0 }).days.length, 28);   // Feb 2026 fits exactly 4 Sun-start weeks
assert.strictEqual(C.range("month", D("2026-08-10")).days.length, 42);                     // Aug 2026: 6 rows
r = C.range("week", D("2026-11-27"));
assert.strictEqual(r.days.length, 7); assert.strictEqual(r.title, "Nov 23 – 29, 2026");
assert.strictEqual(C.range("week", D("2026-12-02")).title, "Nov 30 – Dec 6, 2026");
assert.strictEqual(C.range("week", D("2026-12-30")).title, "Dec 28, 2026 – Jan 3, 2027");
assert.throws(() => C.range("year", 0), /month' or 'week/);

// bucket: multi-day spans, midnight end is exclusive, clipped to range, sorted by start
const evs = [
  { start: D("2026-11-24T09:00:00"), title: "b" },
  { start: D("2026-11-24T08:00:00"), title: "a" },
  { start: D("2026-11-20"), end: D("2026-11-25"), title: "span" },                 // ends at midnight -> last day is the 24th
  { start: D("2026-11-29T22:00:00"), end: D("2026-11-30T02:00:00"), title: "overnight" },
  { start: NaN, title: "bad" }, null
];
const wk = C.range("week", D("2026-11-25")), b = C.bucket(evs, wk.start, wk.end);
assert.deepStrictEqual(b["2026-11-24"].map(e => e.title), ["span", "a", "b"]);
assert.deepStrictEqual(b["2026-11-23"].map(e => e.title), ["span"]);              // clipped start, still shown
assert.strictEqual(b["2026-11-25"], undefined);
assert.deepStrictEqual(b["2026-11-29"].map(e => e.title), ["overnight"]);
assert.strictEqual(b["2026-11-30"], undefined);                                   // outside the week
assert.strictEqual(Object.keys(C.bucket([{ start: 0, end: 1e13 }], 0, 1e13)).length, 366);   // runaway spans capped

// aggregate + intensity
const agg = C.bucket([{ start: D("2026-11-02"), value: 4 }, { start: D("2026-11-02"), value: 6 }, { start: D("2026-11-03") }, { start: D("2026-11-04"), value: -2 }], D("2026-11-01"), D("2026-12-01"));
assert.deepStrictEqual(C.aggregate(agg, "count"), { "2026-11-02": 2, "2026-11-03": 1, "2026-11-04": 1 });
assert.deepStrictEqual(C.aggregate(agg, "sum"), { "2026-11-02": 10, "2026-11-04": -2 });   // day without values omitted
assert.strictEqual(C.aggregate(agg, "mean")["2026-11-02"], 5);
assert.strictEqual(C.aggregate(agg, "max")["2026-11-02"], 6);
assert.throws(() => C.aggregate(agg, "median"), /agg must be/);
let sc = C.intensity({ a: 2, b: 10 });
assert.strictEqual(sc.lo, 0); assert.strictEqual(sc.of(5), 0.5); assert.strictEqual(sc.of(null), 0);
sc = C.intensity({ a: -2, b: 10 }); assert.strictEqual(sc.lo, -2); assert.strictEqual(sc.of(4), 0.5);
assert.strictEqual(C.intensity({ a: 3 }).of(3), 1);

// upcoming: in-progress events count, finished/far ones don't
const now = D("2026-11-27T12:00:00");
const up = C.upcoming([
  { start: D("2026-11-28"), title: "tomorrow" }, { start: D("2026-11-26"), title: "past" },
  { start: D("2026-11-26"), end: D("2026-11-28"), title: "ongoing" }, { start: D("2027-01-20"), title: "far" },
  { start: D("2026-11-27T13:00:00"), title: "later today" }
], now, { days: 14 });
assert.deepStrictEqual(up.map(e => e.title), ["ongoing", "later today", "tomorrow"]);
assert.strictEqual(C.upcoming(up, now, { limit: 1 }).length, 1);

// fromFrame
const fr = F.fromObject({
  when: [D("2026-11-02T09:30:00"), null, D("2026-11-05")], until: [null, null, D("2026-11-07")],
  what: ["Standup", "x", null], amt: [3, 4, 5], dept: ["Ops", "Ops", "Eng"]
}, { when: "datetime", until: "datetime", what: "text", amt: "int", dept: "category" });
const fe = C.fromFrame(fr, { date: "when", end: "until", label: "what", value: "amt", category: "dept" });
assert.strictEqual(fe.length, 2);                                                 // missing date skipped
assert.deepStrictEqual(fe[0], { start: D("2026-11-02T09:30:00"), row: 0, value: 3, category: "Ops", title: "Standup" });
assert.strictEqual(fe[1].title, "Eng"); assert.strictEqual(fe[1].end, D("2026-11-07")); assert.strictEqual(fe[1].row, 2);
assert.throws(() => C.fromFrame(fr, { date: "amt" }), /must be datetime/);
assert.throws(() => C.fromFrame(fr, {}), /'date' binding/);

// panel anchor: live data opens on today, stale data opens on its last date
assert.strictEqual(C.anchorFor([{ start: D("2026-11-01") }, { start: D("2026-12-01") }], now), now);
assert.strictEqual(C.anchorFor([{ start: D("2025-01-01") }, { start: D("2025-03-01") }], now), D("2025-03-01"));
assert.strictEqual(C.anchorFor([], now), now);
console.log("PASS rh-calendar pure");

// ---- DOM ----
let JSDOM; try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("SKIP rh-calendar DOM (jsdom not installed: npm i jsdom)"); process.exit(0); }
const dom = new JSDOM("<!doctype html><div id=c></div><div id=p></div>", { runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
for (const f of FILES) w.eval(fs.readFileSync(path.join(dir, f), "utf8"));
const WC = w.RH.get("rh-calendar"), el = w.document.getElementById("c"), picked = [], views = [];
const key = (target, k) => target.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true }));
const cell = (t) => el.querySelector(".cell[data-t='" + t + "']");
const h = WC.render(el, { events: evs.concat([{ start: D("2026-11-24T10:00:00"), title: "c", category: "Eng" }, { start: D("2026-11-24T11:00:00"), title: "<img src=x onerror=alert(1)>" }]),
  date: D("2026-11-24"), now, showUpcoming: true, onSelect: (t, es) => picked.push([t, es.length]), onView: v => views.push(v) });
const calCss = w.document.getElementById("rh-calendar-css").textContent;
assert.match(calCss, /\.rh-cal \.grid\{[^}]*max-height:min\(70vh,640px\);overflow:auto/);
assert.match(calCss, /\.rh-cal \.wd\{position:sticky/);
assert.strictEqual(el.querySelectorAll(".cell").length, 42);                      // Nov 1 2026 is a Sunday: Mon-start grid Oct 26 .. Dec 6
assert.strictEqual(el.querySelector("h3").textContent, "November 2026");
assert.strictEqual(el.querySelector(".cell.today").getAttribute("data-t"), String(D("2026-11-27")));
assert.strictEqual(el.querySelectorAll(".cell.out").length, 12);                  // Oct 26-31 + Dec 1-6
const c24 = cell(D("2026-11-24"));
assert.strictEqual(c24.querySelectorAll(".ev").length, 3);                        // maxPerDay
assert.strictEqual(c24.querySelector(".more").textContent, "+2 more");
assert.match(c24.getAttribute("aria-label"), /Tue November 24, 2026: 5 events/);
assert.strictEqual(el.querySelector("img"), null);                                // titles are escaped
assert.strictEqual(c24.tabIndex, 0);
assert.ok(el.querySelector(".side li"));                                          // upcoming list rendered
// keyboard: right arrow moves focus within the month; PageDown changes month; Enter selects
key(c24, "ArrowRight"); assert.strictEqual(h.state().focus, D("2026-11-25")); assert.strictEqual(w.document.activeElement, cell(D("2026-11-25")));
key(cell(D("2026-11-25")), "End"); assert.strictEqual(h.state().focus, D("2026-11-29"));
key(cell(D("2026-11-29")), "ArrowDown"); assert.strictEqual(el.querySelector("h3").textContent, "December 2026");
key(cell(D("2026-12-06")), "Enter"); assert.deepStrictEqual(picked, [[D("2026-12-06"), 0]]);
assert.strictEqual(cell(D("2026-12-06")).getAttribute("aria-selected"), "true");
// toolbar
el.querySelector("[data-act=prev]").click(); assert.strictEqual(h.state().title, "November 2026");
el.querySelector("[data-view=week]").click(); assert.deepStrictEqual(views, ["week"]);
assert.strictEqual(el.querySelectorAll(".cell").length, 7); assert.ok(el.classList.contains("week"));
h.goTo(D("2026-11-24")); assert.strictEqual(cell(D("2026-11-24")).querySelectorAll(".ev").length, 5);   // week view shows all
el.querySelector("[data-act=next]").click(); assert.strictEqual(h.state().title, "Nov 30 – Dec 6, 2026");
el.querySelector("[data-act=today]").click(); assert.strictEqual(h.state().start, D("2026-11-23"));
// heat mode
h.update({ mode: "heat", agg: "sum", view: "month", events: [{ start: D("2026-11-02"), value: 2 }, { start: D("2026-11-03"), value: 8 }] });
const hc = cell(D("2026-11-03"));
assert.strictEqual(hc.querySelector(".hv").textContent.replace(/\s/g, ""), "8");
assert.strictEqual(parseFloat(hc.querySelector(".heat").style.opacity), 0.9);
assert.match(cell(D("2026-11-04")).getAttribute("aria-label"), /no data/);
assert.ok(el.querySelector(".legend"));
assert.throws(() => h.setView("day"), /month' or 'week/);
h.destroy(); assert.strictEqual(el.innerHTML, ""); assert.ok(!el.classList.contains("rh-cal"));
console.log("PASS rh-calendar DOM");

// panel adapter: registers itself into rh-panels when loaded after it (build ORDER), autobinds a datetime column
const dom2 = new JSDOM("<!doctype html><div id=p></div>", { runScripts: "outside-only", pretendToBeVisual: true }), w2 = dom2.window;
for (const f of ["rh-core", "rh-math", "rh-frame", "rh-describe", "rh-chart", "rh-values", "rh-kpi", "rh-narrative", "rh-bind", "rh-panels", "rh-calendar"]) w2.eval(fs.readFileSync(path.join(dir, f + ".js"), "utf8"));
const P2 = w2.RH.get("rh-panels"), F2 = w2.RH.get("rh-frame");
assert.ok(P2.list().some(i => i.component === "rh-calendar"));
const pf = F2.fromObject({ day: [D("2026-11-02"), D("2026-11-02"), D("2026-11-09")], n: [1, 2, 3] }, { day: "datetime", n: "int" });
const updates = [], pbody = w2.document.getElementById("p");
const ph = P2.render({ id: "calendar-1", component: "rh-calendar", options: P2.defaults("rh-calendar").options, bindings: {} }, pbody,
  { update: (id, patch) => updates.push(patch) }, { getFrame: () => pf, columns: () => pf.cols.map(c => ({ name: c.name, type: c.type })) });
assert.strictEqual(updates[0].bindings.date, "day");
assert.strictEqual(pbody.querySelector(".rh-cal h3").textContent, "November 2026");   // stale data opens on its last date
assert.strictEqual(pbody.querySelector(".cell[data-t='" + D("2026-11-02") + "']").querySelectorAll(".ev").length, 2);
pbody.querySelector(".rh-cal [data-view=week]").click();
assert.strictEqual(updates[updates.length - 1].options.view, "week");                // view toggle persists to panel options
ph.destroy();
console.log("PASS rh-calendar panel");
console.log("\nall rh-calendar tests passed");
