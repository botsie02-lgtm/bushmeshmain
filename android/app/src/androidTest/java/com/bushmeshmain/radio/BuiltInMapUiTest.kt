package com.bushmeshmain.radio

import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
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
    } finally {
      instrumentation.runOnMainSync { activity.finish() }
    }
  }
}
