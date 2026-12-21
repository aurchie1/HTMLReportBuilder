// Build-time only (Node is NOT needed to use the page).  node build/build_plex.js
// Inlines components/rh-core.js, rh-paste.js and rh-plex.js into plex_cleanup.html -> "PLEX Data Clean Up.html":
// one self-contained file that opens from file:// (double-click), with no other files, no network and no install.
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "plex_cleanup.html"), "utf8").replace(/\r\n/g, "\n");
let inlined = 0;
const out = src.replace(/<script src="components\/([\w-]+\.js)"><\/script>/g, (m, file) => {
  const code = fs.readFileSync(path.join(root, "components", file), "utf8").replace(/\r\n/g, "\n").trimEnd()
    .replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");             // keep the HTML parser out of the embedded code
  inlined++;
  return "<script>\n" + code + "\n</script>";
});
if (inlined !== 3) throw new Error("expected 3 component scripts to inline, found " + inlined);
// Shipping check for this page: no external URLs, no remote script/link/img, no imports.
const scan = out.replace(/\/\*![\s\S]*?\*\//g, "");                                // license/header comments may name sites; code may not
const bad = [];
if (/\b(?:src|href|action)\s*=\s*["']\s*(?:https?:)?\/\//i.test(scan)) bad.push("external src/href");
if (/https?:\/\/[^\s"'<>)]+/i.test(scan)) bad.push("http(s) URL in code: " + scan.match(/https?:\/\/[^\s"'<>)]+/i)[0]);
if (/<link\b[^>]*rel=["']?(?:stylesheet|preload|modulepreload)/i.test(scan)) bad.push("<link> stylesheet/preload");
if (/@import|\bimport\s*\(|<script[^>]*\btype=["']?module/i.test(scan)) bad.push("import / module script");
if (/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(scan)) bad.push("network API");
if (/<script\b[^>]*\bsrc=/i.test(scan)) bad.push("script with src (not inlined)");
if (bad.length) { console.error("SHIPPING CHECK FAILED:\n - " + bad.join("\n - ")); process.exit(1); }
const target = path.join(root, "PLEX Data Clean Up.html");
fs.writeFileSync(target, out.endsWith("\n") ? out : out + "\n", "utf8");
console.log("wrote " + path.basename(target) + " (" + (Buffer.byteLength(out) / 1024).toFixed(1) + " KB); shipping check PASS: no external URLs, no CDN, no imports, no network APIs");
