/*!
 * rh-store v1.0.0  (Report Hub)
 * Report library persistence in IndexedDB (browser-native), with an in-memory fallback if IndexedDB is unavailable or blocked.
 * Stores whole packages: {id, title, updated, manifest, files:{path:Uint8Array}}. Large files are fine (structured clone, no base64).
 * Dependencies: rh-core.
 *
 * API  (all return Promises)
 *   Store.list()        -> [{id, title, version, author, updated, rows, bytes}]   (no file bytes loaded)
 *   Store.get(id)       -> {id, manifest, files, updated} | null
 *   Store.put(rec)      -> id     rec: {id?, manifest, files}; id generated when absent; `updated` stamped; throws a readable error on quota
 *   Store.remove(id)    -> void
 *   Store.mode()        -> "indexeddb" | "memory"
 * Notes: IndexedDB data is per browser profile and, for file:// pages, shared by all local files in that profile; it can be cleared by the
 * browser or user. It is a convenience cache: Export (folder/zip) is the durable copy. Quota errors surface as Error("Storage full ...").
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-store requires rh-core");
  var DB = "rh-hub", STORE = "reports", dbp = null, memory = Object.create(null), useMem = false;

  function open() {
    if (useMem || !root.indexedDB) { useMem = true; return Promise.resolve(null); }
    if (dbp) return dbp;
    dbp = new Promise(function (res) {
      var rq; try { rq = root.indexedDB.open(DB, 1); } catch (e) { useMem = true; return res(null); }
      rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE, { keyPath: "id" }); };
      rq.onsuccess = function () { res(rq.result); };
      rq.onerror = rq.onblocked = function () { useMem = true; res(null); };
    });
    return dbp;
  }
  function tx(db, mode, fn) {
    return new Promise(function (res, rej) {
      var t = db.transaction(STORE, mode), out; t.oncomplete = function () { res(out); };
      t.onerror = t.onabort = function () { var e = t.error; rej(e && e.name === "QuotaExceededError" ? new Error("Storage full: export the report to a folder and delete old reports") : (e || new Error("storage error"))); };
      out = fn(t.objectStore(STORE), function (v) { out = v; });
    });
  }
  function summary(r) {
    var m = r.manifest || {}, meta = m.meta || {}, d = (m.data && m.data[0]) || {}, bytes = 0;
    Object.keys(r.files || {}).forEach(function (k) { bytes += r.files[k].length; });
    return { id: r.id, title: meta.title || "Untitled", version: meta.version || "", author: meta.author || "", updated: r.updated, rows: d.rows, bytes: bytes };
  }
  function uid() { return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function put(rec) {
    var r = { id: rec.id || uid(), updated: new Date().toISOString(), manifest: rec.manifest, files: rec.files || {} };
    return open().then(function (db) {
      if (!db) { memory[r.id] = r; return r.id; }
      return tx(db, "readwrite", function (s) { s.put(r); }).then(function () { return r.id; });
    });
  }
  function get(id) {
    return open().then(function (db) {
      if (!db) return memory[id] || null;
      return new Promise(function (res, rej) { var rq = db.transaction(STORE).objectStore(STORE).get(id); rq.onsuccess = function () { res(rq.result || null); }; rq.onerror = function () { rej(rq.error); }; });
    });
  }
  function list() {
    return open().then(function (db) {
      var rows = !db ? Object.keys(memory).map(function (k) { return memory[k]; }) : null;
      if (rows) return rows.map(summary).sort(function (a, b) { return a.updated < b.updated ? 1 : -1; });
      return new Promise(function (res, rej) {
        var out = [], rq = db.transaction(STORE).objectStore(STORE).openCursor();
        rq.onsuccess = function () { var c = rq.result; if (c) { out.push(summary(c.value)); c.continue(); } else res(out.sort(function (a, b) { return a.updated < b.updated ? 1 : -1; })); };
        rq.onerror = function () { rej(rq.error); };
      });
    });
  }
  function remove(id) { return open().then(function (db) { if (!db) { delete memory[id]; return; } return tx(db, "readwrite", function (s) { s.delete(id); }); }); }

  RH.register({ name: "rh-store", version: "1.0.0", deps: ["rh-core"], api: { list: list, get: get, put: put, remove: remove, mode: function () { return useMem || !root.indexedDB ? "memory" : "indexeddb"; } } });
})(typeof window !== "undefined" ? window : globalThis);
