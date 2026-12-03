package com.bushmeshmain.routingfeasibility

import android.content.pm.PackageManager
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class RoutingProofTest {
    @Test fun coldOfflineRouteAndOutsideControl() {
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        assertEquals(PackageManager.PERMISSION_DENIED,context.checkSelfPermission("android.permission.INTERNET"))
        val backend=RoutingBackend(context)
        fun await(submit:((Result<JSONObject>)->Unit)->Long):Result<JSONObject> {
            val latch=CountDownLatch(1)
            var answer:Result<JSONObject>?=null
            submit { answer=it; latch.countDown() }
            assertTrue("route timed out",latch.await(60,TimeUnit.SECONDS))
            return checkNotNull(answer)
        }
        val origin=Pair(-37.053,146.088)
        val originalDestination=Pair(-37.105,146.251)
        // Source OSM way 1467925684, node 59593448, actual road location.
        val roadDestination=Pair(-37.1031962,146.2501845)
        // Source OSM way 77112710, node 1261785759.
        val stop=Pair(-37.0795571,146.167744)
        fun calculate(points:List<Pair<Double,Double>>,comparison:Boolean=false) =
            await { done -> backend.routeLocations(points,comparison,done) }
        try {
            val route=calculate(listOf(origin,originalDestination),true).getOrThrow()
            assertEquals(RoutingBackend.GRAPH_SHA,route.getString("graphSha256"))
            assertTrue(route.getJSONArray("geometry").length()>5)
            assertTrue(route.getDouble("distanceMeters")>1000)
            assertTrue(route.getDouble("estimatedDurationSeconds")>0)
            assertTrue("original comparison destination is off-road",route.getDouble("endSnapMeters")>100)
            assertEquals("ENDPOINT_DISPLACEMENT",calculate(listOf(origin,originalDestination)).exceptionOrNull()?.message)
            assertEquals("OUTSIDE_COVERAGE",calculate(listOf(Pair(-34.0,150.0),roadDestination)).exceptionOrNull()?.message)
            val strict=calculate(listOf(origin,roadDestination)).getOrThrow()
            assertTrue(strict.getDouble("endSnapMeters")<=100)
            val via=calculate(listOf(origin,stop,roadDestination)).getOrThrow()
            assertEquals(2,via.getJSONArray("legs").length())
            // A new calculation from a different source, preserving remaining destination.
            val reroute=calculate(listOf(stop,roadDestination)).getOrThrow()
            assertTrue(reroute.getDouble("distanceMeters")>0)
            assertNotEquals(strict.getJSONArray("geometry").toString(),reroute.getJSONArray("geometry").toString())
            val epoch=strict.getLong("graphEpoch")
            assertEquals("GRAPH_CORRUPT",await { done -> backend.replaceApprovedGraph({ByteArrayInputStream(byteArrayOf(0))},done) }.exceptionOrNull()?.message)
            val afterBad=calculate(listOf(origin,roadDestination)).getOrThrow()
            assertEquals(epoch,afterBad.getLong("graphEpoch"))
            val replaced=await { done -> backend.replaceApprovedGraph({context.assets.open("routing/graph.tar")},done) }.getOrThrow()
            assertTrue(replaced.getLong("graphEpoch")>epoch)
            val afterReplace=calculate(listOf(origin,roadDestination)).getOrThrow()
            assertEquals(RoutingBackend.GRAPH_SHA,afterReplace.getString("graphSha256"))
            assertEquals(replaced.getLong("graphEpoch"),afterReplace.getLong("graphEpoch"))
            val proofs=JSONObject().put("comparison",route).put("strict",strict).put("via",via)
                .put("reroute",reroute).put("replacement",afterReplace)
                .put("outsideCoverageRejected",true).put("strictDisplacementRejected",true)
            val encoded=android.util.Base64.encodeToString(proofs.toString().toByteArray(Charsets.UTF_8),android.util.Base64.NO_WRAP)
            val chunks=encoded.chunked(2000)
            for ((index,chunk) in chunks.withIndex()) {
                val evidence=android.os.Bundle()
                evidence.putString("routingProofChunk", "${index}/${chunks.size}:$chunk")
                InstrumentationRegistry.getInstrumentation().sendStatus(2,evidence)
            }
            android.util.Log.i("BushMeshRoutingProof","NATIVE_ROUTE_PROOF "+route.getDouble("distanceMeters")+" "+route.getDouble("estimatedDurationSeconds")+" "+route.getLong("elapsedMs")+" "+route.getLong("pssKb"))
        } finally {
            backend.close()
            assertTrue("actor did not close",backend.awaitClosed(60000))
        }
    }
}
