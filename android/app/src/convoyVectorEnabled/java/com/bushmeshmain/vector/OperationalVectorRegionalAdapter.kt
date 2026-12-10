package com.bushmeshmain.vector

import android.content.Context
import com.bushmeshmain.regional.RegionalPackageStore
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.io.File
import java.security.MessageDigest

/** Compiled only by -PconvoyNativeVector using the integrated canonical store.
 * The APK-bundled reviewed manifest is the only approved central qualification package. */
object OperationalVectorRegionalAdapter {
  private const val ID="bushmesh-vic-high-country-vector-v2-carto-v1"
  private const val SHA="9fcc933a404bca27cf14b9bae629b22d1a6b14e7ec72d8f0632c14334e56678a"
  private const val ROOT="vector-worker2-carto-v1"
  @JvmStatic fun acquire(context:Context):WritableMap {
    require(context.packageName == "com.bushmeshmain")
    val raw=context.assets.open("$ROOT/manifest.json").use{it.readBytes()}
    require(raw.size in 1..512*1024)
    val digest=MessageDigest.getInstance("SHA-256").digest(raw).joinToString(""){"%02x".format(it.toInt() and 255)}
    require(digest==SHA)
    // Only provision the reviewed bundled package on initial install. Corrupt or
    // missing active resources in an existing package are not silently replaced.
    val folder=File(context.filesDir,"bushmesh-regional-v2/$ID")
    if(!folder.exists()) RegionalPackageStore.install(context.filesDir,raw,SHA,true){path->
      context.assets.open("$ROOT/$path")
    }
    val lease=checkNotNull(RegionalPackageStore.acquire(context.filesDir,ID)){"Canonical regional acquisition failed"}
    try {
      val r=lease.renderResources()
      require(r.manifestSha256==SHA && r.packId==ID && r.layerProfile=="openmaptiles" && r.feasibilityOnly)
      val result=Arguments.createMap().apply{
        putString("packId",r.packId);putString("version",r.version);putString("handleId",r.handleId)
        putString("manifestSha256",r.manifestSha256);putString("layerProfile",r.layerProfile)
        putString("dayStyle",r.dayStyle);putString("nightStyle",r.nightStyle)
        putInt("minZoom",r.minZoom);putInt("maxZoom",r.maxZoom)
        putString("attribution",r.attribution);putBoolean("feasibilityOnly",r.feasibilityOnly)
        putMap("bounds",Arguments.createMap().apply{
          putDouble("west",r.bounds.west);putDouble("south",r.bounds.south)
          putDouble("east",r.bounds.east);putDouble("north",r.bounds.north)
        })
      }
      // Prove the actual canonical store refuses removal during live acquisition.
      require(!RegionalPackageStore.remove(context.filesDir,ID)) { "Live canonical lease failed to pin package" }
      val vectorId=lease.manifest.components.single{it.kind=="vector-map"}.id
      require(lease.file(vectorId).isFile)
      android.util.Log.i("BushMeshVectorLease","CANONICAL_LEASE_PINNED handle="+r.handleId)
      return VectorRenderLeaseRegistry.register(result,java.io.Closeable{
        lease.close()
        check(runCatching{lease.file(vectorId)}.isFailure) { "Closed lease still resolves files" }
        android.util.Log.i("BushMeshVectorLease","CANONICAL_LEASE_CLOSED handle="+r.handleId)
      })
    }catch(t:Throwable){lease.close();throw t}
  }
}
