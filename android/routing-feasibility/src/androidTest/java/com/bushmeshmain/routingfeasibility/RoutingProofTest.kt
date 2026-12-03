package com.bushmeshmain.routingfeasibility
import android.content.pm.PackageManager
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class RoutingProofTest {
    @Test fun coldOfflineRouteAndOutsideControl() {
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        assertEquals(PackageManager.PERMISSION_DENIED,context.checkSelfPermission("android.permission.INTERNET"))
        RoutingBackend(context).use { backend ->
            fun calculate(a:Double,b:Double,c:Double,d:Double):Result<JSONObject> {
                val latch=CountDownLatch(1)
                var answer:Result<JSONObject>?=null
                backend.route(a,b,c,d) { answer=it; latch.countDown() }
                assertTrue("route timed out",latch.await(60,TimeUnit.SECONDS))
                return checkNotNull(answer)
            }
            val route=calculate(-37.053,146.088,-37.105,146.251).getOrThrow()
            assertTrue(route.getJSONArray("geometry").length()>5)
            assertTrue(route.getDouble("distanceMeters")>1000)
            assertTrue(route.getDouble("estimatedDurationSeconds")>0)
            assertEquals("OUTSIDE_COVERAGE",calculate(-34.0,150.0,-37.105,146.251).exceptionOrNull()?.message)
            java.io.File(context.filesDir,"routing-proof.json").writeText(route.toString())
            android.util.Log.i("BushMeshRoutingProof","NATIVE_ROUTE_PROOF "+route.getDouble("distanceMeters")+" "+route.getDouble("estimatedDurationSeconds")+" "+route.getLong("elapsedMs")+" "+route.getLong("pssKb"))
        }
    }
}
