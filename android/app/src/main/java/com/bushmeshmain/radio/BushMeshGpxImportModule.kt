package com.bushmeshmain.radio

import android.app.Activity
import android.content.Intent
import android.util.Xml
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.StringReader
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

/** Bounded, UTF-8 GPX 1.0/1.1 waypoint/route subset. No DTDs, entity
 * declarations, network resolution, or arbitrary JS paths. */
internal object BushMeshGpxImport {
  private const val MAX_BYTES = 512 * 1024
  fun parse(input: InputStream): String {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
      val n = input.read(buffer)
      if (n < 0) break
      if (n == 0) continue
      require(output.size() + n <= MAX_BYTES) { "GPX exceeds 512 KiB." }
      output.write(buffer, 0, n)
    }
    val raw = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
      .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(output.toByteArray())).toString()
    require(!raw.contains("<!")) { "GPX declarations and comments are not supported." }
    val parser = Xml.newPullParser()
    parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true)
    parser.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false)
    parser.setInput(StringReader(raw.removePrefix("\uFEFF")))
    val waypoints = JSONArray()
    val routes = JSONArray()
    var route: JSONObject? = null
    var point: JSONObject? = null
    var points = 0
    var namespace = ""
    fun coordinate(): JSONObject {
      val lat = parser.getAttributeValue(null, "lat")?.toDoubleOrNull()
      val lon = parser.getAttributeValue(null, "lon")?.toDoubleOrNull()
      require(lat != null && lon != null && lat.isFinite() && lon.isFinite() &&
        lat in -85.05112878..85.05112878 && lon in -180.0..180.0) { "Invalid GPX coordinate." }
      require(++points <= 550) { "GPX point limit exceeded." }
      return JSONObject().put("latitude", lat).put("longitude", lon)
    }
    var event = parser.eventType
    var seenRoot = false
    while (event != XmlPullParser.END_DOCUMENT) {
      require(parser.depth <= 32) { "GPX nesting limit exceeded." }
      when (event) {
        XmlPullParser.START_TAG -> {
          if (parser.depth == 1) {
            require(!seenRoot && parser.name == "gpx")
            namespace = parser.namespace ?: ""
            require(namespace == "http://www.topografix.com/GPX/1/1" || namespace == "http://www.topografix.com/GPX/1/0")
            require(parser.getAttributeValue(null, "version") in listOf("1.0", "1.1"))
            seenRoot = true
          } else if (parser.namespace == namespace) {
            when {
              parser.depth == 2 && parser.name == "wpt" -> {
                require(waypoints.length() < 50)
                point = coordinate()
                waypoints.put(point)
              }
              parser.depth == 2 && parser.name == "rte" -> {
                require(routes.length() < 10)
                route = JSONObject().put("points", JSONArray())
                routes.put(route)
              }
              parser.depth == 3 && parser.name == "rtept" && route != null -> {
                val list = route.getJSONArray("points")
                require(list.length() < 500)
                point = coordinate()
                list.put(point)
              }
              parser.name == "name" && ((parser.depth == 3 && (point != null || route != null)) ||
                (parser.depth == 4 && point != null && route != null)) -> {
                val name = parser.nextText().trim()
                require(name.length <= 80 && name.none { it.code < 32 || it.code == 127 })
                if (name.isNotEmpty()) (point ?: route)?.put("name", name)
              }
            }
          }
        }
        XmlPullParser.END_TAG -> if (parser.namespace == namespace) {
          if ((parser.depth == 2 && parser.name == "wpt") || (parser.depth == 3 && parser.name == "rtept")) point = null
          if (parser.depth == 2 && parser.name == "rte") {
            require((route?.getJSONArray("points")?.length() ?: 0) >= 2) { "A route needs at least two points." }
            route = null
            point = null
          }
        }
      }
      event = parser.next()
    }
    require(seenRoot && (waypoints.length() + routes.length() > 0)) { "No compatible GPX waypoints or routes." }
    return JSONObject().put("waypoints", waypoints).put("routes", routes).toString()
  }
}

class BushMeshGpxImportModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val pending = AtomicReference<Promise?>(null)
  private val executor = Executors.newSingleThreadExecutor()
  private val listener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
      if (requestCode != 49272) return
      val promise = pending.get() ?: return
      val uri = if (resultCode == Activity.RESULT_OK) data?.data else null
      if (uri == null) { if (pending.compareAndSet(promise, null)) promise.resolve(null); return }
      if (uri.scheme != "content") { if (pending.compareAndSet(promise, null)) promise.reject("GPX_IMPORT", "Invalid document provider."); return }
      executor.execute {
        try {
          val result = checkNotNull(context.contentResolver.openInputStream(uri)).use { BushMeshGpxImport.parse(it) }
          if (pending.compareAndSet(promise, null)) promise.resolve(result)
        } catch (_: Exception) {
          if (pending.compareAndSet(promise, null)) promise.reject("GPX_IMPORT", "Invalid or oversized GPX waypoint/route file. Nothing imported.")
        }
      }
    }
  }
  init { context.addActivityEventListener(listener) }
  override fun getName() = "BushMeshGpxImport"
  @ReactMethod fun pickGpx(promise: Promise) {
    val activity = context.currentActivity
    if (activity == null || !pending.compareAndSet(null, promise)) {
      promise.reject("GPX_IMPORT", "Document picker unavailable or busy.")
      return
    }
    activity.runOnUiThread {
      try {
        activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = "*/*"
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }, 49272)
      } catch (_: Exception) {
        if (pending.compareAndSet(promise, null)) promise.reject("GPX_IMPORT", "Could not open document picker.")
      }
    }
  }
  override fun invalidate() {
    context.removeActivityEventListener(listener)
    pending.getAndSet(null)?.resolve(null)
    executor.shutdownNow()
    super.invalidate()
  }
}
