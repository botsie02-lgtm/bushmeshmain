package com.bushmeshmain.regional

import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.security.MessageDigest

class RegionalRoutingQualificationTest {
  private fun sha(b:ByteArray)=MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it.toInt() and 255) }
  @Test fun exactGraphAndConfigLease() {
    val i=InstrumentationRegistry.getInstrumentation()
    val assets=i.context.assets
    val root=File(i.targetContext.filesDir,"regional-routing-proof").apply { deleteRecursively();check(mkdirs()) }
    val raw=assets.open("regional-proof/routing/manifest.json").use { it.readBytes() }
    val approved=InstrumentationRegistry.getArguments().getString("routingManifestSha") ?: error("Missing CI approved digest")
    assertEquals(approved,sha(raw))
    val id="bushmesh-vic-high-country-routing-v2"
    fun install()=RegionalPackageStore.install(root,raw,approved,true,routingQualification=true) { assets.open("regional-proof/routing/"+it) }
    fun reject(block:()->Unit){try{block();fail("Unexpected routing acceptance")}catch(_:IllegalArgumentException){}}
    try {
      reject { RegionalPackageStore.install(root,raw,approved,true) { error("Ordinary install must not read graph") } }
      install()
      assertNull(RegionalPackageStore.acquire(root,id))
      val first=RegionalPackageStore.acquireRoutingForQualification(root,id)
      val old=first.graph
      try {
        assertEquals(RegionalRoutingInspection.GRAPH_SHA,first.graphSha256)
        assertEquals(RegionalRoutingInspection.ENGINE_COMMIT,first.engineCommit)
        assertEquals(approved,first.manifestSha256)
        assertEquals(RegionalPackageStore.Bounds(146.05,-37.55,147.65,-36.65),first.coverage)
        assertTrue(first.config.isFile)
        reject { RegionalPackageStore.install(root,raw,approved,true,routingQualification=true) { if(it=="config.json") java.io.ByteArrayInputStream(byteArrayOf(1)) else assets.open("regional-proof/routing/"+it) } }
        val changed=JSONObject(raw.toString(Charsets.UTF_8))
        changed.getJSONObject("routingCompatibility").put("engineCommit","0".repeat(40))
        val bad=changed.toString().toByteArray()
        reject { RegionalPackageStore.install(root,bad,sha(bad),true,routingQualification=true) { error("Incompatible engine accepted") } }
        install()
        RegionalPackageStore.acquireRoutingForQualification(root,id).use { fresh ->
          assertNotEquals(old,fresh.graph);assertTrue(old.isFile)
          assertFalse(RegionalPackageStore.remove(root,id))
          java.io.RandomAccessFile(fresh.graph,"rw").use { it.seek(0);it.write(0) }
        }
        assertNull(RegionalPackageStore.acquire(root,id,routingQualification=true))
        assertTrue(RegionalPackageStore.restorePrevious(root,id,routingQualification=true))
        RegionalPackageStore.acquireRoutingForQualification(root,id).use { assertEquals(old,it.graph) }
      } finally {first.close()}
      reject { first.graph }
      assertTrue(RegionalPackageStore.remove(root,id))
      android.util.Log.i("BushMeshRegional","REGIONAL_ROUTING_LEASE_VERIFIED manifest="+approved+" graph="+RegionalRoutingInspection.GRAPH_SHA)
    } finally { root.deleteRecursively() }
  }
}
