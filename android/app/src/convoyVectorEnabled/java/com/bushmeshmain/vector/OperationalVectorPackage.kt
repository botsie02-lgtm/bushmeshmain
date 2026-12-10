package com.bushmeshmain.vector

import android.content.Context
import android.util.Log
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import okhttp3.Call
import okhttp3.OkHttpClient
import org.maplibre.android.MapLibre
import org.maplibre.android.module.http.HttpRequestUtil
import org.maplibre.android.maps.MapView
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/** Operational build only: same offline SDK gate and exact lease lifecycle as
 * the accepted specialist. No arbitrary package IDs, paths, or destructive APIs. */
object OperationalVectorBootstrap {
    private val requests = AtomicInteger(0)
    @Volatile private var installed = false
    @Synchronized fun initialise(context: Context) {
        check(context.packageName == "com.bushmeshmain")
        check(android.os.Looper.myLooper() == android.os.Looper.getMainLooper())
        if (installed) return
        MapLibre.getInstance(context.applicationContext)
        val deny = OkHttpClient.Builder().addInterceptor {
            throw IOException("BushMesh offline vector: remote map request prohibited")
        }.build()
        HttpRequestUtil.setOkHttpClient(Call.Factory { request ->
            requests.incrementAndGet()
            Log.e("BushMeshVector", "REMOTE_MAP_REQUEST_BLOCKED")
            deny.newCall(request)
        })
        installed = true
        Log.i("BushMeshVector", "OPERATIONAL_VECTOR_NETWORK_GUARD_INSTALLED")
    }
    @JvmStatic fun bind(view: MapView, style: String) {
        check(installed)
        VectorRenderLeaseRegistry.bind(view, style)
    }
    @JvmStatic fun destroyed(view: MapView) = VectorRenderLeaseRegistry.destroyed(view)
    internal fun ready() = installed
    internal fun remoteAttempts() = requests.get()
}

class OperationalVectorPackage : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
        listOf(OperationalVectorModule(context))
    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

class OperationalVectorModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val executor = Executors.newSingleThreadExecutor()
    override fun getName() = "BushMeshOperationalVector"
    @ReactMethod fun acquire(promise: Promise) {
        executor.execute {
            try {
                check(OperationalVectorBootstrap.ready())
                promise.resolve(OperationalVectorRegionalAdapter.acquire(context.applicationContext))
            } catch (e: Exception) {
                Log.w("BushMeshVector", "OPERATIONAL_VECTOR_PACKAGE_REJECTED")
                promise.reject("VECTOR_PACKAGE_REJECTED", "Verified vector package unavailable")
            }
        }
    }
    @ReactMethod fun discardUnpublished(id: String, promise: Promise) {
        executor.execute {
            try {
                VectorRenderLeaseRegistry.discardUnpublished(id)
                VectorRenderLeaseRegistry.awaitDestroyed(id)
                promise.resolve(true)
            } catch (e: Exception) { promise.reject("VECTOR_LEASE_LIVE", "Native lease retained") }
        }
    }
    @ReactMethod fun awaitDestroyed(id: String, promise: Promise) {
        executor.execute {
            try { VectorRenderLeaseRegistry.awaitDestroyed(id); promise.resolve(true) }
            catch (e: Exception) { promise.reject("VECTOR_LEASE_LIVE", "Native lease retained") }
        }
    }
    @ReactMethod fun remoteAttempts(promise: Promise) { promise.resolve(OperationalVectorBootstrap.remoteAttempts()) }
}
