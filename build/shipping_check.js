// Build-time shipping gate. Scans every file that ships and fails (exit 1) on any network reference or unbundled dependency.
// Usage: node shipping_check.js  (from ReportHub/build)  -> prints a report and writes docs/shipping-check.txt
const fs = require("fs"), path = require("path"), root = path.join(__dirname, "..");
const SHIP = ["hub.html", "m2_demo.html", "m3_demo.html", "m4_demo.html", "docs/ReportHub - Observatory Style Tile v0.1.html", "src/app.css", "src/shell.html", "src/app-boot.js"];
fs.readdirSync(path.join(root, "components")).forEach(f => SHIP.push("components/" + f));
(function walk(d, rel) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name), r = rel + e.name; if (e.isDirectory()) walk(p, r + "/"); else if (/\.(html|js|css)$/.test(e.name)) SHIP.push("reports/SampleReport/" + r); } })(path.join(root, "reports", "SampleReport"), "");
const ALLOW_URL = [/^http:\/\/www\.w3\.org\/2000\/svg$/];                                  // XML namespace identifier: never fetched
const RULES = [
  ["external URL", /\b(?:https?|wss?|ftp):\/\/[^\s"'`<>)\\]+/g, m => !ALLOW_URL.some(a => a.test(m))],
  ["protocol-relative URL", /["'(]\/\/[a-z0-9.-]+\.[a-z]{2,}\//gi, () => true],
  ["CSS @import / external url()", /@import|url\(\s*["']?(?:https?:)?\/\//gi, () => true],
  ["<link> element", /<link\b/gi, () => true],
  ["ES module import/export", /^\s*(?:import\s[^;]*from\s|import\s*\(|export\s+(?:default|const|function|class)\b)/gm, () => true],
  ["network API", /\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b|sendBeacon|EventSource|importScripts\s*\(/g, () => true],
  ["eval / Function constructor", /\beval\s*\(|\bnew\s+Function\s*\(|document\.write\s*\(/g, () => true],
  ["Worker from URL string", /new\s+(?:root\.|window\.)?Worker\s*\(\s*["'`]/g, () => true],
  ["CDN / package host word", /\b(?:cdn|unpkg|jsdelivr|cdnjs|googleapis|gstatic)\b/gi, () => true]
];
const SRC_OK = /^(manifest\.js|data\/[A-Za-z0-9_-]+\.rhdata\.js|components\/rh-[a-z0-9-]+\.js|\.\.\/components\/rh-[a-z0-9-]+\.js)$/;   // sibling files inside the package/folder only
let fails = 0, out = [], scanned = 0, bytes = 0;
for (const rel of SHIP) {
  const p = path.join(root, rel); if (!fs.existsSync(p)) continue; const text = fs.readFileSync(p, "utf8"); scanned++; bytes += text.length; const hits = [];
  for (const [name, re, keep] of RULES) { re.lastIndex = 0; let m; while ((m = re.exec(text))) { if (keep(m[0])) hits.push(name + ": " + m[0].slice(0, 80).replace(/\s+/g, " ")); if (m[0] === "") re.lastIndex++; } }
  const attrRe = /<(script|img|iframe|embed|object|source|audio|video|a|form)\b[^>]*?\b(src|href|action|data)\s*=\s*["']([^"']*)["']/gi; let a;
  const stripped = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, s => s.replace(/^(<script\b[^>]*>)[\s\S]*$/i, "$1</script>"));      // look at tags, not at code strings
  while (/\.html$/.test(rel) && (a = attrRe.exec(stripped))) { const url = a[3]; if (a[1].toLowerCase() === "a" && (url === "" || url.startsWith("#"))) continue; if (!SRC_OK.test(url)) hits.push("unexpected " + a[1] + " " + a[2] + "=" + url); }
  if (hits.length) { fails += hits.length; out.push("FAIL " + rel + "\n    " + [...new Set(hits)].join("\n    ")); } else out.push("ok   " + rel);
}
const report = ["Report Hub shipping check", "Scanned " + scanned + " files (" + (bytes / 1024).toFixed(0) + " KB of source) for: external URLs, CDN references, <link>, @import, ES imports, network APIs (fetch/XHR/WebSocket/beacon/importScripts),", "eval/new Function/document.write, Workers from URL strings, and any <script src>/<a href>/<img src>... other than sibling package files (manifest.js, data/*.rhdata.js).", "Allowed: the SVG XML namespace identifier http://www.w3.org/2000/svg (an identifier, never requested).", "", ...out, "", fails ? "RESULT: FAIL (" + fails + " finding" + (fails > 1 ? "s" : "") + ")" : "RESULT: PASS - no external URLs, no CDN references, no unbundled imports."].join("\n");
console.log(report); fs.writeFileSync(path.join(root, "docs", "shipping-check.txt"), report + "\n"); process.exit(fails ? 1 : 0);
