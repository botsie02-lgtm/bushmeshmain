#!/usr/bin/env python3
"""Natural Earth only: bounded, generalized national overview, not street routing."""
import collections,json,struct,subprocess,sys,tempfile,zipfile
from datetime import datetime,timezone
from pathlib import Path
import shapefile
from shapely.geometry import shape,box,mapping
from shapely import make_valid
from common import *
from validate import directory,unzip,fields
source,vector,out,tippecanoe,retention=map(lambda x:Path(x).resolve(),sys.argv[1:])
m=retained(vector)
inventory=json.loads((Path(__file__).parent/"natural-earth-pins.json").read_text())
for name,digest in inventory.items():assert sha(source/name)==digest,name
retention.mkdir(parents=True,exist_ok=False)
z=retention/"natural-earth-v5.1.2-sources.zip"
with zipfile.ZipFile(z,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as archive:
    for name in sorted(inventory):
        info=zipfile.ZipInfo(name,date_time=(2022,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED
        archive.writestr(info,(source/name).read_bytes())
base=dict(sourceId="natural-earth-au",provider="Natural Earth v5.1.2 retained source inventory",sourceUrl="https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2",datasetVersion=sha(z),acquiredAtUtc=datetime.now(timezone.utc).isoformat(),sha256=sha(z),expectedBytes=z.stat().st_size,licenseId="Public-domain",licenseUrl="https://www.naturalearthdata.com/about/terms-of-use/",attribution="Natural Earth")
out.mkdir(parents=True,exist_ok=False)
assets(vector,out)
(out/"LICENCES.txt").write_text("Natural Earth v5.1.2 public domain: https://www.naturalearthdata.com/about/terms-of-use/\nNoto Sans glyphs: SIL OFL 1.1, see OFL.txt. BushMesh sprite/style original.\nGeneralized national overview only; no street-level, search, terrain, access or routing guarantee.\n")
write(out/"source-inventory.json",dict(sourceZipSha256=sha(z),files=inventory,tippecanoeCommit="bdfb06cd6ab73e37319069b3a7b1e1d4e83c53d6"))
clip=box(*AU_BOUNDS.values())
layers={"land":"10m_physical/ne_10m_land","water":"10m_physical/ne_10m_lakes","waterway":"10m_physical/ne_10m_rivers_lake_centerlines","boundary":"10m_cultural/ne_10m_admin_1_states_provinces_lines","roads":"10m_cultural/ne_10m_roads","places":"10m_cultural/ne_10m_populated_places"}
counts={};null_shapes=collections.Counter()
with tempfile.TemporaryDirectory() as temp:
    args=[str(tippecanoe),"-o",str(out/"australia.pmtiles"),"-Z","3","-z","8","--drop-densest-as-needed","--force"]
    for layer,path in layers.items():
        p=Path(temp)/(layer+".geojsonl");count=0
        with shapefile.Reader(str(source/path),encodingErrors="replace") as reader,p.open("w") as f:
            for rec in reader.iterShapeRecords():
                if rec.shape.shapeType==shapefile.NULL:
                    null_shapes[layer]+=1
                    continue
                geom=make_valid(shape(rec.shape.__geo_interface__)).intersection(clip)
                if geom.is_empty:continue
                # Keep matching geometry types; intersections may leave edge-only fragments.
                expected=("Polygon","MultiPolygon") if layer in ("land","water") else ("Point","MultiPoint") if layer=="places" else ("LineString","MultiLineString")
                if geom.geom_type not in expected:continue
                attrs={str(k).lower():v for k,v in rec.record.as_dict().items()}
                name=str(attrs.get("name") or attrs.get("name_en") or "")[:180]
                props={"name":name}
                f.write(json.dumps(dict(type="Feature",geometry=mapping(geom),properties=props),ensure_ascii=False)+"\n");count+=1
        assert count>0,layer
        counts[layer]=count
        args+=["-L",layer+":"+str(p)]
    subprocess.run(args,check=True)
archive=out/"australia.pmtiles"
assert archive.stat().st_size<=32*1024*1024
features=collections.Counter()
with archive.open("rb") as f:
    h=f.read(127);assert h[:8]==b"PMTiles\x03" and h[99]==1 and h[100]==3 and h[101]==8
    root,rootlen,meta,metalen,leaf,leaflen,tiles,tileslen=struct.unpack_from("<8Q",h,8)
    addressed,entry_count,contents=struct.unpack_from("<3Q",h,72)
    seen=set();totals=[0,0]
    def read(off,n):
        assert 127<=off and 0<n<=32*1024*1024 and off+n<=archive.stat().st_size
        f.seek(off);v=f.read(n);assert len(v)==n;return v
    def walk(off,n,depth=0):
        assert depth<=3
        for _,run,size,relative in directory(unzip(read(off,n),h[97])):
            if run==0:
                assert relative+size<=leaflen;walk(leaf+relative,size,depth+1);continue
            assert relative+size<=tileslen
            totals[0]+=1;totals[1]+=run
            if (relative,size) in seen:continue
            seen.add((relative,size))
            for k,v in fields(unzip(read(tiles+relative,size),h[98])):
                if k!=3:continue
                fs=list(fields(v));name=next(x.decode() for tag,x in fs if tag==1)
                for tag,x in fs:
                    if tag==2:
                        assert any(y for t,y in fields(x) if t==4);features[name]+=1
    walk(root,rootlen)
    assert totals==[entry_count,addressed] and len(seen)==contents
assert all(features[l]>0 for l in layers),features
for night in (False,True):
    bg="#182b38" if night else "#a6cddd";land="#294137" if night else "#eeeadc";text="#f1f3ed" if night else "#26372e"
    j=dict(version=8,sources={"region":dict(type="vector",url="pmtiles://file:///__BUSHMESH_VERIFIED_ROOT__/australia.pmtiles",attribution="Natural Earth")},glyphs="file:///__BUSHMESH_VERIFIED_ROOT__/glyphs/{fontstack}/{range}.pbf",sprite="file:///__BUSHMESH_VERIFIED_ROOT__/sprites/bushmesh",layers=[dict(id="background",type="background",paint={"background-color":bg})])
    for l in ("land","water"):
        j["layers"].append(dict(id=l,type="fill",source="region",**{"source-layer":l},paint={"fill-color":land if l=="land" else bg}))
    for l,color in [("waterway",bg),("boundary","#809083"),("roads","#d6b879" if night else "#c38b53")]:
        j["layers"].append(dict(id=l,type="line",source="region",**{"source-layer":l},paint={"line-color":color,"line-width":1}))
    j["layers"].append(dict(id="places",type="symbol",source="region",**{"source-layer":"places"},layout={"text-field":["get","name"],"text-font":["Noto Sans Regular"],"text-size":12},paint={"text-color":text,"text-halo-color":land,"text-halo-width":1}))
    write(out/("night.json" if night else "day.json"),j)
manifest(out,"au-national","map",[base],AU_BOUNDS,map_components(out,"australia.pmtiles",[base]),(3,8),"overview",["Natural Earth"])
write(out/"qualification.json",dict(addressedTiles=addressed,archiveBytes=archive.stat().st_size,sha256=sha(archive),sourceFeatures=counts,nullGeometryRecords=dict(null_shapes),tileFeatures=dict(features),detail="overview-only; not native renderer qualified"))
print("NATIONAL_VECTOR_VALIDATED",addressed,archive.stat().st_size,sha(archive))
