"""Independently inspect archived native execution evidence, never infer physical acceptance."""
import base64
import hashlib
import json
import math
import pathlib
import re
import statistics
import tempfile
import zipfile
import sys
from verify_candidate import download, member, require, sha

GRAPH="4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e"
GPS="20db94246f194aa9f4b41c946cf881748124147dd1ddada1fcaaadbba54bb107"

def read(ar,name,root):
    return member(ar,name,root/name).read_bytes()

def reconstructed(log,key):
    parts=re.findall(r"^INSTRUMENTATION_STATUS: "+key+r"=(\d+)/(\d+):([A-Za-z0-9+/=]+)\s*$",log,re.M)
    require(bool(parts),"missing "+key)
    n=int(parts[0][1])
    require(len(parts)==n and [int(x[0]) for x in parts]==list(range(n)) and all(int(x[1])==n for x in parts),"incomplete/duplicate chunks")
    return base64.b64decode("".join(x[2] for x in parts),validate=True)

def edges(route):
    e=route["edgeTrace"]["edges"]
    require(e and all(type(x["way_id"]) is int and type(x["forward"]) is bool for x in e),"missing directed edge identity")
    return e

def min_distance(route,lat,lon):
    pts=route["geometry"]
    xy=[((p["longitude"]-lon)*111195*math.cos(math.radians(lat)),(p["latitude"]-lat)*111195) for p in pts]
    ds=[]
    for (ax,ay),(bx,by) in zip(xy,xy[1:]):
        dx,dy=bx-ax,by-ay
        den=dx*dx+dy*dy
        t=max(0,min(1,-(ax*dx+ay*dy)/den)) if den else 0
        ds.append(math.hypot(ax+t*dx,ay+t*dy))
    return min(ds)

def no_route(value):
    require(isinstance(value,str) and re.search(r"code=(170|171|442),",value),"not a recognized engine no-route result")

