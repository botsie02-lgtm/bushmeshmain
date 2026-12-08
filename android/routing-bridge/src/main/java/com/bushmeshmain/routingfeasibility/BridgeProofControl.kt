package com.bushmeshmain.routingfeasibility

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

/** Qualification-only module. Never register in the operational application.
 * It controls the fixture lease acquisition, not native costing or route output. */
internal class BridgeProofControl(context:ReactApplicationContext,private val source:BridgeFixtureGraphSource):
    ReactContextBaseJavaModule(context) {
    override fun getName()="BushMeshRoutingBridgeProofControl"
    private fun execute(p:Promise,work:()->Any?) {
        try { p.resolve(work()) } catch(e:Exception) { p.reject("FIXTURE_CONTROL",e.message,e) }
    }
    @ReactMethod fun armHold(p:Promise)=execute(p){source.armHold();true}
    @ReactMethod fun unblock(p:Promise)=execute(p){source.unblock();true}
    @ReactMethod fun armCorruption(p:Promise)=execute(p){source.armCorruption();true}
    @ReactMethod fun snapshot(p:Promise)=execute(p){source.snapshot().toString()}
    override fun invalidate(){source.unblock();super.invalidate()}
}
internal class BridgeProofControlPackage(private val source:BridgeFixtureGraphSource):ReactPackage {
    override fun createNativeModules(context:ReactApplicationContext):List<NativeModule> =
        listOf(BridgeProofControl(context,source))
    override fun createViewManagers(context:ReactApplicationContext):List<ViewManager<*,*>> = emptyList()
}
