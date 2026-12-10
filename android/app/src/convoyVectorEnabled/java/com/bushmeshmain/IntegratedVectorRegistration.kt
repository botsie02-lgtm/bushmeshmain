package com.bushmeshmain

import android.content.Context
import com.facebook.react.ReactPackage
import com.bushmeshmain.vector.OperationalVectorPackage
import com.bushmeshmain.vector.OperationalVectorBootstrap

@Suppress("UNUSED_PARAMETER")
internal fun registerIntegratedVector(packages: MutableList<ReactPackage>, context: Context) {
    packages.add(OperationalVectorPackage())
}
internal fun initialiseIntegratedVector(context: Context) = OperationalVectorBootstrap.initialise(context)
