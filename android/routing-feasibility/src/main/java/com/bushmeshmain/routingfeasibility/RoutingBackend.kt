package com.bushmeshmain.routingfeasibility

import android.content.Context
import com.valhalla.valhalla.Valhalla
import org.json.JSONObject
import org.json.JSONArray
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CancellationException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.math.*

/** Research-only actor. One admitted request, one actor, all operations on its worker.
 * Cancellation invalidates delivery, but every admitted operation settles exactly once
 * after native completion. It never claims that JNI execution was interrupted. */
internal class RoutingBackend(private val context: Context, private val graphSource: RoutingGraphSource? = null): AutoCloseable {
    companion object {
        const val GRAPH_SHA = "4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e"
        const val REVISION = "a919bb6b64d61d12f79ea5466d5cf599a39714ad"
    }
    private val executor = ThreadPoolExecutor(1,1,0,TimeUnit.MILLISECONDS,ArrayBlockingQueue<Runnable>(1))
    private var generation = 0L
    private var busy = false
    private var closed = false
    // These are worker-owned, never accessed from the UI thread.
    private var actor: Valhalla? = null
    private var graphLease: RoutingGraphLease? = null
    private var actorWork: File? = null
    private var graphEpoch = 0L
    @Volatile private var nativeCallsCompleted = 0L
    fun completedNativeCalls(): Long = nativeCallsCompleted
    private val dir = File(context.filesDir,"routing-research")
    private val graph get() = File(dir,"$GRAPH_SHA.tar")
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
    private fun stage(input: () -> InputStream): File {
        check(dir.isDirectory || dir.mkdirs())
        val tmp = File.createTempFile("graph-", ".tmp",dir)
        try {
            input().use { i -> tmp.outputStream().use { o ->
                val buffer=ByteArray(65536)
                var total=0L
                while (true) {
                    val n=i.read(buffer)
                    if(n<0)break
                    total+=n
                    require(total<=5283840L) { "GRAPH_CORRUPT" }
                    o.write(buffer,0,n)
                }
                o.fd.sync()
            } }
            require(tmp.length()==5283840L && hash(tmp)==GRAPH_SHA) { "GRAPH_CORRUPT" }
            return tmp
        } catch(e:Throwable) { tmp.delete(); throw e }
    }
    private fun open(): Valhalla {
        actor?.let { return it }
        check(graphLease==null) { "GRAPH_LEASE_RELEASE_REQUIRED" }
        if(graphSource!=null) {
            val lease=graphSource.acquire()
            try {
                require(lease.graphSha256==GRAPH_SHA && lease.engineCommit==REVISION) { "GRAPH_INCOMPATIBLE" }
                require(lease.graph.isFile && lease.graph.length()==5283840L && hash(lease.graph)==GRAPH_SHA) { "GRAPH_CORRUPT" }
                require(lease.config.isFile && lease.config.length() in 1..1048576L) { "GRAPH_CORRUPT" }
                require(hash(lease.config)=="ab1877850bacc4c05b19b139e8de8313545f0f1a5416b310554d1b9422796290") { "GRAPH_INCOMPATIBLE" }
                val config=JSONObject(lease.config.readText())
                val work=File(context.cacheDir,"routing-actor-"+java.util.UUID.randomUUID()).apply { check(mkdirs()) }
                try {
                    configure(config,lease.graph,work)
                    val f=File(work,"config.json").apply { writeText(config.toString()) }
                    val value=Valhalla(f.absolutePath)
                    graphLease=lease
                    actor=value
                    actorWork=work
                    graphEpoch++
                    return value
                } catch(e:Throwable) { work.deleteRecursively(); throw e }
            } catch(e:Throwable) { lease.close(); throw e }
        }
        val manifest = context.assets.open("routing/manifest.json").bufferedReader().use { JSONObject(it.readText()) }
        require(manifest.getString("engineCommit") == REVISION && manifest.getString("graphSha256")==GRAPH_SHA)
        if (!graph.isFile || hash(graph)!=GRAPH_SHA) {
            val tmp=stage { context.assets.open("routing/graph.tar") }
            try { check(tmp.renameTo(graph)) } finally { tmp.delete() }
        }
        val config = context.assets.open("routing/config.json").bufferedReader().use { JSONObject(it.readText()) }
        configure(config,graph,dir)
        val configFile = File(dir,"config.json")
        configFile.writeText(config.toString())
        return Valhalla(configFile.absolutePath).also { actor=it; graphEpoch++ }
    }
    private fun configure(config:JSONObject,file:File,work:File) {
        val m = config.getJSONObject("mjolnir")
        m.put("tile_extract",file.absolutePath)
        m.put("tile_dir",File(work,"empty").apply { mkdirs() }.absolutePath)
        m.put("max_cache_size",32*1024*1024)
        m.put("use_lru_mem_cache",true)
        for (k in listOf("tile_url","traffic_extract","admin","timezone","landmarks","transit_dir","transit_feeds_dir")) m.remove(k)
    }
    private fun closeActor() {
        actor?.close()
        actor=null
        graphLease?.close()
        graphLease=null
        actorWork?.deleteRecursively()
        actorWork=null
    }
    fun readiness(done:(Result<JSONObject>)->Unit):Long = submit({
        open()
        JSONObject().put("state","ready").put("engineCommit",REVISION).put("graphSha256",GRAPH_SHA)
            .put("graphEpoch",graphEpoch).put("packageId",graphLease?.packageId ?: "research")
            .put("manifestSha256",graphLease?.manifestSha256 ?: "")
    },done)
    fun releaseGraph(done:(Result<JSONObject>)->Unit):Long=submit({
        closeActor()
        JSONObject().put("state","released").put("graphEpoch",graphEpoch)
    },done)
    @Synchronized private fun submit(work:()->JSONObject,done:(Result<JSONObject>)->Unit):Long {
        check(!closed) { "CLOSED" }
        check(!busy) { "BUSY" }
        busy=true
        val id=++generation
        executor.execute {
            val result=runCatching { work() }
            val settled=synchronized(this) {
                busy=false
                if(closed || generation!=id) Result.failure(CancellationException("DELIVERY_INVALIDATED"))
                else result
            }
            done(settled)
        }
        return id
    }
    fun route(a:Double,b:Double,c:Double,d:Double,done:(Result<JSONObject>)->Unit):Long =
        routeLocations(listOf(Pair(a,b),Pair(c,d)),false,done)