def route_audit(ar,root,a,apk):
    log=read(ar,"instrumentation.txt",root).decode()
    require("OK (2 tests)" in log and "FAILURES!!!" not in log,"native route instrumentation failed")
    proof_log=read(ar,"native-proof.txt",root).decode()
    require("NATIVE_ROUTE_PROOF" in proof_log and "NATIVE_RESTRICTION_PROOF" in proof_log,"missing native markers")
    digest=read(ar,"APK-SHA256.txt",root).decode().split()[0]
    require(digest==a["apk"],"originating route APK digest mismatch")
    for name in ("routing-proof","restriction-proof"):
        data=read(ar,name+".json",root)
        key="routingProofChunk" if name=="routing-proof" else "restrictionProofChunk"
        require(data==reconstructed(log,key),"raw instrumentation and JSON disagree")
    r=json.loads((root/"routing-proof.json").read_bytes())
    p=json.loads((root/"restriction-proof.json").read_bytes())
    summary={}
    for key in ("comparison","strict","via","reroute","replacement"):
        v=r[key]
        require(v["graphSha256"]==GRAPH and v["engineVersion"]=="3.9.2","wrong graph/engine")
        require(v["distanceMeters"]>0 and v["estimatedDurationSeconds"]>0 and len(v["geometry"])>1 and len(v["maneuvers"])>=2,"invalid genuine route")
        require(all(math.isfinite(x["latitude"]) and math.isfinite(x["longitude"]) and abs(x["latitude"])<=90 and abs(x["longitude"])<=180 for x in v["geometry"]),"invalid geometry")
        summary[key]={k:v[k] for k in ("distanceMeters","estimatedDurationSeconds","elapsedMs","nativeMs","pssKb","graphEpoch","endSnapMeters")}
        summary[key]["geometry_points"]=len(v["geometry"])
        summary[key]["legs"]=len(v["legs"])
    require(r["comparison"]["endSnapMeters"]>100 and r["strict"]["endSnapMeters"]<=100 and r["strictDisplacementRejected"] is True and r["outsideCoverageRejected"] is True,"snap/coverage gate")
    require(len(r["via"]["legs"])==2 and r["reroute"]["geometry"]!=r["strict"]["geometry"],"multi-leg/reroute gate")
    require(r["replacement"]["graphEpoch"]>r["strict"]["graphEpoch"],"replacement epoch")
    require(r["cancellationSettledAfterNativeCompletion"] is True,"cancellation settlement missing")
    fwd=edges(p["onewayForward"]);rev=edges(p["onewayReverse"])
    directions={e["forward"] for e in fwd if e["way_id"]==11849914}
    require(len(directions)==1 and all(e["forward"] in directions for e in rev if e["way_id"]==11849914),"wrong-way traversal")
    require(p["onewayForward"]["geometry"]!=p["onewayReverse"]["geometry"],"no reverse path distinction")
    no_route(p["motorVehicleDenied"])
    if "barrierDenied" in p: no_route(p["barrierDenied"])
    else: require(min_distance(p["barrierAlternate"],-36.8850755,147.317349)>3,"closed gate crossed")
    require(any(e["way_id"]==769628438 for e in edges(p["turnPositiveFrom"])) and any(e["way_id"]==337506376 for e in edges(p["turnPositiveTo"])),"missing turn positive controls")
    if "turnDenied" in p: no_route(p["turnDenied"])
    else:
        ids=[e["way_id"] for e in edges(p["turnAlternate"])]
        require((769628438,337506376) not in zip(ids,ids[1:]),"forbidden turn traversed")
    with zipfile.ZipFile(apk) as z:
        require(hashlib.sha256(z.read("assets/routing/graph.tar")).hexdigest()==GRAPH,"embedded graph mismatch")
        payload={n:hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist() if n.startswith("assets/routing/") and not n.endswith("/")}
    times=[x["elapsedMs"] for x in r["warmRuns"]]
    require(len(times)==20 and all(type(t) in (int,float) and math.isfinite(t) and t>=0 for t in times),"unexpected warm workload")
    return {"routes":summary,"restriction_cases":["oneway","motor_vehicle=no","closed gate","no_right_turn"],"barrier": "denied" if "barrierDenied" in p else "alternate","turn":"denied" if "turnDenied" in p else "alternate","cancelled_after_completion":True,"embedded_payload":payload,"warm_attempts":len(times),"warm_p95_ms":sorted(times)[math.ceil(.95*len(times))-1],"warm_max_ms":max(times),"warm_pss_max_kb":max(x["pssKb"] for x in r["warmRuns"]),"performance_qualified":False,"scope":"archived API36 x86_64 emulator evidence; 20 warm runs not 30; no independent rerun"}

