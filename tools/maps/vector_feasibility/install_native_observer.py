#!/usr/bin/env python3
"""Instrument the exact pinned wrapper only in the isolated feasibility build.
No changes to map rendering, style handling, dependencies or production builds.
"""
from pathlib import Path
import hashlib,json
p=Path("node_modules/@maplibre/maplibre-react-native")
assert json.loads((p/"package.json").read_text())["version"]=="11.5.1"
f=p/"android/src/main/java/org/maplibre/reactnative/components/mapview/MLRNMapView.kt"
s=f.read_text()
before=hashlib.sha256(s.encode()).hexdigest()
assert before=="53e644028f7fa92f40f79cf3bb6f41c81485a9c8f71a5c0e9e96354b27537eb2",before
hook='''        if (context.packageName.endsWith(".vectorfeasibility")) {
            Class.forName("com.bushmeshmain.vector.VectorNativeObserver")
                .getMethod("attach", MapView::class.java).invoke(null, this)
        }
'''
destroy='''        if (context.packageName.endsWith(".vectorfeasibility")) {
            Class.forName("com.bushmeshmain.vector.VectorNativeObserver")
                .getMethod("detach", MapView::class.java).invoke(null, this)
        }
'''
style='''        if (context.packageName.endsWith(".vectorfeasibility") && value != null) {
            Class.forName("com.bushmeshmain.vector.VectorNativeObserver")
                .getMethod("style", MapView::class.java, String::class.java).invoke(null, this, value)
        }
'''
for old,new in [
 ("    init {\n        onCreate(null)", "    init {\n"+hook+"        onCreate(null)"),
 ("    override fun onDestroy() {\n        super.onDestroy()", "    override fun onDestroy() {\n"+destroy+"        super.onDestroy()"),
 ("    fun setReactMapStyle(value: String?) {\n", "    fun setReactMapStyle(value: String?) {\n"+style),
]:
    assert s.count(old)==1,old
    s=s.replace(old,new)
assert hashlib.sha256(s.encode()).hexdigest()=="245439ba8e96d9dd786d6e8158b14a2477114612fa5cf39aae7dfa652bbc53d5"
# Move the disposal hook after actual SDK destruction, preserving exact other hooks.
old="    override fun onDestroy() {\n"+destroy+"        super.onDestroy()"
new="    override fun onDestroy() {\n        super.onDestroy()\n"+destroy.rstrip("\n")
assert s.count(old)==1
s=s.replace(old,new)
assert hashlib.sha256(s.encode()).hexdigest()=="52557dad0abf7a2248fa4c5a99f9488dee8b7448ad18fdf0dd0102b2abae4e33"
f.write_text(s)
print("MAPLIBRE_OBSERVER_PATCH version=11.5.1 before="+before+" after="+hashlib.sha256(s.encode()).hexdigest())