    /** The 300m comparison is explicitly research-only; ordinary routes retain 100m. */
    fun routeLocations(locations:List<Pair<Double,Double>>, researchComparison:Boolean=false,
                       done:(Result<JSONObject>)->Unit):Long {
        require(!researchComparison || graphSource==null) { "RESEARCH_ONLY" }
        val immutable=locations.toList()
        return submit({calculate(immutable,if(researchComparison)300.0 else 100.0)},done)
    }
    /** Source-identified restriction probes use tight snapping, never bypass costing. */
    fun qualificationRoute(locations:List<Pair<Double,Double>>,done:(Result<JSONObject>)->Unit):Long {
        val immutable=locations.toList()
        return submit({calculate(immutable,10.0,10,true)},done)
    }
    private fun calculate(locations:List<Pair<Double,Double>>, snapLimit:Double,
                          cutoff:Int?=null, trace:Boolean=false):JSONObject {
        fun covered(y:Double,x:Double)=y in -37.55..-36.65 && x in 146.05..147.65
        require(locations.size in 2..20) { "INVALID_LOCATIONS" }
        require(locations.all { covered(it.first,it.second) }) { "OUTSIDE_COVERAGE" }
        val started=android.os.SystemClock.elapsedRealtime()
        val pssBefore=android.os.Debug.getPss()
        val v=open()
        val nativeStart=android.os.SystemClock.elapsedRealtime()
        val inputs=JSONArray()
        locations.forEach { p ->
            val location=JSONObject().put("lat",p.first).put("lon",p.second).put("type","break").put("radius",cutoff?:300)
            if(cutoff!=null)location.put("search_cutoff",cutoff)
            inputs.put(location)
        }
        val request=JSONObject().put("locations",inputs).put("costing","auto").put("units","kilometers").put("format","json")
        val raw=try { JSONObject(v.routeRaw(request.toString())) } finally { nativeCallsCompleted++ }
        val nativeMs=android.os.SystemClock.elapsedRealtime()-nativeStart
        val trip=raw.getJSONObject("trip")
        val summary=trip.getJSONObject("summary")
        val nativeLegs=trip.getJSONArray("legs")
        require(nativeLegs.length()==locations.size-1)
        val allPoints=mutableListOf<Pair<Double,Double>>()
        val allManeuvers=JSONArray()
        val legs=JSONArray()
        val snaps=JSONArray()
        var startSnap=0.0
        var endSnap=0.0
        for(k in 0 until nativeLegs.length()) {
            val leg=nativeLegs.getJSONObject(k)
            val shape=decode(leg.getString("shape"))
            require(shape.size>=2 && shape.all { covered(it.first,it.second) }) { "INVALID_GEOMETRY" }
            val a=locations[k]; val b=locations[k+1]
            val start=distance(a.first,a.second,shape.first().first,shape.first().second)
            val end=distance(b.first,b.second,shape.last().first,shape.last().second)
            require(start<=snapLimit && end<=snapLimit) { "ENDPOINT_DISPLACEMENT" }
            if(k==0)startSnap=start
            endSnap=end
            snaps.put(JSONObject().put("leg",k).put("startMeters",start).put("endMeters",end))
            if(k>0) require(allPoints.last()==shape.first()) { "DISCONTINUOUS_LEGS" }
            val offset=if(k==0)0 else allPoints.size-1
            allPoints.addAll(if(k==0)shape else shape.drop(1))
            require(allPoints.size<=200000)
            val maneuvers=leg.getJSONArray("maneuvers")
            require(maneuvers.length()>=2)
            for(i in 0 until maneuvers.length()) {
                val m=JSONObject(maneuvers.getJSONObject(i).toString())
                require(m.getString("instruction").isNotBlank())
                val begin=m.getInt("begin_shape_index");val finish=m.getInt("end_shape_index")
                require(begin in shape.indices && finish in begin until shape.size)
                m.put("begin_shape_index",begin+offset).put("end_shape_index",finish+offset).put("legIndex",k)
                allManeuvers.put(m)
            }
            val legSummary=leg.getJSONObject("summary")
            legs.put(JSONObject().put("startShapeIndex",offset).put("endShapeIndex",allPoints.size-1)
                .put("distanceMeters",legSummary.getDouble("length")*1000).put("durationSeconds",legSummary.getDouble("time")))
        }
        val distance=summary.getDouble("length")*1000
        val duration=summary.getDouble("time")
        require(distance.isFinite() && distance>0 && duration.isFinite() && duration>0)
        val points=JSONArray()
        allPoints.forEach { points.put(JSONObject().put("latitude",it.first).put("longitude",it.second)) }
        val output=JSONObject().put("graphSha256",GRAPH_SHA).put("engineVersion","3.9.2").put("graphEpoch",graphEpoch)
            .put("distanceMeters",distance).put("estimatedDurationSeconds",duration).put("geometry",points).put("maneuvers",allManeuvers)
            .put("legs",legs).put("endpointDisplacements",snaps).put("startSnapMeters",startSnap).put("endSnapMeters",endSnap)
            .put("snapLimitMeters",snapLimit).put("researchComparison",snapLimit>100)
            .put("elapsedMs",android.os.SystemClock.elapsedRealtime()-started).put("nativeMs",nativeMs)
            .put("pssBeforeKb",pssBefore).put("pssKb",android.os.Debug.getPss()).put("raw",raw)
        if(trace) {
            require(nativeLegs.length()==1)
            val traceRequest=JSONObject().put("encoded_polyline",nativeLegs.getJSONObject(0).getString("shape"))
                .put("costing","auto").put("shape_match","edge_walk")
                .put("filters",JSONObject().put("action","include").put("attributes",
                    JSONArray(listOf("edge.way_id","edge.forward","edge.id","edge.begin_shape_index","edge.end_shape_index"))))
            val attributes=JSONObject(v.traceAttributesRaw(traceRequest.toString()))
            require(attributes.getJSONArray("edges").length()>0)
            output.put("edgeTrace",attributes)
        }
        return output
    }
    /** Reinstall the exact approved bytes; a corrupt candidate never displaces the active actor. */
    fun replaceApprovedGraph(input:()->InputStream,done:(Result<JSONObject>)->Unit):Long =
        submit({
            require(graphSource==null) { "REGIONAL_OWNER_REQUIRED" }
            val tmp=stage(input)
            try {
                closeActor()
                check(tmp.renameTo(graph)) { "GRAPH_REPLACEMENT_FAILED" }
                open()
                JSONObject().put("graphSha256",GRAPH_SHA).put("graphEpoch",graphEpoch)
            } finally { tmp.delete() }
        },done)

    @Synchronized fun cancelDelivery(): String {
        generation++
        return "delivery invalidated; native execution not interrupted"
    }
    @Synchronized override fun close() {
        if(closed) return
        closed=true
        generation++
        executor.execute { closeActor() }
        executor.shutdown()
    }
    fun awaitClosed(timeoutMs:Long):Boolean = executor.awaitTermination(timeoutMs,TimeUnit.MILLISECONDS)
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
