/*!
 * rh-worker v1.0.0  (Report Hub)
 * Runs a self-contained function in an inline Blob Web Worker (works under file://).
 * Falls back to the main thread if Workers/Blob URLs are unavailable (or in Node tests).
 * Dependencies: rh-core.
 *
 * API
 *   Worker.run(fn, args, {deps:[fnDecl,...], transfer:[...], onProgress(p), local:false}) -> Promise<value>
 *     fn(args, progress) must be SELF-CONTAINED (no closure variables). It may return a value, a Promise,
 *     or {__transfer:[ArrayBuffer,...], value:...} to hand buffers back without copying.
 *     deps are named function declarations that fn calls; they are prepended to the worker source.
 *   Worker.buildSource(fn, deps)  -> worker source text (exposed for tests)
 *   Worker.runLocal(fn, args, onProgress) -> same contract without a Worker
 *
 * Usage
 *   RH.get("rh-worker").run(function task(a, progress){ progress(0.5); return a.x*2; }, {x:21}).then(console.log) // 42
 */
(function (root) {
  "use strict";
  var RH = root.RH;
  if (!RH || !RH.core) throw new Error("rh-worker requires rh-core");

  function buildSource(fn, deps) {
    var src = (deps || []).map(function (d) { return d.toString(); }).join("\n;\n");
    src += "\n;\nconst __FN = (" + fn.toString() + ");\n" +
      "self.onmessage = async function (e) {\n" +
      "  try {\n" +
      "    var out = await __FN(e.data, function (p) { self.postMessage({ progress: p }); });\n" +
      "    var tr = (out && out.__transfer) || [];\n" +
      "    self.postMessage({ done: true, value: (out && out.__transfer) ? out.value : out }, tr);\n" +
      "  } catch (err) { self.postMessage({ error: String((err && err.message) || err) }); }\n" +
      "};\n";
    return src;
  }

  async function runLocal(fn, args, onProgress) {
    var out = await fn(args, onProgress || function () {});
    return out && out.__transfer ? out.value : out;
  }

  function run(fn, args, opts) {
    opts = opts || {};
    if (opts.local || typeof root.Worker === "undefined" || typeof root.Blob === "undefined" || !root.URL || !root.URL.createObjectURL)
      return runLocal(fn, args, opts.onProgress);
    return new Promise(function (resolve, reject) {
      var url, w;
      try {
        url = root.URL.createObjectURL(new root.Blob([buildSource(fn, opts.deps)], { type: "text/javascript" }));
        w = new root.Worker(url);
      } catch (e) { // e.g. policy blocks blob workers: degrade gracefully
        if (url) root.URL.revokeObjectURL(url);
        return runLocal(fn, args, opts.onProgress).then(resolve, reject);
      }
      function end() { w.terminate(); root.URL.revokeObjectURL(url); }
      w.onmessage = function (e) {
        var m = e.data;
        if (m.progress !== undefined) { if (opts.onProgress) opts.onProgress(m.progress); }
        else if (m.error) { end(); reject(new Error(m.error)); }
        else if (m.done) { end(); resolve(m.value); }
      };
      w.onerror = function (e) { end(); reject(new Error(e.message || "worker error")); };
      try { w.postMessage(args, opts.transfer || []); } catch (e) { end(); reject(e); }
    });
  }

  RH.register({ name: "rh-worker", version: "1.0.0", deps: ["rh-core"], api: { run: run, runLocal: runLocal, buildSource: buildSource } });
})(typeof window !== "undefined" ? window : globalThis);
