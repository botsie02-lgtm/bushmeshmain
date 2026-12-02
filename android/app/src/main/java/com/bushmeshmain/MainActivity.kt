package com.bushmeshmain

import android.content.Context
import android.content.res.Configuration
import android.provider.Settings
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import com.bushmeshmain.radio.RadioImeBackOwnership
import android.os.Build
import android.os.SystemClock
import android.view.MotionEvent
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  // Main-looper-only evidence of the actual Android activity lifecycle.
  // A React listener's deferred resume notification cannot grant microphone
  // access when this activity is paused or destroyed.
  internal var voiceForegroundResumed = false
    private set
  internal var voiceForegroundEpoch = 0L
    private set

  // Android 13+ pending IME Back is owned here, before the platform IME
  // callback can cancel a show without reporting visible insets.
  private data class RadioImeRoom(val owner: Any, val tag: Int, val session: Int)
  private var radioImeRoom: RadioImeRoom? = null
  private val imeRequests = RadioImeBackOwnership()
  private var pendingRadioEditor: EditText? = null
  private var reopenOnTouchUp = false
  private var imeBackCallback: OnBackInvokedCallback? = null
  private var radioImeBackDownTime: Long? = null

  private fun traceIme(message: String) {
    if (packageName == "com.bushmeshmain.radioredesign") Log.i("BushMeshRadioIme", message)
  }

  private fun clearPendingRadioIme(reason: String) {
    val previous = imeRequests.clear()
    if (Build.VERSION.SDK_INT >= 33) {
      imeBackCallback?.let { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(it) }
    }
    imeBackCallback = null
    pendingRadioEditor = null
    reopenOnTouchUp = false
    if (previous != null) traceIme("pending cleared request=${previous.id} reason=$reason")
  }

  private fun softwareImeExpected(): Boolean {
    val config = resources.configuration
    val hardware = config.keyboard == Configuration.KEYBOARD_QWERTY &&
      config.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_NO
    if (hardware && Settings.Secure.getInt(contentResolver, "show_ime_with_hard_keyboard", 0) == 0) return false
    return !Settings.Secure.getString(contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD).isNullOrEmpty()
  }

  private fun composerFor(watched: RadioImeRoom): EditText? {
    val room = findViewById<View>(watched.tag) ?: return null
    val editor = room.findViewWithTag<View>("radio-ime-input") as? EditText ?: return null
    return editor.takeIf { voiceForegroundResumed && hasWindowFocus() && room.isAttachedToWindow &&
      room.isShown && it.isAttachedToWindow && it.isShown && it.isEnabled && it.hasWindowFocus() }
  }

  private fun containsTouch(editor: EditText, event: MotionEvent): Boolean {
    val rect = android.graphics.Rect()
    return editor.getGlobalVisibleRect(rect) && rect.contains(event.rawX.toInt(), event.rawY.toInt())
  }

  private fun armPendingRadioIme(watched: RadioImeRoom, editor: EditText) {
    if (Build.VERSION.SDK_INT < 33) return
    val request = imeRequests.begin(watched.tag, watched.session, SystemClock.uptimeMillis(), softwareImeExpected()) ?: return
    pendingRadioEditor = editor
    reopenOnTouchUp = editor.isFocused
    val callback = OnBackInvokedCallback {
      // A stale callback must never consume a different room/request.
      if (imeRequests.current != request) {
        traceIme("stale back callback request=${request.id}")
      } else if (!dismissPendingRadioIme("platform-overlay", request)) {
        clearPendingRadioIme("ineligible-overlay")
        onBackPressedDispatcher.onBackPressed()
      }
    }
    imeBackCallback = callback
    onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_OVERLAY, callback)
    traceIme("pending armed tag=${request.tag} session=${request.session} request=${request.id}")
    // This is the original safety expiry for unavailable IMEs, not a delay
    // in Back handling. A stale expiry can never clear a newer request.
    window.decorView.postDelayed({
      if (imeRequests.current == request) clearPendingRadioIme("expired")
    }, RadioImeBackOwnership.REQUEST_LIFETIME_MS)
  }

  internal fun observeRadioImeFrame(tag: Int, session: Int, visible: Boolean) {
    val watched = radioImeRoom ?: return
    if (watched.tag != tag || watched.session != session) return
    val request = imeRequests.current ?: return
    if (visible) clearPendingRadioIme("visible-system-owns-back")
    else if (composerFor(watched) !== pendingRadioEditor ||
      !imeRequests.matches(request, tag, session, SystemClock.uptimeMillis())) clearPendingRadioIme("scope-or-expiry")
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (Build.VERSION.SDK_INT >= 33 && event.actionMasked == MotionEvent.ACTION_DOWN) {
      clearPendingRadioIme("new-touch")
      val watched = radioImeRoom
      val editor = watched?.let { composerFor(it) }
      if (watched != null && editor != null && containsTouch(editor, event) &&
        editor.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == false) armPendingRadioIme(watched, editor)
    } else if (event.actionMasked == MotionEvent.ACTION_CANCEL) clearPendingRadioIme("touch-cancel")
    val request = imeRequests.current
    val editor = pendingRadioEditor
    val reopen = reopenOnTouchUp
    val handled = super.dispatchTouchEvent(event)
    // Reopening is a native, fresh-touch operation on modern Android. No
    // delayed React focus/press event is allowed to show an already-cancelled IME.
    if (Build.VERSION.SDK_INT >= 33 && event.actionMasked == MotionEvent.ACTION_UP &&
      request != null && imeRequests.current == request && editor != null &&
      reopen && editor.isFocused && containsTouch(editor, event) &&
      radioImeRoom?.let { composerFor(it) } === editor &&
      editor.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == false) {
      if (imeRequests.matches(request, request.tag, request.session, SystemClock.uptimeMillis())) {
        editor.windowInsetsController?.show(WindowInsets.Type.ime())
        traceIme("touch reopen request=${request.id} session=${request.session}")
      }
    }
    return handled
  }

  internal fun watchRadioImeBack(owner: Any, tag: Int, session: Int) {
    clearPendingRadioIme("watch")
    radioImeRoom = RadioImeRoom(owner, tag, session)
  }

  internal fun unwatchRadioImeBack(owner: Any, tag: Int, session: Int) {
    val current = radioImeRoom
    if (current != null && current.owner === owner && current.tag == tag && current.session == session) {
      radioImeRoom = null
      clearPendingRadioIme("unwatch")
    }
  }

  private fun dismissPendingRadioIme(source: String, request: RadioImeBackOwnership.Request): Boolean {
    if (Build.VERSION.SDK_INT < 33) return false
    val watched = radioImeRoom ?: return false
    val editor = composerFor(watched) ?: return false
    if (editor !== pendingRadioEditor || !editor.isFocused ||
      !imeRequests.matches(request, watched.tag, watched.session, SystemClock.uptimeMillis())) return false
    // Consume before issuing hide or blur. React never owns this request,
    // and a second Back cannot observe it even if blur is still queued.
    clearPendingRadioIme("back-$source")
    editor.windowInsetsController?.hide(WindowInsets.Type.ime())
    val manager = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
    manager.hideSoftInputFromWindow(editor.windowToken, 0)
    editor.clearFocus()
    traceIme("pending back consumed source=$source tag=${request.tag} session=${request.session} request=${request.id}")
    return true
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode == KeyEvent.KEYCODE_BACK) {
      if (event.action == KeyEvent.ACTION_DOWN) {
        if (radioImeBackDownTime == event.downTime) return true
        radioImeBackDownTime = null
        val request = imeRequests.current
        if (request != null && dismissPendingRadioIme("key", request)) {
          radioImeBackDownTime = event.downTime
          return true
        }
      } else if (event.action == KeyEvent.ACTION_UP) {
        val consumed = radioImeBackDownTime == event.downTime
        radioImeBackDownTime = null
        if (consumed) return true
      }
    }
    return super.dispatchKeyEvent(event)
  }

  @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
  override fun onBackPressed() {
    val request = imeRequests.current
    if (request == null || !dismissPendingRadioIme("activity", request)) {
      traceIme("navigation back forwarded")
      super.onBackPressed()
    }
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (!hasFocus) clearPendingRadioIme("window-focus-lost")
  }

  override fun onResume() {
    voiceForegroundEpoch++
    voiceForegroundResumed = true
    super.onResume()
  }

  override fun onPause() {
    clearPendingRadioIme("pause")
    voiceForegroundResumed = false
    voiceForegroundEpoch++
    super.onPause()
  }

  override fun onDestroy() {
    clearPendingRadioIme("destroy")
    radioImeRoom = null
    radioImeBackDownTime = null
    voiceForegroundResumed = false
    voiceForegroundEpoch++
    super.onDestroy()
  }


  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "bushmeshmain"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
