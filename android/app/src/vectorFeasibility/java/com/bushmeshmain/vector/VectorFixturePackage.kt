package com.bushmeshmain.vector

import android.util.Log
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import okhttp3.Call
import okhttp3.OkHttpClient
import org.json.JSONObject
import org.maplibre.android.MapLibre
import org.maplibre.android.module.http.HttpRequestUtil
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

class VectorFixturePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(VectorFixtureModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

internal object VectorSdkBootstrap {
    val requests = AtomicInteger(0)
    @Volatile var guardInstalled = false
      private set

    @JvmStatic @Synchronized fun initialise(context: android.content.Context) {
      // SDK context must exist before HttpRequestImpl static initialisation.
      check(context.packageName.endsWith(".vectorfeasibility"))
      check(android.os.Looper.myLooper() == android.os.Looper.getMainLooper())
      if (guardInstalled) return
      MapLibre.getInstance(context.applicationContext)
      val deny = OkHttpClient.Builder().addInterceptor {
        throw IOException("BushMesh feasibility: remote map requests prohibited")
      }.build()
      HttpRequestUtil.setOkHttpClient(Call.Factory { request ->
        requests.incrementAndGet()
        Log.e("BushMeshVector", "REMOTE_MAP_REQUEST_BLOCKED")
        deny.newCall(request)
      })
      guardInstalled = true
      Log.i("BushMeshVector", "SDK_INITIALISED_NETWORK_GUARD_INSTALLED")
    }
  }

/** APK-trusted, isolated fixture. No production installer APIs, no arbitrary paths. */
class VectorFixtureModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val executor = Executors.newSingleThreadExecutor()
  private val fixtureId = "high-country-fixture-v1"
  private val planetilerId = "bushmesh-vic-high-country-vector-v2-carto-v1"

  private var activeDirectory: File? = null
  override fun getName() = "BushMeshVectorFixture"

  init {
    require(context.packageName.endsWith(".vectorfeasibility"))
    check(VectorSdkBootstrap.guardInstalled && MapLibre.hasInstance()) { "MapLibre guard must be installed in Application.onCreate" }
  }

  private fun sha(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 255) }

  private fun hash(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(65536)
      while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        digest.update(buffer, 0, n)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
  }

  private fun resolve(root: File, relative: String): File {
    require(relative.length in 1..240 && relative.matches(Regex("[A-Za-z0-9._ /@-]+")))
    require(relative.split('/').all { it.isNotEmpty() && it != "." && it != ".." })
    val file = File(root, relative)
    require(file.canonicalPath == file.absolutePath && file.absolutePath.startsWith(root.absolutePath + "/"))
    return file
  }

  @ReactMethod
  fun acquire(packId: String, promise: Promise) {
    executor.execute {
      try {
        require(packId == fixtureId || packId == planetilerId) { "Fixture not installed" }
        if(packId==planetilerId){
          // The actual canonical provider is compiled only in the isolated build.
          val provider=Class.forName("com.bushmeshmain.vector.VectorCanonicalRegionalAdapter")
          val result=provider.getMethod("acquire",android.content.Context::class.java)
            .invoke(null,context.applicationContext) as com.facebook.react.bridge.WritableMap
          activeDirectory=null
          promise.resolve(result)
          return@execute
        }
        val assetRoot="vector-feasibility"
        val archive="region.pmtiles"
        val sprite="sprite"
        val sourceId="basemap"
        val placeholder="__BUSHMESH_ROOT__"
        val raw = context.assets.open("$assetRoot/manifest.json").use { it.readBytes() }
        require(raw.size <= 512 * 1024)
        val manifest = JSONObject(raw.toString(Charsets.UTF_8))
        val digest = sha(raw)
        require(manifest.getString("packId") == fixtureId && manifest.getString("format") == "pmtiles-v3-mvt")
        val coverage=manifest
        val root = File(context.filesDir.canonicalFile, "vector-feasibility/$digest")
        require(root.canonicalPath == root.absolutePath)
        val inventory = manifest.getJSONArray("resources")
        require(inventory.length() in 1..400)
        val seen = HashSet<String>()
        var total = 0L
        val existing = root.exists()
        val staging = File(root.parentFile, "$digest.partial")
        val target = if (existing) root else staging
        if (!existing) {
          staging.deleteRecursively()
          require(staging.mkdirs())
        }
        try {
          for (i in 0 until inventory.length()) {
            val row = inventory.getJSONObject(i)
            val path = row.getString("path")
            require(seen.add(path))
            val bytes = row.getLong("bytes")
            val expected = row.getString("sha256")
            require(bytes in 1..(128L * 1024 * 1024) && expected.matches(Regex("[a-f0-9]{64}")))
            total += bytes
            require(total <= 256L * 1024 * 1024)
            val file = resolve(target, path)
            if (!existing) {
              file.parentFile?.mkdirs()
              context.assets.open("$assetRoot/$path").use { input ->
                file.outputStream().use { output ->
                  val buffer = ByteArray(65536)
                  var written = 0L
                  while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    written += n
                    require(written <= bytes)
                    output.write(buffer, 0, n)
                  }
                }
              }
            }
            require(file.isFile && file.length() == bytes && hash(file) == expected) {
              "Fixture checksum mismatch: $path"
            }
          }
          require(seen.containsAll(listOf(archive,"day.json","night.json",
            "sprites/$sprite.json","sprites/$sprite.png","sprites/$sprite@2x.json","sprites/$sprite@2x.png",
            "glyphs/Noto Sans Regular/0-255.pbf")))
          val header = ByteArray(127)
          java.io.DataInputStream(resolve(target, archive).inputStream()).use { it.readFully(header) }
          require(header.size == 127 && String(header,0,7,Charsets.US_ASCII) == "PMTiles" &&
            header[7].toInt() == 3 && header[99].toInt() == 1) { "Not PMTiles V3 MVT" }
          if (!existing) require(staging.renameTo(root)) { "Fixture promotion failed" }
        } catch (e: Exception) {
          if (!existing) staging.deleteRecursively()
          throw e
        }
        fun style(name: String): String {
          val template = resolve(root,name).readText()
          // The hash-trusted generator emits the only supported source graph.
          val parsed = JSONObject(template)
          val sources = parsed.getJSONObject("sources")
          require(sources.length() == 1 && sources.getJSONObject(sourceId).getString("type") == "vector" &&
            sources.getJSONObject(sourceId).getString("url") == "pmtiles://file:///$placeholder/$archive")
          require(parsed.getString("glyphs") == "file:///$placeholder/glyphs/{fontstack}/{range}.pbf")
          require(parsed.getString("sprite") == "file:///$placeholder/sprites/$sprite")
          require(!template.contains("http:", true) && !template.contains("https:", true))
          return template.replace("/$placeholder", root.absolutePath)
        }
        activeDirectory = root
        val result = Arguments.createMap().apply {
          putString("packId", packId)
          putString("layerProfile", "tippecanoe")
          putString("version", digest)
          putString("handleId", java.util.UUID.randomUUID().toString())
          putString("manifestSha256", digest)
          putString("dayStyle", style("day.json"))
          putString("nightStyle", style("night.json"))
          putInt("minZoom", coverage.getInt("minZoom"))
          putInt("maxZoom", coverage.getInt("maxZoom"))
          putString("attribution", "© OpenStreetMap contributors · ODbL")
          putBoolean("feasibilityOnly", true)
          putMap("bounds", Arguments.createMap().apply {
            val b = coverage.getJSONObject("bounds")
            for (key in listOf("south","west","north","east")) putDouble(key,b.getDouble(key))
          })
        }
        Log.i("BushMeshVector", "FIXTURE_VERIFIED pack=$packId sha256=$digest bytes=$total")
        promise.resolve(VectorRenderLeaseRegistry.register(result,java.io.Closeable{}))
      } catch (e: Exception) {
        Log.e("BushMeshVector", "FIXTURE_REJECTED " + e.message)
        promise.reject("VECTOR_FIXTURE_REJECTED", e)
      }
    }
  }

  @ReactMethod
  fun awaitDestroyed(id:String,promise:Promise){executor.execute{
    try{VectorRenderLeaseRegistry.awaitDestroyed(id);promise.resolve(true)}
    catch(e:Exception){promise.reject("VECTOR_LEASE_STILL_LIVE",e)}
  }}
  @ReactMethod
  fun discardUnpublished(id:String,promise:Promise){executor.execute{
    try{VectorRenderLeaseRegistry.discardUnpublished(id);VectorRenderLeaseRegistry.awaitDestroyed(id);promise.resolve(true)}
    catch(e:Exception){promise.reject("VECTOR_LEASE_DISCARD_FAILED",e)}
  }}
  @ReactMethod
  fun sampleOverview(id:String,night:Boolean,promise:Promise){
    context.runOnUiQueueThread {
      try{VectorNativeObserver.sampleOverview(id,night){promise.resolve(it)}}
      catch(e:Exception){promise.reject("VECTOR_SAMPLE_FAILED",e)}
    }
  }
  @ReactMethod
  fun remoteAttempts(promise: Promise) { promise.resolve(VectorSdkBootstrap.requests.get()) }

  /** Deliberate destructive test, available ONLY in the separate feasibility APK.
   * Caller must unmount its renderer first. Never operates on raster packs. */
  @ReactMethod
  fun corruptFixture(promise: Promise) {
    executor.execute {
      try {
        check(VectorRenderLeaseRegistry.activeCount()==0) { "Cannot corrupt live render resources" }
        val file = resolve(requireNotNull(activeDirectory), "region.pmtiles")
        java.io.RandomAccessFile(file,"rw").use { it.seek(0); it.write(0) }
        promise.resolve(true)
      } catch (e: Exception) { promise.reject("CORRUPT_TEST_FAILED",e) }
    }
  }
}
