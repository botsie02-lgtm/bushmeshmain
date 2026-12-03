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
            // The diagnostic implementation is not compiled into normal application builds.
            val type=Class.forName("com.bushmeshmain.vector.VectorFixturePackage")
            add(type.getDeclaredConstructor().newInstance() as com.facebook.react.ReactPackage)
          }
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    if (packageName.endsWith(".vectorfeasibility")) {
      Class.forName("com.bushmeshmain.vector.VectorSdkBootstrap")
        .getMethod("initialise",android.content.Context::class.java).invoke(null,this)
    }
    loadReactNative(this)
  }
}
