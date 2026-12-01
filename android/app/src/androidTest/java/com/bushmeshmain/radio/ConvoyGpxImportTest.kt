package com.bushmeshmain.radio

import java.io.ByteArrayInputStream
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ConvoyGpxImportTest {
  private fun parse(raw: String) = JSONObject(BushMeshGpxImport.parse(ByteArrayInputStream(raw.toByteArray(Charsets.UTF_8))))
  private fun document(body: String) = """<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1" creator="Test">$body</gpx>"""
  private fun rejects(raw: String) {
    try { parse(raw); fail("Invalid GPX was accepted") } catch (_: Exception) { /* expected */ }
  }

  @Test fun parsesActualXmlNamespaceWaypointsAndOrderedRoutes() {
    val result = parse(document("""<wpt lat="-37.1" lon="146.2"><name>Camp &amp; hut</name></wpt>
      <rte><name>Reference</name><rtept lat="-37.1" lon="146.2"/><rtept lat="-37.2" lon="146.3"/></rte>"""))
    assertEquals("Camp & hut", result.getJSONArray("waypoints").getJSONObject(0).getString("name"))
    val route = result.getJSONArray("routes").getJSONObject(0)
    assertEquals("Reference", route.getString("name"))
    assertEquals(2, route.getJSONArray("points").length())
    assertEquals(-37.2, route.getJSONArray("points").getJSONObject(1).getDouble("latitude"), 0.0)
  }

  @Test fun rejectsMalformedOversizedExternalEntityAndInvalidGeometry() {
    rejects("""<!DOCTYPE gpx [<!ENTITY secret SYSTEM "file:///etc/passwd">]>""" + document("""<wpt lat="0" lon="0"><name>&secret;</name></wpt>"""))
    rejects(document("""<wpt lat="NaN" lon="146"/>"""))
    rejects(document("""<rte><rtept lat="-37" lon="146"/></rte>"""))
    rejects(document("""<wpt lat="-37" lon="181"/>"""))
    rejects(document("<wpt lat=\"0\" lon=\"0\"/>".repeat(51)))
    rejects(document("<extensions>" + "x".repeat(524288) + "</extensions>"))
    rejects("<gpx>")
  }
}
