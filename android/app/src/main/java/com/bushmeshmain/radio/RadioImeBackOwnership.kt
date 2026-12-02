package com.bushmeshmain.radio

/** Main-looper request identity. A request may be owned only once; a
 * delayed expiry or notification cannot cancel another room/session. */
internal class RadioImeBackOwnership {
  companion object { const val REQUEST_LIFETIME_MS = 1500L }
  data class Request(val id: Long, val tag: Int, val session: Int, val deadline: Long)
  private var nextId = 0L
  var current: Request? = null
    private set

  fun begin(tag: Int, session: Int, now: Long, softwareExpected: Boolean): Request? {
    clear()
    if (!softwareExpected) return null
    return Request(++nextId, tag, session, now + REQUEST_LIFETIME_MS).also { current = it }
  }

  fun matches(request: Request, tag: Int, session: Int, now: Long): Boolean =
    current == request && request.tag == tag && request.session == session && now < request.deadline

  fun clear(): Request? = current.also { current = null }
}