def gps_audit(ar,root,a,apk):
    require(sha(apk)==GPS,"unexpected diagnostic APK")
    launch=read(ar,"launch.txt",root).decode()
    require("Status: ok" in launch,"launch failed")
    names=["NodeGpsDiagnosticUiTest#realSettingsDisabledGatesAndRedactedExportOffline","RuntimeLifecycleDeniedTest","ProtectedChannelKeyWindowTest","ProtectedInvitationWindowTest","HistoryNativeStorageTest#independentTripArchiveNativeCapacityAndReadback","RuntimeLifecycleGrantedTest","NodeGpsDiagnosticUiTest#phoneGpsPreferencesAndExplicitStartStop"]
    for name in names:
        s=read(ar,name+".txt",root).decode()
        require("OK (1 test)" in s and not re.search(r"FAILURES!!!|INSTRUMENTATION_FAILED|Process crashed",s),"failed "+name)
    require("NODE_GPS_OFFLINE_UI_EXPORT_GATES_VERIFIED reports=3 hardware=none" in read(ar,"node-gps-proof.txt",root).decode(),"missing offline UI evidence")
    require("NODE_GPS_PHONE_SETTINGS_AND_NATIVE_START_STOP_VERIFIED" in read(ar,"phone-gps-proof.txt",root).decode(),"missing phone proof")
    trip=read(ar,"trip-native-proof.txt",root).decode()
    require("CONVOY_TRIP_NATIVE_SCALE points=6000" in trip,"missing trip proof")
    require("com.bushmeshmain.nodegpsdiagnostic" not in read(ar,"final-crash.txt",root).decode(),"diagnostic crash")
    report=json.loads(read(ar,"node-gps-redacted-export.json",root))
    require(report["schema"]=="bushmesh-node-gps-diagnostic-series-v1" and report["correlations"]==[],"unexpected diagnostic schema")
    require([x["probe"] for x in report["reports"]]==["settings","self-telemetry","gps-diag"],"missing probes")
    for row in report["reports"]:
        require(row["outcome"]=="unavailable" and row["navigationEligible"] is False and row["coordinateValidity"]=="unknown","node activation boundary")
        require(all(row[k] is None for k in ("coordinateAcquiredAtMs","coordinateFixAgeUpperBoundMs","receivedAtMs")),"unexpected freshness evidence")
        require(not any(k in row for k in ("latitude","longitude","deviceAddress","rawReply","channelKey","privateKey")),"sensitive fields")
    for name in ("node-gps-disabled-gates.png","node-gps-export.png","node-gps-phone-active.png"):
        require(read(ar,name,root).startswith(b"\x89PNG\r\n\x1a\n"),"invalid screenshot")
    # Independently link the runtime job's staged input to the published bytes.
    z=root/"input.zip"; inp=download(a["input"],z)
    with zipfile.ZipFile(z) as iz:
        staged=member(iz,"app-release.apk",root/"staged.apk")
        test=member(iz,"runtime-tests.apk",root/"tests.apk")
        require(sha(staged)==sha(apk),"runtime and published APK differ")
        checks=read(iz,"INSTRUMENTATION-SHA256.txt",root).decode().split()
        require(checks[0]==sha(test),"instrumentation APK digest mismatch")
        provenance=read(iz,"BUILD_PROVENANCE.txt",root).decode().splitlines()
        require("commit="+a["sha"] in provenance and "run="+str(a["run"]) in provenance and "package=com.bushmeshmain.nodegpsdiagnostic" in provenance,"runtime input provenance")
    return {"tests":len(names),"runtime_input":inp,"runtime_test_apk_sha256":sha(test),"redacted_report_count":3,"hardware":"none","trip_evidence":trip.strip(),"scope":"archived API36 x86_64 emulator evidence only"}

def main():
    a=json.loads(sys.argv[1]); out=pathlib.Path("evidence");out.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as t:
        root=pathlib.Path(t); z=root/"native.zip"; provenance=download(a,z)
        require(provenance["originating_conclusion"]=="success","runtime run not successful")
        az=root/"apk.zip"; apk_provenance=download(a["apk_artifact"],az)
        require(apk_provenance["source"]==provenance["source"] and apk_provenance["run"]==provenance["run"],"APK evidence source mismatch")
        with zipfile.ZipFile(az) as archive:
            apk=member(archive,a["apk_artifact"].get("apk_member","app-release.apk"),root/"app.apk")
        require(sha(apk)==a["apk"],"actual APK mismatch")
        with zipfile.ZipFile(z) as ar:
            require(len(ar.namelist())==len(set(ar.namelist())),"duplicate evidence names")
            inventory=[{"path":i.filename,"bytes":i.file_size,"sha256":hashlib.file_digest(ar.open(i),"sha256").hexdigest()} for i in ar.infolist() if not i.is_dir()]
            result=route_audit(ar,root,a,apk) if a["worker"]==3 else gps_audit(ar,root,a,apk)
        result.update(provenance,apk_sha256=sha(apk),apk_artifact=apk_provenance,component_inventory=inventory,passed=True)
        (out/"native-audit.json").write_text(json.dumps(result,indent=2,allow_nan=False))
        print(json.dumps({k:v for k,v in result.items() if k!="component_inventory"},indent=2,allow_nan=False))
if __name__=="__main__":
    main()
