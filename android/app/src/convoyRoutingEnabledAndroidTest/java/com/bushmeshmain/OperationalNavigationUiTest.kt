package com.bushmeshmain

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.Assert.*
import org.junit.Test

/**
 * Full operational React Native UI in the bundled release APK on a disposable
 * emulator. GPS is supplied exclusively by the emulator's GNSS console to the
 * unchanged Android GPS provider. No injected JS state, native module calls,
 * fabricated routes, fixture search rows, or GPS eligibility overrides.
 * Emulator fixes are qualification inputs, not physical driving evidence.
 */
class OperationalNavigationUiTest {
    @Test fun searchPreviewExplicitStartSuspendAndEnd() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val automation = instrumentation.uiAutomation
        check(context.packageName == "com.bushmeshmain")
        check(android.os.Build.FINGERPRINT.contains("generic") || android.os.Build.FINGERPRINT.contains("sdk_gphone"))
        automation.serviceInfo = automation.serviceInfo.apply {
            flags = flags or AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
        }
        assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
        assertEquals(PackageManager.PERMISSION_DENIED,context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION))
        val dir = File(checkNotNull(context.getExternalFilesDir(null)),"navigation-ui-proof").apply { check(isDirectory || mkdirs()) }
        val activity = instrumentation.startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        var phase = "launch"
        fun root(): AccessibilityNodeInfo? = automation.windows.asSequence().mapNotNull { it.root }
            .firstOrNull { it.packageName?.toString() == context.packageName }
            ?: automation.rootInActiveWindow?.takeIf { it.packageName?.toString() == context.packageName }
        fun find(node: AccessibilityNodeInfo?, predicate: (AccessibilityNodeInfo)->Boolean): AccessibilityNodeInfo? {
            if (node == null) return null
            val bounds = Rect()
            node.getBoundsInScreen(bounds)
            if (node.isVisibleToUser && !bounds.isEmpty && predicate(node)) return node
            for (index in 0 until node.childCount) find(node.getChild(index),predicate)?.let { return it }
            return null
        }
        fun label(node: AccessibilityNodeInfo, value: String) =
            node.contentDescription?.toString() == value || node.text?.toString() == value
        fun scrollContainer(tree: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
            for (id in listOf("convoy-settings-scroll","convoy-map-options","device-gps-settings-scroll")) {
                find(tree) { it.isScrollable && it.viewIdResourceName?.substringAfterLast('/') == id }?.let { return it }
            }
            return find(tree) { it.isScrollable && it.className?.toString() == "android.widget.ScrollView" }
        }
        fun await(description: String, scroll: Boolean = false, timeout: Long = 40_000L,
                  predicate: (AccessibilityNodeInfo)->Boolean): AccessibilityNodeInfo {
            val deadline = SystemClock.uptimeMillis()+timeout
            var direction = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
            var attempts = 0
            while (SystemClock.uptimeMillis()<deadline) {
                val tree = root()
                find(tree,predicate)?.let { return it }
                if (scroll && attempts<50) {
                    val container = scrollContainer(tree)
                    if (container != null) {
                        attempts++
                        if (!container.performAction(direction)) {
                            direction = if (direction==AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
                                AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD else AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                        }
                        SystemClock.sleep(350)
                        continue
                    }
                }
                SystemClock.sleep(150)
            }
            error("UI phase $phase: $description unavailable, scroll attempts=$attempts")
        }
        fun text(value: String, scroll: Boolean = false) = await(value,scroll) { label(it,value) }
        fun contains(value: String, scroll: Boolean = false) = await(value,scroll) {
            it.text?.toString()?.contains(value) == true || it.contentDescription?.toString()?.contains(value) == true
        }
        fun button(value: String, enabled: Boolean, scroll: Boolean = true) = await("$value enabled=$enabled",scroll) {
            label(it,value) && it.isEnabled==enabled && (it.isClickable || !enabled)
        }
        fun tap(node: AccessibilityNodeInfo) {
            assertTrue("Action must be enabled in phase $phase",node.isEnabled)
            val rect=Rect()
            node.getBoundsInScreen(rect)
            assertFalse(rect.isEmpty)
            val down=SystemClock.uptimeMillis()
            for (action in listOf(MotionEvent.ACTION_DOWN,MotionEvent.ACTION_UP)) {
                val event=MotionEvent.obtain(down,SystemClock.uptimeMillis(),action,rect.exactCenterX(),rect.exactCenterY(),0)
                try { instrumentation.sendPointerSync(event) } finally { event.recycle() }
            }
            instrumentation.waitForIdleSync()
        }
        fun press(value: String, scroll: Boolean = true) = tap(button(value,true,scroll))
        fun input(value: String, content: String) {
            val node=await(value,true) { label(it,value) && it.isEditable && it.isEnabled }
            tap(node)
            val editable=await(value,true) { label(it,value) && it.isEditable && it.isEnabled }
            assertTrue("Actual text input rejected accessibility text",editable.performAction(
                AccessibilityNodeInfo.ACTION_SET_TEXT,Bundle().apply {
                    putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,content)
                }))
            await("entered $value",false) { it.isEditable && it.text?.toString()==content }
            if (automation.windows.any { it.type==AccessibilityWindowInfo.TYPE_INPUT_METHOD }) {
                instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
                instrumentation.waitForIdleSync()
            }
        }
        fun capture(name: String) {
            val image=checkNotNull(automation.takeScreenshot())
            try {
                File(dir,name+".png").outputStream().use { assertTrue(image.compress(Bitmap.CompressFormat.PNG,100,it)) }
            } finally { image.recycle() }
        }
        fun record(name: String) {
            capture(name)
            android.util.Log.i("BushMeshNavUiProof","NAV_UI_PHASE_PASS "+name)
        }
        fun awaitRaster() {
            val deadline=SystemClock.uptimeMillis()+60_000
            val loaded=AtomicBoolean(false)
            while (SystemClock.uptimeMillis()<deadline) {
                instrumentation.runOnMainSync {
                    val canvas=activity.window.decorView.findViewWithTag<View>("convoy-map-canvas")
                    val tile=activity.window.decorView.findViewWithTag<View>("convoy-map-loaded-tile")
                    loaded.set(canvas?.isShown==true && tile?.isShown==true && tile.width>0 && tile.height>0)
                }
                if (loaded.get()) return
                SystemClock.sleep(200)
            }
            error("Real packaged raster did not render")
        }
        fun openNavigation() {
            press("Map options",false)
            press("WAYPOINTS & NAVIGATION")
            text("Offline destination search",true)
        }
        fun leaveNavigation() {
            press("Back to Convoy settings",false)
            press("Close Convoy settings",false)
            button("Convoy microphone",true,false)
        }
        fun openGps() {
            press("Convoy settings",false)
            press("GPS & tracking")
            text("Phone GPS & preferences",true)
        }
        fun gpsSwitch(checked: Boolean) = await("phone GPS switch checked=$checked",true) {
            label(it,"Use phone GPS") && it.isCheckable && it.isChecked==checked && it.isEnabled
        }
        fun leaveGps() {
            press("Back to Convoy settings",false)
            press("Close Convoy settings",false)
        }
        try {
            awaitRaster()
            record("01-raster-offline")
            phase="search without permission"
            openNavigation()
            input("Search offline destinations","Bright")
            press("Bright")
            contains("High Country offline index",true)
            text("Fresh phone GPS required",true)
            button("Navigate",false)
            assertEquals(PackageManager.PERMISSION_DENIED,context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION))
            assertNull("Selection may not automatically create a route",find(root()) { label(it,"Start navigation") })
            record("02-search-selected-gps-blocked")
            leaveNavigation()

            phase="explicit phone GPS start"
            // Grant permissions in the disposable emulator only, AFTER the
            // no-permission control. Actual start remains a real UI action.
            automation.grantRuntimePermission(context.packageName,Manifest.permission.ACCESS_COARSE_LOCATION)
            automation.grantRuntimePermission(context.packageName,Manifest.permission.ACCESS_FINE_LOCATION)
            openGps()
            tap(gpsSwitch(false))
            gpsSwitch(true)
            leaveGps()
            openNavigation()
            text("Phone GPS · Current observation",true)
            record("03-native-gps-eligible")

            phase="known strict-snap destination"
            // The accepted High Country backend endpoints are public test
            // coordinates. The search result above is separately demonstrated;
            // do not assume a named representative POI is road-snappable.
            input("Destination coordinates","-37.1031962, 146.2501845")
            press("Select entered coordinates")
            press("Navigate")
            text("Route preview",true)
            contains("Route distance:",true)
            contains("Estimated journey time:",true)
            contains("4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e",true)
            button("Start navigation",true)
            record("04-real-valhalla-preview")
            phase="route overlay before start"
            press("View route on map")
            text("Route preview · start in Waypoints & navigation")
            press("Map options",false)
            press("FRAME ROUTE NORTH UP")
            awaitRaster()
            text("Route preview · start in Waypoints & navigation")
            record("05-raster-route-framed-preview")
            phase="explicit driver start"
            openNavigation()
            press("Start navigation")
            await("active route remaining",false) {
                it.text?.toString()?.endsWith(" remaining")==true
            }
            record("06-explicit-navigation-started")
            openNavigation()
            text("Active navigation",true)
            contains("Distance to instruction:",true)
            button("End navigation",true)
            record("07-active-guidance")
            leaveNavigation()
            phase="stop GPS while navigating"
            openGps()
            tap(gpsSwitch(true))
            gpsSwitch(false)
            leaveGps()
            text("Navigation suspended · check GPS or routing")
            openNavigation()
            text("GPS unavailable or stale · Guidance suspended",true)
            record("08-gps-loss-suspended")
            phase="end navigation"
            press("End navigation")
            leaveNavigation()
            awaitRaster()
            press("Map options",false)
            text("WAYPOINTS & NAVIGATION")
            assertNull("Ended route must not retain the visible frame action",find(root()) { label(it,"FRAME ROUTE NORTH UP") })
            press("Map options",false)
            button("Convoy microphone",true,false)
            assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
            assertEquals(PackageManager.PERMISSION_DENIED,context.checkSelfPermission(Manifest.permission.RECORD_AUDIO))
            record("09-ended-raster-radio-preserved")
            android.util.Log.i("BushMeshNavUiProof","OPERATIONAL_RN_NAVIGATION_UI_PASS phases=9 emulator-only")
        } catch (failure: Throwable) {
            runCatching { capture("failure-"+phase.replace(Regex("[^a-zA-Z0-9]+"),"-")) }
            android.util.Log.e("BushMeshNavUiProof","NAV_UI_PHASE_FAIL "+phase,failure)
            throw failure
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
        }
    }
}
