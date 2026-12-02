package com.bushmeshmain

import android.content.Context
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

  // Only the current visible Radio room's native watcher can register this
  // guard. An IME Back must never become a conversation-navigation Back.
  private data class RadioImeRoom(val owner: Any, val tag: Int, val session: Int)
  private var radioImeRoom: RadioImeRoom? = null
  private var radioImeBackDownTime: Long? = null
  private var pendingRadioEditor: EditText? = null
  private var pendingRadioImeUntil = 0L

  // A fresh touch can request IME before Android publishes visible insets.
  // Bound the pending request so a hardware keyboard or unavailable IME
  // cannot indefinitely consume ordinary room navigation.
  private fun clearPendingRadioIme() {
    pendingRadioEditor = null
    pendingRadioImeUntil = 0L
  }

  internal fun observeRadioImeFrame(tag: Int, session: Int, visible: Boolean) {
    val watched = radioImeRoom ?: return
    if (watched.tag == tag && watched.session == session && visible) clearPendingRadioIme()
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && event.actionMasked == MotionEvent.ACTION_DOWN) {
      clearPendingRadioIme()
      val room = radioImeRoom?.let { findViewById<View>(it.tag) }
      val editor = room?.findViewWithTag<View>("radio-ime-input") as? EditText
      if (voiceForegroundResumed && hasWindowFocus() && room?.isShown == true && editor != null &&
        editor.isShown && editor.isEnabled && editor.isAttachedToWindow &&
        editor.rootWindowInsets?.isVisible(WindowInsets.Type.ime()) == false) {
        val location = IntArray(2)
        editor.getLocationOnScreen(location)
        if (event.rawX >= location[0] && event.rawX < location[0] + editor.width &&
          event.rawY >= location[1] && event.rawY < location[1] + editor.height) {
          pendingRadioEditor = editor
          pendingRadioImeUntil = SystemClock.uptimeMillis() + 1500L
        }
      }
    } else if (event.actionMasked == MotionEvent.ACTION_CANCEL) clearPendingRadioIme()
    return super.dispatchTouchEvent(event)
  }

  internal fun watchRadioImeBack(owner: Any, tag: Int, session: Int) {
    clearPendingRadioIme()
    radioImeRoom = RadioImeRoom(owner, tag, session)
  }

  internal fun unwatchRadioImeBack(owner: Any, tag: Int, session: Int) {
    val current = radioImeRoom
    if (current != null && current.owner === owner && current.tag == tag && current.session == session) {
      radioImeRoom = null
      clearPendingRadioIme()
    }
  }

  private fun dismissRadioImeBack(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || !voiceForegroundResumed || !hasWindowFocus()) return false
    val watched = radioImeRoom ?: return false
    val room = findViewById<View>(watched.tag) ?: return false
    val editor = currentFocus as? EditText ?: return false
    if (!room.isAttachedToWindow || !room.isShown || !editor.isAttachedToWindow ||
      !editor.isShown || !editor.isFocused || !editor.hasWindowFocus()) return false
    var ancestor: View? = editor
    while (ancestor != null && ancestor !== room) ancestor = ancestor.parent as? View
    if (ancestor !== room) return false
    val insets = editor.rootWindowInsets ?: return false
    val visible = insets.isVisible(WindowInsets.Type.ime())
    val pending = pendingRadioEditor === editor && SystemClock.uptimeMillis() <= pendingRadioImeUntil
    if (!visible && !pending) return false
    clearPendingRadioIme()
    val controller = editor.windowInsetsController
    if (controller != null) {
      controller.hide(WindowInsets.Type.ime())
    } else {
      val manager = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
      manager.hideSoftInputFromWindow(editor.windowToken, 0)
    }
    if (pending && !visible) {
      // Cancel a still-pending show as well as an already displayed keyboard.
      val manager = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
      manager.hideSoftInputFromWindow(editor.windowToken, 0)
      editor.clearFocus()
    }
    if (packageName == "com.bushmeshmain.radioredesign") {
      Log.i("BushMeshRadioIme", "native back consumed tag=${watched.tag} session=${watched.session} visible=$visible pending=$pending")
    }
    return true
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (event.keyCode == KeyEvent.KEYCODE_BACK) {
      if (event.action == KeyEvent.ACTION_DOWN) {
        if (radioImeBackDownTime == event.downTime) return true
        radioImeBackDownTime = null
        if (dismissRadioImeBack()) {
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
    if (!dismissRadioImeBack()) super.onBackPressed()
  }

  override fun onResume() {
    voiceForegroundEpoch++
    voiceForegroundResumed = true
    super.onResume()
  }

  override fun onPause() {
    clearPendingRadioIme()
    voiceForegroundResumed = false
    voiceForegroundEpoch++
    super.onPause()
  }

  override fun onDestroy() {
    clearPendingRadioIme()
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
