package com.bushmeshmain.radio

import org.junit.Assert.*
import org.junit.Test

class RadioImeBackOwnershipTest {
  @Test fun pendingBeforeInsetsCanBeConsumedOnlyOnce() {
    val owner = RadioImeBackOwnership()
    val request = checkNotNull(owner.begin(10, 2, 100, true))
    assertTrue(owner.matches(request, 10, 2, 101))
    assertEquals(request, owner.clear())
    assertFalse(owner.matches(request, 10, 2, 102))
    assertNull(owner.clear())
  }

  @Test fun visibleInsetsTransferBackToSystemAndOldExpiryCannotMatchNewRequest() {
    val owner = RadioImeBackOwnership()
    val first = checkNotNull(owner.begin(10, 2, 100, true))
    owner.clear()
    val second = checkNotNull(owner.begin(10, 2, 200, true))
    assertFalse(owner.matches(first, 10, 2, 201))
    assertTrue(owner.matches(second, 10, 2, 201))
    assertNotEquals(first.id, second.id)
  }

  @Test fun settingsReturnAndRoomChangesInvalidateOldIdentity() {
    val owner = RadioImeBackOwnership()
    val first = checkNotNull(owner.begin(10, 2, 100, true))
    assertFalse(owner.matches(first, 10, 3, 101))
    assertFalse(owner.matches(first, 11, 2, 101))
    owner.clear()
    val second = checkNotNull(owner.begin(10, 3, 102, true))
    assertFalse(owner.matches(first, 10, 3, 103))
    assertTrue(owner.matches(second, 10, 3, 103))
  }

  @Test fun unavailableImeAndHardwareKeyboardDoNotArmAndExpiryIsBounded() {
    val owner = RadioImeBackOwnership()
    assertNull(owner.begin(10, 2, 100, false))
    assertNull(owner.current)
    val request = checkNotNull(owner.begin(10, 2, 100, true))
    assertTrue(owner.matches(request, 10, 2, 1599))
    assertFalse(owner.matches(request, 10, 2, 1600))
  }
}
