#!/usr/bin/env python3
import hashlib,json,re,subprocess,sys,zipfile,tempfile
from pathlib import Path
abis={"arm64-v8a","armeabi-v7a","x86","x86_64"}
apk,aar,out=map(Path,sys.argv[1:])
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
report={"apkSha256":sha(apk),"aarSha256":sha(aar),"aar":aar.name,"abis":{}}
with zipfile.ZipFile(aar) as z:
    entries=[n for n in z.namelist() if n.startswith("jni/") and n.endswith(".so")]
    actual={n.split("/")[1] for n in entries if "maplibre" in n.lower()}
    report["aarEntries"]=entries
    assert actual==abis,("AAR ABI mismatch",actual)
with zipfile.ZipFile(apk) as z,tempfile.TemporaryDirectory() as tmp:
    names=z.namelist()
    assert "assets/index.android.bundle" in names
    manifest=json.loads(z.read("assets/vector-feasibility/manifest.json"))
    assert hashlib.sha256(z.read("assets/bushmesh-maps/australia.mbtiles")).hexdigest()=="052af46c30144dce3abfcb4473c2a47240765afe1af9ce42808ab75b1b74b7ad"
    for r in manifest["resources"]:
        b=z.read("assets/vector-feasibility/"+r["path"])
        assert len(b)==r["bytes"] and hashlib.sha256(b).hexdigest()==r["sha256"],r["path"]
    w2raw=z.read("assets/vector-worker2/manifest.json")
    assert hashlib.sha256(w2raw).hexdigest()=="c8d336499b3ce14f368054fda5d18ad4841b72581af99f374156d195c03399d1"
    w2=json.loads(w2raw)
    for r in w2["components"]:
        b=z.read("assets/vector-worker2/"+r["relativePath"])
        assert len(b)==r["expectedBytes"] and hashlib.sha256(b).hexdigest()==r["sha256"],r["relativePath"]
    for abi in sorted(abis):
        libs=[n for n in names if n.startswith("lib/"+abi+"/") and n.endswith(".so")]
        assert any("maplibre" in n.lower() for n in libs),(abi,libs)
        details=[]
        for name in libs:
            data=z.read(name);p=Path(tmp)/Path(name).name;p.write_bytes(data)
            ph=subprocess.check_output(["readelf","-lW",str(p)],text=True)
            loads=[int(l.split()[-1],16) for l in ph.splitlines() if l.strip().startswith("LOAD ")]
            needed=re.findall(r"Shared library: \[(.*?)\]",subprocess.check_output(["readelf","-dW",str(p)],text=True))
            details.append({"name":Path(name).name,"sha256":hashlib.sha256(data).hexdigest(),"loadAlignments":loads,"needed":needed})
            required=16384 if abi in ("arm64-v8a","x86_64") else 4096
            assert loads and min(loads)>=required,(abi,name,loads)
            assert all(a&(a-1)==0 for a in loads),(abi,name,loads)
            if "libc++_shared.so" in needed:assert "lib/"+abi+"/libc++_shared.so" in names,(abi,name,"missing C++ runtime")
        report["abis"][abi]=details
out.write_text(json.dumps(report,indent=2))
print("NATIVE_BINARY_INVENTORY_PASS",json.dumps({"apk":report["apkSha256"],"aar":report["aarSha256"],"abis":sorted(report["abis"])}))
