package com.bushmeshmain.radio

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.FileOutputStream
import android.app.Activity
import android.content.Intent
import com.facebook.react.bridge.BaseActivityEventListener
import java.util.concurrent.atomic.AtomicReference
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class BushMeshMapPackModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    private const val BUILTIN_ID = "bushmesh-au-builtin-v1"
    const val EVENT_PROGRESS = "BushMeshMapPackProgress"
    private const val CONNECT_TIMEOUT_MS = 15_000
    private const val READ_TIMEOUT_MS = 30_000
    private const val MAX_REDIRECTS = 5
    private const val BUFFER_BYTES = 64 * 1024
    private const val PROGRESS_EMIT_BYTES = 1024 * 1024L
    private const val IMPORT_REQUEST_CODE = 49271
    // Bounded development/user import; statewide archives need a separate policy.
    private const val MAX_IMPORT_BYTES = 512L * 1024L * 1024L
    private val PACK_ID_REGEX = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$")
    private val SHA256_REGEX = Regex("^[0-9A-Fa-f]{64}$")
  }

  private class MapPackCancelledException : Exception("Map-pack download cancelled.")

  private val executor = Executors.newSingleThreadExecutor()
  private val activeDownloads = ConcurrentHashMap<String, AtomicBoolean>()
  private val activeConnections = ConcurrentHashMap<String, HttpURLConnection>()
  private data class PendingImport(
    val packId: String,
    val manifestVersion: String,
    val format: String,
    val expectedBytes: Long,
    val expectedSha256: String,
    val promise: Promise,
  )

  private val pendingImport = AtomicReference<PendingImport?>(null)
  private val importPickerListener = object : BaseActivityEventListener() {
    override fun onActivityResult(
      activity: Activity,
      requestCode: Int,
      resultCode: Int,
      data: Intent?,
    ) {
      if (requestCode != IMPORT_REQUEST_CODE) return
      val request = pendingImport.getAndSet(null) ?: return
      val uri = if (resultCode == Activity.RESULT_OK) data?.data else null
      if (uri == null) {
        request.promise.resolve(null) // User cancelled document picker.
        return
      }
      // Only system picker selections are admitted. JavaScript never supplies a URI.
      if (uri.scheme != "content") {
        request.promise.reject("BUSHMESH_MAP_PACK_IMPORT_FAILED", "Only Android document-provider selections are allowed.")
        return
      }
      executor.execute {
        importSelectedDocument(request, uri)
      }
    }
  }

  init {
    reactContext.addActivityEventListener(importPickerListener)
  }

  override fun getName(): String = "BushMeshMapPacks"

  /** The signed APK supplies both the fixed archive and its manifest, not JS or the network. */
  @ReactMethod
  fun provisionBundledMaps(promise: Promise) {
    executor.execute {
      try {
        val assets = reactContext.assets
        val raw = assets.open("bushmesh-maps/australia.manifest.json").bufferedReader().use { it.readText() }
        val manifest = org.json.JSONObject(raw)
        require(manifest.getString("id") == BUILTIN_ID && manifest.getString("format") == "mbtiles")
        val version = manifest.getString("version")
        val bytes = manifest.getLong("expectedBytes")
        val digest = manifest.getString("sha256")
        require(bytes in 1L..(80L * 1024 * 1024) && SHA256_REGEX.matches(digest))
        val directory = packDirectory(BUILTIN_ID)
        require(directory.isDirectory || directory.mkdirs())
        val target = File(directory, "pack.mbtiles")
        val partial = File(directory, "pack.mbtiles.part")
        partial.delete()
        if (!target.isFile || target.length() != bytes || !sha256(target).equals(digest, true)) {
          try {
            require(directory.usableSpace >= bytes + 8L * 1024 * 1024) { "Not enough storage for built-in Australia map." }
            assets.open("bushmesh-maps/australia.mbtiles").use { input ->
              FileOutputStream(partial).use { output ->
                val buffer = ByteArray(BUFFER_BYTES)
                var total = 0L
                while (true) {
                  val count = input.read(buffer)
                  if (count < 0) break
                  total += count
                  require(total <= bytes) { "Bundled map size exceeds manifest." }
                  output.write(buffer, 0, count)
                }
                output.fd.sync()
              }
            }
            require(partial.length() == bytes && sha256(partial).equals(digest, true)) { "Bundled map integrity check failed." }
            BushMeshRasterPackInspection.assertRaster(partial, "mbtiles")
            promoteVerifiedFile(partial, target)
          } finally {
            partial.delete()
          }
        }
        BushMeshRasterPackInspection.assertRaster(target, "mbtiles")
        BushMeshVerifiedMapPackStore.record(reactContext.filesDir, BUILTIN_ID, version, "mbtiles", bytes, digest)
        val optional = assets.open("bushmesh-maps/regions.json").bufferedReader().use { it.readText() }
        promise.resolve(Arguments.createMap().apply {
          putString("manifestJson", raw)
          putString("regionsJson", optional)
          putMap("artifact", artifactResult(BUILTIN_ID, version, "mbtiles", target, bytes, digest, System.currentTimeMillis()))
        })
      } catch (error: Exception) {
        promise.reject("BUSHMESH_BUILTIN_MAP_FAILED", error.message, error)
      }
    }
  }

  @ReactMethod
  fun downloadPack(
    packId: String,
    manifestVersion: String,
    sourceUrl: String,
    expectedBytesValue: Double,
    expectedSha256: String,
    format: String,
    promise: Promise,
  ) {
    if (!PACK_ID_REGEX.matches(packId)) {
      promise.reject("BUSHMESH_MAP_PACK_DOWNLOAD_FAILED", "Invalid Bushmesh map-pack ID.")
      return
    }

    val cancellation = AtomicBoolean(false)
    if (activeDownloads.putIfAbsent(packId, cancellation) != null) {
      promise.reject(
        "BUSHMESH_MAP_PACK_BUSY",
        "A download for this Bushmesh map pack is already active.",
      )
      return
    }

    executor.execute {
      try {
        val expectedBytes = validateExpectedBytes(expectedBytesValue)
        val normalizedFormat = validateInputs(packId, expectedSha256, format)
        val source = URL(sourceUrl)
        require(source.protocol.equals("https", ignoreCase = true)) {
          "Bushmesh map packs may only be downloaded over HTTPS."
        }

        val directory = packDirectory(packId)
        if (!directory.exists() && !directory.mkdirs()) {
          throw IllegalStateException("Could not create Bushmesh map-pack storage.")
        }

        val target = File(directory, "pack.$normalizedFormat")
        val partial = File(directory, "pack.$normalizedFormat.part")
        partial.delete()

        val digest = MessageDigest.getInstance("SHA-256")
        var totalBytes = 0L
        var lastProgressBytes = -PROGRESS_EMIT_BYTES
        throwIfCancelled(cancellation)
        val connection = openHttpsConnection(source)
        activeConnections[packId] = connection
        try {
          throwIfCancelled(cancellation)
          val declaredLength = connection.contentLengthLong
          if (declaredLength > 0 && declaredLength != expectedBytes) {
            throw IllegalStateException(
              "Map-pack server length $declaredLength does not match manifest length $expectedBytes.",
            )
          }

          emitProgress(packId, totalBytes, expectedBytes, "downloading")
          connection.inputStream.use { input ->
            FileOutputStream(partial).use { output ->
              val buffer = ByteArray(BUFFER_BYTES)
              while (true) {
                throwIfCancelled(cancellation)
                val count = input.read(buffer)
                throwIfCancelled(cancellation)
                if (count < 0) {
                  break
                }
                if (count == 0) {
                  continue
                }

                totalBytes += count.toLong()
                if (totalBytes > expectedBytes) {
                  throw IllegalStateException(
                    "Map-pack download exceeded the manifest byte length.",
                  )
                }

                digest.update(buffer, 0, count)
                output.write(buffer, 0, count)
                if (
                  totalBytes - lastProgressBytes >= PROGRESS_EMIT_BYTES ||
                  totalBytes == expectedBytes
                ) {
                  emitProgress(packId, totalBytes, expectedBytes, "downloading")
                  lastProgressBytes = totalBytes
                }
              }
              output.fd.sync()
            }
          }
        } catch (error: Exception) {
          if (cancellation.get()) {
            throw MapPackCancelledException()
          }
          throw error
        } finally {
          activeConnections.remove(packId, connection)
          connection.disconnect()
        }

        throwIfCancelled(cancellation)
        if (totalBytes != expectedBytes) {
          throw IllegalStateException(
            "Map-pack download length $totalBytes does not match manifest length $expectedBytes.",
          )
        }

        emitProgress(packId, totalBytes, expectedBytes, "verifying")
        val actualSha256 = digest.digest().toHex()
        if (!actualSha256.equals(expectedSha256, ignoreCase = true)) {
          throw IllegalStateException("Map-pack SHA-256 verification failed.")
        }

        throwIfCancelled(cancellation)
        BushMeshRasterPackInspection.assertRaster(partial, normalizedFormat)
        promoteVerifiedFile(partial, target)
        BushMeshVerifiedMapPackStore.record(
          reactContext.filesDir, packId, manifestVersion, normalizedFormat,
          totalBytes, actualSha256,
        )
        emitProgress(packId, totalBytes, expectedBytes, "ready")
        promise.resolve(
          artifactResult(
            packId = packId,
            manifestVersion = manifestVersion,
            format = normalizedFormat,
            file = target,
            bytes = totalBytes,
            sha256 = actualSha256,
            verifiedAtMs = System.currentTimeMillis(),
          ),
        )
      } catch (error: MapPackCancelledException) {
        cleanupPartialFiles(packId)
        emitProgress(packId, 0L, 0L, "cancelled")
        promise.reject("BUSHMESH_MAP_PACK_CANCELLED", error.message, error)
      } catch (error: Exception) {
        cleanupPartialFiles(packId)
        emitProgress(packId, 0L, 0L, "failed")
        promise.reject("BUSHMESH_MAP_PACK_DOWNLOAD_FAILED", error.message, error)
      } finally {
        activeConnections.remove(packId)?.disconnect()
        activeDownloads.remove(packId, cancellation)
      }
    }
  }

  /**
   * Opens Android's Storage Access Framework. JS supplies a reviewed manifest's
   * identity/hash only, NEVER an arbitrary filesystem path or a document URI.
   */
  @ReactMethod
  fun importPack(
    packId: String,
    manifestVersion: String,
    expectedBytesValue: Double,
    expectedSha256: String,
    format: String,
    promise: Promise,
  ) {
    try {
      val expectedBytes = validateExpectedBytes(expectedBytesValue)
      val normalized = validateInputs(packId, expectedSha256, format)
      require(manifestVersion.isNotBlank() && manifestVersion.length <= 120) {
        "Invalid map-pack version."
      }
      require(expectedBytes <= MAX_IMPORT_BYTES) {
        "Local map-pack import exceeds the 512 MiB safety limit."
      }
      require(activeDownloads[packId] == null) {
        "A map pack download/import is already active for this pack."
      }
      val activity = reactContext.currentActivity ?: throw IllegalStateException("Open the map screen before importing.")
      val request = PendingImport(
        packId, manifestVersion, normalized, expectedBytes, expectedSha256, promise,
      )
      require(pendingImport.compareAndSet(null, request)) {
        "A map-pack document picker is already open."
      }
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "*/*"
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.runOnUiThread {
        try {
          activity.startActivityForResult(intent, IMPORT_REQUEST_CODE)
        } catch (error: Exception) {
          if (pendingImport.compareAndSet(request, null)) {
            promise.reject("BUSHMESH_MAP_PACK_IMPORT_FAILED", error.message, error)
          }
        }
      }
    } catch (error: Exception) {
      promise.reject("BUSHMESH_MAP_PACK_IMPORT_FAILED", error.message, error)
    }
  }

  private fun importSelectedDocument(request: PendingImport, uri: android.net.Uri) {
    val cancellation = AtomicBoolean(false)
    if (activeDownloads.putIfAbsent(request.packId, cancellation) != null) {
      request.promise.reject("BUSHMESH_MAP_PACK_BUSY", "A map-pack operation is already active.")
      return
    }
    try {
      val directory = packDirectory(request.packId)
      if (!directory.exists() && !directory.mkdirs()) {
        throw IllegalStateException("Could not create app-private map storage.")
      }
      val partial = File(directory, "pack.${request.format}.part")
      val target = File(directory, "pack.${request.format}")
      partial.delete()
      try {
        val input = reactContext.contentResolver.openInputStream(uri)
          ?: throw IllegalStateException("Document provider did not return a readable stream.")
        input.use { stream ->
          BushMeshLocalMapImport.copyAndVerify(
            stream,
            partial,
            request.expectedBytes,
            request.expectedSha256,
            cancelled = { cancellation.get() },
            progress = { bytes ->
              emitProgress(request.packId, bytes, request.expectedBytes, "downloading")
            },
          )
        }
        throwIfCancelled(cancellation)
        BushMeshRasterPackInspection.assertRaster(partial, request.format)
        throwIfCancelled(cancellation)
        promoteVerifiedFile(partial, target)
        BushMeshVerifiedMapPackStore.record(
          reactContext.filesDir, request.packId, request.manifestVersion,
          request.format, request.expectedBytes, request.expectedSha256,
        )
        emitProgress(request.packId, request.expectedBytes, request.expectedBytes, "ready")
        request.promise.resolve(artifactResult(
          request.packId, request.manifestVersion, request.format, target,
          request.expectedBytes, request.expectedSha256.lowercase(),
          System.currentTimeMillis(),
        ))
      } finally {
        partial.delete()
      }
    } catch (error: Exception) {
      emitProgress(request.packId, 0L, request.expectedBytes, "failed")
      request.promise.reject("BUSHMESH_MAP_PACK_IMPORT_FAILED", error.message, error)
    } finally {
      activeDownloads.remove(request.packId, cancellation)
    }
  }

  @ReactMethod
  fun cancelDownload(packId: String, promise: Promise) {
    try {
      require(PACK_ID_REGEX.matches(packId)) { "Invalid Bushmesh map-pack ID." }
      val cancellation = activeDownloads[packId]
      if (cancellation == null) {
        promise.resolve(false)
        return
      }

      cancellation.set(true)
      activeConnections.remove(packId)?.disconnect()
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("BUSHMESH_MAP_PACK_CANCEL_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun verifyPack(
    packId: String,
    manifestVersion: String,
    expectedBytesValue: Double,
    expectedSha256: String,
    format: String,
    promise: Promise,
  ) {
    executor.execute {
      try {
        val expectedBytes = validateExpectedBytes(expectedBytesValue)
        val normalizedFormat = validateInputs(packId, expectedSha256, format)
        val file = File(packDirectory(packId), "pack.$normalizedFormat")
        if (!file.isFile) {
          BushMeshVerifiedMapPackStore.forget(reactContext.filesDir, packId)
          promise.resolve(null)
          return@execute
        }
        if (file.length() != expectedBytes) {
          BushMeshVerifiedMapPackStore.forget(reactContext.filesDir, packId)
          promise.resolve(null)
          return@execute
        }

        emitProgress(packId, file.length(), expectedBytes, "verifying")
        val actualSha256 = sha256(file)
        if (!actualSha256.equals(expectedSha256, ignoreCase = true)) {
          BushMeshVerifiedMapPackStore.forget(reactContext.filesDir, packId)
          promise.resolve(null)
          return@execute
        }

        BushMeshRasterPackInspection.assertRaster(file, normalizedFormat)
        BushMeshVerifiedMapPackStore.record(
          reactContext.filesDir, packId, manifestVersion, normalizedFormat,
          file.length(), actualSha256,
        )
        emitProgress(packId, file.length(), expectedBytes, "ready")
        promise.resolve(
          artifactResult(
            packId = packId,
            manifestVersion = manifestVersion,
            format = normalizedFormat,
            file = file,
            bytes = file.length(),
            sha256 = actualSha256,
            verifiedAtMs = System.currentTimeMillis(),
          ),
        )
      } catch (error: Exception) {
        promise.reject("BUSHMESH_MAP_PACK_VERIFY_FAILED", error.message, error)
      }
    }
  }

  @ReactMethod
  fun removePack(packId: String, promise: Promise) {
    val cancellation = activeDownloads[packId]
    cancellation?.set(true)
    activeConnections.remove(packId)?.disconnect()

    executor.execute {
      try {
        require(PACK_ID_REGEX.matches(packId) && packId != BUILTIN_ID) { "Invalid or reserved Bushmesh map-pack ID." }
        val directory = packDirectory(packId)
        BushMeshVerifiedMapPackStore.forget(reactContext.filesDir, packId)
        val removed = !directory.exists() || directory.deleteRecursively()
        if (!removed) {
          throw IllegalStateException("Could not remove Bushmesh map-pack files.")
        }
        promise.resolve(true)
      } catch (error: Exception) {
        promise.reject("BUSHMESH_MAP_PACK_REMOVE_FAILED", error.message, error)
      }
    }
  }

  @ReactMethod
  fun addListener(eventName: String) {
    // Required by React Native NativeEventEmitter subscription bookkeeping.
  }

  @ReactMethod
  fun removeListeners(count: Double) {
    // Required by React Native NativeEventEmitter subscription bookkeeping.
  }

  override fun invalidate() {
    activeDownloads.values.forEach { cancellation -> cancellation.set(true) }
    activeConnections.values.forEach { connection -> connection.disconnect() }
    activeConnections.clear()
    pendingImport.getAndSet(null)?.promise?.resolve(null)
    reactContext.removeActivityEventListener(importPickerListener)
    executor.shutdownNow()
    super.invalidate()
  }

  private fun validateExpectedBytes(value: Double): Long {
    require(value.isFinite() && value > 0 && value <= Long.MAX_VALUE.toDouble()) {
      "Invalid Bushmesh map-pack byte length."
    }
    val asLong = value.toLong()
    require(asLong.toDouble() == value) {
      "Bushmesh map-pack byte length must be an exact integer."
    }
    return asLong
  }

  private fun validateInputs(
    packId: String,
    expectedSha256: String,
    format: String,
  ): String {
    require(PACK_ID_REGEX.matches(packId) && packId != BUILTIN_ID) { "Invalid or reserved Bushmesh map-pack ID." }
    require(SHA256_REGEX.matches(expectedSha256)) {
      "Invalid Bushmesh map-pack SHA-256."
    }
    val normalized = format.lowercase()
    require(normalized == "pmtiles" || normalized == "mbtiles") {
      "Bushmesh map-pack format must be PMTiles or MBTiles."
    }
    return normalized
  }

  private fun packDirectory(packId: String): File =
    File(reactContext.filesDir, "bushmesh-map-packs/$packId")

  private fun openHttpsConnection(initialUrl: URL): HttpURLConnection {
    var current = initialUrl
    repeat(MAX_REDIRECTS + 1) { redirectCount ->
      require(current.protocol.equals("https", ignoreCase = true)) {
        "Bushmesh map-pack redirects must remain on HTTPS."
      }

      val connection = current.openConnection() as HttpURLConnection
      connection.instanceFollowRedirects = false
      connection.connectTimeout = CONNECT_TIMEOUT_MS
      connection.readTimeout = READ_TIMEOUT_MS
      connection.requestMethod = "GET"
      connection.setRequestProperty("Accept-Encoding", "identity")
      connection.setRequestProperty("User-Agent", "Bushmesh-Offline-Maps/1")

      val code = connection.responseCode
      if (code in 200..299) {
        return connection
      }

      if (code in 300..399 && redirectCount < MAX_REDIRECTS) {
        val location = connection.getHeaderField("Location")
          ?: throw IllegalStateException("Map-pack redirect omitted Location header.")
        val next = URL(current, location)
        connection.disconnect()
        current = next
        return@repeat
      }

      connection.disconnect()
      throw IllegalStateException("Map-pack server returned HTTP $code.")
    }

    throw IllegalStateException("Map-pack download exceeded the redirect limit.")
  }

  private fun promoteVerifiedFile(partial: File, target: File) {
    val backup = File(target.parentFile, "${target.name}.previous")
    backup.delete()

    if (target.exists() && !target.renameTo(backup)) {
      throw IllegalStateException("Could not stage the previous map pack for replacement.")
    }

    if (!partial.renameTo(target)) {
      if (backup.exists()) {
        backup.renameTo(target)
      }
      throw IllegalStateException("Could not atomically install the verified map pack.")
    }

    backup.delete()
  }

  private fun cleanupPartialFiles(packId: String) {
    try {
      packDirectory(packId).listFiles()
        ?.filter { file -> file.name.endsWith(".part") }
        ?.forEach { file -> file.delete() }
    } catch (_: Exception) {
      // Preserve the primary download/cancellation failure.
    }
  }

  private fun throwIfCancelled(cancellation: AtomicBoolean) {
    if (cancellation.get()) {
      throw MapPackCancelledException()
    }
  }

  private fun emitProgress(
    packId: String,
    downloadedBytes: Long,
    expectedBytes: Long,
    state: String,
  ) {
    if (!reactContext.hasActiveReactInstance()) {
      return
    }

    val payload = Arguments.createMap().apply {
      putString("packId", packId)
      putDouble("downloadedBytes", downloadedBytes.toDouble())
      if (expectedBytes > 0) {
        putDouble("expectedBytes", expectedBytes.toDouble())
        putDouble("fraction", downloadedBytes.toDouble() / expectedBytes.toDouble())
      } else {
        putNull("expectedBytes")
        putNull("fraction")
      }
      putString("state", state)
    }
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit(EVENT_PROGRESS, payload)
  }

  private fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(BUFFER_BYTES)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) {
          break
        }
        if (count > 0) {
          digest.update(buffer, 0, count)
        }
      }
    }
    return digest.digest().toHex()
  }

  private fun ByteArray.toHex(): String =
    joinToString(separator = "") { byte -> "%02x".format(byte.toInt() and 0xff) }

  private fun artifactResult(
    packId: String,
    manifestVersion: String,
    format: String,
    file: File,
    bytes: Long,
    sha256: String,
    verifiedAtMs: Long,
  ) = Arguments.createMap().apply {
    putString("packId", packId)
    putString("manifestVersion", manifestVersion)
    putString("format", format)
    putString("localUri", file.toURI().toString())
    putDouble("bytes", bytes.toDouble())
    putString("sha256", sha256)
    putDouble("verifiedAtMs", verifiedAtMs.toDouble())
  }
}
