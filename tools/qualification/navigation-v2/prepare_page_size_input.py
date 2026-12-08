"""Prepare exact already-authorised isolated GPS inputs for a 16 KiB emulator."""
import hashlib
import json
import os
import pathlib
import re
import subprocess
import tempfile
import zipfile
from verify_candidate import download, member, require, sha, SIGNER
from check_artifacts import apk

SOURCE="693ed5e7eb6aa776c36ebf1679ce1f8c7eb2a919"
APK="20db94246f194aa9f4b41c946cf881748124147dd1ddada1fcaaadbba54bb107"
TEST="f584f937d35bd779b4f25abc02b6497724ca133db73d77b1119b12efd31cfde8"
PKG="com.bushmeshmain.nodegpsdiagnostic"
root=pathlib.Path("page-size-input")
root.mkdir(exist_ok=False)
evidence=pathlib.Path("page-size-evidence")
evidence.mkdir(exist_ok=True)
lock=json.loads(pathlib.Path("tools/qualification/navigation-v2/candidates.json").read_text())
a=next(x for x in lock["runtime"] if x["worker"]==4)
require(a["sha"]==SOURCE and a["apk"]==APK and a["input"]["id"]==15676167684 and a["apk_artifact"]["id"]==15677510250,"unexpected diagnostic identity")
with tempfile.TemporaryDirectory() as t:
    t=pathlib.Path(t)
    published=download(a["apk_artifact"],t/"published.zip")
    staged=download(a["input"],t/"input.zip")
    require(published["originating_conclusion"]==staged["originating_conclusion"]=="success","unsuccessful origin")
    with zipfile.ZipFile(t/"published.zip") as z:
        p=member(z,"app-release.apk",root/"app.apk")
    with zipfile.ZipFile(t/"input.zip") as z:
        q=member(z,"app-release.apk",t/"staged.apk")
        test=member(z,"runtime-tests.apk",root/"tests.apk")
    require(sha(p)==sha(q)==APK and sha(test)==TEST,"staged APK identity mismatch")
sdk=pathlib.Path(os.environ["ANDROID_HOME"])/"build-tools"/"36.0.0"
for p,expected in [(p,PKG),(test,PKG+".test")]:
    b=subprocess.check_output([str(sdk/"aapt"),"dump","badging",str(p)],text=True)
    s=subprocess.check_output([str(sdk/"apksigner"),"verify","--print-certs",str(p)],text=True)
    require("package: name='"+expected+"'" in b,"package mismatch")
    signers=re.findall(r"(?im)^Signer #\d+ certificate SHA-256 digest:\s*([a-f0-9]{64})\s*$",s)
    require(signers==[SIGNER],"signer mismatch")
    (evidence/(p.name+".badging.txt")).write_text(b)
    (evidence/(p.name+".signer.txt")).write_text(s)
    if expected.endswith(".test"):
        manifest=subprocess.check_output([str(sdk/"aapt"),"dump","xmltree",str(p),"AndroidManifest.xml"],text=True)
        require(re.search(r'android:targetPackage[^\n]*"'+re.escape(PKG)+r'"',manifest),"test target mismatch")
        (evidence/"test-manifest.txt").write_text(manifest)
result=apk(root/"app.apk",APK,["libreactnative.so"])
require(result["passed"],"native static check failed")
subprocess.run([str(sdk/"zipalign"),"-c","-P","16","4",str(root/"app.apk")],check=True)
(evidence/"staged-identity.json").write_text(json.dumps({"source":SOURCE,"apk_sha256":APK,"test_apk_sha256":TEST,"published":published,"staged":staged,"native_static":result},indent=2))
