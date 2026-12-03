package com.bushmeshmain.routingfeasibility

import android.app.Activity
import android.os.Bundle
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

class RoutingActivity: Activity() {
    private lateinit var backend:RoutingBackend
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        backend=RoutingBackend(applicationContext)
        val panel=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL }
        val output=TextView(this).apply { text="Research only — fixed High Country comparison, maximum snap 300 m; not navigation." }
        val button=Button(this).apply { text="Calculate new offline route" }
        panel.addView(button); panel.addView(output); setContentView(panel)
        button.setOnClickListener {
            button.isEnabled=false
            output.text="Calculating locally..."
            try {
                backend.routeLocations(listOf(Pair(-37.053,146.088),Pair(-37.105,146.251)),true) { result ->
                    runOnUiThread {
                        if(!isDestroyed) {
                            output.text=result.fold({ r -> "Graph: "+r.getString("graphSha256")+"\nDistance: "+r.getDouble("distanceMeters")+" m\nDuration: "+r.getDouble("estimatedDurationSeconds")+" s\nGeometry: "+r.getJSONArray("geometry").length()+" points\nManoeuvres: "+r.getJSONArray("maneuvers").length()+"\nEndpoint displacement: "+r.getDouble("endSnapMeters")+" m (research only)\nElapsed: "+r.getLong("elapsedMs")+" ms" },{ "FAILED: "+it.message })
                            button.isEnabled=true
                        }
                    }
                }
            } catch(e:Exception) { output.text="FAILED: "+e.message; button.isEnabled=true }
        }
    }
    override fun onDestroy() { backend.close(); super.onDestroy() }
}
