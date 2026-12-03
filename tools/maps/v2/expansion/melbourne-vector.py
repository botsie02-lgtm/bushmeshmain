#!/usr/bin/env python3
import subprocess,sys,tempfile
from pathlib import Path
from common import *
from validate import inspect
pbf,snapshot,vector,out=map(lambda x:Path(x).resolve(),sys.argv[1:])
m=retained(vector)
base=mel_source(pbf,m)
subprocess.run([sys.executable,str(ROOT/"verify-snapshot.py"),str(snapshot)],check=True)
out.mkdir(parents=True,exist_ok=False)
with tempfile.TemporaryDirectory() as temp:
    work=Path(temp);java=work/"java";java.mkdir()
    subprocess.run(["tar","-xzf",str(snapshot/"java.tar.gz"),"-C",str(java),"--strip-components=1"],check=True)
    args=[str(java/"bin/java"),"-Xmx5g","-jar",str(snapshot/"planetiler.jar"),"--osm-path="+str(pbf),"--lake-centerlines-path="+str(snapshot/"lake_centerline.shp.zip"),"--water-polygons-path="+str(snapshot/"water-polygons-split-3857.zip"),"--natural-earth-path="+str(snapshot/"natural_earth_vector.sqlite.zip"),"--download=false","--download-osm-tile-weights=false","--use-wikidata=false","--bounds=144.65,-38.12,145.48,-37.52","--minzoom=9","--maxzoom=14","--tile-format=mvt","--output="+str(out/"melbourne.pmtiles")]
    subprocess.run(args,cwd=work,check=True)
assets(vector,out)
(out/"OSM-SOURCE.txt").write_text("Retained Melbourne OSM clip: "+MEL_SHA+"\n© OpenStreetMap contributors — ODbL 1.0\n")
for night in (False,True):
    j=style(night);j["sources"]["region"]["url"]="pmtiles://file:///__BUSHMESH_VERIFIED_ROOT__/melbourne.pmtiles"
    write(out/("night.json" if night else "day.json"),j)
sources=[base]+m["sourceSnapshots"][1:]
write(out/"source-inventory.json",dict(sourceClip=MEL_SHA,retainedHighCountrySnapshotSha=sha(snapshot/"snapshot.lock.json"),generator="same pinned Planetiler/OpenMapTiles toolchain"))
manifest(out,"vic-melbourne","map",sources,MEL_BOUNDS,map_components(out,"melbourne.pmtiles",sources),(9,14))
e=inspect(out/"melbourne.pmtiles")
layers={x["id"] for x in e["metadata"]["vector_layers"]}
for night in (False,True):assert all(l.get("source-layer") in layers for l in style(night)["layers"] if "source-layer" in l)
write(out/"qualification.json",e)
print("MELBOURNE_VECTOR_VALIDATED",e["addressedTiles"],e["archiveBytes"],sha(out/"melbourne.pmtiles"))
