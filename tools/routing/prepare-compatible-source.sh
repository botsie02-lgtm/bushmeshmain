#!/usr/bin/env bash
set -euo pipefail
root="$(pwd)"
mkdir -p routing-evidence routing-symbols
work="$RUNNER_TEMP/valhalla-compat"
mkdir -p "$work"
dest="$root/android/routing-feasibility/build/compat-source"
mkdir -p "$dest"/{wrapper,models,config,resources,jniLibs}
repo=https://repo.maven.apache.org/maven2
cd "$work"
fetch() { curl -fLsS --retry 3 "$repo/$1" -o "${1##*/}"; }
if [[ -d "$root/retained-routing-inputs" && -d "$root/retained-routing-symbols" ]]; then
  cp "$root"/retained-routing-inputs/{valhalla-models-0.6.0-sources.jar,valhalla-models-config-0.6.0-sources.jar,valhalla-models-0.6.0.pom,valhalla-models-config-0.6.0.pom} .
  cat > "$root/routing-evidence/retained-input-origin.txt" <<'EOF'
Accepted source build 0c1591fb0fdda39d7a71982e258e6f9b54f264ba workflow 47011859021.
Source artifact 15675367360; unstripped native artifact 15674939320.
Original published AAR SHA256 60f8b22c822bc06e3bb1c01b76bd3266845660ea056a601a08238a55617fa2a0 was verified in that build.
This build verifies retained individual inputs, not the entire Maven AAR.
EOF
  (cd "$root/retained-routing-symbols" && sha256sum -c <<'EOF'
d5b976e0b34ef101b3dc6b9663b20d518b302f89bceb6941f4c285dfe2f4c87c  arm64-v8a/libvalhalla-wrapper.so
c4d6001bda2ebeb971029a25a36a2839fce28568fc48ddf94fed74c447175bd5  armeabi-v7a/libvalhalla-wrapper.so
e220d1097b25ae8b2db91767465b9e0a07127e8e988dec947fe56d32ba615ef2  x86_64/libvalhalla-wrapper.so
da428478d54a39fb8760a22e2d13c55f1b04d7ae13796bc6ba180affc930f702  x86/libvalhalla-wrapper.so
EOF
  ) | tee "$root/routing-evidence/retained-native-verification.txt"
  export ROUTING_RETAINED_SYMBOLS="$root/retained-routing-symbols"
else
fetch io/github/rallista/valhalla-mobile/0.6.6/valhalla-mobile-0.6.6.aar
echo '60f8b22c822bc06e3bb1c01b76bd3266845660ea056a601a08238a55617fa2a0  valhalla-mobile-0.6.6.aar' | sha256sum -c
for model in valhalla-models valhalla-models-config; do
  fetch "io/github/rallista/$model/0.6.0/$model-0.6.0-sources.jar"
  fetch "io/github/rallista/$model/0.6.0/$model-0.6.0.pom"
