"""Qualification input and exact artifact verification, not release approval."""
import argparse
import hashlib
import json
import os
import pathlib
import re
import sqlite3
import subprocess
import tempfile
import zipfile
from check_artifacts import apk, require, sha

HEX40 = re.compile(r"[0-9a-f]{40}")
HEX64 = re.compile(r"[0-9a-f]{64}")
BASE = "e9352dacd6c2c60e64bd59ce96048cdf7afb3e3b"
SIGNER = "fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c"

def identity(a):
    require(HEX40.fullmatch(a["sha"]), "candidate SHA must be immutable")
    require(type(a["run"]) is int and a["run"] > 0 and type(a["id"]) is int and a["id"] > 0, "invalid run/artifact ID")
    require(HEX64.fullmatch(a["digest"]), "missing expected ZIP fingerprint")

def plan(m):
    require(sorted(x["worker"] for x in m["workers"]) == list(range(1,7)), "require six distinct workers")
    for w in m["workers"]:
        require(HEX40.fullmatch(w["sha"]), "invalid candidate SHA")
    for a in m["artifacts"]:
        identity(a)
        require(a["worker"] in [1,2,3,4], "unknown APK owner")
        require(HEX64.fullmatch(a["apk"]), "missing expected APK digest")
        require(re.fullmatch(r"com\.bushmeshmain(?:\.[a-zA-Z0-9]+)*",a["package"]), "invalid package")
        require(re.fullmatch(r"lib[A-Za-z0-9_+.-]+\.so",a["library"]), "invalid library")
    for a in m.get("runtime", []):
        identity(a)
        require(a["worker"] in (3,4), "unexpected runtime evidence owner")
        require(any(w["worker"]==a["worker"] and w["sha"]==a["sha"] for w in m["workers"]), "runtime evidence must match candidate")
        require(any(x["worker"]==a["worker"] and x["sha"]==a["sha"] for x in m["artifacts"]), "missing corresponding APK")
    identity(m["search"])
    require(HEX64.fullmatch(m["search"]["database"]), "invalid DB fingerprint")
    if "graph" in m:
        identity(m["graph"])
        require(HEX64.fullmatch(m["graph"]["graph"]), "invalid graph fingerprint")
    return m

def api(path):
    return json.loads(subprocess.check_output(["gh","api",path],text=True))

def download(a, destination):
    identity(a)
    repo=os.environ["GITHUB_REPOSITORY"]
    require(repo=="botsie02-lgtm/bushmeshmain", "wrong repository")
    meta=api(f"repos/{repo}/actions/artifacts/{a['id']}")
    run=api(f"repos/{repo}/actions/runs/{a['run']}")
    require(meta["workflow_run"]["id"]==a["run"] and meta["workflow_run"]["head_sha"]==a["sha"] and
            run["head_sha"]==a["sha"], "artifact/run provenance mismatch")
    require(not meta["expired"] and meta["digest"]=="sha256:"+a["digest"],"artifact metadata digest mismatch")
    subprocess.run(["curl","--fail","--silent","--show-error","--location",
                    "-H","Authorization: Bearer "+os.environ["GH_TOKEN"],
                    "-H","Accept: application/vnd.github+json",
                    f"https://api.github.com/repos/{repo}/actions/artifacts/{a['id']}/zip",
                    "-o",str(destination)],check=True)
    require(sha(destination)==a["digest"], "downloaded ZIP SHA-256 mismatch")
    return {"run":a["run"],"artifact":a["id"],"source":a["sha"],"zip_sha256":a["digest"],"originating_conclusion":run["conclusion"]}

def member(archive, basename, target):
    matches=[i for i in archive.infolist() if pathlib.PurePosixPath(i.filename).name==basename]
    require(len(matches)==1 and matches[0].file_size<=1024*1024*1024, "missing/ambiguous/oversized artifact member: "+basename)
    with archive.open(matches[0]) as source, target.open("wb") as out:
        import shutil
        shutil.copyfileobj(source,out)
    return target

