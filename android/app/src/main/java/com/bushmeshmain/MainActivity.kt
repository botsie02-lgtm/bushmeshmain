package com.bushmeshmain

import android.content.Context
import android.os.Build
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

  internal fun watchRadioImeBack(owner: Any, tag: Int, session: Int) {
    radioImeRoom = RadioImeRoom(owner, tag, session)
  }

  internal fun unwatchRadioImeBack(owner: Any, tag: Int, session: Int) {
    val current = radioImeRoom
    if (current != null && current.owner === owner && current.tag == tag && current.session == session) {
      radioImeRoom = null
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
    if (!insets.isVisible(WindowInsets.Type.ime())) return false
    val controller = editor.windowInsetsController
    if (controller != null) {
      controller.hide(WindowInsets.Type.ime())
    } else {
      val manager = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
      manager.hideSoftInputFromWindow(editor.windowToken, 0)
    }
    if (packageName == "com.bushmeshmain.radioredesign") {
      Log.i("BushMeshRadioIme", "native back consumed tag=${watched.tag} session=${watched.session}")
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
    voiceForegroundResumed = false
    voiceForegroundEpoch++
    super.onPause()
  }

  override fun onDestroy() {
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
