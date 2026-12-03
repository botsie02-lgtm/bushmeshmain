#!/usr/bin/env python3
"""Bounded real OSM roads/places MVT fixture. Not production cartography."""
import hashlib,json,subprocess,sys
from pathlib import Path
from urllib.parse import quote
import osmium
from shapely.geometry import LineString,box,mapping
from PIL import Image,ImageDraw
SOURCE_HASH="b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3"
FONT_COMMIT="601ae60796ceceda2cbd2ed3d2ea92d17a84be4b"
TIPPECANOE_COMMIT="bdfb06cd6ab73e37319069b3a7b1e1d4e83c53d6"
BOUNDS=(146.05,-37.55,147.65,-36.65)
FONT="Noto Sans Regular"
def digest(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def write_json(p,v):
    p.write_text(json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(",",":")),encoding="utf-8")
def main(source,out,scratch,tippecanoe):
    assert digest(source)==SOURCE_HASH,"Accepted raw OSM fingerprint mismatch"
    out.mkdir(parents=True,exist_ok=False);scratch.mkdir(parents=True,exist_ok=True)
    bounds=box(*BOUNDS);ranges={0};counts={"roads":0,"places":0}
    def label(s):
        s="".join(c for c in str(s or "").strip()[:200] if ord(c)<65536 and not 0xD800<=ord(c)<=0xDFFF)
        ranges.update(ord(c)//256*256 for c in s);return s
    with (scratch/"roads.geojsonl").open("w",encoding="utf8") as roads,(scratch/"places.geojsonl").open("w",encoding="utf8") as places:
        def emit(f,layer,geom,props):
            f.write(json.dumps({"type":"Feature","geometry":geom,"properties":props},ensure_ascii=False)+"\n")
            counts[layer]+=1
        class Handler(osmium.SimpleHandler):
            def node(self,n):
                if not n.location.valid() or n.tags.get("place") not in ("city","town","village","hamlet","locality","suburb"):return
                x,y=n.location.lon,n.location.lat
                if not BOUNDS[0]<=x<=BOUNDS[2] or not BOUNDS[1]<=y<=BOUNDS[3]:return
                name=label(n.tags.get("name"))
                if name:emit(places,"places",{"type":"Point","coordinates":[x,y]},
                    {"osm_id":"n"+str(n.id),"name":name,"class":n.tags.get("place")})
            def way(self,w):
                highway=w.tags.get("highway")
                if not highway or w.tags.get("area")=="yes" or len(w.nodes)<2:return
                if not all(n.location.valid() for n in w.nodes):return
                line=LineString([(n.location.lon,n.location.lat) for n in w.nodes]).intersection(bounds)
                if line.is_empty or line.geom_type not in ("LineString","MultiLineString"):return
                emit(roads,"roads",mapping(line),{"osm_id":"w"+str(w.id),"name":label(w.tags.get("name")),"class":highway})
        Handler().apply_file(str(source),locations=True,idx="flex_mem")
    assert counts["roads"]>100 and counts["places"]>5,counts
    subprocess.run([str(tippecanoe),"-o",str(out/"region.pmtiles"),"-Z","8","-z","14",
        "-L","roads:"+str(scratch/"roads.geojsonl"),"-L","places:"+str(scratch/"places.geojsonl"),
        "--drop-densest-as-needed","--force"],check=True)
    archive=out/"region.pmtiles"
    with archive.open("rb") as f:h=f.read(127)
    assert h[:8]==b"PMTiles\x03" and h[99]==1,"Expected PMTiles V3 MVT"
    assert archive.stat().st_size<=128*1024*1024
    fonts=out/"glyphs"/FONT;fonts.mkdir(parents=True)
    font_url="https://raw.githubusercontent.com/maplibre/demotiles/"+FONT_COMMIT+"/font/"+quote(FONT)+"/"
    def fetch(name,p):
        subprocess.run(["curl","--fail","--silent","--show-error","--retry","3","--max-time","60",font_url+name,"-o",str(p)],check=True)
    for start in sorted(ranges):
        n=f"{start}-{start+255}.pbf";fetch(n,fonts/n)
    (out/"licenses").mkdir();fetch("LICENSE.md",out/"licenses"/"noto-sans.md")
    (out/"licenses"/"osm.txt").write_text("© OpenStreetMap contributors\nODbL 1.0\nhttps://www.openstreetmap.org/copyright\nSource clip accepted run 46351522554 artifact 15347395738 SHA256 "+SOURCE_HASH+"\n")
    sprites=out/"sprites";sprites.mkdir()
    for scale,suffix in [(1,""),(2,"@2x")]:
        size=14*scale;im=Image.new("RGBA",(size,size),(0,0,0,0))
        ImageDraw.Draw(im).ellipse((scale,scale,size-scale-1,size-scale-1),fill="#345c77",outline="#ffffff",width=scale)
        im.save(sprites/("sprite"+suffix+".png"))
        write_json(sprites/("sprite"+suffix+".json"),{"place":{"x":0,"y":0,"width":size,"height":size,"pixelRatio":scale}})
    def style(night):
        bg="#16252a" if night else "#e6ebdc";road="#a9b8bf" if night else "#717d83";text="#f4f3ed" if night else "#1d3036"
        return {"version":8,"sources":{"basemap":{"type":"vector","url":"pmtiles://file:///__BUSHMESH_ROOT__/region.pmtiles",
          "minzoom":8,"maxzoom":14,"bounds":list(BOUNDS)}},
          "glyphs":"file:///__BUSHMESH_ROOT__/glyphs/{fontstack}/{range}.pbf","sprite":"file:///__BUSHMESH_ROOT__/sprites/sprite",
          "layers":[{"id":"background","type":"background","paint":{"background-color":bg}},
          {"id":"roads","type":"line","source":"basemap","source-layer":"roads",
            "paint":{"line-color":road,"line-width":["interpolate",["linear"],["zoom"],8,0.5,14,2.8,17,6]}},
          {"id":"road-label","type":"symbol","source":"basemap","source-layer":"roads","minzoom":11,
            "filter":["!=",["get","name"],""],"layout":{"symbol-placement":"line","text-field":["get","name"],"text-font":[FONT],"text-size":11},
            "paint":{"text-color":text,"text-halo-color":bg,"text-halo-width":1.4}},
          {"id":"place-sprite","type":"symbol","source":"basemap","source-layer":"places",
            "layout":{"icon-image":"place","icon-allow-overlap":True,"icon-size":1}},
          {"id":"place-label","type":"symbol","source":"basemap","source-layer":"places",
            "layout":{"text-field":["get","name"],"text-font":[FONT],"text-size":13,"text-offset":[0,1],"text-anchor":"top"},
            "paint":{"text-color":text,"text-halo-color":bg,"text-halo-width":1.5}}]}
    write_json(out/"day.json",style(False));write_json(out/"night.json",style(True))
    write_json(out/"provenance.json",{"sourceRun":46351522554,"sourceArtifact":15347395738,"sourceSha256":SOURCE_HASH,
      "fontCommit":FONT_COMMIT,"tippecanoeCommit":TIPPECANOE_COMMIT,"sourceCounts":counts,"bounds":BOUNDS,"fixtureOnly":True,
      "limitations":"Roads and named places only. No landcover, access or routing claims."})
    inv=[{"path":p.relative_to(out).as_posix(),"bytes":p.stat().st_size,"sha256":digest(p)}
         for p in sorted(out.rglob("*")) if p.is_file()]
    write_json(out/"manifest.json",{"packId":"high-country-fixture-v1","format":"pmtiles-v3-mvt","minZoom":9,"maxZoom":15,
      "bounds":dict(zip(("west","south","east","north"),BOUNDS)),"resources":inv})
    print("VECTOR_FIXTURE_GENERATED",counts,"archiveBytes",archive.stat().st_size,"archiveSHA256",digest(archive),"manifestSHA256",digest(out/"manifest.json"))
if __name__=="__main__":main(*(Path(x).resolve() for x in sys.argv[1:]))
