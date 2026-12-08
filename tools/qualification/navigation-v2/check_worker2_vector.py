"""Independent verification of the pinned Worker 2 vector-only package."""
import argparse
import gzip
import io
import json
import struct
from pathlib import Path
from check_artifacts import pmtiles, require, safe_file, sha

def protobuf_fields(data):
    """Decode the wire framing independently of the generator."""
    def varint(pos):
        val = 0
        for shift in range(0, 70, 7):
            require(pos < len(data), "truncated protobuf")
            b = data[pos]
            pos += 1
            val |= (b & 127) << shift
            if b < 128:
                return val, pos
        raise ValueError("oversized protobuf varint")
    pos = 0
    while pos < len(data):
        tag, pos = varint(pos)
        field, wire = tag >> 3, tag & 7
        require(field > 0, "invalid protobuf tag")
        if wire == 0:
            value, pos = varint(pos)
        elif wire in (1, 5):
            width = 8 if wire == 1 else 4
            require(pos + width <= len(data), "short scalar")
            value = data[pos:pos+width]
            pos += width
        elif wire == 2:
            width, pos = varint(pos)
            require(pos + width <= len(data), "short field")
            value = data[pos:pos+width]
            pos += width
        else:
            raise ValueError("unsupported protobuf wire")
        yield field, wire, value

def decoded(raw, compression):
    require(compression in (1, 2), "unsupported compression")
    if compression == 1:
        return raw
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as reader:
        result = reader.read(16*1024*1024+1)
    require(len(result) <= 16*1024*1024, "decompression bound")
    return result

def directory(raw):
    values = []
    current = 0
    shift = 0
    for b in raw:
        current |= (b & 127) << shift
        if b < 128:
            values.append(current)
            current = shift = 0
        else:
            shift += 7
            require(shift < 70, "directory varint overflow")
    require(shift == 0 and values, "truncated/empty directory")
    n = values[0]
    require(0 < n <= 1000000 and len(values) == 1+4*n, "directory count mismatch")
    tile_id = -1
    offset = 0
    length = 0
    total = 0
    for i in range(n):
        total += values[1+i]
        require(total > tile_id, "tile ordering")
        tile_id = total
        run = values[1+n+i]
        raw_length = values[1+2*n+i]
        raw_offset = values[1+3*n+i]
        offset = raw_offset-1 if raw_offset else offset+length
        require(raw_length > 0 and offset >= 0 and (i or raw_offset), "invalid directory entry")
        length = raw_length
        yield run, offset, length

def vector_content(path):
    with path.open("rb") as stream:
        header = stream.read(127)
        ro, rl, _, _, lo, ll, to, tl = struct.unpack_from("<8Q",header,8)
        def read(offset, count):
            require(0 < count <= 16*1024*1024, "bounded PMTiles read")
            stream.seek(offset)
            raw = stream.read(count)
            require(len(raw) == count, "short tile read")
            return raw
        def entries(offset, length, depth):
            require(depth <= 3, "directory recursion")
            for run, off, size in directory(decoded(read(offset,length),header[97])):
                if not run:
                    require(off+size <= ll, "leaf outside section")
                    yield from entries(lo+off,size,depth+1)
                else:
                    require(off+size <= tl, "tile outside section")
                    yield off,size
        counts = {}
        unique = set()
        for off,size in entries(ro,rl,0):
            if (off,size) in unique:
                continue
            unique.add((off,size))
            require(len(unique) <= 100000, "tile count bound")
            for field,wire,value in protobuf_fields(decoded(read(to+off,size),header[98])):
                if field != 3 or wire != 2:
                    continue
                parts = list(protobuf_fields(value))
                names = [v.decode("utf8") for f,w,v in parts if f == 1 and w == 2]
                require(len(names) == 1, "invalid MVT layer")
                features = sum(1 for f,w,v in parts if f == 2 and w == 2)
                counts[names[0]] = counts.get(names[0],0)+features
        for name in ["transportation","transportation_name","place","water","poi"]:
            require(counts.get(name,0)>0, "missing nonempty MVT layer: "+name)
        return {"unique_tiles_decoded":len(unique),"feature_counts":counts}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("root",type=Path)
    p.add_argument("source",type=Path)
    a=p.parse_args()
    expected="b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3"
    require(sha(a.source)==expected,"retained PBF checksum mismatch")
    manifest=a.root/"manifest.json"
    m=json.loads(manifest.read_text())
    require(m["schemaVersion"]==2 and m["regionId"]=="vic-high-country","wrong manifest")
    require(any(x["sourceId"]=="osm-high-country" and x["sha256"]==expected for x in m["sourceSnapshots"]),"manifest source mismatch")
    paths=set()
    for item in m["components"]:
        name=item["relativePath"]
        require(name not in paths,"duplicate component")
        paths.add(name)
        file=safe_file(a.root,name)
        require(file.stat().st_size==item["expectedBytes"] and sha(file)==item["sha256"],"component mismatch: "+name)
    require({"high-country.pmtiles","day.json","night.json"}<=paths,"missing vector resources")
    for name in ["day.json","night.json"]:
        style=json.loads((a.root/name).read_text())
        require(style["sources"]["region"]["url"]=="pmtiles://file:///__BUSHMESH_VERIFIED_ROOT__/high-country.pmtiles","unexpected vector URL")
        require(style["glyphs"].startswith("file:///__BUSHMESH_VERIFIED_ROOT__/glyphs/") and style["sprite"].startswith("file:///__BUSHMESH_VERIFIED_ROOT__/sprites/"),"nonlocal resources")
    tile=a.root/"high-country.pmtiles"
    header=pmtiles(tile)
    require(header=={"min_zoom":9,"max_zoom":14},"unexpected regional zoom")
    print(json.dumps({"source_pbf_sha256":expected,"manifest_sha256":sha(manifest),
                      "pmtiles_sha256":sha(tile),"pmtiles_bytes":tile.stat().st_size,
                      "components_verified":len(paths),**header,**vector_content(tile),
                      "scope":"vector-only regional source, byte identity and actual MVT decode; not search/routing/activation/native rendering"},indent=2))

if __name__=="__main__":
    main()
