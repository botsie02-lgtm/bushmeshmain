#!/usr/bin/env python3
import re,sys
from pathlib import Path
events={}
for line in Path(sys.argv[1]).read_text().splitlines():
    m=re.search(r"BushMeshVectorLease: (ACQUIRE|BIND|NATIVE_DESTROYED|RELEASED|RELEASE_FAILED) handle=([^ ]+)",line)
    if not m:continue
    event,handle=m.groups()
    events.setdefault(handle,[]).append(event)
assert events,"No actual native lease evidence"
for handle,sequence in events.items():
    assert sequence==["ACQUIRE","BIND","NATIVE_DESTROYED","RELEASED"],(handle,sequence)
assert len(events)>=int(sys.argv[2]),len(events)
raw=Path(sys.argv[1]).read_text()
canonical=re.findall(r"CANONICAL_LEASE_PINNED handle=([^\s]+)",raw)
assert canonical,"No actual canonical lease acquisition"
for handle in canonical:
    assert handle in events and f"CANONICAL_LEASE_CLOSED handle={handle}" in raw,handle
print("NATIVE_LEASE_LIFECYCLE_PASS handles="+str(len(events)))
