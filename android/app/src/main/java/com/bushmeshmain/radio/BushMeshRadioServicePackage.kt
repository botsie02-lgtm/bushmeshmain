package com.bushmeshmain.radio

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class BushMeshRadioServicePackage : ReactPackage {
  override fun createNativeModules(
    reactContext: ReactApplicationContext,
  ): List<NativeModule> = listOf(
    BushMeshRadioServiceModule(reactContext),
    BushMeshPersistenceModule(reactContext),
    BushMeshLocationModule(reactContext),
    BushMeshExportModule(reactContext),
    BushMeshGpxImportModule(reactContext),
    BushMeshSpeechModule(reactContext),
    BushMeshSpeechRecognitionModule(reactContext),
    BushMeshCarMessagingModule(reactContext),
    BushMeshMessageReceiptModule(reactContext),
    BushMeshMapPackModule(reactContext),
    BushMeshOfflineTilesModule(reactContext),
    BushMeshAppInfoModule(reactContext),
    BushMeshRadioImeModule(reactContext),
  )

  override fun createViewManagers(
    reactContext: ReactApplicationContext,
  ): List<ViewManager<*, *>> = emptyList()
}
