"""Build-time: verify the zip written by JS is valid per Python's zipfile (CRC + content)."""
import zipfile, hashlib, json
z = zipfile.ZipFile("out/js_made.zip"); assert z.testzip() is None, "CRC failure"
exp = json.load(open("out/js_made.expected.json"))
assert sorted(z.namelist()) == sorted(exp), (z.namelist(), list(exp))
assert all(hashlib.sha256(z.read(k)).hexdigest() == v for k, v in exp.items())
print("PASS python zipfile accepts JS zip:", len(exp), "entries, CRCs OK")
