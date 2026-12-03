import hashlib, pathlib, struct, sys, zipfile
apk=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(apk) as z:
    libs=[i for i in z.infolist() if i.filename.startswith("lib/") and i.filename.endswith(".so")]
    libs=[i for i in libs if i.filename.endswith("/libvalhalla-wrapper.so")]
    assert len(libs)==4
    for i in libs:
        print("APK_NATIVE",i.filename,i.file_size,i.compress_size,i.compress_type,hashlib.sha256(z.read(i)).hexdigest())
    graph=z.getinfo("assets/routing/graph.tar")
    assert hashlib.sha256(z.read(graph)).hexdigest()=="4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e"
    print("APK_GRAPH",graph.file_size,graph.compress_size)
    print("APK_TOTAL",apk.stat().st_size,"NATIVE_PAYLOAD",sum(i.compress_size for i in libs))
    for name in ["VALHALLA-COPYING","VALHALLA-MOBILE-LICENSE.md","VALHALLA-MODELS-LICENSE.md","OSM-LICENCES.txt"]:
        assert len(z.read("assets/routing/"+name))>100 if name!="OSM-LICENCES.txt" else len(z.read("assets/routing/"+name))>0
classes=list(pathlib.Path("android/routing-bridge/build").rglob("Valhalla.class"))
assert classes, "compiled wrapper class not found"
for p in classes:
    data=p.read_bytes()
    assert data[:4]==b"\xca\xfe\xba\xbe"
    major=struct.unpack_from(">H",data,6)[0]
    print("WRAPPER_CLASS",p,major,hashlib.sha256(data).hexdigest())
    assert major==61
