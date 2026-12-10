#!/usr/bin/env python3
"""Narrow adaptation of accepted Worker 1.1 constructor/style/destroy hook.
No diagnostic observer or feasibility entry point in the operational build."""
from pathlib import Path
import hashlib,json
p=Path("node_modules/@maplibre/maplibre-react-native")
assert json.loads((p/"package.json").read_text())["version"]=="11.5.1"
f=p/"android/src/main/java/org/maplibre/reactnative/components/mapview/MLRNMapView.kt"
s=f.read_text()
assert hashlib.sha256(s.encode()).hexdigest()=="53e644028f7fa92f40f79cf3bb6f41c81485a9c8f71a5c0e9e96354b27537eb2"
style='''        if (context.packageName == "com.bushmeshmain" && value != null) {
            Class.forName("com.bushmeshmain.vector.OperationalVectorBootstrap")
                .getMethod("bind", MapView::class.java, String::class.java).invoke(null, this, value)
        }
'''
destroy='''        if (context.packageName == "com.bushmeshmain") {
            Class.forName("com.bushmeshmain.vector.OperationalVectorBootstrap")
                .getMethod("destroyed", MapView::class.java).invoke(null, this)
        }'''
for old,new in [
    ("    fun setReactMapStyle(value: String?) {\n","    fun setReactMapStyle(value: String?) {\n"+style),
    ("    override fun onDestroy() {\n        super.onDestroy()", "    override fun onDestroy() {\n        super.onDestroy()\n"+destroy),
]:
    assert s.count(old)==1,old
    s=s.replace(old,new)
f.write_text(s)
print("OPERATIONAL_VECTOR_LEASE_HOOK sha256="+hashlib.sha256(s.encode()).hexdigest())
