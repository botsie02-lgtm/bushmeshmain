package com.bushmeshmain.routingfeasibility

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.Promise
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.uimanager.ViewManager
import org.json.JSONObject
import java.util.concurrent.CancellationException
import java.util.concurrent.atomic.AtomicBoolean

/** Registration only by central integration or the isolated test app.
 * No file path, raw costing options, or research snap limit crosses JS. */
internal class BushMeshRoutingModule(context:ReactApplicationContext, source:RoutingGraphSource):
    ReactContextBaseJavaModule(context) {
    private val backend=RoutingBackend(context.applicationContext,source)
    private val disposed=AtomicBoolean(false)
    override fun getName()="BushMeshOfflineRouting"
    private fun reject(promise:Promise,error:Throwable) {
        val message=error.message ?: "Routing failed"
        val code=when {
            error is CancellationException -> "CANCELLED"
            message in setOf("BUSY","CLOSED","GRAPH_MISSING","GRAPH_CORRUPT","GRAPH_INCOMPATIBLE","OUTSIDE_COVERAGE","ENDPOINT_DISPLACEMENT","INVALID_LOCATIONS","UNSUPPORTED_PROFILE","UNSUPPORTED_AVOIDANCE","INVALID_REQUEST","GRAPH_LEASE_RELEASE_REQUIRED") -> message
            error is org.json.JSONException -> "INVALID_REQUEST"
            error is com.valhalla.valhalla.ValhallaException.Internal && listOf(170,171,442).any { message.contains("code=$it,") } -> "NO_ROUTE"
            else -> "INTERNAL_ERROR"
        }
        promise.reject(code,message)
    }
    private fun deliver(promise:Promise,result:Result<JSONObject>) {
        result.fold({ value ->
            if(disposed.get())promise.reject("CANCELLED","Native context disposed")
            else promise.resolve(value.toString())
        },{reject(promise,it)})
    }
    @ReactMethod fun readiness(promise:Promise) {
        try { backend.readiness { deliver(promise,it) } } catch(e:Exception){reject(promise,e)}
    }
    @ReactMethod fun route(requestJson:String,promise:Promise) {
        try {
            require(requestJson.length in 1..16384) { "INVALID_REQUEST" }
            val request=JSONObject(requestJson)
            require(request.keys().asSequence().toSet()==setOf("start","destination","via","profile","avoid")) { "INVALID_REQUEST" }
            require(request.getString("profile")=="car") { "UNSUPPORTED_PROFILE" }
            require(request.getJSONArray("avoid").length()==0) { "UNSUPPORTED_AVOIDANCE" }
            val via=request.getJSONArray("via")
            require(via.length()<=18) { "INVALID_LOCATIONS" }
            fun position(p:JSONObject):Pair<Double,Double> {
                val lat=p.get("latitude"); val lon=p.get("longitude")
                require(lat is Number && lon is Number) { "INVALID_REQUEST" }
                val a=lat.toDouble();val b=lon.toDouble()
                require(a.isFinite() && b.isFinite() && a in -90.0..90.0 && b in -180.0..180.0) { "INVALID_REQUEST" }
                return Pair(a,b)
            }
            val points=buildList {
                add(position(request.getJSONObject("start")))
                for(i in 0 until via.length())add(position(via.getJSONObject(i)))
                add(position(request.getJSONObject("destination")))
            }
            backend.routeLocations(points,false) { deliver(promise,it) }
        }catch(e:Exception){reject(promise,e)}
    }
    @ReactMethod fun releaseGraph(promise:Promise) {
        try { backend.releaseGraph { deliver(promise,it) } } catch(e:Exception){reject(promise,e)}
    }
    @ReactMethod fun cancelDelivery(promise:Promise) {
        backend.cancelDelivery()
        promise.resolve("delivery-invalidated")
    }
    override fun invalidate() {
        if(disposed.compareAndSet(false,true))backend.close()
        super.invalidate()
    }
}
internal class BushMeshRoutingPackage(private val source:RoutingGraphSource):ReactPackage {
    override fun createNativeModules(context:ReactApplicationContext):List<NativeModule> =
        listOf(BushMeshRoutingModule(context,source))
    override fun createViewManagers(context:ReactApplicationContext):List<ViewManager<*,*>> = emptyList()
}
