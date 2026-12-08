package com.bushmeshmain.routingfeasibility

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** ONLY compiled into the isolated bridge app. One process-wide owner.
 * A unique directory is retained until the actor releases its lease. */
internal class BridgeFixtureGraphSource(private val context:Context):RoutingGraphSource {
    companion object { private val claimed=AtomicBoolean(false) }
    private val gateLock=Any()
    private var gate:CountDownLatch?=null
    private var entered=false
    private var corruptNext=false
    private var acquired=0
    private var released=0
    private var activeId:String?=null
    // Only the fixture controller can arm a bounded hold, never production JS.
    fun armHold()=synchronized(gateLock) {
        check(!claimed.get() && gate==null && !corruptNext)
        gate=CountDownLatch(1);entered=false
    }
    fun unblock()=synchronized(gateLock) { gate?.countDown();Unit }
    fun armCorruption()=synchronized(gateLock) {
        check(!claimed.get() && gate==null && !corruptNext)
        corruptNext=true
    }
    fun snapshot():JSONObject=synchronized(gateLock) {
        JSONObject().put("entered",entered).put("active",claimed.get())
            .put("leaseId",activeId ?: JSONObject.NULL).put("acquired",acquired).put("released",released)
            .put("pssKb",android.os.Debug.getPss())
    }
    override fun acquire():RoutingGraphLease {
        check(claimed.compareAndSet(false,true)) { "BUSY" }
        val root=File(context.filesDir,"bridge-lease-"+UUID.randomUUID())
        try {
            check(root.mkdir())
            val bytes=context.assets.open("routing/manifest.json").use { it.readBytes() }
            val sha=java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            require(sha=="f0072c6fc44b2d2c8c8f97aaa0f23f20b3f74ae8fd602ee3b5747f58d3f0bfbc") { "GRAPH_CORRUPT" }
            val manifest=JSONObject(bytes.toString(Charsets.UTF_8))
            val graph=File(root,"graph.tar")
            val config=File(root,"config.json")
            for(file in listOf(graph,config)) {
                context.assets.open("routing/"+file.name).use { input ->
                    file.outputStream().use { output -> input.copyTo(output);output.fd.sync() }
                }
            }
            val hold=synchronized(gateLock) {
                if(corruptNext) {
                    // A deliberately malformed candidate is rejected by the actual backend hash gate.
                    java.io.RandomAccessFile(graph,"rw").use { it.seek(0);val byte=it.read();it.seek(0);it.write(byte xor 1) }
                    corruptNext=false
                }
                activeId=root.name
                acquired++
                gate?.also { entered=true }
            }
            if(hold!=null) {
                try { check(hold.await(30,TimeUnit.SECONDS)) { "FIXTURE_GATE_TIMEOUT" } }
                finally { synchronized(gateLock) { gate=null;entered=false } }
            }
            return object:RoutingGraphLease {
                private val closed=AtomicBoolean(false)
                override val packageId="high-country-bridge-fixture"
                override val manifestSha256="f0072c6fc44b2d2c8c8f97aaa0f23f20b3f74ae8fd602ee3b5747f58d3f0bfbc"
                override val graphSha256=manifest.getString("graphSha256")
                override val engineCommit=manifest.getString("engineCommit")
                override val graph=graph
                override val config=config
                override fun close() {
                    if(closed.compareAndSet(false,true)) {
                        synchronized(gateLock) {
                            check(root.deleteRecursively())
                            released++;activeId=null;claimed.set(false)
                        }
                    }
                }
            }
        } catch(e:Throwable) {root.deleteRecursively();synchronized(gateLock){ if(activeId!=null)released++;activeId=null;claimed.set(false);gate=null;entered=false };throw e}
    }
}
