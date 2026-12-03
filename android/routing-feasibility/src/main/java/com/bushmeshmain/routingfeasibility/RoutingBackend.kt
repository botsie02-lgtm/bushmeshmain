package com.bushmeshmain.routingfeasibility

import android.content.Context
import com.valhalla.valhalla.Valhalla
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.*

/** All actor operations are serialised. Cancellation invalidates delivery only. */
internal class RoutingBackend(private val context: Context): AutoCloseable {
    private val executor = ThreadPoolExecutor(1,1,0,TimeUnit.MILLISECONDS,ArrayBlockingQueue<Runnable>(1))
    private val generation = AtomicLong()
    @Volatile private var closed = false
    private var actor: Valhalla? = null
    private var graphHash = ""
    private fun hash(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(65536)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                md.update(buffer,0,n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }
    private fun open(): Valhalla {
        actor?.let { return it }
        val manifest = context.assets.open("routing/manifest.json").bufferedReader().use { JSONObject(it.readText()) }
        require(manifest.getString("engineCommit") == "a919bb6b64d61d12f79ea5466d5cf599a39714ad")
        val digest = manifest.getString("graphSha256")
        require(digest.matches(Regex("[0-9a-f]{64}")))
        val dir = File(context.filesDir,"routing-research").apply { mkdirs() }
        val graph = File(dir,"$digest.tar")
        if (!graph.isFile || hash(graph)!=digest) {
            val tmp = File(dir,"$digest.tmp")
            try {
                context.assets.open("routing/graph.tar").use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
                require(hash(tmp)==digest) { "GRAPH_CORRUPT" }
                check(tmp.renameTo(graph))
            } finally { tmp.delete() }
        }
        val config = context.assets.open("routing/config.json").bufferedReader().use { JSONObject(it.readText()) }
        val m = config.getJSONObject("mjolnir")
        m.put("tile_extract",graph.absolutePath)
        m.put("tile_dir",File(dir,"empty").absolutePath)
        for (k in listOf("tile_url","traffic_extract","admin","timezone")) m.remove(k)
        val configFile = File(dir,"config.json")
        configFile.writeText(config.toString())
        return Valhalla(configFile.absolutePath).also { actor=it; graphHash=digest }
    }
    @Synchronized fun route(a:Double,b:Double,c:Double,d:Double,done:(Result<JSONObject>)->Unit):Long {
        check(!closed)
        check(executor.queue.remainingCapacity()>0) { "BUSY" }
        val id = generation.incrementAndGet()
        executor.execute {
            val result = runCatching {
                fun covered(y:Double,x:Double)=y in -37.55..-36.65 && x in 146.05..147.65
                require(covered(a,b)&&covered(c,d)) { "OUTSIDE_COVERAGE" }
                val started=android.os.SystemClock.elapsedRealtime()
                val v=open()
                fun point(y:Double,x:Double)=JSONObject().put("lat",y).put("lon",x).put("type","break").put("radius",100)
                val request=JSONObject().put("locations",JSONArray().put(point(a,b)).put(point(c,d))).put("costing","auto").put("units","kilometers").put("format","json")
                val raw=JSONObject(v.routeRaw(request.toString()))
                val trip=raw.getJSONObject("trip")
                val summary=trip.getJSONObject("summary")
                val leg=trip.getJSONArray("legs").getJSONObject(0)
                require(trip.getJSONArray("legs").length()==1)
                val geometry=decode(leg.getString("shape"))
                require(geometry.size in 2..200000 && geometry.all { covered(it.first,it.second) })
                val start=distance(a,b,geometry.first().first,geometry.first().second)
                val end=distance(c,d,geometry.last().first,geometry.last().second)
                require(start<=100 && end<=100) { "ENDPOINT_DISPLACEMENT" }
                val distance=summary.getDouble("length")*1000
                val duration=summary.getDouble("time")
                require(distance.isFinite() && distance>0 && duration.isFinite() && duration>0)
                val maneuvers=leg.getJSONArray("maneuvers")
                require(maneuvers.length()>=2)
                for(i in 0 until maneuvers.length()) {
                    val m=maneuvers.getJSONObject(i)
                    require(m.getString("instruction").isNotBlank())
                    require(m.getInt("begin_shape_index") in geometry.indices && m.getInt("end_shape_index") in geometry.indices)
                }
                val points=JSONArray()
                geometry.forEach { points.put(JSONObject().put("latitude",it.first).put("longitude",it.second)) }
                JSONObject().put("graphSha256",graphHash).put("engineVersion","3.9.2").put("distanceMeters",distance)
                    .put("estimatedDurationSeconds",duration).put("geometry",points).put("maneuvers",maneuvers)
                    .put("startSnapMeters",start).put("endSnapMeters",end).put("elapsedMs",android.os.SystemClock.elapsedRealtime()-started)
                    .put("pssKb",android.os.Debug.getPss()).put("raw",raw)
            }
            if(!closed && generation.get()==id) done(result)
        }
        return id
    }
    fun cancelDelivery(): String {
        generation.incrementAndGet()
        return "delivery invalidated; native execution not interrupted"
    }
    @Synchronized override fun close() {
        if(closed) return
        closed=true
        generation.incrementAndGet()
        executor.queue.clear()
        executor.execute { actor?.close(); actor=null }
        executor.shutdown()
    }
    private fun decode(s:String):List<Pair<Double,Double>> {
        require(s.length<=2400000)
        var i=0
        var lat=0L
        var lon=0L
        fun delta():Long {
            var n=0L
            var shift=0
            while(true) {
                require(i<s.length && shift<=30)
                val c=s[i++].code-63
                require(c in 0..63)
                n=n or ((c and 31).toLong() shl shift)
                if(c<32) break
                shift+=5
            }
            return if(n and 1L != 0L) (n shr 1).inv() else n shr 1
        }
        val points=mutableListOf<Pair<Double,Double>>()
        while(i<s.length) {
            lat+=delta(); lon+=delta()
            require(points.size<200000 && lat in -90000000..90000000 && lon in -180000000..180000000)
            points.add(Pair(lat/1e6,lon/1e6))
        }
        return points
    }
    private fun distance(a:Double,b:Double,c:Double,d:Double):Double {
        val x=sin(Math.toRadians(c-a)/2).pow(2)+cos(Math.toRadians(a))*cos(Math.toRadians(c))*sin(Math.toRadians(d-b)/2).pow(2)
        return 6371000*2*asin(sqrt(x.coerceIn(0.0,1.0)))
    }
}
