package com.bushmeshmain.routingfeasibility

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/** ONLY compiled into the isolated bridge app. One process-wide owner.
 * A unique directory is retained until the actor releases its lease. */
internal class BridgeFixtureGraphSource(private val context:Context):RoutingGraphSource {
    companion object { private val claimed=AtomicBoolean(false) }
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
            return object:RoutingGraphLease {
                private val closed=AtomicBoolean(false)
                override val packageId="high-country-bridge-fixture"
                override val manifestSha256="f0072c6fc44b2d2c8c8f97aaa0f23f20b3f74ae8fd602ee3b5747f58d3f0bfbc"
                override val graphSha256=manifest.getString("graphSha256")
                override val engineCommit=manifest.getString("engineCommit")
                override val graph=graph
                override val config=config
                override fun close() {
                    if(closed.compareAndSet(false,true)) {root.deleteRecursively();claimed.set(false)}
                }
            }
        } catch(e:Throwable) {root.deleteRecursively();claimed.set(false);throw e}
    }
}
