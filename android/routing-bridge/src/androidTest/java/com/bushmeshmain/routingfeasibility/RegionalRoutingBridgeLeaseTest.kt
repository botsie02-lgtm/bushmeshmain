package com.bushmeshmain.routingfeasibility

import androidx.test.platform.app.InstrumentationRegistry
import com.bushmeshmain.regional.RegionalPackageStore
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** Real Worker 2.1 installer + Worker 3 actor. No fixture lease in this test. */
class RegionalRoutingBridgeLeaseTest {
    @Test fun canonicalLeaseSurvivesGenerationReplacement() {
        val instrumentation=InstrumentationRegistry.getInstrumentation()
        val context=instrumentation.targetContext
        val assets=instrumentation.context.assets
        val manifest=assets.open("regional-routing/manifest.json").use { it.readBytes() }
        val approved=InstrumentationRegistry.getArguments().getString("routingManifestSha") ?: error("Missing approved manifest")
        val root=File(context.filesDir,"bridge-regional-"+UUID.randomUUID()).apply { check(mkdirs()) }
        val id="bushmesh-vic-high-country-routing-v2"
        fun install()=RegionalPackageStore.install(root,manifest,approved,true,routingQualification=true) {
            assets.open("regional-routing/"+it)
        }
        val source=RegionalQualificationGraphSource(root,id,approved)
        val backend=RoutingBackend(context,source)
        fun await(submit:((Result<JSONObject>)->Unit)->Long):JSONObject {
            val latch=CountDownLatch(1)
            var result:Result<JSONObject>?=null
            submit { result=it;latch.countDown() }
            assertTrue("native lease operation timed out",latch.await(60,TimeUnit.SECONDS))
            return checkNotNull(result).getOrThrow()
        }
        val points=listOf(Pair(-37.053,146.088),Pair(-37.1031962,146.2501845))
        try {
            install()
            assertNull("ordinary acquisition must reject qualification routing",RegionalPackageStore.acquire(root,id))
            val oldFile=RegionalPackageStore.acquireRoutingForQualification(root,id).use { it.graph }
            val first=await { backend.readiness(it) }
            assertEquals(approved,first.getString("manifestSha256"))
            assertEquals(id,first.getString("packageId"))
            val route=await { backend.routeLocations(points,false,it) }
            assertTrue(route.getDouble("distanceMeters")>1000)
            assertEquals(RoutingBackend.GRAPH_SHA,route.getString("graphSha256"))
            // Two activations evict the first generation from current/previous.
            // Only the actual Valhalla owner's lease may keep the old bytes live.
            install();install()
            val nextFile=RegionalPackageStore.acquireRoutingForQualification(root,id).use { it.graph }
            assertNotEquals(oldFile,nextFile)
            assertTrue("actor's leased generation removed too early",oldFile.isFile)
            assertFalse("active actor lease must block removal",RegionalPackageStore.remove(root,id))
            val oldRoute=await { backend.routeLocations(points,false,it) }
            assertEquals(first.getLong("graphEpoch"),oldRoute.getLong("graphEpoch"))
            assertEquals(route.getJSONArray("geometry").toString(),oldRoute.getJSONArray("geometry").toString())
            await { backend.releaseGraph(it) }
            assertFalse("old generation not collected after release",oldFile.exists())
            val next=await { backend.readiness(it) }
            assertTrue(next.getLong("graphEpoch")>first.getLong("graphEpoch"))
            val fresh=await { backend.routeLocations(points,false,it) }
            assertEquals(route.getJSONArray("geometry").toString(),fresh.getJSONArray("geometry").toString())
            assertFalse(RegionalPackageStore.remove(root,id))
            await { backend.releaseGraph(it) }
            assertTrue(RegionalPackageStore.remove(root,id))
            android.util.Log.i("BushMeshRegionalBridge","CANONICAL_ROUTING_LEASE_PROOF manifest=$approved graph="+RoutingBackend.GRAPH_SHA+
                " oldEpoch="+first.getLong("graphEpoch")+" newEpoch="+next.getLong("graphEpoch"))
        } finally {
            backend.close()
            assertTrue(backend.awaitClosed(60000))
            root.deleteRecursively()
        }
    }
}
