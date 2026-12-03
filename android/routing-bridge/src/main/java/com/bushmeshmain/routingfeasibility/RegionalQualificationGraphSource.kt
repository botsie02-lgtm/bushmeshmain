package com.bushmeshmain.routingfeasibility

import com.bushmeshmain.regional.RegionalPackageStore
import java.io.File

/**
 * Direct adapter to Worker 2.1's native canonical lease, pinned in isolated CI.
 * Acquisition remains qualification-only until Master Coordination enables the
 * canonical production installer. No registration of this source in production.
 * The caller selects an operator-reviewed package and manifest in native code;
 * neither file paths nor qualification authority are accepted from JavaScript.
 */
internal class RegionalQualificationGraphSource(
    private val filesDir:File,
    private val approvedPackageId:String,
    private val approvedManifestSha256:String,
):RoutingGraphSource {
    override fun acquire():RoutingGraphLease {
        val lease=RegionalPackageStore.acquireRoutingForQualification(filesDir,approvedPackageId)
        try {
            require(lease.packageId==approvedPackageId &&
                lease.manifestSha256==approvedManifestSha256 &&
                lease.graphSha256==RoutingBackend.GRAPH_SHA &&
                lease.engineCommit==RoutingBackend.REVISION &&
                lease.coverage==RegionalPackageStore.Bounds(146.05,-37.55,147.65,-36.65)) { "GRAPH_INCOMPATIBLE" }
            return object:RoutingGraphLease {
                override val packageId get()=lease.packageId
                override val manifestSha256 get()=lease.manifestSha256
                override val graphSha256 get()=lease.graphSha256
                override val engineCommit get()=lease.engineCommit
                override val graph get()=lease.graph
                override val config get()=lease.config
                override fun close()=lease.close()
            }
        } catch(e:Throwable) {
            lease.close()
            throw e
        }
    }
}
