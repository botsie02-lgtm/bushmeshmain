package com.bushmeshmain.routingfeasibility

import android.content.pm.PackageManager
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import com.valhalla.valhalla.ValhallaException
import kotlin.math.*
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
            // Hold the delivery monitor until invalidation is recorded. The actual JNI
            // work still executes and must settle once; never claim it was interrupted.
            val before=backend.completedNativeCalls()
            val cancelled=CountDownLatch(1)
            var cancelledResult:Result<JSONObject>?=null
            synchronized(backend) {
                backend.routeLocations(listOf(origin,roadDestination)) { result ->
                    cancelledResult=result;cancelled.countDown()
                }
                assertTrue(backend.cancelDelivery().contains("not interrupted"))
                val busy=runCatching { backend.routeLocations(listOf(origin,roadDestination)) {} }
                assertEquals("BUSY",busy.exceptionOrNull()?.message)
            }
            assertTrue(cancelled.await(60,TimeUnit.SECONDS))
            assertTrue(cancelledResult?.exceptionOrNull() is CancellationException)
            assertEquals(before+1,backend.completedNativeCalls())
            val timings=org.json.JSONArray()
            for(i in 0 until 20) {
                val warm=calculate(listOf(origin,roadDestination)).getOrThrow()
                timings.put(JSONObject().put("elapsedMs",warm.getLong("elapsedMs")).put("pssKb",warm.getLong("pssKb")))
            }
            val proofs=JSONObject().put("cancellationSettledAfterNativeCompletion",true).put("warmRuns",timings).put("comparison",route).put("strict",strict).put("via",via)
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
    @Test fun sourceIdentifiedRestrictions() {
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        val backend=RoutingBackend(context)
        fun calc(a:Pair<Double,Double>,b:Pair<Double,Double>):Result<JSONObject> {
            val latch=CountDownLatch(1)
            var result:Result<JSONObject>?=null
            backend.qualificationRoute(listOf(a,b)) { result=it;latch.countDown() }
            assertTrue("restriction route timed out",latch.await(60,TimeUnit.SECONDS))
            return checkNotNull(result)
        }
        fun edges(route:JSONObject):List<JSONObject> {
            val list=route.getJSONObject("edgeTrace").getJSONArray("edges")
            return (0 until list.length()).map { list.getJSONObject(it) }.also { e ->
                assertTrue(e.isNotEmpty());assertTrue(e.all { it.has("way_id") && it.has("forward") })
            }
        }
        fun noRoute(result:Result<JSONObject>):String {
            val error=result.exceptionOrNull()
            assertTrue("expected engine no-route or no-edge error, got $error",error is ValhallaException.Internal)
            val message=checkNotNull(error?.message)
            assertTrue(message, listOf(170,171,442).any { message.contains("code=$it,") })
            return message
        }
        fun minDistance(route:JSONObject,lat:Double,lon:Double):Double {
            val points=route.getJSONArray("geometry")
            var best=Double.POSITIVE_INFINITY
            for(i in 1 until points.length()) {
                val a=points.getJSONObject(i-1);val b=points.getJSONObject(i)
                fun x(p:JSONObject)=(p.getDouble("longitude")-lon)*111195*cos(Math.toRadians(lat))
                fun y(p:JSONObject)=(p.getDouble("latitude")-lat)*111195
                val ax=x(a);val ay=y(a);val dx=x(b)-ax;val dy=y(b)-ay
                val den=dx*dx+dy*dy
                val t=if(den==0.0)0.0 else (-(ax*dx+ay*dy)/den).coerceIn(0.0,1.0)
                best=min(best,hypot(ax+t*dx,ay+t*dy))
            }
            return best
        }
        try {
            val proof=JSONObject()
            // OSM way 11849914, oneway=yes, Highett Street. Positive direction
            // establishes the actual directed edge orientation in this graph.
            val south=Pair(-37.0565511,146.0870563)
            val north=Pair(-37.0523491,146.0879329)
            val forward=calc(south,north).getOrThrow()
            val target=edges(forward).filter { it.getLong("way_id")==11849914L }
            assertTrue("forward route must exercise source one-way",target.isNotEmpty())
            val directions=target.map { it.getBoolean("forward") }.toSet()
            assertEquals(1,directions.size)
            val reverse=calc(north,south).getOrThrow()
            assertTrue("reverse must not traverse source way backwards",
                edges(reverse).filter { it.getLong("way_id")==11849914L }.all { it.getBoolean("forward") in directions })
            assertTrue("reverse path must differ",forward.getJSONArray("geometry").toString()!=reverse.getJSONArray("geometry").toString())
            proof.put("onewayForward",forward).put("onewayReverse",reverse)
            // OSM way 109189978, motor_vehicle=no (South Summit Trail).
            val access=calc(Pair(-37.1283474,146.4945501),Pair(-37.1300282,146.4954889))
            proof.put("motorVehicleDenied",noRoute(access))
            // OSM node 6202500134, barrier=gate, access=no on way 167562665.
            val barrier=calc(Pair(-36.885319,147.3174979),Pair(-36.8848862,147.3172029))
            if(barrier.isSuccess) {
                val alternate=barrier.getOrThrow()
                assertTrue("route must not cross closed gate",minDistance(alternate,-36.8850755,147.317349)>3.0)
                proof.put("barrierAlternate",alternate)
            } else proof.put("barrierDenied",noRoute(barrier))
            // OSM relation 8160881: no_right_turn from 769628438 to 337506376
            // via node 2452457910. Positive controls exercise both routable ways.
            val from=Pair(-36.7102163,146.9268024)
            val fromNear=Pair(-36.7108192,146.9270056)
            val to=Pair(-36.710202,146.9264038)
            val toNear=Pair(-36.7108871,146.9268918)
            val positiveFrom=calc(from,fromNear).getOrThrow()
            val positiveTo=calc(to,toNear).getOrThrow()
            assertTrue(edges(positiveFrom).any { it.getLong("way_id")==769628438L })
            assertTrue(edges(positiveTo).any { it.getLong("way_id")==337506376L })
            val turn=calc(from,to)
            if(turn.isSuccess) {
                val alternate=turn.getOrThrow()
                val ids=edges(alternate).map { it.getLong("way_id") }
                assertTrue("forbidden turn traversed",ids.zipWithNext().none { it.first==769628438L && it.second==337506376L })
                proof.put("turnAlternate",alternate)
            } else proof.put("turnDenied",noRoute(turn))
            proof.put("turnPositiveFrom",positiveFrom).put("turnPositiveTo",positiveTo)
            val encoded=android.util.Base64.encodeToString(proof.toString().toByteArray(Charsets.UTF_8),android.util.Base64.NO_WRAP)
            val chunks=encoded.chunked(2000)
            for ((index,chunk) in chunks.withIndex()) {
                val evidence=android.os.Bundle()
                evidence.putString("restrictionProofChunk","${index}/${chunks.size}:$chunk")
                InstrumentationRegistry.getInstrumentation().sendStatus(2,evidence)
            }
            android.util.Log.i("BushMeshRoutingProof","NATIVE_RESTRICTION_PROOF source-way=11849914 access-way=109189978 gate=6202500134 relation=8160881")
        } finally {
            backend.close()
            assertTrue(backend.awaitClosed(60000))
        }
    }

}
