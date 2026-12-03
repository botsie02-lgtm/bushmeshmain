package com.bushmeshmain.regional

import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.security.MessageDigest

/** Invoked in separate instrumentation processes; the workflow force-stops the target between them. */
class RegionalRestartProofTest {
  private val instrumentation get()=InstrumentationRegistry.getInstrumentation()
  private val root get()=File(instrumentation.targetContext.filesDir,"regional-restart-proof")
  private val proof get()=File(root,"proof.json")
  private fun sha(b: ByteArray)=MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it.toInt() and 255) }
  @Test fun prepare() {
    root.deleteRecursively()
    assertTrue(root.mkdirs())
    val assets=instrumentation.context.assets
    val raw=assets.open("regional-proof/search/manifest.json").use { it.readBytes() }
    val receipt=RegionalPackageStore.install(root,raw,"8255d1c073f6ad5fb526f5d66cfc42b1eabd0e5298a4dc994b78418a8678f152",true) { assets.open("regional-proof/search/"+it) }
    val file=checkNotNull(RegionalPackageStore.acquire(root,receipt.packageId)).use { it.file("destinations.sqlite").absolutePath }
    val data=JSONObject().put("pid",android.os.Process.myPid()).put("id",receipt.packageId)
      .put("sha",receipt.manifestSha256).put("file",file)
    java.io.FileOutputStream(proof).use { it.write(data.toString().toByteArray());it.fd.sync() }
    android.util.Log.i("BushMeshRegional","REGIONAL_RESTART_PREPARED pid="+android.os.Process.myPid())
  }
  @Test fun verifyAfterRestart() {
    val data=JSONObject(proof.readText())
    assertNotEquals(data.getInt("pid"),android.os.Process.myPid())
    val id=data.getString("id")
    checkNotNull(RegionalPackageStore.acquire(root,id)).use { lease ->
      assertEquals(data.getString("sha"),lease.receipt.manifestSha256)
      assertEquals(data.getString("file"),lease.file("destinations.sqlite").absolutePath)
      assertEquals("Bright",RegionalDestinationSearch.search(lease,"Bright").first().name)
      assertFalse(RegionalPackageStore.remove(root,id))
    }
    assertTrue(RegionalPackageStore.remove(root,id))
    root.deleteRecursively()
    android.util.Log.i("BushMeshRegional","REGIONAL_RESTART_VERIFIED pid="+android.os.Process.myPid())
  }
}
