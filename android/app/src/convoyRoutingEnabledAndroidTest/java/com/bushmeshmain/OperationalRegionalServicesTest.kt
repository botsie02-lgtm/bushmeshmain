package com.bushmeshmain

import androidx.test.platform.app.InstrumentationRegistry
import com.bushmeshmain.regional.BundledRegionalAssets
import com.bushmeshmain.regional.RegionalDestinationSearch
import com.bushmeshmain.regional.RegionalPackageStore
import com.bushmeshmain.routingfeasibility.RoutingBackend
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class OperationalRegionalServicesTest {
    @Test fun bundledSearchAndActualRouting() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        BundledRegionalAssets.search(context).use { lease ->
            assertEquals("Bright",RegionalDestinationSearch.search(lease,"Bright").first().name)
            assertTrue(RegionalDestinationSearch.search(lease,"Blue Rag Range").isNotEmpty())
        }
        val backend = RoutingBackend(context,BundledRoutingGraphSource(context))
        fun await(submit: ((Result<JSONObject>)->Unit)->Long): JSONObject {
            val latch=CountDownLatch(1)
            var result: Result<JSONObject>?=null
            submit { result=it; latch.countDown() }
            assertTrue("Native operation timed out",latch.await(60,TimeUnit.SECONDS))
            return checkNotNull(result).getOrThrow()
        }
        try {
            assertEquals(BundledRegionalAssets.ROUTING_SHA,await { backend.readiness(it) }.getString("manifestSha256"))
            val route=await { backend.routeLocations(listOf(Pair(-37.053,146.088),Pair(-37.1031962,146.2501845)),false,it) }
            assertEquals(RoutingBackend.GRAPH_SHA,route.getString("graphSha256"))
            assertTrue(route.getDouble("distanceMeters")>1000)
            assertTrue(route.getJSONArray("geometry").length()>2)
            val shape=route.getJSONArray("geometry")
            assertTrue("Road route must yield distinct intermediate vertices",shape.length()>6)
            val one=shape.getJSONObject(shape.length()/3)
            val two=shape.getJSONObject(2*shape.length()/3)
            val intermediate=Pair(one.getDouble("latitude"),one.getDouble("longitude"))
            val second=Pair(two.getDouble("latitude"),two.getDouble("longitude"))
            android.util.Log.i("BushMeshRoutingMulti","VERIFIED_VIA_A latitude=${intermediate.first} longitude=${intermediate.second}")
            android.util.Log.i("BushMeshRoutingMulti","VERIFIED_VIA_B latitude=${second.first} longitude=${second.second}")
            // Test-side coordinates originate in an actual native road route.
            // Production JavaScript does not read this diagnostic file.
            val proof=JSONObject().put("graphSha256",RoutingBackend.GRAPH_SHA)
                .put("viaA",JSONObject().put("latitude",intermediate.first).put("longitude",intermediate.second))
                .put("viaB",JSONObject().put("latitude",second.first).put("longitude",second.second))
            val proofFile=java.io.File(checkNotNull(context.getExternalFilesDir(null)),"verified-valhalla-ui-stops.json")
            proofFile.writeText(proof.toString())
            check(proofFile.readText()==proof.toString())
            val multi=await { backend.routeLocations(listOf(
                Pair(-37.053,146.088),intermediate,second,Pair(-37.1031962,146.2501845)),false,it) }
            assertEquals(RoutingBackend.GRAPH_SHA,multi.getString("graphSha256"))
            assertEquals("Three real road legs",3,multi.getJSONArray("legs").length())
            assertTrue(multi.getDouble("distanceMeters")>1000)
            android.util.Log.i("BushMeshRoutingMulti","NATIVE_VALHALLA_MULTI_LEG_VERIFIED legs=3 graph="+multi.getString("graphSha256"))
            assertNull(RegionalPackageStore.acquire(context.filesDir,BundledRegionalAssets.ROUTING_ID))
            assertFalse(RegionalPackageStore.remove(context.filesDir,BundledRegionalAssets.ROUTING_ID))
            assertEquals("released",await { backend.releaseGraph(it) }.getString("state"))
        } finally {
            backend.close()
            assertTrue(backend.awaitClosed(60000))
        }
    }
}
