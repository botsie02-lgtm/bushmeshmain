package com.bushmeshmain.radio
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import org.junit.Test
class RadioNotificationPresentationTest {
  @Test fun reservedPositionPacketsDoNotBecomeHumanMessageNotifications() {
    val base = "aaaaaaaaaaaaaaaaaaaaaaaa|1|1800000000000|-3700000|14600000|CarA"
    assertTrue(isChannelPositionFrame("BMFL1|$base"))
    assertTrue(isChannelPositionFrame("CarA: BMFL2|$base|1|8|30|90"))
    assertTrue(isChannelPositionFrame("BMFL2|$base|0|-|-|-"))
    assertFalse(isChannelPositionFrame("BMFL2|$base|6|8|30|90"))
    assertFalse(isChannelPositionFrame("BMFL2|$base|0|101|30|90"))
    assertFalse(isChannelPositionFrame("BMFL1|$base|unexpected"))
    assertFalse(isChannelPositionFrame("BMFL1 is our tracking system"))
    assertFalse(isChannelPositionFrame("CarA: Stop when safe."))
  }
  @Test fun previewPolicyRedactsMessageOnly() {
    assertEquals("New radio message", notificationPreview("private text", false))
    assertEquals("private text", notificationPreview("private text", true))
  }
}
