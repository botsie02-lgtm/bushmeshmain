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
import android.view.WindowInsets
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.json.JSONObject
import java.util.Locale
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
            var attempts = 0
            while (SystemClock.uptimeMillis()<deadline) {
                val tree = root()
                find(tree,predicate)?.let { return it }
                if (scroll && attempts<50) {
                    val container = scrollContainer(tree)
                    if (container != null) {
                        // Stable accessibility targets may be above the editor
                        // after removal or restoration. Android ScrollView may
                        // report a successful forward action at the bottom.
                        // Scan in both directions without inventing visibility.
                        val direction = if ((attempts/6)%2==0)
                            AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                            else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                        attempts++
                        container.performAction(direction)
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
        // Query actual window-inset state on the main thread rather than
        // sampling accessibility windows once during keyboard animation.
        fun imeVisible(): Boolean {
            var visible = false
            instrumentation.runOnMainSync {
                visible = activity.window.decorView.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == true
            }
            return visible || automation.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }
        }
        fun awaitIme(expected: Boolean) {
            val deadline=SystemClock.uptimeMillis()+15_000L
            var stable=0
            while (SystemClock.uptimeMillis()<deadline) {
                stable=if (imeVisible()==expected) stable+1 else 0
                if (stable>=3) return
                SystemClock.sleep(150)
            }
            error("UI phase $phase: IME did not settle visible=$expected")
        }
        fun input(value: String, content: String) {
            val node=await(value,true) { label(it,value) && it.isEditable && it.isEnabled }
            tap(node)
            val editable=await(value,true) { label(it,value) && it.isEditable && it.isEnabled }
            assertTrue("Actual text input rejected accessibility text",editable.performAction(
                AccessibilityNodeInfo.ACTION_SET_TEXT,Bundle().apply {
                    putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,content)
                }))
            await("entered $value",false) { it.isEditable && it.text?.toString()==content }
            awaitIme(true)
            android.util.Log.i("BushMeshNavUiProof","NAV_UI_INPUT_SETTLED label=$value ime=true")
        }
        // Only tap a real fully visible native control, with its accessibility
        // bounds inside the actual clipped native view and outside the IME.
        // A partially visible or stale accessibility node is not a touch target.
        fun verifiedBounds(node: AccessibilityNodeInfo, prefix: String): Rect? {
            val tag=node.viewIdResourceName?.substringAfterLast('/') ?: return null
            if (!tag.startsWith(prefix)) return null
            val accessible=Rect()
            node.getBoundsInScreen(accessible)
            var native: Rect? = null
            instrumentation.runOnMainSync {
                val view=activity.window.decorView.findViewWithTag<View>(tag)
                if (view != null && view.isShown && view.isEnabled && view.isAttachedToWindow && view.width>0 && view.height>0) {
                    val local=Rect()
                    if (view.getLocalVisibleRect(local) && local.width()==view.width && local.height()==view.height) {
                        val xy=IntArray(2)
                        view.getLocationOnScreen(xy)
                        local.offset(xy[0],xy[1])
                        native=local
                    }
                }
            }
            val rect=native ?: return null
            if (!rect.contains(accessible.centerX(),accessible.centerY())) return null
            for (window in automation.windows.filter { it.type==AccessibilityWindowInfo.TYPE_INPUT_METHOD }) {
                val keyboard=Rect()
                window.getBoundsInScreen(keyboard)
                if (Rect.intersects(rect,keyboard)) return null
            }
            return rect
        }
        fun capture(name: String) {
            val image=checkNotNull(automation.takeScreenshot())
            try {
                File(dir,name+".png").outputStream().use { assertTrue(image.compress(Bitmap.CompressFormat.PNG,100,it)) }
            } finally { image.recycle() }
        }
        fun pressInputSelection(value: String, prefix: String, keyboardOpen: Boolean = true) {
            // The original search and first coordinate selection still prove a
            // real keyboard-visible tap. Long planned trips require the normal
            // physical keyboard Back action before reaching obscured controls.
            if (!keyboardOpen && imeVisible()) {
                instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
                instrumentation.waitForIdleSync()
                awaitIme(false)
                android.util.Log.i("BushMeshNavUiProof", "NAV_UI_KEYBOARD_DISMISSED_FOR_LONG_ITINERARY")
            }
            val deadline=SystemClock.uptimeMillis()+40_000L
            var previous: Rect?=null
            var previousTag: String?=null
            var attempts=0
            while (SystemClock.uptimeMillis()<deadline) {
                val tree=root()
                val node=find(tree) { label(it,value) && it.isEnabled && it.isClickable && verifiedBounds(it,prefix)!=null }
                val bounds=node?.let { verifiedBounds(it,prefix) }
                val tag=node?.viewIdResourceName
                if (bounds!=null && node!=null) {
                    if (bounds==previous && tag==previousTag) {
                        assertEquals("Stable selection target keyboard state",keyboardOpen,imeVisible())
                        capture("before-selection-"+prefix.trimEnd('-'))
                        android.util.Log.i("BushMeshNavUiProof","NAV_UI_TOUCH_TARGET label=$value id=$tag visible=$bounds ime="+keyboardOpen)
                        tap(node)
                        // No retrying clicks or direct accessibility ACTION_CLICK:
                        // one physical tap must commit selection and dismiss IME.
                        awaitIme(false)
                        android.util.Log.i("BushMeshNavUiProof","NAV_UI_SELECTION_IME_DISMISSED label=$value")
                        return
                    }
                    previous=bounds
                    previousTag=tag
                } else {
                    previous=null
                    previousTag=null
                    if (attempts<50) {
                        val container=scrollContainer(tree)
                        if (container!=null) {
                            // Some React Native ScrollViews report success even
                            // after reaching an end. Sweep both directions
                            // deliberately; do not enlarge hit geometry.
                            val direction = if ((attempts / 6) % 2 == 0)
                                AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                                else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                            attempts++
                            container.performAction(direction)
                            if (attempts % 6 == 0) android.util.Log.i("BushMeshNavUiProof",
                                "NAV_UI_SCROLL_SWEEP label=$value attempts=$attempts")
                        }
                    }
                }
                SystemClock.sleep(250)
            }
            error("UI phase $phase: stable fully visible touch target $value unavailable, scroll attempts=$attempts")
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
        fun speechLog(): String {
            val fd=automation.executeShellCommand("logcat -d -s BushMeshNavigationSpeech:I")
            return android.os.ParcelFileDescriptor.AutoCloseInputStream(fd).bufferedReader().use { it.readText() }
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
            pressInputSelection("Bright","offline-destination-result-")
            contains("High Country offline index",true)
            android.util.Log.i("BushMeshNavUiProof","NAV_UI_DESTINATION_COMMITTED source=actual-offline-search")
            // Scrolling and keyboard dismissal must not erase selected state.
            text("Fresh phone GPS required",true)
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
            pressInputSelection("Select entered coordinates","operational-select-coordinates")
            text("User-entered coordinate",true)
            press("Navigate")
            text("Route preview",true)
            contains("Route distance:",true)
            contains("Estimated journey time:",true)
            contains("4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e",true)
            button("Start navigation",true)
            val speechSwitch=await("Spoken navigation available and off",true) {
                label(it,"Spoken navigation") && it.isCheckable && !it.isChecked && it.isEnabled
            }
            tap(speechSwitch)
            await("Spoken navigation on",true) { label(it,"Spoken navigation") && it.isCheckable && it.isChecked }
            assertFalse("Preview must never speak",speechLog().contains("NAVIGATION_TTS_STARTED"))
            record("04-real-valhalla-preview")
            phase="route overlay before start"
            press("View route on map")
            text("Route preview · start in Waypoints & navigation")
            press("Map options",false)
            press("FRAME ROUTE NORTH UP")
            awaitRaster()
            text("Route preview · start in Waypoints & navigation")
            record("05-raster-route-framed-preview")
            phase="operational vector preview"
            press("Map options",false)
            press("USE HIGH COUNTRY VECTOR")
            text("Offline vector · Day")
            capture("vector-day-preview")
            press("Map options",false)
            press("VECTOR NIGHT")
            text("Offline vector · Night")
            capture("vector-night-preview")
            assertFalse("Vector preview must never speak",speechLog().contains("NAVIGATION_TTS_STARTED"))
            phase="explicit driver start"
            openNavigation()
            press("Start navigation")
            await("active route remaining",false) {
                it.text?.toString()?.endsWith(" remaining")==true
            }
            record("06-explicit-navigation-started")
            // Actual Android engine callback, not the JS cue or a queued
            // promise. Require completion of a real on-route instruction.
            val speechDeadline=SystemClock.uptimeMillis()+20_000L
            while (SystemClock.uptimeMillis()<speechDeadline && !speechLog().contains("NAVIGATION_TTS_COMPLETED")) {
                SystemClock.sleep(300)
            }
            val spoken=speechLog()
            assertTrue("Actual route cue never reached Android TTS onStart",spoken.contains("NAVIGATION_TTS_STARTED"))
            assertTrue("Actual route cue did not finish offline",spoken.contains("NAVIGATION_TTS_COMPLETED"))
            android.util.Log.i("BushMeshNavUiProof","NAVIGATION_ROUTE_SPEECH_COMPLETED")
            openNavigation()
            text("Active navigation",true)
            contains("Distance to instruction:",true)
            button("End navigation",true)
            record("07-active-guidance")
            leaveNavigation()
            text("Offline vector · Night")
            capture("vector-active-navigation")
            press("Map options",false)
            press("USE OFFLINE RASTER")
            awaitRaster()
            android.util.Log.i("BushMeshNavUiProof","OPERATIONAL_VECTOR_AND_RASTER_NAVIGATION_PASS")
            phase="stop GPS while navigating"
            openGps()
            tap(gpsSwitch(true))
            gpsSwitch(false)
            leaveGps()
            text("Navigation suspended · check GPS or routing")
            openNavigation()
            text("GPS unavailable or stale · Guidance suspended",true)
            record("08-gps-loss-suspended")
            val suspendedStarts=speechLog().lineSequence().count { it.contains("NAVIGATION_TTS_STARTED") }
            SystemClock.sleep(1500)
            assertEquals("Suspended route must not speak",suspendedStarts,speechLog().lineSequence().count { it.contains("NAVIGATION_TTS_STARTED") })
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

            phase="genuine multi-stop user interaction"
            // Read only native qualification evidence written by a separate
            // genuine backend invocation. App JS never receives this file.
            val proofFile=File(checkNotNull(context.getExternalFilesDir(null)),"verified-valhalla-ui-stops.json")
            assertTrue("Native three-leg proof coordinates missing",proofFile.isFile)
            val proof=JSONObject(proofFile.readText())
            assertEquals("4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e",proof.getString("graphSha256"))
            val viaA=proof.getJSONObject("viaA")
            val viaB=proof.getJSONObject("viaB")
            fun coordinate(row:JSONObject)=String.format(Locale.US,"%.7f, %.7f",row.getDouble("latitude"),row.getDouble("longitude"))
            openGps()
            tap(gpsSwitch(false))
            gpsSwitch(true)
            leaveGps()
            openNavigation()
            text("Phone GPS · Current observation",true)
            // A genuine search result must be selectable into a draft.
            input("Search offline destinations","Bright")
            pressInputSelection("Bright","offline-destination-result-")
            press("Add stop")
            text("Planned road trip · 1 stops",true)
            // Waypoints for the actual road test come from the native
            // Valhalla result, but each is entered through real React Native UI.
            for (row in listOf(viaA,viaB,JSONObject().put("latitude",-37.1031962).put("longitude",146.2501845))) {
                input("Destination coordinates",coordinate(row))
                pressInputSelection("Select entered coordinates","operational-select-coordinates",false)
                press("Add stop")
            }
            text("Planned road trip · 4 stops",true)
            // Remove the unsnappable searched town. The native route must
            // retain the actual two intermediate road stops and destination.
            press("Remove stop 1")
            text("Planned road trip · 3 stops",true)
            press("Move stop 1 down")
            press("Move stop 2 up")
            text("Planned road trip · 3 stops",true)
            capture("multi-stop-edited")
            input("Planned route name","High Country multi leg")
            pressInputSelection("Save planned trip","planned-save-action",false)
            capture("multi-stop-after-save-tap")
            contains("Planned trip saved in encrypted local storage",true)
            contains("Saved road itineraries · 1/8",true)
            press("Clear planned trip")
            text("Planned road trip · 0 stops",true)
            press("Restore planned trip: High Country multi leg")
            text("Planned road trip · 3 stops",true)
            assertNull("Restored itinerary must not start navigation",find(root()){label(it,"Start navigation")})
            capture("multi-stop-restored")
            press("Preview planned trip")
            text("Route preview",true)
            await("Verified Valhalla route legs · 3",true,120000L) { label(it,"Verified Valhalla route legs · 3") }
            contains("Leg 1:",true)
            contains("Leg 2:",true)
            contains("Leg 3:",true)
            contains("4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e",true)
            button("Start navigation",true)
            capture("multi-stop-valhalla-preview")
            press("View route on map")
            press("Map options",false)
            press("USE HIGH COUNTRY VECTOR")
            contains("Offline vector · Night")
            capture("multi-stop-vector-road-route")
            openNavigation()
            press("Start navigation")
            await("active multi-stop route remaining",false){
                it.text?.toString()?.endsWith(" remaining")==true
            }
            openNavigation()
            text("Next destination: Stop 1",true)
            capture("multi-stop-active-first-leg")
            // The host emulator GNSS console follows these actual native
            // markers. No mock provider, JS injection or route fixture.
            android.util.Log.i("BushMeshNavUiProof","MULTI_STOP_GNSS_ADVANCE_A")
            text("Next destination: Stop 2",true)
            capture("multi-stop-advanced-second-leg")
            android.util.Log.i("BushMeshNavUiProof","MULTI_STOP_GNSS_ADVANCE_B")
            text("Next destination: Final destination",true)
            capture("multi-stop-advanced-final-leg")
            android.util.Log.i("BushMeshNavUiProof","MULTI_STOP_GNSS_ADVANCE_FINAL")
            text("Arrived",true)
            capture("multi-stop-arrived")
            press("End navigation")
            leaveNavigation()
            press("Map options",false)
            press("USE OFFLINE RASTER")
            awaitRaster()
            button("Convoy microphone",true,false)
            assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
            assertEquals(PackageManager.PERMISSION_DENIED,context.checkSelfPermission(Manifest.permission.RECORD_AUDIO))
            android.util.Log.i("BushMeshNavUiProof","OPERATIONAL_RN_MULTISTOP_UI_PASS stops=3 legs=3 restored=1 gps-advanced=3 emulator-only")
        } catch (failure: Throwable) {
            runCatching { capture("failure-"+phase.replace(Regex("[^a-zA-Z0-9]+"),"-")) }
            android.util.Log.e("BushMeshNavUiProof","NAV_UI_PHASE_FAIL "+phase,failure)
            throw failure
        } finally {
            instrumentation.runOnMainSync { activity.finish() }
        }
    }
}
