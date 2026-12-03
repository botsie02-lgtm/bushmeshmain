#!/usr/bin/env python3
"""Stage ONLY the pinned Worker 2 feasibility package, not a production installer."""
import hashlib,json,shutil,sys
from pathlib import Path
source,dest=(Path(x).resolve() for x in sys.argv[1:])
manifest=source/"manifest.json"
raw=manifest.read_bytes()
assert hashlib.sha256(raw).hexdigest()=="c8d336499b3ce14f368054fda5d18ad4841b72581af99f374156d195c03399d1"
j=json.loads(raw)
assert j["schemaVersion"]==2 and j["packageId"]=="bushmesh-vic-high-country-vector-v2"
assert len(j["components"])==267
dest.mkdir(parents=True,exist_ok=False)
seen=set()
for row in j["components"]:
    rel=row["relativePath"]
    p=(source/rel).resolve()
    assert p.is_relative_to(source) and rel not in seen and p.is_file()
    seen.add(rel)
    assert p.stat().st_size==row["expectedBytes"]
    with p.open("rb") as f: assert hashlib.file_digest(f,"sha256").hexdigest()==row["sha256"]
    q=dest/rel;q.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(p,q)
shutil.copyfile(manifest,dest/"manifest.json")
print("WORKER2_VERIFIED artifact=15670091545 components=267 manifestSha256="+hashlib.sha256(raw).hexdigest())
