#!/usr/bin/env python3
"""Geographic expansion only after the retained High Country Android gate."""
import hashlib,json,shutil,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from package import style
MEL_SHA="82f465fec47720a0a47087e07573b34544fd3b71f95e9c0743656cd373ba00db"
MEL_BOUNDS=dict(west=144.65,south=-38.12,east=145.48,north=-37.52)
AU_BOUNDS=dict(west=110,south=-46,east=155,north=-9)
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def write(p,j):p.write_text(json.dumps(j,ensure_ascii=False,indent=2,sort_keys=True)+"\n")
def retained(root):
    assert sha(root/"manifest.json")=="c8d336499b3ce14f368054fda5d18ad4841b72581af99f374156d195c03399d1"
    m=json.loads((root/"manifest.json").read_text())
    for c in m["components"]:
        p=root/c["relativePath"]
        assert p.is_file() and p.stat().st_size==c["expectedBytes"] and sha(p)==c["sha256"]
    return m
def assets(source,out):
    for d in ("glyphs","sprites"):shutil.copytree(source/d,out/d)
    for f in ("OFL.txt","LICENCES.txt"):shutil.copyfile(source/f,out/f)
def component(out,name,kind,fmt,version,sids):
    p=out/name
    return dict(componentId=name,kind=kind,relativePath=name,format=fmt,formatVersion=version,expectedBytes=p.stat().st_size,sha256=sha(p),required=True,sourceSnapshotIds=sids,compatibility=dict(contractId=kind,contractVersion="2"))
def manifest(out,region,kind,sources,bounds,components,zoom=None,detail="regional",attribution=None):
    base=sources[0]
    coverage=dict(capability=kind,componentIds=[c["componentId"] for c in components],bounds=bounds,datasetId=base["sourceId"],datasetVersion=base["datasetVersion"],detailLevel=detail)
    if zoom:coverage.update(minZoom=zoom[0],maxZoom=zoom[1])
    assert sum(c["expectedBytes"] for c in components)<=512*1024*1024
    m=dict(schemaVersion=2,packageId="bushmesh-"+region+"-"+("vector" if kind=="map" else kind)+"-v2",regionId=region,packageVersion="research-"+base["sha256"][:12],createdAtUtc=base["acquiredAtUtc"],sourceSnapshots=sources,components=components,coverage=[coverage],compatibility=dict(packageContractVersion=2,minimumReaderVersion=2),attribution=attribution or ["© OpenStreetMap contributors","© OpenMapTiles"])
    write(out/"manifest.json",m)
    print("EXPANSION_MANIFEST",m["packageId"],sha(out/"manifest.json"),sum(c["expectedBytes"] for c in components))
def map_components(out,archive,sources):
    sids=[s["sourceId"] for s in sources]
    rows=[component(out,archive,"vector-map","pmtiles-mvt","3",sids)]
    for name,kind in [("day.json","style-day"),("night.json","style-night")]:rows.append(component(out,name,kind,"maplibre-style","8",[]))
    for p in sorted((out/"glyphs").rglob("*.pbf")):rows.append(component(out,p.relative_to(out).as_posix(),"glyphs","pbf","1",[]))
    for p in sorted((out/"sprites").iterdir()):rows.append(component(out,p.relative_to(out).as_posix(),"sprites",p.suffix[1:],"1",[]))
    for p in sorted(out.iterdir()):
        if p.is_file() and p.name.endswith(".txt"):rows.append(component(out,p.name,"license-notices","text","1",[]))
        elif p.is_file() and p.name in ("source-inventory.json",):rows.append(component(out,p.name,"provenance","json","1",sids))
    return rows
def mel_source(pbf,retained_manifest):
    assert sha(pbf)==MEL_SHA
    base=dict(retained_manifest["sourceSnapshots"][0])
    base.update(sourceId="osm-melbourne",datasetVersion=MEL_SHA,sha256=MEL_SHA,expectedBytes=pbf.stat().st_size)
    return base
