package com.bushmeshmain

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PointF
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.TextureView
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.Style
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.PropertyFactory.*
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** Native SDK control probe, not a substitute for the operational RN UI proof. */
class Worker8GeoJsonIdleTest {
    @Test fun asynchronousSourceIdle() {
        val i = InstrumentationRegistry.getInstrumentation()
        val c = i.targetContext
        val dir = File(checkNotNull(c.getExternalFilesDir(null)), "worker8-proof").apply { mkdirs() }
        val activity = i.startActivitySync(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        lateinit var view: MapView
        lateinit var map: MapLibreMap
        lateinit var source: GeoJsonSource
        val ready = CountDownLatch(1)
        val idle = AtomicInteger()
        val frames = AtomicInteger()
        val premature = AtomicInteger()
        var expected = -1
        var armed = false
        fun json(n: Int): String = if (n < 0) """{"type":"FeatureCollection","features":[]}""" else
            """{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"revision":$n},"geometry":{"type":"Point","coordinates":[${146.0 + (n % 2)*0.002},-37.0]}}]}"""
        fun observed(): List<Int> = map.queryRenderedFeatures(android.graphics.RectF(0f,0f,view.width.toFloat(),view.height.toFloat()),"worker8-marker").map { it.getNumberProperty("revision").toInt() }
        fun log(s: String) { File(dir,"events.txt").appendText(s+"\n") }
        fun capture(name: String) {
            val b = checkNotNull(i.uiAutomation.takeScreenshot())
            try { File(dir,name+".png").outputStream().use { check(b.compress(Bitmap.CompressFormat.PNG,100,it)) } } finally { b.recycle() }
        }
        try {
            i.runOnMainSync {
                view = MapView(activity)
                activity.setContentView(view)
                view.onCreate(null)
                view.onStart()
                view.onResume()
                view.getMapAsync { m ->
                    map = m
                    map.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(-37.0,146.001),15.0))
                    map.setStyle(Style.Builder().fromJson("""{"version":8,"sources":{},"layers":[{"id":"background","type":"background","paint":{"background-color":"#ffffff"}}]}""")) { style ->
                        source = GeoJsonSource("worker8-source",json(0))
                        style.addSource(source)
                        style.addLayer(CircleLayer("worker8-marker","worker8-source").withProperties(circleRadius(18f),circleColor("#ff0000")))
                        view.addOnDidFinishRenderingFrameListener { _, _, _ -> frames.incrementAndGet() }
                        view.addOnDidBecomeIdleListener {
                            idle.incrementAndGet()
                            if (armed) {
                                val actual = observed()
                                val ok = if (expected < 0) actual.isEmpty() else actual == listOf(expected)
                                log("idle expected=$expected observed=$actual frames=${frames.get()} match=$ok")
                                if (!ok) premature.incrementAndGet()
                            }
                        }
                        ready.countDown()
                    }
                }
            }
            assertTrue("style ready",ready.await(45,TimeUnit.SECONDS))
            fun awaitRevision(n: Int) {
                val end = SystemClock.uptimeMillis()+15000
                while (SystemClock.uptimeMillis()<end) {
                    var ok=false
                    i.runOnMainSync { val a=observed(); ok=if(n<0) a.isEmpty() else a==listOf(n) }
                    if(ok) return
                    SystemClock.sleep(20)
                }
                fail("rendered revision never converged: $n")
            }
            awaitRevision(0)
            capture("baseline")
            for (n in 1..60) {
                val priorIdle=idle.get()
                i.runOnMainSync { expected=n; armed=true; source.setGeoJson(json(n)) }
                awaitRevision(n)
                val end=SystemClock.uptimeMillis()+5000
                while(idle.get()==priorIdle && SystemClock.uptimeMillis()<end) SystemClock.sleep(20)
                assertTrue("no idle after revision $n",idle.get()>priorIdle)
                if(n%10==0) capture("revision-$n")
            }
            i.runOnMainSync { expected=-1; source.setGeoJson(json(-1)) }
            awaitRevision(-1)
            capture("cleared")
            i.runOnMainSync { expected=100; for(n in 61..100) source.setGeoJson(json(n)) }
            awaitRevision(100)
            capture("replacement")
            log("SUMMARY premature=${premature.get()} idle=${idle.get()} frames=${frames.get()}")
            assertEquals("idle preceded expected rendered features",0,premature.get())
        } finally {
            runCatching { capture("final") }
            i.runOnMainSync { view.onPause(); view.onStop(); view.onDestroy(); activity.finish() }
        }
    }
}
