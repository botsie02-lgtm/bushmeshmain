#!/usr/bin/env python3
"""Verify and copy the retained accepted cartographic candidate byte-for-byte."""
from pathlib import Path
import hashlib,json,shutil,sys
root,dest=map(Path,sys.argv[1:])
def sha(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()
expected="9fcc933a404bca27cf14b9bae629b22d1a6b14e7ec72d8f0632c14334e56678a"
matches=[p for p in root.rglob("manifest.json") if sha(p)==expected]
assert len(matches)==1,matches
source=matches[0].parent
m=json.loads(matches[0].read_bytes())
assert m["packageId"]=="bushmesh-vic-high-country-vector-v2-carto-v1"
assert len(m["components"])==267
pins={"day.json":"36d7cecf5bba5a6a7b1fdc67a462b5f8754606a9d194cb7793026275d368c7ae","night.json":"728501f38fffad38d4024661d1342de381d5f4a755bfba86cd7434d4ad10b20f","high-country.pmtiles":"0d0806384083ee65f1558e833aa87a646f277febc7ac5bfe72496404f73a3e10"}
dest.mkdir(parents=True,exist_ok=False)
seen=set()
for c in m["components"]:
    relative=c["relativePath"]
    assert relative not in seen
    seen.add(relative)
    p=(source/relative).resolve()
    assert p.is_relative_to(source.resolve()) and p.is_file()
    assert p.stat().st_size==c["expectedBytes"] and sha(p)==c["sha256"]
    if relative in pins: assert c["sha256"]==pins[relative]
    q=dest/relative
    q.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(p,q)
    assert sha(q)==c["sha256"]
assert set(pins)<=seen
shutil.copyfile(matches[0],dest/"manifest.json")
assert sha(dest/"manifest.json")==expected
print("OPERATIONAL_VECTOR_PACKAGE_VERIFIED manifest="+expected+" components=267")
