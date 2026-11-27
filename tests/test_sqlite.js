// Node runner: node tests/test_sqlite.js   (Node 22.5+ for the refresh-script part; DOM part needs jsdom, skipped with a note if missing)
const fs = require("fs"), vm = require("vm"), path = require("path"), os = require("os"), assert = require("assert"), cp = require("child_process");
const root = path.join(__dirname, ".."), dir = path.join(root, "components"), FILES = ["rh-core.js", "rh-config.js", "rh-package.js", "rh-sqljs.js", "rh-sqlite.js"];
for (const f of FILES) vm.runInThisContext(fs.readFileSync(path.join(dir, f), "utf8"), { filename: f });
const RH = globalThis.RH, Sq = RH.get("rh-sqlite"), Cfg = RH.get("rh-config"), Pkg = RH.get("rh-package");
const XSS = "<img src=x onerror=alert(1)>";

(async () => {
  // ---- pure ----
  assert.strictEqual(Sq.checkQuery("  select * from t ; "), "select * from t");
  assert.strictEqual(Sq.checkQuery("-- top\nWITH a AS (SELECT 1) SELECT * FROM a;"), "-- top\nWITH a AS (SELECT 1) SELECT * FROM a");
  assert.strictEqual(Sq.checkQuery("select 'a;b', \"x;y\" from t"), "select 'a;b', \"x;y\" from t");      // ; inside literals is fine
  assert.strictEqual(Sq.checkQuery("select 'it''s' /* ; */"), "select 'it''s' /* ; */");
  for (const [q, re] of [["", /Enter a query/], ["delete from t", /read-only/], ["select 1; drop table t", /one statement/], ["pragma table_info(t)", /read-only/],
    ["with a as (select 1) delete from t", /read-only/], ["select 'oops", /Unclosed quote/], ["attach 'x.db' as y", /read-only/]]) assert.throws(() => Sq.checkQuery(q), re, q);
  assert.strictEqual(Sq.quoteIdent('we"ird'), '"we""ird"');
  assert.deepStrictEqual(Sq.parseConnection("C:\\data\\shop.db"), { path: "C:\\data\\shop.db" });
  assert.deepStrictEqual(Sq.parseConnection("Data Source=C:\\data\\shop.db;Version=3;"), { path: "C:\\data\\shop.db" });
  assert.deepStrictEqual(Sq.parseConnection('Filename="/srv/my shop.db"'), { path: "/srv/my shop.db" });
  assert.deepStrictEqual(Sq.parseConnection("file:///C:/data/my%20shop.db?mode=ro"), { path: "C:/data/my shop.db" });
  assert.deepStrictEqual(Sq.parseConnection("sqlite:///home/me/shop.db"), { path: "home/me/shop.db" });
  assert.throws(() => Sq.parseConnection("Server=sql01;Database=Sales;Trusted_Connection=True;"), /server database/);
  assert.throws(() => Sq.parseConnection("Version=3;"), /No 'Data Source='/);
  assert.throws(() => Sq.parseConnection(" "), /empty/);
  assert.strictEqual(Sq.toCSV({ names: ["a", "b,c"], rows: [[1, 'say "hi"'], [null, new Uint8Array(3)], [" pad", "x\ny"]] }), 'a,"b,c"\n1,"say ""hi"""\n,[blob 3 bytes]\n" pad","x\ny"\n');
  assert.ok(Sq.isSqliteName("Shop.SQLITE3") && Sq.isSqliteName("a.db") && !Sq.isSqliteName("a.csv"));
  assert.ok(!Sq.isSqlite(new TextEncoder().encode("id,name\n1,a\n")) && !Sq.isSqlite(new Uint8Array(3)));
  console.log("PASS rh-sqlite pure");

  // ---- embedded engine: real SQL over an in-memory copy, read-only ----
  const SQL = await RH.get("rh-sqljs").init(); assert.strictEqual(SQL, await RH.get("rh-sqljs").init(), "engine compiled once");
  const mk = new SQL.Database();
  mk.run(`CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT, tier INT); CREATE TABLE orders(id INTEGER, cust INTEGER, amount REAL, pic BLOB);
          INSERT INTO customers VALUES (1,'Ann',1),(2,'${XSS}',2),(3,NULL,1); INSERT INTO orders VALUES (10,1,5.5,NULL),(11,1,4.5,x'0102'),(12,3,7,NULL);
          CREATE VIEW totals AS SELECT c.name, sum(o.amount) AS total FROM customers c JOIN orders o ON o.cust = c.id GROUP BY c.id;`);
  const bytes = mk.export(); mk.close();
  assert.ok(Sq.isSqlite(bytes));
  const db = await Sq.open(bytes), tables = db.tables();
  assert.deepStrictEqual(tables.map(t => [t.name, t.kind, t.rows]), [["customers", "table", 3], ["orders", "table", 3], ["totals", "view", 2]]);
  assert.deepStrictEqual(tables[0].columns, [{ name: "id", type: "INTEGER" }, { name: "name", type: "TEXT" }, { name: "tier", type: "INT" }]);
  let r = db.query("SELECT c.name, sum(o.amount) AS total FROM customers c LEFT JOIN orders o ON o.cust = c.id GROUP BY c.id ORDER BY c.id");
  assert.deepStrictEqual(r, { names: ["name", "total"], rows: [["Ann", 10], [XSS, null], [null, 7]], more: false });
  r = db.query("select * from orders order by id", { limit: 2 }); assert.strictEqual(r.rows.length, 2); assert.strictEqual(r.more, true); assert.ok(r.rows[1][3] instanceof Uint8Array);
  assert.deepStrictEqual(db.query("select * from customers where 0").names, ["id", "name", "tier"]);       // empty result keeps columns
  assert.throws(() => db.query("delete from customers"), /read-only/);
  assert.throws(() => db.query("select * from nope"), /no such table/);
  db.close();
  await assert.rejects(Sq.open(new TextEncoder().encode("a,b\n")), /Not a SQLite database/);
  console.log("PASS rh-sqlite engine");

  // ---- tools/refresh_sqlite.js on an exported folder ----
  let sqliteOk = true; try { require("node:sqlite"); } catch (e) { sqliteOk = false; console.log("SKIP refresh script (needs Node 22.5+)"); }
  if (sqliteOk) {
    const { DatabaseSync } = require("node:sqlite"), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rh-sqlite-")), rep = path.join(tmp, "Report"), script = path.join(root, "tools", "refresh_sqlite.js");
    const shop = path.join(tmp, "shop.db"), other = path.join(tmp, "other.db");
    for (const [p, n] of [[shop, 3], [other, 1]]) { const d = new DatabaseSync(p); d.exec("CREATE TABLE customers(id INTEGER, name TEXT)"); for (let i = 1; i <= n; i++) d.prepare("INSERT INTO customers VALUES (?, ?)").run(i, i === 2 ? 'Bo, "B"' : "c" + i); d.close(); }
    const m = Cfg.defaults({ title: "SQLite refresh test" });
    m.data.push({ id: "data", file: "data/data.csv", ingest: { types: {} }, sqlite: { db: "shop.db", query: "SELECT id, name FROM customers ORDER BY id" } });
    m.data.push({ id: "plain", file: "data/plain.csv", ingest: { types: {} }, join: { on: [{ left: "id", right: "id" }], how: "left" } });
    assert.ok(Cfg.validate(m).ok, Cfg.validate(m).errors.join("; "));
    const old = Pkg.buildFiles({ manifest: m, files: { "data/data.csv": RH.utf8("id,name\n1,stale\n"), "data/plain.csv": RH.utf8("id,x\n1,9\n") } });
    for (const [k, b] of Object.entries(old)) { fs.mkdirSync(path.dirname(path.join(rep, k)), { recursive: true }); fs.writeFileSync(path.join(rep, k), b); }
    fs.writeFileSync(path.join(rep, "report.html"), "<!doctype html>untouched");
    const run = (...a) => cp.spawnSync(process.execPath, [script, rep, ...a], { encoding: "utf8" });
    let out = run("--dry-run"); assert.strictEqual(out.status, 0, out.stderr); assert.match(out.stdout, /ok {3}data: \? -> 3 rows/); assert.match(fs.readFileSync(path.join(rep, "data/data.csv"), "utf8"), /stale/);
    out = run(); assert.strictEqual(out.status, 0, out.stderr);                                   // finds ../shop.db by name
    const csv = 'id,name\n1,c1\n2,"Bo, ""B"""\n3,c3\n';
    assert.strictEqual(fs.readFileSync(path.join(rep, "data/data.csv"), "utf8"), csv);
    const disk = {}; (function walk(d, rel) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, rel + e.name + "/"); else disk[rel + e.name] = new Uint8Array(fs.readFileSync(p)); } })(rep, "");
    const back = Pkg.parseFiles(disk, { mirrors: {} }), mf = back.pkg.manifest;
    assert.deepStrictEqual(back.problems.filter(p => p.level !== "info"), [], "sha256 and manifest consistent after refresh");
    assert.strictEqual(mf.data[0].rows, 3); assert.strictEqual(mf.data[0].sqlite.query, "SELECT id, name FROM customers ORDER BY id"); assert.strictEqual(mf.data[1].join.how, "left");
    const mirror = fs.readFileSync(path.join(rep, "data/data.rhdata.js"), "utf8"); assert.strictEqual(RH.unutf8(RH.b64decode(JSON.parse(mirror.slice(mirror.indexOf("=", mirror.indexOf("]")) + 1, -2)).b64)), csv);
    assert.match(fs.readFileSync(path.join(rep, "manifest.js"), "utf8"), /"rows": ?3/);
    assert.strictEqual(fs.readFileSync(path.join(rep, "report.html"), "utf8"), "<!doctype html>untouched");
    assert.strictEqual(fs.readFileSync(path.join(rep, "data/plain.csv"), "utf8"), "id,x\n1,9\n");
    out = run("--connection", "data=Data Source=" + other + ";Version=3;"); assert.strictEqual(out.status, 0, out.stderr);   // per-source connection string wins
    assert.strictEqual(fs.readFileSync(path.join(rep, "data/data.csv"), "utf8"), "id,name\n1,c1\n");
    out = run("--connection", path.join(tmp, "missing.db")); assert.strictEqual(out.status, 1); assert.match(out.stderr, /database not found/);
    assert.strictEqual(fs.readFileSync(path.join(rep, "data/data.csv"), "utf8"), "id,name\n1,c1\n", "failed refresh leaves data alone");
    const bad = JSON.parse(fs.readFileSync(path.join(rep, "manifest.json"), "utf8")); bad.data[0].sqlite.query = "DELETE FROM customers"; fs.writeFileSync(path.join(rep, "manifest.json"), JSON.stringify(bad));
    out = run(); assert.strictEqual(out.status, 1); assert.match(out.stderr, /read-only/);
    const d = new DatabaseSync(shop); assert.strictEqual(d.prepare("select count(*) n from customers").get().n, 3); d.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log("PASS refresh_sqlite script");
  }

  // ---- dialog (jsdom) ----
  let JSDOM; try { ({ JSDOM } = require("jsdom")); } catch (e) { console.log("SKIP rh-sqlite DOM (jsdom not installed: npm i jsdom)"); return; }
  const dom = new JSDOM("<!doctype html><body></body>", { runScripts: "outside-only", pretendToBeVisual: true }), w = dom.window;
  for (const f of ["rh-core.js", "rh-ui.js", "rh-sqljs.js", "rh-sqlite.js"]) w.eval(fs.readFileSync(path.join(dir, f), "utf8"));
  const WS = w.RH.get("rh-sqlite"), doc = w.document;
  const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw new Error("timeout"); await new Promise(r => setTimeout(r, 20)); } };
  let p = WS.dialog({ name: "shop.db", bytes: new w.Uint8Array(bytes) });
  await waitFor(() => doc.querySelector(".rh-sql"));
  const box = doc.querySelector(".rh-sql"), ta = box.querySelector("textarea"), st = box.querySelector("[data-a=st]"), use = box.querySelector("[data-a=use]"), er = box.querySelector(".er"), cn = box.querySelector("input");
  assert.strictEqual(ta.value, 'SELECT * FROM "customers"'); assert.strictEqual(st.textContent, "3 rows × 3 columns"); assert.ok(!use.disabled);
  assert.ok(!box.querySelector("img"), "cell values are escaped"); assert.strictEqual(box.querySelectorAll("tbody tr").length, 3);
  assert.deepStrictEqual([...box.querySelectorAll("[data-t]")].map(b => b.textContent), ["customers  3 rows", "orders  3 rows", "totals view 2 rows"]);
  box.querySelector("[data-t='2']").click(); assert.strictEqual(ta.value, 'SELECT * FROM "totals"'); assert.strictEqual(st.textContent, "2 rows × 2 columns");
  ta.value = "delete from orders"; ta.dispatchEvent(new w.Event("input")); assert.ok(use.disabled, "editing invalidates the last result");
  box.querySelector("[data-a=run]").click(); assert.match(er.textContent, /read-only/); assert.ok(use.disabled);
  ta.value = "select id, amount from orders where amount > 5 order by id"; ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
  assert.strictEqual(er.textContent, ""); assert.strictEqual(st.textContent, "2 rows × 2 columns");
  cn.value = "Server=sql01;Database=x"; use.click(); assert.match(er.textContent, /server database/); assert.ok(doc.querySelector(".rh-sql"), "stays open on a bad connection string");
  cn.value = "Data Source=C:\\data\\shop.db"; use.click();
  let res = await p; assert.ok(!doc.querySelector(".rh-sql"), "closed");
  assert.strictEqual(res.query, "select id, amount from orders where amount > 5 order by id"); assert.strictEqual(res.connection, "Data Source=C:\\data\\shop.db");
  assert.strictEqual(res.file.name, "shop.csv"); assert.strictEqual(await res.file.text(), "id,amount\n10,5.5\n12,7\n");
  p = WS.dialog({ name: "shop.db", bytes: new w.Uint8Array(bytes), query: "select name from customers where id = 1" }); await waitFor(() => doc.querySelector(".rh-sql"));
  assert.strictEqual(doc.querySelector(".rh-sql [data-a=st]").textContent, "1 rows × 1 columns", "saved query re-runs on open");
  doc.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape" })); assert.strictEqual(await p, null);
  console.log("PASS rh-sqlite DOM");
})().catch(e => { console.error(e); process.exit(1); });
