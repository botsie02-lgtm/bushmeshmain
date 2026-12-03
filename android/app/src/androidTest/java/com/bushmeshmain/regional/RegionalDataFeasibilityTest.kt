package com.bushmeshmain.regional

import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.security.MessageDigest

/** Uses actual independently generated regional artifacts, not invented geographic fixtures. */
class RegionalDataFeasibilityTest {
  private fun sha(b: ByteArray)=MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it.toInt() and 255) }
  @Test fun realMapSearchIntegrityAndLeaseLifecycle() {
    val i=InstrumentationRegistry.getInstrumentation()
    val assets=i.context.assets
    val root=File(i.targetContext.filesDir,"regional-data-feasibility").apply { deleteRecursively();mkdirs() }
    fun raw(name: String)=assets.open("regional-proof/"+name+"/manifest.json").use { it.readBytes() }
    fun install(name: String): RegionalPackageStore.Receipt {
      val m=raw(name)
      return RegionalPackageStore.install(root,m,sha(m),true) { assets.open("regional-proof/"+name+"/"+it) }
    }
    val mapId=JSONObject(raw("map").toString(Charsets.UTF_8)).getString("packageId")
    val searchId=JSONObject(raw("search").toString(Charsets.UTF_8)).getString("packageId")
    try {
      val receipt=install("map");assertEquals("operator-reviewed",receipt.trust)
      val first=checkNotNull(RegionalPackageStore.acquire(root,mapId))
      try {
        assertEquals(267,first.receipt.components.size)
        val old=first.file("high-country.pmtiles");assertTrue(old.isFile)
        assertTrue(first.localStyle("style-day").contains("pmtiles://file://"))
        assertFalse(first.localStyle("style-night").contains("__BUSHMESH_VERIFIED_ROOT__"))
        try {
          val m=raw("map")
          RegionalPackageStore.install(root,m,sha(m),true) { ByteArrayInputStream(byteArrayOf(1)) }
          fail("Corrupted replacement accepted")
        } catch(_: IllegalArgumentException) {}
        checkNotNull(RegionalPackageStore.acquire(root,mapId)).use { assertEquals(old,it.file("high-country.pmtiles")) }
        install("map")
        checkNotNull(RegionalPackageStore.acquire(root,mapId)).use { fresh ->
          assertNotEquals(old,fresh.file("high-country.pmtiles"));assertTrue(old.exists())
          assertFalse(RegionalPackageStore.remove(root,mapId))
          // Deliberate destructive test only on temporary isolated test storage.
          java.io.RandomAccessFile(fresh.file("high-country.pmtiles"),"rw").use { f->f.seek(0);f.write(0) }
        }
        assertNull(RegionalPackageStore.acquire(root,mapId))
        assertTrue(RegionalPackageStore.restorePrevious(root,mapId))
        checkNotNull(RegionalPackageStore.acquire(root,mapId)).use { assertEquals(old,it.file("high-country.pmtiles")) }
      } finally {first.close()}
      try{first.file("high-country.pmtiles");fail("Released lease accepted")}catch(_: IllegalArgumentException){}
      install("search")
      checkNotNull(RegionalPackageStore.acquire(root,searchId)).use { lease ->
        assertEquals(listOf("search"),lease.manifest.coverage.map { it.capability })
        assertEquals("Bright",RegionalDestinationSearch.search(lease,"Bright").first().name)
        assertEquals("Dargo",RegionalDestinationSearch.search(lease,"Dargo",setOf("town")).first().name)
        val tracks=RegionalDestinationSearch.search(lease,"Blue Rag Range",setOf("track"))
        assertTrue(tracks.isNotEmpty());assertTrue(tracks.all { it.locationKind=="representative-point" })
        assertTrue(RegionalDestinationSearch.search(lease,"fuel",setOf("fuel")).isNotEmpty())
        assertTrue(RegionalDestinationSearch.search(lease,"campsite",setOf("campsite")).isNotEmpty())
        android.util.Log.i("BushMeshRegional","ANDROID_FTS5_AVAILABLE="+RegionalDestinationSearch.probeFts5())
        android.util.Log.i("BushMeshRegional","REAL_REGIONAL_INSTALL_SEARCH_LEASE_PROOF")
      }
      assertTrue(RegionalPackageStore.remove(root,searchId));assertTrue(RegionalPackageStore.remove(root,mapId))
    } finally {root.deleteRecursively()}
  }
}
