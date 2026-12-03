package com.bushmeshmain.routingfeasibility
import android.content.Intent
import android.content.pm.PackageManager
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test

class BridgeProofTest {
    @Test fun actualReactNativeBridge() {
        val instrumentation=InstrumentationRegistry.getInstrumentation()
        val context=instrumentation.targetContext
        assertEquals(PackageManager.PERMISSION_DENIED,context.checkSelfPermission("android.permission.INTERNET"))
        context.startActivity(Intent(context,BridgeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        val deadline=android.os.SystemClock.elapsedRealtime()+180000
        while(android.os.SystemClock.elapsedRealtime()<deadline) {
            val root=instrumentation.uiAutomation.rootInActiveWindow
            val passes=root?.findAccessibilityNodeInfosByText("BRIDGE_PROOF_PASS").orEmpty()
            if(passes.isNotEmpty())return
            val failures=root?.findAccessibilityNodeInfosByText("BRIDGE_PROOF_FAIL").orEmpty()
            assertTrue("JS bridge failure: "+failures.firstOrNull()?.text,failures.isEmpty())
            Thread.sleep(500)
        }
        fail("React Native bridge proof timed out")
    }
}
