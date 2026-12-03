#!/usr/bin/env python3
import hashlib,json,sys
from pathlib import Path
root=Path(sys.argv[1]).resolve()
lock=json.loads((root/"snapshot.lock.json").read_text())
repo=Path(__file__).resolve().parent
for name,key in [("sources.lock.json","source"),("toolchain.lock.json","toolchain")]:
    if lock[key]!=json.loads((repo/name).read_text()):
        raise ValueError("Snapshot incompatible with checked-in pins: "+name)
expected=lock["files"]
actual={str(p.relative_to(root)) for p in root.rglob("*") if p.is_file()}-{"snapshot.lock.json"}
if actual!=set(expected): raise ValueError("Missing or extra snapshot file")
for name,record in expected.items():
    p=root/name
    if p.is_symlink() or not p.resolve().is_relative_to(root) or p.stat().st_size!=record["bytes"]:
        raise ValueError("Invalid source path/size: "+name)
    with p.open("rb") as f: sha=hashlib.file_digest(f,"sha256").hexdigest()
    if sha!=record["sha256"]: raise ValueError("Corrupt source: "+name)
for name,sha in [("high-country.osm.pbf",lock["source"]["source"]["sha256"]),("planetiler.jar",lock["toolchain"]["planetiler"]["sha256"]),("java.tar.gz",lock["toolchain"]["java"]["sha256"])]:
    if expected[name]["sha256"]!=sha: raise ValueError("Authorised pin mismatch: "+name)
print("SOURCE_SNAPSHOT_VERIFIED",len(actual))
