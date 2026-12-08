package com.bushmeshmain.radio

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.platform.app.InstrumentationRegistry
import com.bushmeshmain.MainActivity
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

/** Executes the real bundled React UI and native MediaStore export.
 * No injected hardware responses and no fake GPS acquisition. */
class NodeGpsDiagnosticUiTest {
  private val inst = InstrumentationRegistry.getInstrumentation()
  private val context = inst.targetContext
  private val automation = inst.uiAutomation
  private val pkg = "com.bushmeshmain.nodegpsdiagnostic"

  private fun find(node: AccessibilityNodeInfo?, predicate: (AccessibilityNodeInfo) -> Boolean): AccessibilityNodeInfo? {
    if (node == null || !node.isVisibleToUser) return null
    if (predicate(node)) return node
    for (i in 0 until node.childCount) find(node.getChild(i), predicate)?.let { return it }
    return null
  }
  private fun visibleBounds(node: AccessibilityNodeInfo): Rect? {
    val rect = Rect()
    node.getBoundsInScreen(rect)
    return rect.takeUnless { it.isEmpty }
  }
  private fun label(root: AccessibilityNodeInfo?, text: String): AccessibilityNodeInfo? =
    find(root) {
      (it.text?.toString() == text || it.contentDescription?.toString() == text) &&
        visibleBounds(it) != null
    }
  private fun root(): AccessibilityNodeInfo? = automation.rootInActiveWindow?.takeIf {
    it.packageName?.toString() == pkg
  }
  private fun shot(name: String) {
    val image = checkNotNull(automation.takeScreenshot())
    try {
      File(checkNotNull(context.getExternalFilesDir(null)), name).outputStream().use {
        assertTrue(image.compress(Bitmap.CompressFormat.PNG, 100, it))
      }
    } finally { image.recycle() }
  }
  private fun await(text: String, scroll: Boolean = false): AccessibilityNodeInfo {
    val deadline = SystemClock.uptimeMillis() + 40_000
    var direction = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
    var previousBounds: Rect? = null
    var scrollAttempts = 0
    while (SystemClock.uptimeMillis() < deadline) {
      val r = root()
      val node = label(r, text)
      val bounds = node?.let { visibleBounds(it) }
      // React Native may expose offscreen children as visible, with empty bounds.
      // Require two consecutive observations of the actual onscreen rectangle.
      if (node != null && bounds != null) {
        if (bounds == previousBounds) return node
        previousBounds = bounds
        SystemClock.sleep(200)
        continue
      }
      previousBounds = null
      if (scroll) {
        val container = find(r) { it.isScrollable && visibleBounds(it) != null &&
          it.viewIdResourceName?.substringAfterLast('/') == "device-gps-settings-scroll" }
          ?: find(r) { it.isScrollable && visibleBounds(it) != null &&
            it.className?.toString() == "android.widget.ScrollView" }
        if (container != null) {
          val moved = container.performAction(direction)
          scrollAttempts++
          if (!moved || scrollAttempts % 12 == 0) {
            direction = if (direction == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
              AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD else AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
          }
        }
      }
      SystemClock.sleep(350)
    }
    shot("node-gps-failure.png")
    error("Missing real visible control: $text")
  }
  private fun tap(text: String, scroll: Boolean = false) {
    val node = await(text, scroll)
    tapNode(node, text)
  }
  private fun tapNode(node: AccessibilityNodeInfo, text: String) {
    assertTrue("Control disabled: $text", node.isEnabled)
    val rect = visibleBounds(node) ?: error("Empty control bounds: $text")
    android.util.Log.i("BushMeshNodeGpsTest", "TAP_VISIBLE_CONTROL $text")
    val now = SystemClock.uptimeMillis()
    for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
      val event = MotionEvent.obtain(now, SystemClock.uptimeMillis(), action, rect.exactCenterX(), rect.exactCenterY(), 0)
      inst.sendPointerSync(event); event.recycle()
    }
    inst.waitForIdleSync()
  }
  private fun idleRadioAndGps() {
    assertFalse(BushMeshRadioServiceState.radioRequested)
    assertFalse(BushMeshRadioServiceState.locationRequested)
    assertNull(MeshCoreNativeBleRuntime.get(context).status().deviceAddress)
    assertFalse(BushMeshRadioService.hasPersistedNativeTarget(context))
    assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION))
    assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT))
  }
  @Test fun realSettingsDisabledGatesAndRedactedExportOffline() {
    assertEquals(pkg, context.packageName)
    assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
    assertEquals("BushMesh GPS Diagnostics", context.applicationInfo.loadLabel(context.packageManager).toString())
    val activity = inst.startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    try {
      tap("Device")
      tap("GPS and location")
      tap("GPS preferences")
      await("Phone GPS & preferences")
      await("Local GPS off", true)
      idleRadioAndGps()
      tap("Advanced GPS settings", true)
      await("Vehicle node GPS — diagnostics only", true)
      await("Node navigation: Disabled", true)
      await("Automatic node preference: Disabled", true)
      await("Node position sharing: Disabled", true)
      shot("node-gps-disabled-gates.png")
      assertFalse("Export must be disabled before a report", await("Export redacted report", true).isEnabled)
      tap("Read GPS settings", true)
      await("Last probe: unavailable", true)
      tap("Read local GPS telemetry", true)
      await("2 / 24 redacted reports. A coordinate change is not proof of a fresh fix. Receiver diagnostics are separate from cached coordinates.", true)
      tap("Read receiver diagnostics", true)
      await("3 / 24 redacted reports. A coordinate change is not proof of a fresh fix. Receiver diagnostics are separate from cached coordinates.", true)
      idleRadioAndGps()
      tap("Export redacted report", true)
      await("Redacted diagnostic report exported.", true)
      val resolver = context.contentResolver
      val uri = MediaStore.Downloads.EXTERNAL_CONTENT_URI
      val columns = arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME,
        MediaStore.MediaColumns.OWNER_PACKAGE_NAME, MediaStore.MediaColumns.IS_PENDING)
      val exported = resolver.query(uri, columns,
        MediaStore.MediaColumns.DISPLAY_NAME + " LIKE ?", arrayOf("bushmesh-node-gps-diagnostics%.json"),
        MediaStore.MediaColumns._ID + " DESC")!!.use { cursor ->
        assertTrue("Native export not found", cursor.moveToFirst())
        assertEquals(pkg, cursor.getString(2))
        assertEquals(0, cursor.getInt(3))
        android.content.ContentUris.withAppendedId(uri, cursor.getLong(0))
      }
      val content = resolver.openInputStream(exported)!!.bufferedReader().use { it.readText() }
      val json = JSONObject(content)
      assertEquals("bushmesh-node-gps-diagnostic-series-v1", json.getString("schema"))
      val reports = json.getJSONArray("reports")
      assertEquals(3, reports.length())
      assertEquals(0, json.getJSONArray("correlations").length())
      for (i in 0 until reports.length()) {
        val report = reports.getJSONObject(i)
        assertEquals(listOf("settings", "self-telemetry", "gps-diag")[i], report.getString("probe"))
        assertEquals("unavailable", report.getString("outcome"))
        assertFalse(report.getBoolean("navigationEligible"))
        assertEquals("unknown", report.getString("coordinateValidity"))
        assertTrue(report.isNull("coordinateAcquiredAtMs"))
        assertTrue(report.isNull("coordinateFixAgeUpperBoundMs"))
        assertTrue(report.isNull("receivedAtMs"))
        for (key in listOf("latitude", "longitude", "publicKey", "blePin", "rawBytes", "rawCli", "address", "privateKey", "channelKey"))
          assertFalse("Sensitive export field: $key", report.has(key))
      }
      File(checkNotNull(context.getExternalFilesDir(null)), "node-gps-redacted-export.json").writeText(content)
      shot("node-gps-export.png")
      tap("Clear report list", true)
      await("Local report list cleared.", true)
      assertFalse(await("Export redacted report", true).isEnabled)
      tap("Back to Device")
      tap("GPS and location")
      tap("GPS preferences")
      await("Local GPS off", true)
      idleRadioAndGps()
      tap("Radio")
      await("Messaging settings", true)
      tap("Device")
      idleRadioAndGps()
      android.util.Log.i("BushMeshNodeGpsTest", "NODE_GPS_OFFLINE_UI_EXPORT_GATES_VERIFIED reports=3 hardware=none")
    } catch (failure: Throwable) {
      shot("node-gps-failure.png")
      throw failure
    } finally {
      inst.runOnMainSync { activity.finish() }
    }
  }

  private fun awaitPhoneSwitch(checked: Boolean): AccessibilityNodeInfo {
    val deadline = SystemClock.uptimeMillis() + 20_000
    while (SystemClock.uptimeMillis() < deadline) {
      val node = find(root()) { it.isCheckable &&
        (it.contentDescription?.toString() == "Use phone GPS" || it.text?.toString() == "Use phone GPS") }
      if (node != null && visibleBounds(node) != null && node.isEnabled && node.isChecked == checked) return node
      SystemClock.sleep(200)
    }
    shot("node-gps-failure.png")
    error("Phone GPS switch not in expected state: $checked")
  }
  private fun awaitNativeLocationRequest(requested: Boolean) {
    val deadline = SystemClock.uptimeMillis() + 20_000
    while (SystemClock.uptimeMillis() < deadline) {
      if (BushMeshRadioServiceState.locationRequested == requested) {
        assertFalse("Phone GPS must not request Radio", BushMeshRadioServiceState.radioRequested)
        assertNull(MeshCoreNativeBleRuntime.get(context).status().deviceAddress)
        return
      }
      SystemClock.sleep(200)
    }
    error("Native location request did not become $requested")
  }
  /** Actual settings preference persistence and existing Android GPS lifecycle,
   * using explicit emulator-only permission grants and no injected GNSS fix. */
  @Test fun phoneGpsPreferencesAndExplicitStartStop() {
    assertEquals(pkg, context.packageName)
    assertEquals(PackageManager.PERMISSION_GRANTED, context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION))
    assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
    val activity = inst.startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    try {
      tap("Device")
      tap("GPS and location")
      tap("GPS preferences")
      await("Phone GPS & preferences")
      awaitPhoneSwitch(false)
      awaitNativeLocationRequest(false)
      tapNode(awaitPhoneSwitch(false), "Use phone GPS")
      awaitPhoneSwitch(true)
      awaitNativeLocationRequest(true)
      shot("node-gps-phone-active.png")
      tapNode(awaitPhoneSwitch(true), "Use phone GPS")
      awaitPhoneSwitch(false)
      awaitNativeLocationRequest(false)
      tap("Advanced GPS settings", true)
      tap("Balanced", true)
      await("5 s", true)
      awaitNativeLocationRequest(false)
      tap("Back to Device")
      tap("GPS and location")
      tap("GPS preferences")
      tap("Advanced GPS settings", true)
      await("5 s", true)
      tap("Responsive", true)
      await("1 s", true)
      awaitNativeLocationRequest(false)
      android.util.Log.i("BushMeshNodeGpsTest", "NODE_GPS_PHONE_SETTINGS_AND_NATIVE_START_STOP_VERIFIED")
    } catch (failure: Throwable) {
      shot("node-gps-phone-failure.png")
      throw failure
    } finally {
      // Fail closed if an assertion fails after explicit GPS start.
      BushMeshRadioService.dispatch(context, BushMeshRadioService.ACTION_RELEASE_LOCATION) {}
      inst.runOnMainSync { activity.finish() }
    }
  }
}