def inspect_apk(a, out):
    with tempfile.TemporaryDirectory() as t:
        root=pathlib.Path(t)
        z=root/"artifact.zip"; evidence=download(a,z)
        with zipfile.ZipFile(z) as ar:
            p=member(ar,a.get("apk_member","app-release.apk"),root/"app.apk")
        result=apk(p,a["apk"],[a["library"]])
        sdk=pathlib.Path(os.environ["ANDROID_HOME"])/"build-tools"/"36.0.0"
        badging=subprocess.check_output([str(sdk/"aapt"),"dump","badging",str(p)],text=True)
        signing=subprocess.check_output([str(sdk/"apksigner"),"verify","--verbose","--print-certs",str(p)],text=True)
        zipalign=subprocess.run([str(sdk/"zipalign"),"-c","-P","16","4",str(p)],capture_output=True,text=True)
        (out/"badging.txt").write_text(badging)
        (out/"signing.txt").write_text(signing)
        (out/"zipalign.txt").write_text(zipalign.stdout+zipalign.stderr)
        package=re.search(r"^package: name='([^']+)'",badging,re.M)
        launch=re.search(r"^launchable-activity: name='([^']+)'",badging,re.M)
        signers=re.findall(r"(?im)^(?!Source Stamp).*?certificate SHA-256 digest:\s*([a-f0-9]{64})\s*$",signing)
        result.update(evidence,package=package.group(1) if package else None,
                      launch_activity=launch.group(1) if launch else None, signer_sha256=signers,
                      expected_package=a["package"],zipalign_exit=zipalign.returncode)
        result["identity_matches"]=result["package"]==a["package"] and bool(launch) and bool(signers) and all(s==SIGNER for s in signers)
        result["isolated"]=result["package"] not in (None,"com.bushmeshmain","com.bushmeshmain.radioredesign")
        result["passed"]=result["passed"] and result["identity_matches"] and result["isolated"] and zipalign.returncode==0
        return result

def inspect_search(a):
    with tempfile.TemporaryDirectory() as t:
        root=pathlib.Path(t)
        z=root/"artifact.zip"; evidence=download(a,z)
        with zipfile.ZipFile(z) as ar:
            p=member(ar,"destinations.sqlite",root/"destinations.sqlite")
        require(sha(p)==a["database"],"search database digest mismatch")
        with sqlite3.connect(p.as_uri()+"?mode=ro&immutable=1",uri=True) as db:
            require(db.execute("PRAGMA integrity_check").fetchall()==[("ok",)],"SQLite integrity")
            meta=dict(db.execute("SELECT key,value FROM metadata"))
            require(meta["sourceDatasetVersion"]=="b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3","wrong source dataset")
            total=db.execute("SELECT count(*) FROM destinations").fetchone()[0]
            results={}
            for query in ["bright","dargo","dinner plain","blue rag range","mansfield"]:
                rows=db.execute("SELECT name,category,latitude,longitude FROM destinations WHERE normalized_name>=? AND normalized_name<? LIMIT 10",(query,query+"\uffff")).fetchall()
                require(rows,"missing actual destination: "+query)
                require(all(-38<r[2]<-36 and 145<r[3]<148 for r in rows),"out-of-region result")
                results[query]=rows
            require(not db.execute("SELECT name FROM destinations WHERE normalized_name=?",("' OR 1=1 --",)).fetchall(),"unexpected malicious query result")
        return {**evidence,"database_sha256":a["database"],"records":total,"exact_name_queries":results,"scope":"host SQLite only; not native search/installer execution","passed":True}

def inspect_graph(a):
    import tarfile
    with tempfile.TemporaryDirectory() as t:
        root=pathlib.Path(t)
        z=root/"artifact.zip"; evidence=download(a,z)
        with zipfile.ZipFile(z) as ar:
            p=member(ar,"graph.tar",root/"graph.tar")
        require(sha(p)==a["graph"],"graph digest mismatch")
        with tarfile.open(p) as tar:
            files=[x for x in tar.getmembers() if x.isfile()]
            require(files,"empty graph")
            inventory=[{"path":x.name,"bytes":x.size,"sha256":hashlib.file_digest(tar.extractfile(x),"sha256").hexdigest()} for x in files]
        return {**evidence,"graph_sha256":a["graph"],"members":inventory,"scope":"graph bytes only, not routing execution","passed":True}

def main():
    p=argparse.ArgumentParser()
    p.add_argument("mode",choices=["plan","apk","search","graph"])
    p.add_argument("json")
    p.add_argument("--out",type=pathlib.Path,default=pathlib.Path("evidence"))
    args=p.parse_args()
    a=json.loads(args.json)
    if args.mode=="plan":
        m=plan(a)
        print(json.dumps(m,separators=(",",":")))
        return
    args.out.mkdir(parents=True,exist_ok=True)
    result=inspect_apk(a,args.out) if args.mode=="apk" else inspect_search(a) if args.mode=="search" else inspect_graph(a)
    (args.out/"result.json").write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2))
    if not result["passed"]:
        raise SystemExit(1)

if __name__=="__main__":
    main()
