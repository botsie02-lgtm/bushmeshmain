package com.bushmeshmain.regional

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

internal class RegionalSearchModule(private val context: ReactApplicationContext): ReactContextBaseJavaModule(context) {
    private val executor = ThreadPoolExecutor(1,1,0L,TimeUnit.MILLISECONDS,ArrayBlockingQueue<Runnable>(2))
    private val disposed = AtomicBoolean(false)
    override fun getName() = "BushMeshRegionalSearch"
    private fun submit(promise: Promise, work: () -> String) {
        try {
            check(!disposed.get())
            executor.execute {
                try {
                    check(!disposed.get())
                    val result = work()
                    if (disposed.get()) promise.reject("CANCELLED","Search context disposed") else promise.resolve(result)
                } catch (e: Exception) {
                    promise.reject("REGIONAL_SEARCH_UNAVAILABLE","Verified offline search unavailable")
                }
            }
        } catch (e: Exception) {
            promise.reject("SEARCH_BUSY","Offline search busy or unavailable")
        }
    }
    @ReactMethod fun readiness(promise: Promise) = submit(promise) {
        BundledRegionalAssets.search(context).use { lease ->
            require(lease.manifest.coverage.single().capability == "search")
            JSONObject().put("ready",true).put("manifestSha256",lease.receipt.manifestSha256).toString()
        }
    }
    @ReactMethod fun search(query: String, promise: Promise) = submit(promise) {
        require(query.length in 1..240)
        BundledRegionalAssets.search(context).use { lease ->
            val coverage = lease.manifest.coverage.single { it.capability == "search" }
            val rows = JSONArray()
            RegionalDestinationSearch.search(lease,query,limit=20).forEach { row ->
                rows.put(JSONObject().put("id",row.id).put("name",row.name).put("category",row.category)
                    .put("latitude",row.latitude).put("longitude",row.longitude).put("locality",row.locality ?: JSONObject.NULL)
                    .put("locationKind",row.locationKind).put("access",row.access)
                    .put("datasetId",coverage.datasetId).put("datasetVersion",coverage.datasetVersion))
            }
            JSONObject().put("manifestSha256",lease.receipt.manifestSha256).put("rows",rows).toString()
        }
    }
    override fun invalidate() {
        disposed.set(true)
        executor.shutdown()
        super.invalidate()
    }
}
internal class RegionalSearchPackage: ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(RegionalSearchModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
