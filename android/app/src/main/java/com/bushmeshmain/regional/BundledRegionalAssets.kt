package com.bushmeshmain.regional

import android.content.Context
import org.json.JSONObject
import java.security.MessageDigest

/** Only the reviewed, immutable application-bundled manifests can cross this
 * boundary. No JS paths, arbitrary hash, source, trust flag or routing authority. */
internal object BundledRegionalAssets {
    private const val SEARCH_SHA = "8255d1c073f6ad5fb526f5d66cfc42b1eabd0e5298a4dc994b78418a8678f152"
    const val ROUTING_SHA = "e3cc1521a9641fbafa56541e661db49b56075b69479f0b342041b3e819760e5e"
    const val ROUTING_ID = "bushmesh-vic-high-country-routing-v2"
    private fun digest(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 255) }

    @Synchronized private fun acquire(context: Context, routing: Boolean): RegionalPackageStore.Lease {
        val prefix = if (routing) "bushmesh-regional/routing/" else "bushmesh-regional/search/"
        val expected = if (routing) ROUTING_SHA else SEARCH_SHA
        val raw = context.assets.open(prefix + "manifest.json").use { it.readBytes() }
        require(raw.size in 1..1048576 && digest(raw) == expected) { "REGIONAL_MANIFEST_NOT_APPROVED" }
        val id = JSONObject(raw.toString(Charsets.UTF_8)).getString("packageId")
        require(!routing || id == ROUTING_ID)
        val previous = RegionalPackageStore.acquire(context.filesDir, id, routingQualification = routing)
        if (previous != null) {
            if (previous.receipt.manifestSha256 == expected) return previous
            previous.close()
            error("REGIONAL_MANIFEST_NOT_APPROVED")
        }
        // The exact digest above is the narrowly scoped central approval.
        // Existing store validates format, graph/config, hashes and transaction durability.
        RegionalPackageStore.install(context.filesDir, raw, expected, true, routingQualification = routing) {
            context.assets.open(prefix + it)
        }
        val lease = checkNotNull(RegionalPackageStore.acquire(context.filesDir, id, routingQualification = routing))
        if (lease.receipt.manifestSha256 != expected) {
            lease.close()
            error("REGIONAL_MANIFEST_NOT_APPROVED")
        }
        return lease
    }

    fun search(context: Context): RegionalPackageStore.Lease = acquire(context, false)
    // Used exclusively by the opt-in integrated native routing build.
    fun routing(context: Context): RegionalPackageStore.RoutingResources {
        val lease = acquire(context, true)
        try {
            require(lease.manifest.coverage.single().capability == "routing")
            return RegionalPackageStore.RoutingResources(lease)
        } catch (e: Throwable) {
            lease.close()
            throw e
        }
    }
}
