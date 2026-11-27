"""Build-time only. Produces reference values for rh-core/rh-package from trusted libs (hashlib, zlib, base64)."""
import hashlib, zlib, base64, json, random
random.seed(12345)
vecs = {"empty": b"", "abc": b"abc", "len55": bytes(range(55)), "len56": bytes(range(56)), "len63": bytes(range(63)),
        "len64": bytes(range(64)), "len65": bytes(range(65)), "unicode": "naïve — データ ✓".encode("utf-8"),
        "rand100k": bytes(random.getrandbits(8) for _ in range(100_000))}
ref = {k: {"b64": base64.b64encode(v).decode(), "sha256": hashlib.sha256(v).hexdigest(), "crc32": zlib.crc32(v) & 0xFFFFFFFF, "len": len(v)} for k, v in vecs.items()}
json.dump(ref, open("reference_m1.json", "w"), indent=1)
open("reference_m1.js", "w").write("globalThis.__RH_REF_M1__ = " + json.dumps(ref) + ";\n")
print("reference vectors:", len(ref))
