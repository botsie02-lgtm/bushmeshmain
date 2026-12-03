import sys,zipfile,struct
with zipfile.ZipFile(sys.argv[1]) as z:
    libs=[n for n in z.namelist() if n.startswith("lib/") and n.endswith(".so")]
    assert libs
    for name in libs:
        data=z.read(name)
        assert data[:4]==b"\x7fELF" and data[5]==1
        is64=data[4]==2
        off=struct.unpack_from("<Q" if is64 else "<I",data,32 if is64 else 28)[0]
        size,count=struct.unpack_from("<HH",data,54 if is64 else 42)
        loads=[]
        for i in range(count):
            at=off+i*size
            if struct.unpack_from("<I",data,at)[0]==1:
                loads.append(struct.unpack_from("<Q" if is64 else "<I",data,at+(48 if is64 else 28))[0])
        assert loads
        print(name,loads)
        if is64: assert min(loads)>=16384,name
