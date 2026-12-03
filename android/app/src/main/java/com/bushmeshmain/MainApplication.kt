package com.bushmeshmain

import android.app.Application
import com.bushmeshmain.radio.BushMeshRadioServicePackage
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(BushMeshRadioServicePackage())
          if (packageName.endsWith(".vectorfeasibility")) {
            add(com.bushmeshmain.vector.VectorFixturePackage())
          }
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    if (packageName.endsWith(".vectorfeasibility")) {
      com.bushmeshmain.vector.VectorSdkBootstrap.initialise(this)
    }
    loadReactNative(this)
  }
}
