package com.bushmeshmain.vector

import android.util.Log
import com.facebook.react.bridge.WritableMap
import org.json.JSONObject
import org.maplibre.android.maps.MapView
import java.io.Closeable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Feasibility-only native ownership. Each acquired handle belongs to at most one
 * native map. Only the post-SDK-destruction hook closes a published lease.
 * An unpublished acquisition can be explicitly discarded. No JS timer releases files. */
internal object VectorRenderLeaseRegistry {
  private const val KEY = "bushmesh:feasibilityLease"
  private class Entry(val id:String,val day:String,val night:String,val close:Closeable) {
    var view:MapView?=null
    var retiring=false
    var failure:Throwable?=null
    val retired=CountDownLatch(1)
  }
  private val entries=mutableMapOf<String,Entry>()
  private val closer=Executors.newSingleThreadExecutor()
  private fun tagged(style:String,id:String):String {
    val j=JSONObject(style)
    val metadata=j.optJSONObject("metadata")?:JSONObject()
    require(!metadata.has(KEY))
    metadata.put(KEY,id);j.put("metadata",metadata)
    return j.toString()
  }
  @Synchronized fun register(result:WritableMap,close:Closeable):WritableMap {
    val id=requireNotNull(result.getString("handleId"))
    check(entries.size<4 && !entries.containsKey(id)) { "Outstanding renderer leases" }
    val day=tagged(requireNotNull(result.getString("dayStyle")),id)
    val night=tagged(requireNotNull(result.getString("nightStyle")),id)
    result.putString("dayStyle",day);result.putString("nightStyle",night)
    entries[id]=Entry(id,day,night,close)
    Log.i("BushMeshVectorLease","ACQUIRE handle="+id+" pack="+result.getString("packId"))
    return result
  }
  @Synchronized fun bind(view:MapView,style:String) {
    val id=JSONObject(style).getJSONObject("metadata").getString(KEY)
    val e=checkNotNull(entries[id]) { "Unknown or released native resource lease" }
    check(!e.retiring && (e.view==null || e.view===view))
    check(entries.values.none{it!==e&&it.view===view})
    check(style==e.day || style==e.night) { "Style does not match acquired native resources" }
    if(e.view==null)Log.i("BushMeshVectorLease","BIND handle="+id)
    e.view=view
  }
  /** Read-only qualification fence. No JS style or filesystem path is accepted. */
  @Synchronized fun ownsStyle(view:MapView,id:String,night:Boolean,observedStyle:String):Boolean {
    val e=entries[id]?:return false
    return !e.retiring && e.view===view && observedStyle==(if(night)e.night else e.day)
  }
  @Synchronized fun destroyed(view:MapView) {
    entries.values.singleOrNull{it.view===view}?.let{e->
      e.view=null
      Log.i("BushMeshVectorLease","NATIVE_DESTROYED handle="+e.id)
      retire(e)
    }
  }
  @Synchronized fun discardUnpublished(id:String) {
    val e=entries[id]?:return
    check(e.view==null && !e.retiring) { "Cannot discard a mounted lease" }
    retire(e)
  }
  /** Called only with registry monitor held; close on the worker thread, not UI. */
  private fun retire(e:Entry) {
    check(!e.retiring)
    e.retiring=true
    closer.execute {
      try {
        e.close.close()
        synchronized(this){entries.remove(e.id)}
        Log.i("BushMeshVectorLease","RELEASED handle="+e.id)
      } catch(t:Throwable) {
        synchronized(this){e.failure=t}
        Log.e("BushMeshVectorLease","RELEASE_FAILED handle="+e.id,t)
      } finally {e.retired.countDown()}
    }
  }
  fun awaitDestroyed(id:String) {
    val e=synchronized(this){entries[id]}?:return
    check(e.retired.await(15,TimeUnit.SECONDS)) { "Native renderer not destroyed; resources retained" }
    synchronized(this){check(e.failure==null) { "Native resource close failed" }}
  }
  @Synchronized fun activeCount():Int=entries.size
}
