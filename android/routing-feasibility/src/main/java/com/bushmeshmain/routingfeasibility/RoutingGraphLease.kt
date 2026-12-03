package com.bushmeshmain.routingfeasibility

import java.io.Closeable
import java.io.File

/** Native-only contract. Paths must originate in an acquired verified regional
 * generation, never from JavaScript. The actor closes before this lease closes. */
internal interface RoutingGraphLease : Closeable {
    val packageId: String
    val manifestSha256: String
    val graphSha256: String
    val engineCommit: String
    val graph: File
    val config: File
}
internal fun interface RoutingGraphSource {
    fun acquire(): RoutingGraphLease
}
