#!/usr/bin/env python3
"""Independently inspect PMTiles V3 directories and actual MVT feature content."""
import collections,gzip,hashlib,json,struct,sys
from pathlib import Path
def require(ok,msg):
    if not ok: raise ValueError(msg)
def var(data,pos):
    v=0
    for i in range(10):
        require(pos<len(data),"truncated varint")
        b=data[pos];pos+=1;v|=(b&127)<<(i*7)
        if b<128:return v,pos
    raise ValueError("overflow varint")
def fields(data):
    pos=0
    while pos<len(data):
        tag,pos=var(data,pos);wire=tag&7;field=tag>>3
        require(field>0,"invalid protobuf field")
        if wire==0:v,pos=var(data,pos)
        elif wire==2:
            n,pos=var(data,pos);require(pos+n<=len(data),"truncated field");v=data[pos:pos+n];pos+=n
        elif wire in (1,5):
            n=8 if wire==1 else 4;require(pos+n<=len(data),"truncated number");v=data[pos:pos+n];pos+=n
        else:raise ValueError("unsupported wire")
        yield field,v
def packed(d):
    p=0;v=[]
    while p<len(d):n,p=var(d,p);v.append(n)
    return v
def directory(data):
    p=0;n,p=var(data,p);require(0<n<=1000000,"directory size")
    cols=[]
    for _ in range(4):
        col=[]
        for i in range(n):v,p=var(data,p);col.append(v)
        cols.append(col)
    require(p==len(data),"trailing directory bytes")
    ids,runs,lengths,offsets=cols
    last=0;prev=-1
    for i in range(n):
        last+=ids[i];off=offsets[i]-1 if offsets[i] else (offsets[i-1]+lengths[i-1] if i else -1)
        offsets[i]=off
        require(last>prev and off>=0 and lengths[i]>0,"directory entry")
        prev=last
        yield last,runs[i],lengths[i],off
def unzip(data,compression):
    if compression==1:return data
    require(compression==2,"unsupported compression")
    import io
    with gzip.GzipFile(fileobj=io.BytesIO(data)) as f:
        b=f.read(32*1024*1024+1)
    require(len(b)<=32*1024*1024,"decompression bound")
    return b
def inspect(path):
    size=path.stat().st_size
    counts=collections.Counter();classes=collections.Counter();names=collections.defaultdict(set);seen=set()
    with path.open("rb") as f:
        h=f.read(127);require(h[:8]==b"PMTiles\x03","not PMTiles V3")
        root,rootlen,meta,metalen,leaf,leaflen,tiles,tileslen=struct.unpack_from("<8Q",h,8)
        addressed,entries,contents=struct.unpack_from("<3Q",h,72)
        require(h[99]==1,"not MVT");require(h[100]==9 and h[101]==14,"unexpected zoom")
        sections=[(root,rootlen),(meta,metalen),(leaf,leaflen),(tiles,tileslen)]
        require(all(127<=o<=size and n<=size-o for o,n in sections),"section bounds")
        def read(o,n):
            require(0<n<=32*1024*1024 and o+n<=size,"read bounds");f.seek(o);b=f.read(n);require(len(b)==n,"short read");return b
        metadata=json.loads(unzip(read(meta,metalen),h[97]))
        require(metadata.get("vector_layers"),"missing vector metadata")
        tile_entries=0;addressed_count=0
        def walk(o,n,depth=0):
            nonlocal tile_entries,addressed_count
            require(depth<=3,"directory depth")
            for _,run,length,off in directory(unzip(read(o,n),h[97])):
                if run==0:
                    require(off+length<=leaflen,"leaf bounds");walk(leaf+off,length,depth+1);continue
                require(off+length<=tileslen,"tile bounds");tile_entries+=1;addressed_count+=run
                if (off,length) in seen:continue
                seen.add((off,length))
                data=unzip(read(tiles+off,length),h[98])
                for t,layer in fields(data):
                    if t!=3:continue
                    fs=list(fields(layer));name=next(v.decode() for k,v in fs if k==1)
                    keys=[v.decode() for k,v in fs if k==3]
                    vals=[]
                    for k,v in fs:
                        if k==4:
                            val=list(fields(v));vals.append(val[0][1].decode() if val and val[0][0]==1 else None)
                    for k,v in fs:
                        if k!=2:continue
                        feat=list(fields(v));geom=[v for k,v in feat if k==4]
                        require(any(geom),"empty geometry")
                        counts[name]+=1
                        taglist=[]
                        for k,v in feat:
                            if k==2:taglist+=packed(v)
                        require(len(taglist)%2==0,"invalid tags")
                        attrs={}
                        for i in range(0,len(taglist),2):
                            require(taglist[i]<len(keys) and taglist[i+1]<len(vals),"tag bounds")
                            attrs[keys[taglist[i]]]=vals[taglist[i+1]]
                        for key in ("class","subclass"):
                            if attrs.get(key):classes[(name,key,attrs[key])]+=1
                        if attrs.get("name") and len(names[name])<100:names[name].add(attrs["name"])
        walk(root,rootlen)
        require(tile_entries==entries and addressed_count==addressed and len(seen)==contents,"PMTiles header count mismatch")
    for layer in ["transportation","transportation_name","place","water","waterway","landcover","poi"]:
        require(counts[layer]>0,"missing actual layer "+layer)
    require(any(n=="transportation" and v in ("track","path") for n,k,v in classes),"no actual tracks")
    require(any(n=="poi" and v in ("camp_site","caravan_site","camping") for n,k,v in classes),"no actual campsites")
    require(names["place"] and names["transportation_name"],"missing actual names")
    return {"archiveBytes":size,"addressedTiles":addressed,"uniqueTileContents":contents,"layerFeatures":dict(counts),"classCounts":{"|".join(k):v for k,v in classes.items()},"sampleNames":{k:sorted(v) for k,v in names.items()},"metadata":metadata}
def main():
    root=Path(sys.argv[1])
    manifest=json.loads((root/"manifest.json").read_text())
    total=0
    for c in manifest["components"]:
        p=root/c["relativePath"];require(p.resolve().is_relative_to(root.resolve()) and not p.is_symlink(),"component path")
        with p.open("rb") as f:hash=hashlib.file_digest(f,"sha256").hexdigest()
        require(p.stat().st_size==c["expectedBytes"] and hash==c["sha256"],"component mismatch")
        total+=p.stat().st_size
    require(total<=512*1024*1024,"existing 512 MiB ceiling exceeded")
    evidence=inspect(root/"high-country.pmtiles")
    layers={x["id"] for x in evidence["metadata"]["vector_layers"]}
    for name in ["day.json","night.json"]:
        style=json.loads((root/name).read_text())
        require(all(l.get("source-layer") in layers for l in style["layers"] if "source-layer" in l),"style schema mismatch")
        require("https://" not in json.dumps(style).replace("© OpenStreetMap contributors · © OpenMapTiles",""),"remote style resource")
    require((root/"glyphs"/"Noto Sans Regular"/"0-255.pbf").stat().st_size>0,"missing Latin glyphs")
    evidence["verifiedComponentBytes"]=total
    (root/"qualification.json").write_text(json.dumps(evidence,indent=2,ensure_ascii=False)+"\n")
    print("HIGH_COUNTRY_MVT_VALIDATED",evidence["addressedTiles"],evidence["archiveBytes"],total)
if __name__=="__main__":main()
