package com.bushmeshmain.radio

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.accessibilityservice.AccessibilityServiceInfo
import android.os.SystemClock
import android.provider.Settings
import android.view.View
import androidx.test.platform.app.InstrumentationRegistry
import com.bushmeshmain.MainActivity
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Tests the same signed APK, not a mock tile fixture or injected GPS. */
class BuiltInMapUiTest {
  @Test fun actualBundledMapRendersWithoutLocationOrNetwork() {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val context = instrumentation.targetContext
    val coldRestart = InstrumentationRegistry.getArguments().getString("waypointTestColdRestart") == "true"
    val automation = instrumentation.uiAutomation
    val serviceInfo = automation.serviceInfo
    serviceInfo.flags = serviceInfo.flags or AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
    automation.serviceInfo = serviceInfo
    assertEquals("com.bushmeshmain.radioredesign", context.packageName)
    assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
    assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION))
    val manifest = JSONObject(context.assets.open("bushmesh-maps/australia.manifest.json").bufferedReader().use { it.readText() })
    val packId = manifest.getString("id")
    val version = manifest.getString("version")
    assertEquals("bushmesh-au-builtin-v1", packId)
    val activity = instrumentation.startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    try {
      val deadline = SystemClock.uptimeMillis() + 60_000
      val visible = AtomicBoolean(false)
      while (SystemClock.uptimeMillis() < deadline) {
        instrumentation.runOnMainSync {
          val canvas = activity.window.decorView.findViewWithTag<View>("convoy-map-canvas")
          val tile = activity.window.decorView.findViewWithTag<View>("convoy-map-loaded-tile")
          visible.set(canvas?.isShown == true && tile?.isShown == true && tile.width > 0 && tile.height > 0)
        }
        if (visible.get()) break
        SystemClock.sleep(200)
      }
      assertTrue("Fresh Convoy must display at least one actually loaded packaged raster tile", visible.get())
      val archive = checkNotNull(BushMeshVerifiedMapPackStore.resolve(context.filesDir, packId, version, "mbtiles"))
      assertEquals(manifest.getLong("expectedBytes"), archive.length())
      val digest = MessageDigest.getInstance("SHA-256")
      archive.inputStream().use { stream ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          val count = stream.read(buffer)
          if (count < 0) break
          digest.update(buffer, 0, count)
        }
      }
      assertEquals(manifest.getString("sha256"), digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) })
      // National and Tasmanian sample coverage uses real coordinates, not GPS fixes.
      for ((lat, lon) in listOf(-25.0 to 134.0, -42.88 to 147.33, -37.81 to 144.96, -12.46 to 130.84)) {
        val z = 8
        val n = 1 shl z
        val x = ((lon + 180.0) / 360.0 * n).toInt()
        val r = Math.toRadians(lat)
        val y = ((1.0 - Math.log(Math.tan(r) + 1.0 / Math.cos(r)) / Math.PI) / 2.0 * n).toInt()
        assertNotNull("No genuine bundled raster at sample $lat,$lon", BushMeshMbTilesReader.read(archive, z, x, y))
      }
      val screenshot = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
      try {
        val output = File(checkNotNull(context.getExternalFilesDir(null)), "builtin-map-first-launch.png")
        output.outputStream().use { assertTrue(screenshot.compress(Bitmap.CompressFormat.PNG, 100, it)) }
      } finally { screenshot.recycle() }
      android.util.Log.i("BushMeshBuiltInMapTest", "BUNDLED_MAP_OFFLINE_RENDERED bytes=" + archive.length() + " sha256=" + manifest.getString("sha256"))
      fun find(node: AccessibilityNodeInfo?, label: String, requireEnabled: Boolean = false): Rect? {
        if (node == null) return null
        if (node.isVisibleToUser && (!requireEnabled || node.isEnabled) &&
          (node.contentDescription?.toString() == label || node.text?.toString() == label)) {
          val bounds = Rect()
          node.getBoundsInScreen(bounds)
          if (!bounds.isEmpty) return bounds
        }
        for (index in 0 until node.childCount) find(node.getChild(index), label, requireEnabled)?.let { return it }
        return null
      }
      // Scroll the actual visible Convoy ScrollView, never swipe the map or an unrelated screen.
      fun scrollContainer(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        val candidates = mutableListOf<AccessibilityNodeInfo>()
        fun visit(node: AccessibilityNodeInfo?) {
          if (node == null || !node.isVisibleToUser) return
          if (node.isScrollable && node.className?.toString() == "android.widget.ScrollView") candidates.add(node)
          for (index in 0 until node.childCount) visit(node.getChild(index))
        }
        visit(root)
        return candidates.firstOrNull { node ->
          val id = node.viewIdResourceName?.substringAfterLast('/') ?: ""
          id == "convoy-map-options" || id == "convoy-settings-scroll" || id == "application-settings-scroll"
        } ?: candidates.singleOrNull()
      }
      fun await(label: String, scroll: Boolean = false, requireEnabled: Boolean = false): Rect {
        val limit = SystemClock.uptimeMillis() + 20_000
        var direction = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
        var attempts = 0
        var reversed = false
        while (SystemClock.uptimeMillis() < limit) {
          val root = automation.rootInActiveWindow
          if (root != null && root.packageName?.toString() == context.packageName) {
            find(root, label, requireEnabled)?.let { return it }
            // If the action is visible but disabled, wait for real storage readiness.
            if (scroll && attempts < 24 && find(root, label) == null) {
              val container = scrollContainer(root)
              if (container != null) {
                attempts++
                if (!container.performAction(direction) && !reversed) {
                  direction = AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                  reversed = true
                }
                SystemClock.sleep(300)
                continue
              }
            }
          }
          SystemClock.sleep(200)
        }
        val failed = instrumentation.uiAutomation.takeScreenshot()
        try {
          if (failed != null) File(checkNotNull(context.getExternalFilesDir(null)), "builtin-map-settings-failure.png").outputStream().use {
            failed.compress(Bitmap.CompressFormat.PNG, 100, it)
          }
        } finally { failed?.recycle() }
        error("Convoy settings action unavailable: $label (accessibility scroll attempts=$attempts, enabled=$requireEnabled)")
      }
      fun awaitGone(label: String) {
        val limit = SystemClock.uptimeMillis() + 10_000
        while (SystemClock.uptimeMillis() < limit) {
          if (find(instrumentation.uiAutomation.rootInActiveWindow, label) == null) return
          SystemClock.sleep(100)
        }
        error("Convoy settings did not close: $label")
      }
      fun tap(label: String, scroll: Boolean = false) {
        val bounds = await(label, scroll, requireEnabled = true)
        val now = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
          val event = MotionEvent.obtain(now, SystemClock.uptimeMillis(), action, bounds.exactCenterX(), bounds.exactCenterY(), 0)
          instrumentation.sendPointerSync(event)
          event.recycle()
        }
        instrumentation.waitForIdleSync()
      }
      // Both the local and global voice categories have the same spoken
      // label. Wait for the actual incoming native row and accessibility
      // bounds, rather than tapping stale outgoing-screen coordinates.
      fun tapStableNative(label: String, tag: String) {
        val limit = SystemClock.uptimeMillis() + 20_000
        var previous: Rect? = null
        var stable = 0
        var target: Rect? = null
        while (SystemClock.uptimeMillis() < limit) {
          var nativeBounds: Rect? = null
          instrumentation.runOnMainSync {
            val row = activity.window.decorView.findViewWithTag<View>(tag)
            if (row != null && row.isAttachedToWindow && row.isShown && row.isEnabled && row.width > 0 && row.height > 0) {
              val visibleRect = Rect()
              if (row.getGlobalVisibleRect(visibleRect) && !visibleRect.isEmpty) {
                val xy = IntArray(2)
                row.getLocationOnScreen(xy)
                nativeBounds = Rect(xy[0], xy[1], xy[0] + row.width, xy[1] + row.height)
              }
            }
          }
          val root = automation.rootInActiveWindow
          val accessible = if (root?.packageName?.toString() == context.packageName) find(root, label, true) else null
          val current = nativeBounds
          if (current != null && accessible != null && current.contains(accessible.centerX(), accessible.centerY())) {
            stable = if (current == previous) stable + 1 else 1
            previous = current
            if (stable >= 2) { target = accessible; break }
          } else { stable = 0; previous = null }
          SystemClock.sleep(100)
        }
        val bounds = checkNotNull(target) { "$label ($tag) did not become stable on the current surface" }
        val now = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
          val event = MotionEvent.obtain(now, SystemClock.uptimeMillis(), action, bounds.exactCenterX(), bounds.exactCenterY(), 0)
          instrumentation.sendPointerSync(event)
          event.recycle()
        }
        instrumentation.waitForIdleSync()
      }
      fun openGlobalVoice() {
        await("Close settings")
        awaitGone("Close Convoy settings")
        awaitGone("Back to Convoy settings")
        tapStableNative("Voice & audio", "application-settings-category-speech")
        await("Global incoming-message auto-read", scroll = true)
        await("Critical voice alerts", scroll = true)
        android.util.Log.i("BushMeshBuiltInMapTest", "UNIFIED_GLOBAL_VOICE_CATEGORY_OPENED")
      }
      tap("Convoy settings")
      await("Map & display", scroll = true)
      await("Offline maps", scroll = true)
      await("Radio & microphone", scroll = true)
      val settingsShot = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
      try {
        File(checkNotNull(context.getExternalFilesDir(null)), "builtin-map-convoy-settings.png").outputStream().use {
          assertTrue(settingsShot.compress(Bitmap.CompressFormat.PNG, 100, it))
        }
      } finally { settingsShot.recycle() }
      tap("Radio & microphone", scroll = true)
      await("Microphone destination", scroll = true)
      await("Refresh verified conversations", scroll = true)
      assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO))
      tap("Back to Convoy settings")
      tap("Close Convoy settings")
      awaitGone("Close Convoy settings")
      tap("Convoy microphone")
      await("Microphone destination", scroll = true)
      assertEquals("No configured destination must not request recording permission", PackageManager.PERMISSION_DENIED,
        context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO))
      tap("Back to Convoy settings")
      tap("Close Convoy settings")
      await("Convoy microphone")
      await("Recenter on GPS")
      fun capture(name: String) {
        val shot = checkNotNull(automation.takeScreenshot())
        try {
          File(checkNotNull(context.getExternalFilesDir(null)), name).outputStream().use {
            assertTrue(shot.compress(Bitmap.CompressFormat.PNG, 100, it))
          }
        } finally { shot.recycle() }
      }
      val fontScale = context.resources.configuration.fontScale
      if (coldRestart) assertTrue("Enlarged font must apply to the running application", fontScale >= 1.29f)
      tapStableNative("Map options", "convoy-control-left")
      // These two essential controls must be visible on opening, without scrolling.
      await("SAVE MAP CENTRE AS WAYPOINT", requireEnabled = true)
      await("WAYPOINTS & NAVIGATION")
      capture("builtin-map-options.png")
      tap("Quick Radio messages", scroll = true)
      for (label in listOf("Regroup", "Hazard", "Stop", "Assistance")) await(label, scroll = true)
      tap("Quick Radio messages", scroll = true)
      tap("Authenticated operational status", scroll = true)
      await("Unavailable: current verified tracking and membership projection required.", scroll = true)
      tap("Authenticated operational status", scroll = true)
      tap("WAYPOINTS & NAVIGATION", scroll = true)
      await("Saved waypoints", scroll = true)
      await("Import GPX waypoints and routes", scroll = true)
      if (coldRestart) {
        await("Waypoint 1", scroll = true)
        await("Direct to Waypoint 1", scroll = true, requireEnabled = true)
        android.util.Log.i("BushMeshBuiltInMapTest", "CONVOY_OFFLINE_WAYPOINT_RETAINED")
      } else {
        await("No saved waypoints", scroll = true)
      }
      tap("Back to Convoy settings")
      tap("Close Convoy settings")
      awaitGone("Close Convoy settings")
      tapStableNative("Map options", "convoy-control-left")
      tap("SAVE MAP CENTRE AS WAYPOINT")
      await("Saved waypoints", scroll = true)
      val created = if (coldRestart) "Waypoint 2" else "Waypoint 1"
      await(created, scroll = true)
      tap("Direct to $created", scroll = true)
      await("Direct to $created · Waiting for fresh, accurate GPS", scroll = true)
      await("Stop direct-to guidance", scroll = true, requireEnabled = true)
      capture("builtin-map-waypoint-created.png")
      assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION))
      assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION))
      assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
      tap("Stop direct-to guidance", scroll = true)
      await("Direct to $created", scroll = true, requireEnabled = true)
      tap("Back to Convoy settings")
      tap("Close Convoy settings")
      awaitGone("Close Convoy settings")
      await("Convoy microphone")
      tap("Convoy settings")
      tap("Voice & audio", scroll = true)
      await("Global incoming-message auto-read", scroll = true)
      await("Critical voice alerts", scroll = true)
      tap("Back to Convoy settings")
      tap("APPLICATION SETTINGS", scroll = true)
      openGlobalVoice()
      tap("Close settings")
      awaitGone("Close settings")
      awaitGone("Back to Convoy settings")
      await("Convoy microphone")
      await("Recenter on GPS")
      tap("Device")
      tap("Application settings", scroll = true)
      openGlobalVoice()
      tap("Back in settings")
      tapStableNative("GPS & vehicle tracking", "application-settings-category-gps")
      await("Use phone GPS", requireEnabled = true)
      assertEquals("Opening Device GPS settings must not request permission", PackageManager.PERMISSION_DENIED, context.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION))
      tap("Close settings")
      tap("Radio")
      tap("Messaging settings")
      openGlobalVoice()
      tap("Close settings")
      tap("Convoy")
      await("Convoy microphone")
      assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO))
      android.util.Log.i("BushMeshBuiltInMapTest", "UNIFIED_SETTINGS_ENTRY_POINTS_VERIFIED fontScale=$fontScale")
      android.util.Log.i("BushMeshBuiltInMapTest", "CONVOY_OFFLINE_WAYPOINT_CREATED name=$created fontScale=$fontScale")
      android.util.Log.i("BushMeshBuiltInMapTest", "CONVOY_SETTINGS_AND_UNCONFIGURED_MIC_VERIFIED")
    } finally {
      instrumentation.runOnMainSync { activity.finish() }
    }
  }
}
