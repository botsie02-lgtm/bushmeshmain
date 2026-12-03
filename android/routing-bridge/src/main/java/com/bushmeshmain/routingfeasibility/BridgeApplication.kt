package com.bushmeshmain.routingfeasibility

import android.app.Application
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.shell.MainReactPackage
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class BridgeApplication:Application(),ReactApplication {
    override val reactHost:ReactHost by lazy {
        getDefaultReactHost(context=applicationContext,packageList=listOf(MainReactPackage(),BushMeshRoutingPackage(BridgeFixtureGraphSource(applicationContext))))
    }
    override fun onCreate(){super.onCreate();loadReactNative(this)}
}
class BridgeActivity:ReactActivity() {
    override fun getMainComponentName()="BushMeshRoutingBridgeProof"
    override fun createReactActivityDelegate():ReactActivityDelegate =
        DefaultReactActivityDelegate(this,mainComponentName,fabricEnabled)
}