done
fi
cat > sources.sha256 <<'EOF'
51086745235cc40d48c7bfe578f8b0f44b373562fcbc89f7aa6b3bb6d67e0199  valhalla-models-0.6.0-sources.jar
c1b44ed533c17b625f362cdddbb98cb89963a6ffe52dd9697b341c2a291bffd5  valhalla-models-config-0.6.0-sources.jar
d1ada5466374d535d15432a234b65c5f3e519738b47d9f804ecb13abc005a2be  valhalla-models-0.6.0.pom
df2333df2368b7f84aaf54641187e00813eb5fb9fe344348bf559e1effff9dc3  valhalla-models-config-0.6.0.pom
EOF
sha256sum -c sources.sha256
cp *.pom *-sources.jar sources.sha256 "$root/routing-evidence/"
sha256sum *.jar *.pom | tee "$root/routing-evidence/source-input-hashes.txt"
git clone --no-checkout https://github.com/Rallista/valhalla-mobile.git mobile
git -C mobile checkout --detach d03c3f51925f9e0211013a6e90a69dd216654810
test "$(git -C mobile rev-parse HEAD)" = d03c3f51925f9e0211013a6e90a69dd216654810
test "$(git -C mobile ls-tree HEAD src/valhalla | awk '{print $3}')" = a919bb6b64d61d12f79ea5466d5cf599a39714ad
cp -r mobile/android/valhalla/src/main/java/. "$dest/wrapper/"
cp -Lr mobile/android/valhalla/src/main/resources/. "$dest/resources/"
# Preserve exact upstream resource contents rather than a broken relative symlink.
test -f "$dest/resources/com/valhalla/valhalla/default.json"
cmp mobile/apple/Sources/Valhalla/SupportData/default.json "$dest/resources/com/valhalla/valhalla/default.json"
cp mobile/LICENSE.md "$root/routing-evidence/VALHALLA-MOBILE-LICENSE.md"
curl -fLsS https://raw.githubusercontent.com/Rallista/valhalla-openapi-models-kotlin/41894ceef62c0a170ca007fcfc3cfcb4e2958fca/LICENSE.md -o "$root/routing-evidence/VALHALLA-MODELS-LICENSE.md"
cmp "$root/routing-evidence/VALHALLA-MOBILE-LICENSE.md" "$root/routing-evidence/VALHALLA-MODELS-LICENSE.md"
curl -fLsS https://raw.githubusercontent.com/valhalla/valhalla/a919bb6b64d61d12f79ea5466d5cf599a39714ad/COPYING -o "$root/routing-evidence/VALHALLA-COPYING"
cp "$root"/routing-output/LICENCES.txt "$root/routing-evidence/OSM-LICENCES.txt"
python3 - "$dest" <<'PY'
import pathlib,sys,zipfile,shutil,os
dest=pathlib.Path(sys.argv[1])
for name,target in [('valhalla-models','models'),('valhalla-models-config','config')]:
    with zipfile.ZipFile(name+'-0.6.0-sources.jar') as z:
        count=0
        for entry in z.infolist():
            p=pathlib.PurePosixPath(entry.filename)
            assert not p.is_absolute() and '..' not in p.parts
            if p.suffix not in ('.kt','.java'): continue
            output=dest/target/p
            output.parent.mkdir(parents=True,exist_ok=True)
            output.write_bytes(z.read(entry))
            count+=1
        assert count, name
        print(name,'source files',count)
retained=os.environ.get("ROUTING_RETAINED_SYMBOLS")
if retained:
    for abi in ['arm64-v8a','armeabi-v7a','x86_64','x86']:
        path=dest/'jniLibs'/abi/'libvalhalla-wrapper.so'
        path.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(pathlib.Path(retained)/abi/path.name,path)
else:
    with zipfile.ZipFile('valhalla-mobile-0.6.6.aar') as z:
        for abi in ['arm64-v8a','armeabi-v7a','x86_64','x86']:
            path=dest/'jniLibs'/abi/'libvalhalla-wrapper.so'
            path.parent.mkdir(parents=True,exist_ok=True)
            path.write_bytes(z.read('jni/'+abi+'/libvalhalla-wrapper.so'))
PY
ndk="$ANDROID_HOME/ndk/27.1.12297006/toolchains/llvm/prebuilt/linux-x86_64/bin"
if ! test -x "$ndk/llvm-strip"; then
  echo "Installing exact existing BushMesh NDK 27.1.12297006"
  "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "ndk;27.1.12297006"
fi
test -x "$ndk/llvm-strip"
for abi in arm64-v8a armeabi-v7a x86_64 x86; do
  lib="$dest/jniLibs/$abi/libvalhalla-wrapper.so"
  mkdir -p "$root/routing-symbols/$abi"
  cp "$lib" "$root/routing-symbols/$abi/"
  "$ndk/llvm-readelf" -W -S -d -l "$lib" > "$root/routing-evidence/$abi-before.txt"
  stat -c "BEFORE $abi %s" "$lib" | tee -a "$root/routing-evidence/native-sizes.txt"
  "$ndk/llvm-strip" --strip-debug "$lib"
  "$ndk/llvm-readelf" -W -S -d -l "$lib" > "$root/routing-evidence/$abi-after.txt"
  stat -c "AFTER $abi %s" "$lib" | tee -a "$root/routing-evidence/native-sizes.txt"
  sha256sum "$lib" "$root/routing-symbols/$abi/libvalhalla-wrapper.so" >> "$root/routing-evidence/native-fingerprints.txt"
done
find "$dest" -type f -print0 | sort -z | xargs -0 sha256sum > "$root/routing-evidence/rebuilt-input-files.txt"

