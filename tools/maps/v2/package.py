#!/usr/bin/env python3
"""Create original styles, local glyphs/sprites and per-file component manifests."""
import hashlib,json,shutil,struct,sys,zlib
from pathlib import Path
def write(path,data): path.write_text(json.dumps(data,indent=2,ensure_ascii=False)+"\n")
def sha(p):
    with p.open("rb") as f: return hashlib.file_digest(f,"sha256").hexdigest()
def png(path,scale):
    # Original simple campsite triangular symbol on a transparent sheet.
    n=16*scale
    raw=b"".join(b"\0"+b"".join(bytes((32,112,72,255)) if 3*scale<=y<=13*scale and abs(x-8*scale)<=((y-2*scale)*0.65) else bytes(4) for x in range(n)) for y in range(n))
    def chunk(t,b):return struct.pack(">I",len(b))+t+b+struct.pack(">I",zlib.crc32(t+b)&0xffffffff)
    path.write_bytes(b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",n,n,8,6,0,0,0))+chunk(b"IDAT",zlib.compress(raw))+chunk(b"IEND",b""))
def style(night):
    c=({"land":"#17242d","vegetation":"#294137","water":"#315b76","road":"#aab5b9","major":"#d6b879","track":"#c3a580","text":"#f1f3ed","halo":"#17242d"} if night else {"land":"#f0eee4","vegetation":"#cfdfbf","water":"#a6cddd","road":"#ffffff","major":"#e5b55b","track":"#94673b","text":"#283831","halo":"#f0eee4"})
    layers=[{"id":"background","type":"background","paint":{"background-color":c["land"]}}]
    def layer(id,type,source,paint=None,layout=None,filter=None,minzoom=None):
        d={"id":id,"type":type,"source":"region","source-layer":source}
        for k,v in [("paint",paint),("layout",layout),("filter",filter),("minzoom",minzoom)]:
            if v is not None:d[k]=v
        layers.append(d)
    for src in ["landcover","park"]:layer(src,"fill",src,{"fill-color":c["vegetation"],"fill-opacity":0.65})
    layer("water","fill","water",{"fill-color":c["water"]})
    layer("waterway","line","waterway",{"line-color":c["water"],"line-width":1.3})
    major=["in",["get","class"],["literal",["motorway","trunk","primary","secondary","tertiary"]]]
    track=["any",["in",["get","class"],["literal",["track","path"]]],["==",["get","subclass"],"track"]]
    layer("roads","line","transportation",{"line-color":c["road"],"line-width":["interpolate",["linear"],["zoom"],9,0.5,14,2.4]},filter=["all",["!",major],["!",track]])
    layer("major-roads","line","transportation",{"line-color":c["major"],"line-width":["interpolate",["linear"],["zoom"],9,1,14,4]},filter=major)
    layer("tracks","line","transportation",{"line-color":c["track"],"line-width":1.8,"line-dasharray":[2,2]},filter=track,minzoom=11)
    camp=["in",["get","subclass"],["literal",["camp_site","caravan_site"]]]
    layer("camp-icons","symbol","poi",layout={"icon-image":"camp","icon-size":1},filter=camp,minzoom=12)
    for id,src,size,z in [("places","place",13,9),("road-names","transportation_name",11,12),("poi-names","poi",11,13)]:
        layer(id,"symbol",src,{"text-color":c["text"],"text-halo-color":c["halo"],"text-halo-width":1},{"text-field":["coalesce",["get","name:en"],["get","name"],""],"text-font":["Noto Sans Regular"],"text-size":size,**({"symbol-placement":"line"} if id=="road-names" else {})},minzoom=z)
    return {"version":8,"name":"BushMesh "+("night" if night else "day"),"sources":{"region":{"type":"vector","url":"pmtiles://file:///__BUSHMESH_VERIFIED_ROOT__/high-country.pmtiles","attribution":"© OpenStreetMap contributors · © OpenMapTiles"}},"glyphs":"file:///__BUSHMESH_VERIFIED_ROOT__/glyphs/{fontstack}/{range}.pbf","sprite":"file:///__BUSHMESH_VERIFIED_ROOT__/sprites/bushmesh","layers":layers}
def main():
    snap,out=map(Path,sys.argv[1:])
    lock=json.loads((snap/"snapshot.lock.json").read_text())
    shutil.copytree(snap/"glyphs",out/"glyphs")
    (out/"sprites").mkdir()
    for scale in (1,2):
        suffix="" if scale==1 else "@2x"
        png(out/"sprites"/("bushmesh"+suffix+".png"),scale)
        write(out/"sprites"/("bushmesh"+suffix+".json"),{"camp":{"x":0,"y":0,"width":16*scale,"height":16*scale,"pixelRatio":scale,"sdf":False}})
    write(out/"day.json",style(False));write(out/"night.json",style(True))
    shutil.copyfile(snap/"OFL.txt",out/"OFL.txt")
    shutil.copyfile(snap/"OSM-SOURCE.txt",out/"OSM-SOURCE.txt")
    shutil.copyfile(snap/"snapshot.lock.json",out/"snapshot.lock.json")
    (out/"LICENCES.txt").write_text("© OpenStreetMap contributors — ODbL 1.0 https://www.openstreetmap.org/copyright\n© OpenMapTiles — CC BY 4.0 schema; BSD-3-Clause code https://github.com/openmaptiles/openmaptiles/blob/v3.16/LICENSE.md\nNatural Earth public domain https://www.naturalearthdata.com/about/terms-of-use/\nNoto Sans glyphs: SIL OFL 1.1, see OFL.txt; source Protomaps basemaps-assets pinned commit in snapshot.lock.json.\nPlanetiler build tool Apache-2.0. BushMesh styles and campsite sprite original.\nData clipped and generalized; not a routing graph, access or road condition guarantee. Auxiliary lake centreline source licensing requires final distribution review. Retain source snapshot and generation tools for applicable ODbL reconstruction obligations.\n")
    time=lock["acquiredAtUtc"]
    sources=[]
    def src(id,file,provider,url,license,licenseUrl,attribution,version=None):
        record=lock["files"][file]
        sources.append({"sourceId":id,"provider":provider,"sourceUrl":url,"datasetVersion":version or record["sha256"],"acquiredAtUtc":time,"sha256":record["sha256"],"expectedBytes":record["bytes"],"licenseId":license,"licenseUrl":licenseUrl,"attribution":attribution})
    src("osm-high-country","high-country.osm.pbf","BushMesh retained OSM clip","https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46351522554","ODbL-1.0","https://www.openstreetmap.org/copyright","© OpenStreetMap contributors")
    aux=lock["source"]["auxiliaryAcquisition"]["files"]
    for filename,id,license,url,credit in [("lake_centerline.shp.zip","lake-centerlines","REVIEW-REQUIRED","https://github.com/acalcutt/osm-lakelines","OpenMapTiles lake centerlines"),("water-polygons-split-3857.zip","water-polygons","ODbL-1.0","https://www.openstreetmap.org/copyright","© OpenStreetMap contributors"),("natural_earth_vector.sqlite.zip","natural-earth","Public-domain","https://www.naturalearthdata.com/about/terms-of-use/","Natural Earth")]:
        src(id,filename,"OpenMapTiles auxiliary",aux[filename],license,url,credit)
    components=[]
    def component(path,kind,format,version,sids):
        p=out/path
        components.append({"componentId":path,"kind":kind,"relativePath":path,"format":format,"formatVersion":version,"expectedBytes":p.stat().st_size,"sha256":sha(p),"required":True,"sourceSnapshotIds":sids,"compatibility":{"contractId":kind,"contractVersion":"2"}})
    component("high-country.pmtiles","vector-map","pmtiles-mvt","3",["osm-high-country","lake-centerlines","water-polygons","natural-earth"])
    for name,kind in [("day.json","style-day"),("night.json","style-night")]:component(name,kind,"maplibre-style","8",[])
    for p in sorted((out/"glyphs").rglob("*.pbf")):component(str(p.relative_to(out)),"glyphs","pbf","1",[])
    for p in sorted((out/"sprites").iterdir()):component(str(p.relative_to(out)),"sprites",p.suffix[1:],"1",[])
    for name,kind in [("LICENCES.txt","license-notices"),("OFL.txt","license-notices"),("OSM-SOURCE.txt","provenance"),("snapshot.lock.json","provenance")]:component(name,kind,"text" if name.endswith(".txt") else "json","1",[])
    write(out/"manifest.json",{"schemaVersion":2,"packageId":"bushmesh-vic-high-country-vector-v2","regionId":"vic-high-country","packageVersion":"feasibility-"+lock["files"]["high-country.osm.pbf"]["sha256"][:12],"createdAtUtc":time,"sourceSnapshots":sources,"components":components,"coverage":[{"capability":"map","componentIds":[c["componentId"] for c in components],"bounds":lock["source"]["bounds"],"datasetId":"osm-high-country","datasetVersion":lock["files"]["high-country.osm.pbf"]["sha256"],"minZoom":9,"maxZoom":14,"detailLevel":"regional"}],"compatibility":{"packageContractVersion":2,"minimumReaderVersion":2},"attribution":["© OpenStreetMap contributors","© OpenMapTiles"],"qualification":"feasibility-only; operator-reviewed; no publisher authentication"})
if __name__=="__main__":main()
