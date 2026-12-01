package com.bushmeshmain.radio

import android.content.Context

/** Non-secret global presentation policy. No channel-slot attribution. */
internal class RadioNotificationPresentation(context: Context) {
  private val preferences = context.applicationContext.getSharedPreferences("bushmesh_radio_notification_presentation", Context.MODE_PRIVATE)
  fun showPreview(): Boolean = preferences.getBoolean("show_preview", true)
  fun setPreview(show: Boolean): Boolean = preferences.edit().putBoolean("show_preview", show).commit()
}
internal fun notificationPreview(text: String, show: Boolean): String =
  if (show) text else "New radio message"


/** Presentation-only recognition of the two reserved, bounded channel location
 * frame formats. Keep the journal untouched. Match the JS channelFieldWire
 * decoder, not an arbitrary prefix or sender label. */
internal fun isChannelPositionFrame(text: String): Boolean {
  if (text.length < 20 || text.toByteArray(Charsets.UTF_8).size > 144) return false
  val packet = Regex("""^(?:[^:\r\n]{1,32}: )?(BMFL[12]\|.*)$""").matchEntire(text)?.groupValues?.get(1) ?: return false
  if (packet.toByteArray(Charsets.UTF_8).size > 110) return false
  val parts = packet.split('|')
  val extended = parts[0] == "BMFL2"
  if (parts.size != (if (extended) 11 else 7)) return false
  val positive = Regex("""^(0|[1-9][0-9]*)$""")
  val signed = Regex("""^-?(0|[1-9][0-9]*)$""")
  fun number(value: String, pattern: Regex, low: Long, high: Long): Boolean =
    pattern.matches(value) && (value.toLongOrNull()?.let { it in low..high } == true)
  fun optional(value: String, max: Long): Boolean =
    value == "-" || number(value, positive, 0, max)
  if (!Regex("^[a-f0-9]{24}$").matches(parts[1]) ||
      !number(parts[2], positive, 1, 4294967295L) ||
      !number(parts[3], positive, 1, 9999999999999L) ||
      !number(parts[4], signed, -9000000, 9000000) ||
      !number(parts[5], signed, -18000000, 18000000) ||
      !Regex("^[A-Za-z0-9_-]{1,12}$").matches(parts[6])) return false
  return !extended || (Regex("^[0-5]$").matches(parts[7]) &&
    optional(parts[8], 100) && optional(parts[9], 400) && optional(parts[10], 359))
}
