"""Build-time: make a deflate zip (with a top-level folder) using Python's zipfile, for the JS reader test."""
import zipfile, hashlib, json, os
os.makedirs("out", exist_ok=True)
files = {"Rpt/manifest.json": b'{"a":1}\n', "Rpt/data/x.csv": b"a,b\n" + b"1,2\n" * 5000}
with zipfile.ZipFile("out/py_made.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for k, v in files.items(): z.writestr(k, v)
json.dump({k.split("/", 1)[1]: hashlib.sha256(v).hexdigest() for k, v in files.items()}, open("out/py_made.expected.json", "w"))
