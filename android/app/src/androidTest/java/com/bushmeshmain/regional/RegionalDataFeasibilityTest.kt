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
  @Test fun rejectedInputsAndInterruptedStaging() {
    val i=InstrumentationRegistry.getInstrumentation()
    val assets=i.context.assets
    val root=File(i.targetContext.filesDir,"regional-rejection-proof").apply { deleteRecursively();mkdirs() }
    val raw=assets.open("regional-proof/map/manifest.json").use { it.readBytes() }
    val j=JSONObject(raw.toString(Charsets.UTF_8))
    val id=j.getString("packageId")
    val approved="c8d336499b3ce14f368054fda5d18ad4841b72581af99f374156d195c03399d1"
    assertEquals(approved,sha(raw))
    fun reject(block: ()->Unit) {
      try {block();fail("Invalid package accepted")} catch(_: IllegalArgumentException){}
    }
    try {
      reject { RegionalPackageStore.install(root,raw,approved,false) { error("Must not open") } }
      reject { RegionalPackageStore.install(root,raw,"0".repeat(64),true) { error("Must not open") } }
      j.getJSONArray("components").getJSONObject(0).put("relativePath","../escape")
      val unsafe=j.toString().toByteArray()
      reject { RegionalPackageStore.install(root,unsafe,sha(unsafe),true) { error("Must not open") } }
      reject { RegionalPackageStore.install(root,raw,approved,true,storageBudgetBytes=0) { error("Must not open") } }
      try {
        RegionalPackageStore.install(root,raw,approved,true) { throw java.io.IOException("Interrupted source") }
        fail("Interrupted source accepted")
      } catch(_: java.io.IOException){}
      assertNull(RegionalPackageStore.acquire(root,id))
      val folder=File(root,"bushmesh-regional-v2/$id")
      val orphan=File(folder,".stage-interrupted").apply { mkdirs() }
      File(orphan,"partial").writeText("interrupted generation")
      RegionalPackageStore.install(root,raw,approved,true) { assets.open("regional-proof/map/"+it) }
      assertFalse(orphan.exists())
      checkNotNull(RegionalPackageStore.acquire(root,id)).use { lease ->
        assertEquals(approved,lease.receipt.manifestSha256)
        val original=lease.file("high-country.pmtiles")
        // Matching checksums are insufficient: a deliberately approved test
        // manifest points to bytes that are not a PMTiles archive.
        val malformed=JSONObject(raw.toString(Charsets.UTF_8))
        val components=malformed.getJSONArray("components")
        val vector=(0 until components.length()).map { components.getJSONObject(it) }.single { it.getString("kind")=="vector-map" }
        val bad=ByteArray(127)
        val relative=vector.getString("relativePath")
        vector.put("expectedBytes",bad.size).put("sha256",sha(bad))
        val manifest=malformed.toString().toByteArray()
        reject { RegionalPackageStore.install(root,manifest,sha(manifest),true) {
          if(it==relative)ByteArrayInputStream(bad) else assets.open("regional-proof/map/"+it)
        } }
        checkNotNull(RegionalPackageStore.acquire(root,id)).use { assertEquals(original,it.file("high-country.pmtiles")) }
      }
      assertTrue(RegionalPackageStore.remove(root,id))
    } finally {root.deleteRecursively()}
  }

  @Test fun realMapSearchIntegrityAndLeaseLifecycle() {
    val i=InstrumentationRegistry.getInstrumentation()
    val assets=i.context.assets
    val root=File(i.targetContext.filesDir,"regional-data-feasibility").apply { deleteRecursively();mkdirs() }
    fun raw(name: String)=assets.open("regional-proof/"+name+"/manifest.json").use { it.readBytes() }
    fun install(name: String): RegionalPackageStore.Receipt {
      val m=raw(name)
      val expected=if(name=="map")"c8d336499b3ce14f368054fda5d18ad4841b72581af99f374156d195c03399d1" else "8255d1c073f6ad5fb526f5d66cfc42b1eabd0e5298a4dc994b78418a8678f152"
      return RegionalPackageStore.install(root,m,expected,true) { assets.open("regional-proof/"+name+"/"+it) }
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
        val render=first.renderResources()
        assertEquals(first.handleId,render.handleId)
        assertEquals("openmaptiles",render.layerProfile)
        assertEquals(10,render.minZoom);assertEquals(15,render.maxZoom)
        assertTrue(render.dayStyle.contains("/sprites/bushmesh"))
        assertTrue(render.nightStyle.contains("/glyphs/{fontstack}/{range}.pbf"))
        assertEquals(first.receipt.manifestSha256,render.manifestSha256)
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
        val db=lease.file("destinations.sqlite")
        android.database.sqlite.SQLiteDatabase.openDatabase(db.absolutePath,null,android.database.sqlite.SQLiteDatabase.OPEN_READONLY).use { readOnly ->
          assertTrue(readOnly.isReadOnly)
          readOnly.rawQuery("SELECT COUNT(*) FROM destinations",null).use { count ->
            assertTrue(count.moveToFirst());assertEquals(20031,count.getInt(0))
          }
          try { readOnly.execSQL("DELETE FROM destinations");fail("Write accepted") }
          catch(_: android.database.sqlite.SQLiteException){}
        }
        val near=RegionalDestinationSearch.Near(-36.73,146.96)
        assertTrue(RegionalDestinationSearch.search(lease,"Blue Rag Range",setOf("track"),near=near).isNotEmpty())
        val workloads=listOf("Bright","Dargo","Dinner Plain","Blue Rag Range","fuel","campsite","Mansfield","zzzz-no-match")
        repeat(2) { workloads.forEach { RegionalDestinationSearch.search(lease,it,near=near) } }
        val times=mutableListOf<Long>()
        repeat(12) { workloads.forEach { query ->
          val start=android.os.SystemClock.elapsedRealtimeNanos()
          RegionalDestinationSearch.search(lease,query,near=near)
          times.add(android.os.SystemClock.elapsedRealtimeNanos()-start)
        } }
        val sorted=times.sorted()
        fun percentile(p: Double)=sorted[(kotlin.math.ceil(sorted.size*p).toInt()-1).coerceIn(sorted.indices)]/1000000.0
        android.util.Log.i("BushMeshRegional","ANDROID_SEARCH_LATENCY samples="+times.size+" p50Ms="+percentile(0.5)+" p95Ms="+percentile(0.95)+" maxMs="+percentile(1.0))
        android.util.Log.i("BushMeshRegional","ANDROID_FTS5_AVAILABLE="+RegionalDestinationSearch.probeFts5())
        android.util.Log.i("BushMeshRegional","REAL_REGIONAL_INSTALL_SEARCH_LEASE_PROOF")
      }
      assertTrue(RegionalPackageStore.remove(root,searchId));assertTrue(RegionalPackageStore.remove(root,mapId))
    } finally {root.deleteRecursively()}
  }
}
