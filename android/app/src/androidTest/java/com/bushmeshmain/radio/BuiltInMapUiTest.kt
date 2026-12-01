package com.bushmeshmain.radio

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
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
      fun find(node: AccessibilityNodeInfo?, label: String): Rect? {
        if (node == null) return null
        if (node.isVisibleToUser && (node.contentDescription?.toString() == label || node.text?.toString() == label)) {
          val bounds = Rect()
          node.getBoundsInScreen(bounds)
          if (!bounds.isEmpty) return bounds
        }
        for (index in 0 until node.childCount) find(node.getChild(index), label)?.let { return it }
        return null
      }
      fun await(label: String): Rect {
        val limit = SystemClock.uptimeMillis() + 20_000
        while (SystemClock.uptimeMillis() < limit) {
          val root = instrumentation.uiAutomation.rootInActiveWindow
          if (root?.packageName?.toString() == context.packageName) find(root, label)?.let { return it }
          SystemClock.sleep(200)
        }
        val failed = instrumentation.uiAutomation.takeScreenshot()
        try {
          if (failed != null) File(checkNotNull(context.getExternalFilesDir(null)), "builtin-map-settings-failure.png").outputStream().use {
            failed.compress(Bitmap.CompressFormat.PNG, 100, it)
          }
        } finally { failed?.recycle() }
        error("Convoy settings action unavailable: $label")
      }
      fun awaitGone(label: String) {
        val limit = SystemClock.uptimeMillis() + 10_000
        while (SystemClock.uptimeMillis() < limit) {
          if (find(instrumentation.uiAutomation.rootInActiveWindow, label) == null) return
          SystemClock.sleep(100)
        }
        error("Convoy settings did not close: $label")
      }
      fun tap(label: String) {
        val bounds = await(label)
        val now = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
          val event = MotionEvent.obtain(now, SystemClock.uptimeMillis(), action, bounds.exactCenterX(), bounds.exactCenterY(), 0)
          instrumentation.sendPointerSync(event)
          event.recycle()
        }
        instrumentation.waitForIdleSync()
      }
      tap("Convoy settings")
      await("Map & display")
      await("Offline maps")
      await("Radio & microphone")
      val settingsShot = checkNotNull(instrumentation.uiAutomation.takeScreenshot())
      try {
        File(checkNotNull(context.getExternalFilesDir(null)), "builtin-map-convoy-settings.png").outputStream().use {
          assertTrue(settingsShot.compress(Bitmap.CompressFormat.PNG, 100, it))
        }
      } finally { settingsShot.recycle() }
      tap("Radio & microphone")
      await("Microphone destination")
      await("Refresh verified conversations")
      assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO))
      tap("Back to Convoy settings")
      tap("Close Convoy settings")
      awaitGone("Close Convoy settings")
      tap("Convoy microphone")
      await("Microphone destination")
      assertEquals("No configured destination must not request recording permission", PackageManager.PERMISSION_DENIED,
        context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO))
      tap("Back to Convoy settings")
      tap("Close Convoy settings")
      await("Convoy microphone")
      await("Recenter on GPS")
      tap("Map options")
      await("SAVE MAP CENTRE AS WAYPOINT")
      tap("WAYPOINTS & NAVIGATION")
      await("Saved waypoints")
      await("Import GPX waypoints and routes")
      assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION))
      tap("Back to Convoy settings")
      tap("Close Convoy settings")
      awaitGone("Close Convoy settings")
      await("Convoy microphone")
      android.util.Log.i("BushMeshBuiltInMapTest", "CONVOY_SETTINGS_AND_UNCONFIGURED_MIC_VERIFIED")
    } finally {
      instrumentation.runOnMainSync { activity.finish() }
    }
  }
}
