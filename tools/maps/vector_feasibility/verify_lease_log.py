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
assert len(events)>=50,len(events)
print("NATIVE_LEASE_LIFECYCLE_PASS handles="+str(len(events)))
