#!/usr/bin/env python3
"""Stage the exact retained Worker 3 graph for native qualification only."""
import hashlib,json,shutil,sys
from pathlib import Path
source,search,out=map(Path,sys.argv[1:])
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
graph="4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e"
config="ab1877850bacc4c05b19b139e8de8313545f0f1a5416b310554d1b9422796290"
engine="a919bb6b64d61d12f79ea5466d5cf599a39714ad"
assert sha(source/"manifest.json")=="f0072c6fc44b2d2c8c8f97aaa0f23f20b3f74ae8fd602ee3b5747f58d3f0bfbc"
assert sha(source/"graph.tar")==graph and sha(source/"config.json")==config
original=json.loads((source/"manifest.json").read_text())
assert original["engineCommit"]==engine and original["engineVersion"]=="3.9.2" and original["graphSha256"]==graph
assert original["coverage"]==[146.05,-37.55,147.65,-36.65]
assert sha(search)=="8255d1c073f6ad5fb526f5d66cfc42b1eabd0e5298a4dc994b78418a8678f152"
s=json.loads(search.read_text())["sourceSnapshots"][0]
assert s["sha256"]==original["sourcePbfSha256"]
out.mkdir(parents=True,exist_ok=False)
components=[]
for file,kind,fmt,version in [("graph.tar","routing-graph","valhalla-tar","3.9.2"),("config.json","routing-config","valhalla-json","3.9.2"),("LICENCES.txt","license-notices","text","1"),("VALHALLA-LICENSE.md","license-notices","text","1")]:
    shutil.copyfile(source/file,out/file)
    components.append(dict(componentId=file,kind=kind,relativePath=file,format=fmt,formatVersion=version,expectedBytes=(out/file).stat().st_size,sha256=sha(out/file),required=True,sourceSnapshotIds=[s["sourceId"]],compatibility=dict(contractId=kind,contractVersion="2")))
manifest=dict(schemaVersion=2,packageId="bushmesh-vic-high-country-routing-v2",regionId="vic-high-country",packageVersion="qualification-"+graph[:12],createdAtUtc=s["acquiredAtUtc"],sourceSnapshots=[s],components=components,coverage=[dict(capability="routing",componentIds=[c["componentId"] for c in components],bounds=dict(zip(("west","south","east","north"),original["coverage"])),datasetId=s["sourceId"],datasetVersion=s["datasetVersion"],detailLevel="regional")],compatibility=dict(packageContractVersion=2,minimumReaderVersion=2),routingCompatibility=dict(engineId="valhalla-mobile",engineVersion="0.6.6/3.9.2",engineCommit=engine),attribution=["© OpenStreetMap contributors"])
(out/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,sort_keys=True,indent=2)+"\n")
print("REGIONAL_ROUTING_MANIFEST_SHA="+sha(out/"manifest.json"))
