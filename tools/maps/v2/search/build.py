#!/usr/bin/env python3
"""Raw OSM destination index: portable indexed prefix queries; no FTS dependency."""
import collections,hashlib,json,math,os,re,sqlite3,sys,unicodedata
from pathlib import Path
from datetime import datetime,timezone
import osmium
PIN="b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3"
BOUNDS={"west":146.05,"south":-37.55,"east":147.65,"north":-36.65}
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def norm(s):
    return " ".join(re.findall(r"[^\W_]+","".join(c for c in unicodedata.normalize("NFKD",s.casefold()) if not unicodedata.combining(c))))
def inside(x,y):
    return BOUNDS["west"]<=x<=BOUNDS["east"] and BOUNDS["south"]<=y<=BOUNDS["north"]
def category(t):
    if t.get("tourism") in ("camp_site","caravan_site"):return "campsite"
    if t.get("tourism") in ("alpine_hut","wilderness_hut"):return "hut"
    if t.get("amenity")=="fuel":return "fuel"
    if t.get("amenity")=="parking":return "parking"
    if t.get("place") in ("city","town","village","hamlet"):return "town"
    if t.get("place")=="suburb":return "suburb"
    if t.get("place") in ("locality","isolated_dwelling","neighbourhood"):return "locality"
    if t.get("highway") in ("track","path","footway","bridleway"):return "track"
    if t.get("highway") and t.get("highway") not in ("construction","proposed","bus_stop","crossing","traffic_signals","street_lamp","stop","give_way"):return "road"
    if t.get("natural")=="peak":return "peak"
    if t.get("natural")=="water" or t.get("waterway") or t.get("amenity")=="drinking_water":return "water"
    if t.get("amenity") or t.get("tourism") or t.get("historic") or t.get("shop"):return "poi"
    return None
def write_json(p,x):p.write_text(json.dumps(x,ensure_ascii=False,indent=2)+"\n")
def search(db,query,limit=20):
    tokens=norm(query).split()[:8]
    if not tokens:return []
    match=" INTERSECT ".join("SELECT destination_id FROM search_terms WHERE term>=? AND term<?" for _ in tokens)
    params=[x for t in tokens for x in (t,t+"\U0010ffff")]
    return db.execute("SELECT d.name,d.category,d.latitude,d.longitude,d.location_kind FROM destinations d JOIN ("+match+") m ON m.destination_id=d.id ORDER BY CASE WHEN d.normalized_name=? THEN 0 ELSE 1 END,d.name,d.id LIMIT ?",params+[norm(query),limit]).fetchall()
