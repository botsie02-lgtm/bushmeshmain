#!/usr/bin/env python3
"""Acquire once and retain exact source bytes. Never overwrite a source snapshot."""
import argparse, hashlib, json, shutil, subprocess
from pathlib import Path
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parent
def digest(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()
def check(p, expected):
    if not p.is_file() or digest(p) != expected:
        raise ValueError(f"Digest mismatch: {p}")
def fetch(url, path):
    if path.exists():
        raise FileExistsError(path)
    subprocess.run(["curl","--fail","--location","--silent","--show-error","--retry","3","--max-time","1200","--output",str(path),url],check=True)
def main():
    a=argparse.ArgumentParser()
    a.add_argument("accepted",type=Path)
    a.add_argument("snapshot",type=Path)
    args=a.parse_args()
    root=args.snapshot.resolve()
    root.mkdir(parents=True,exist_ok=False)
    source=json.loads((ROOT/"sources.lock.json").read_text())
    tools=json.loads((ROOT/"toolchain.lock.json").read_text())
    pbf=args.accepted/source["source"]["file"]
    check(pbf,source["source"]["sha256"])
    shutil.copyfile(pbf,root/pbf.name)
    shutil.copyfile(args.accepted/"OSM-SOURCE.txt",root/"OSM-SOURCE.txt")
    for name,filename in [("planetiler","planetiler.jar"),("java","java.tar.gz")]:
        fetch(tools[name]["url"],root/filename)
        check(root/filename,tools[name]["sha256"])
    for filename,url in source["auxiliaryAcquisition"]["files"].items():
        fetch(url,root/filename)
    glyphs=source["glyphs"]
    clone=root/"font-repo"
    subprocess.run(["git","init",str(clone)],check=True)
    subprocess.run(["git","-C",str(clone),"remote","add","origin",glyphs["repo"]],check=True)
    subprocess.run(["git","-C",str(clone),"fetch","--depth=1","origin",glyphs["commit"]],check=True)
    subprocess.run(["git","-C",str(clone),"checkout","--detach","FETCH_HEAD"],check=True)
    actual=subprocess.check_output(["git","-C",str(clone),"rev-parse","HEAD"],text=True).strip()
    tree=subprocess.check_output(["git","-C",str(clone),"rev-parse","HEAD:fonts/"+glyphs["fontstack"]],text=True).strip()
    if actual!=glyphs["commit"] or tree!=glyphs["tree"]:
        raise ValueError("Glyph source pin mismatch")
    shutil.copytree(clone/"fonts"/glyphs["fontstack"],root/"glyphs"/glyphs["fontstack"])
    shutil.copyfile(clone/"fonts"/"OFL.txt",root/"OFL.txt")
    shutil.rmtree(clone)
    records={str(p.relative_to(root)):{"sha256":digest(p),"bytes":p.stat().st_size} for p in sorted(root.rglob("*")) if p.is_file()}
    (root/"snapshot.lock.json").write_text(json.dumps({"acquiredAtUtc":datetime.now(timezone.utc).isoformat(),"source":source,"toolchain":tools,"files":records},indent=2)+"\n")
if __name__=="__main__": main()
