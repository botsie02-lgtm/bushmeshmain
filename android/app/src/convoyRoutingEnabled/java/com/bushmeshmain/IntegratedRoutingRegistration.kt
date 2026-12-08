package com.bushmeshmain

import android.content.Context
import com.bushmeshmain.regional.BundledRegionalAssets
import com.bushmeshmain.regional.RegionalPackageStore
import com.bushmeshmain.routingfeasibility.BushMeshRoutingPackage
import com.bushmeshmain.routingfeasibility.RoutingBackend
import com.bushmeshmain.routingfeasibility.RoutingGraphLease
import com.bushmeshmain.routingfeasibility.RoutingGraphSource
import com.facebook.react.ReactPackage

/** Real operational React Native package; not the isolated fixture adapter. */
internal class BundledRoutingGraphSource(private val context: Context): RoutingGraphSource {
    override fun acquire(): RoutingGraphLease {
        val lease = BundledRegionalAssets.routing(context)
        try {
            require(lease.packageId == BundledRegionalAssets.ROUTING_ID &&
                lease.manifestSha256 == BundledRegionalAssets.ROUTING_SHA &&
                lease.graphSha256 == RoutingBackend.GRAPH_SHA &&
                lease.engineCommit == RoutingBackend.REVISION &&
                lease.coverage == RegionalPackageStore.Bounds(146.05,-37.55,147.65,-36.65)) { "GRAPH_INCOMPATIBLE" }
            return object: RoutingGraphLease {
                override val packageId get() = lease.packageId
                override val manifestSha256 get() = lease.manifestSha256
                override val graphSha256 get() = lease.graphSha256
                override val engineCommit get() = lease.engineCommit
                override val graph get() = lease.graph
                override val config get() = lease.config
                override fun close() = lease.close()
            }
        } catch (e: Throwable) {
            lease.close()
            throw e
        }
    }
}
internal fun registerIntegratedRouting(packages: MutableList<ReactPackage>, context: Context) {
    packages.add(BushMeshRoutingPackage(BundledRoutingGraphSource(context.applicationContext)))
}