def main(pbf,out):
    if sha(pbf)!=PIN:raise ValueError("wrong OSM clip")
    out.mkdir(parents=True,exist_ok=False)
    dbpath=out/"destinations.sqlite"
    db=sqlite3.connect(dbpath)
    db.executescript("""PRAGMA user_version=1; PRAGMA foreign_keys=ON;
    CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE destinations(id TEXT PRIMARY KEY,name TEXT NOT NULL,normalized_name TEXT NOT NULL,category TEXT NOT NULL,
      latitude REAL NOT NULL,longitude REAL NOT NULL,locality TEXT,location_kind TEXT NOT NULL,access TEXT NOT NULL);
    CREATE TABLE search_terms(term TEXT NOT NULL,destination_id TEXT NOT NULL REFERENCES destinations(id),PRIMARY KEY(term,destination_id)) WITHOUT ROWID;
    CREATE INDEX search_terms_destination ON search_terms(destination_id);""")
    count=collections.Counter()
    class Handler(osmium.SimpleHandler):
        def emit(self,obj,kind,points):
            t=dict(obj.tags);cat=category(t)
            if not cat or not points:return
            name=t.get("name") or t.get("name:en") or t.get("ref") or t.get("brand")
            if not name:
                name={"campsite":"Unnamed campsite","fuel":"Mapped fuel station","hut":"Mapped hut"}.get(cat)
            if not name:return
            p=points[len(points)//2];x,y=p
            if not inside(x,y):return
            loc=t.get("addr:suburb") or t.get("addr:city") or t.get("is_in") or None
            access="restricted" if any(t.get(k) in ("private","no","permit","destination") for k in ("access","vehicle","motor_vehicle")) else "unknown"
            # Do not infer verified public access, or treat a representative node as an entrance.
            oid=kind+str(obj.id)
            db.execute("INSERT INTO destinations VALUES(?,?,?,?,?,?,?,?,?)",(oid,name,norm(name),cat,y,x,loc,"mapped-point" if kind=="n" else "representative-point",access))
            aliases=[name,loc or "",cat]
            for k in ("alt_name","loc_name","official_name","name:en","ref","brand","short_name"):
                aliases.extend(t.get(k,"").split(";"))
            terms={term for a in aliases for term in norm(a).split() if len(term)<=120}
            db.executemany("INSERT OR IGNORE INTO search_terms VALUES(?,?)",((term,oid) for term in sorted(terms)))
            count[cat]+=1
        def node(self,n):
            if n.location.valid():self.emit(n,"n",[(n.location.lon,n.location.lat)])
        def way(self,w):
            if not category(dict(w.tags)):return
            points=[(n.location.lon,n.location.lat) for n in w.nodes if n.location.valid() and inside(n.location.lon,n.location.lat)]
            self.emit(w,"w",points)
    Handler().apply_file(str(pbf),locations=True,idx="flex_mem")
    for k,v in {"schema":"1","sourceDatasetId":"osm-high-country","sourceDatasetVersion":PIN,"regionId":"vic-high-country","coordinateOrder":"latitude,longitude","indexType":"btree-token-prefix"}.items():db.execute("INSERT INTO metadata VALUES(?,?)",(k,v))
    db.commit()
    assert db.execute("PRAGMA integrity_check").fetchone()[0]=="ok"
    for c in ("town","road","track","campsite","fuel","locality"):assert count[c]>0,c
    examples={}
    for q in ["Bright","Dargo","Dinner Plain","Blue Rag Range","campsite","fuel","Mansfield"]:
        rows=search(db,q);assert rows,q;examples[q]=rows[:5]
    assert not search(db,"' OR 1=1 --")
    db.execute("VACUUM");db.close()
    p=out/"OSM-SOURCE.txt";p.write_text("Retained OSM clip run 46351522554; SHA-256 "+PIN+"\n© OpenStreetMap contributors — ODbL 1.0 https://www.openstreetmap.org/copyright\nIndex covers named OSM nodes/ways and selected unnamed POIs; no relation-only completeness claim. Way representative points are NOT verified entrances.\n")
    s={"sourceId":"osm-high-country","provider":"BushMesh retained OSM clip","sourceUrl":"https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46351522554","datasetVersion":PIN,"acquiredAtUtc":datetime.now(timezone.utc).isoformat(),"sha256":PIN,"expectedBytes":pbf.stat().st_size,"licenseId":"ODbL-1.0","licenseUrl":"https://www.openstreetmap.org/copyright","attribution":"© OpenStreetMap contributors"}
    components=[]
    for file,kind,fmt in [(dbpath,"destination-search","sqlite"),(p,"license-notices","text")]:
        components.append({"componentId":file.name,"kind":kind,"relativePath":file.name,"format":fmt,"formatVersion":"1","expectedBytes":file.stat().st_size,"sha256":sha(file),"required":True,"sourceSnapshotIds":["osm-high-country"],"compatibility":{"contractId":kind,"contractVersion":"2"}})
    write_json(out/"manifest.json",{"schemaVersion":2,"packageId":"bushmesh-vic-high-country-search-v2","regionId":"vic-high-country","packageVersion":"feasibility-"+PIN[:12],"createdAtUtc":s["acquiredAtUtc"],"sourceSnapshots":[s],"components":components,"coverage":[{"capability":"search","componentIds":[c["componentId"] for c in components],"bounds":BOUNDS,"datasetId":"osm-high-country","datasetVersion":PIN,"detailLevel":"regional"}],"compatibility":{"packageContractVersion":2,"minimumReaderVersion":2},"attribution":["© OpenStreetMap contributors"]})
    write_json(out/"qualification.json",{"records":sum(count.values()),"categories":dict(count),"databaseBytes":dbpath.stat().st_size,"databaseSha256":sha(dbpath),"sqliteVersion":sqlite3.sqlite_version,"examples":examples,"sourcePbfSha256":PIN,"fts5Required":False})
    print("HIGH_COUNTRY_SEARCH_VALIDATED",sum(count.values()),dbpath.stat().st_size,sha(dbpath))
if __name__=="__main__":main(Path(sys.argv[1]),Path(sys.argv[2]))
