/*!
 * rh-core v1.0.0  (Report Hub)
 * Namespace, component registry, event bus, safe-text helpers, stable JSON,
 * SHA-256 and CRC-32 (pure JS, synchronous, identical in browser and Node tests).
 * Dependencies: none.  Works under file://.
 *
 * API
 *   RH.register({name, version, deps?, api})  -> registers a component, returns api
 *   RH.get(name) / RH.list()                  -> lookup / [{name,version,deps}]
 *   RH.on(evt, fn) / RH.off / RH.emit(evt, payload)
 *   RH.escapeHtml(s)  RH.safeUrl(u)
 *   RH.stableStringify(value, indent=2)       -> deterministic JSON (sorted keys)
 *   RH.sha256Hex(Uint8Array|string)           -> hex string
 *   RH.crc32(Uint8Array)                      -> unsigned int
 *   RH.utf8(str) / RH.unutf8(bytes)           -> Uint8Array <-> string
 *   RH.b64encode(bytes) / RH.b64decode(str)   -> base64 <-> Uint8Array
 */
(function (root) {
  "use strict";
  var RH = root.RH = root.RH || {};
  if (RH.core) return; // idempotent when inlined twice
  RH.APP_VERSION = "1.0.0"; // Report Hub release; bump together with CHANGELOG.md

  /* ---------- registry ---------- */
  var registry = Object.create(null);
  RH.register = function (c) {
    if (!c || !c.name || !c.version) throw new Error("RH.register: name and version required");
    registry[c.name] = { name: c.name, version: c.version, deps: c.deps || [], api: c.api || {} };
    return registry[c.name].api;
  };
  RH.get = function (name) { var c = registry[name]; return c ? c.api : undefined; };
  RH.list = function () {
    return Object.keys(registry).sort().map(function (k) {
      return { name: k, version: registry[k].version, deps: registry[k].deps.slice() };
    });
  };

  /* ---------- event bus ---------- */
  var handlers = Object.create(null);
  RH.on = function (evt, fn) { (handlers[evt] = handlers[evt] || []).push(fn); return fn; };
  RH.off = function (evt, fn) { handlers[evt] = (handlers[evt] || []).filter(function (f) { return f !== fn; }); };
  RH.emit = function (evt, payload) {
    (handlers[evt] || []).slice().forEach(function (fn) {
      try { fn(payload); } catch (e) { if (root.console) console.error("[RH] handler error for " + evt, e); }
    });
  };

  /* ---------- safe text ---------- */
  RH.escapeHtml = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  // Allows only http(s), mailto and relative links. Returns "" otherwise.
  RH.safeUrl = function (u) {
    var s = String(u == null ? "" : u).trim();
    if (!s) return "";
    if (/^(https?:|mailto:)/i.test(s)) return s;
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return "";   // any other scheme (javascript:, data:, file:)
    return s;
  };

  /* ---------- stable JSON (sorted keys) ---------- */
  function sortValue(v) {
    if (Array.isArray(v)) return v.map(sortValue);
    if (v && typeof v === "object") {
      var o = {}; Object.keys(v).sort().forEach(function (k) { if (v[k] !== undefined) o[k] = sortValue(v[k]); });
      return o;
    }
    return v;
  }
  RH.stableStringify = function (v, indent) { return JSON.stringify(sortValue(v), null, indent == null ? 2 : indent); };

  /* ---------- UTF-8 / base64 (no TextEncoder dependency on shape, but use it when present) ---------- */
  RH.utf8 = function (str) {
    if (root.TextEncoder) return new TextEncoder().encode(str);
    var s = unescape(encodeURIComponent(str)), a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  };
  RH.unutf8 = function (bytes) {
    if (root.TextDecoder) return new TextDecoder("utf-8").decode(bytes);
    var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(s));
  };
  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  RH.b64encode = function (b) {
    if (root.btoa) {                      // native fast path: chunked to stay under argument limits
      var parts = [];
      for (var k = 0; k < b.length; k += 0x6000) parts.push(root.btoa(String.fromCharCode.apply(null, b.subarray(k, k + 0x6000))));
      return parts.join("");              // 0x6000 is a multiple of 3, so chunk boundaries need no padding
    }
    var out = [], i, n = b.length, c;
    for (i = 0; i + 2 < n; i += 3) {
      c = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
      out.push(B64[c >> 18 & 63] + B64[c >> 12 & 63] + B64[c >> 6 & 63] + B64[c & 63]);
    }
    if (n - i === 1) { c = b[i] << 16; out.push(B64[c >> 18 & 63] + B64[c >> 12 & 63] + "=="); }
    else if (n - i === 2) { c = (b[i] << 16) | (b[i + 1] << 8); out.push(B64[c >> 18 & 63] + B64[c >> 12 & 63] + B64[c >> 6 & 63] + "="); }
    return out.join("");
  };
  var B64R = (function () { var m = {}; for (var i = 0; i < 64; i++) m[B64[i]] = i; return m; })();
  RH.b64decode = function (s) {
    s = s.replace(/[^A-Za-z0-9+/=]/g, "");
    var pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
    var n = s.length / 4 * 3 - pad, out = new Uint8Array(n), o = 0;
    for (var i = 0; i < s.length; i += 4) {
      var c = (B64R[s[i]] << 18) | (B64R[s[i + 1]] << 12) | ((B64R[s[i + 2]] || 0) << 6) | (B64R[s[i + 3]] || 0);
      if (o < n) out[o++] = c >> 16 & 255;
      if (o < n) out[o++] = c >> 8 & 255;
      if (o < n) out[o++] = c & 255;
    }
    return out;
  };

  /* ---------- CRC-32 (IEEE 802.3, same as zlib.crc32) ---------- */
  var CRC_T = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  RH.crc32 = function (bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_T[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };

  /* ---------- SHA-256 (FIPS 180-4), streaming-free but fast enough for tens of MB ---------- */
  var K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  RH.sha256Hex = function (data) {
    var msg = typeof data === "string" ? RH.utf8(data) : data, len = msg.length;
    var total = ((len + 9 + 63) >> 6) << 6, buf = new Uint8Array(total);
    buf.set(msg); buf[len] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, Math.floor(len / 0x20000000), false);   // high 32 bits of bit-length
    dv.setUint32(total - 4, (len << 3) >>> 0, false);
    var H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    var W = new Uint32Array(64);
    for (var off = 0; off < total; off += 64) {
      var i, a, b, c, d, e, f, g, h, t1, t2;
      for (i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (i = 16; i < 64; i++) {
        var x = W[i - 15], y = W[i - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      a = H[0]; b = H[1]; c = H[2]; d = H[3]; e = H[4]; f = H[5]; g = H[6]; h = H[7];
      for (i = 0; i < 64; i++) {
        t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
        t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    var hex = ""; for (var j = 0; j < 8; j++) hex += ("00000000" + H[j].toString(16)).slice(-8);
    return hex;
  };

  /* Native SHA-256 for large files (async, off the main thread's hot loop). Falls back to the sync version. */
  RH.sha256HexAsync = async function (data) {
    var bytes = typeof data === "string" ? RH.utf8(data) : data;
    var subtle = root.crypto && root.crypto.subtle;
    if (subtle) {
      try {
        var d = new Uint8Array(await subtle.digest("SHA-256", bytes)), h = "";
        for (var i = 0; i < d.length; i++) h += ("0" + d[i].toString(16)).slice(-2);
        return h;
      } catch (e) { /* insecure context etc. -> fall back */ }
    }
    return RH.sha256Hex(bytes);
  };

  RH.core = { version: "1.1.0" };
  RH.register({ name: "rh-core", version: "1.1.0", api: RH.core });
})(typeof window !== "undefined" ? window : globalThis);
