package com.bushmeshmain.vector

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Debug
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.FrameMetrics
import android.view.MotionEvent
import android.view.View
import android.view.Window
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.style.layers.Property
import org.maplibre.android.style.layers.PropertyFactory
import org.maplibre.android.style.layers.SymbolLayer
import org.maplibre.android.style.expressions.Expression
import org.maplibre.android.style.sources.VectorSource
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.android.geometry.LatLng
import org.maplibre.geojson.Point
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import android.widget.TextView
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.platform.app.InstrumentationRegistry
import com.bushmeshmain.MainActivity
import java.io.File
import java.util.Collections
import org.junit.Assert.*
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin

class VectorFeasibilityUiTest {
  @Test fun genuineLocalRenderer() {
    val i=InstrumentationRegistry.getInstrumentation()
    val context=i.targetContext
    val online=InstrumentationRegistry.getArguments().getString("onlineOnly")=="true"
    val output=checkNotNull(context.getExternalFilesDir(null))
    assertEquals("com.bushmeshmain.vectorfeasibility",context.packageName)
    assertEquals(if(online) 0 else 1,Settings.Global.getInt(context.contentResolver,Settings.Global.AIRPLANE_MODE_ON,0))
    if(online){
      val cm=context.getSystemService(ConnectivityManager::class.java)
      val caps=cm.getNetworkCapabilities(cm.activeNetwork)
      assertTrue("Online proof requires actually validated network",
        caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)==true)
    }
    val activity=i.startActivitySync(Intent(context,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    val thread=HandlerThread("vector-frame-metrics").apply{start()}
    val frames=Collections.synchronizedList(mutableListOf<Long>())
    val listener=Window.OnFrameMetricsAvailableListener{_,metrics,_->
      frames.add(metrics.getMetric(FrameMetrics.TOTAL_DURATION))
    }
    i.runOnMainSync{activity.window.addOnFrameMetricsAvailableListener(listener,Handler(thread.looper))}
    var failureTeardown: (() -> Unit)? = null
    try {
      fun text(tag:String):String {
        var result=""
        i.runOnMainSync {result=(activity.window.decorView.findViewWithTag<View>(tag) as? TextView)?.text?.toString()?:""}
        return result
      }
      fun await(tag:String, predicate:(String)->Boolean):String {
        val deadline=SystemClock.uptimeMillis()+45000
        var value=""
        while(SystemClock.uptimeMillis()<deadline) {
          value=text(tag)
          if(predicate(value)) return value
          SystemClock.sleep(150)
        }
        error("Timed out "+tag+" last="+value)
      }
      fun bounds(tag:String):Rect {
        var b:Rect?=null
        i.runOnMainSync {
          val view=activity.window.decorView.findViewWithTag<View>(tag)
          if(view!=null){val r=Rect();if(view.getGlobalVisibleRect(r)) b=r}
        }
        return checkNotNull(b){"Missing native bounds: "+tag}
      }
      fun screenshot(name:String){
        val bitmap=checkNotNull(i.uiAutomation.takeScreenshot())
        try {File(output,name+".png").outputStream().use{assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG,100,it))}}
        finally{bitmap.recycle()}
      }
      fun find(n:AccessibilityNodeInfo?,label:String):Rect? {
        if(n==null)return null
        if(n.isVisibleToUser&&n.isEnabled&&(n.text?.toString()?.equals(label,true)==true||
             n.contentDescription?.toString()?.equals(label,true)==true)){
          val r=Rect();n.getBoundsInScreen(r);if(!r.isEmpty)return r
        }
        for(j in 0 until n.childCount)find(n.getChild(j),label)?.let{return it}
        return null
      }
      fun touch(x:Float,y:Float){
        val t=SystemClock.uptimeMillis()
        for(action in listOf(MotionEvent.ACTION_DOWN,MotionEvent.ACTION_UP)){
          val e=MotionEvent.obtain(t,SystemClock.uptimeMillis(),action,x,y,0)
          i.sendPointerSync(e);e.recycle()
        }
      }
      fun tap(label:String){
        val deadline=SystemClock.uptimeMillis()+15000
        while(SystemClock.uptimeMillis()<deadline){
          val r=find(i.uiAutomation.rootInActiveWindow,label)
          if(r!=null){touch(r.exactCenterX(),r.exactCenterY());return}
          SystemClock.sleep(150)
        }
        error("Missing enabled control "+label)
      }
      // On an assertion failure, use the same normal React unmount and
      // native post-destruction acknowledgement as the fallback test.
      // Finishing an Activity alone is asynchronous; AndroidJUnitRunner may
      // force-stop the process before the wrapper's disposal completes.
      failureTeardown={
        if(VectorRenderLeaseRegistry.activeCount()>0){
          tap("Missing package")
          await("vector-status"){it.startsWith("RASTER_FALLBACK")}
        }
        val until=SystemClock.uptimeMillis()+15000
        var live=-1
        do{
          i.runOnMainSync{live=VectorNativeObserver.liveCount()}
          if(live==0&&VectorRenderLeaseRegistry.activeCount()==0)break
          SystemClock.sleep(100)
        }while(SystemClock.uptimeMillis()<until)
        assertEquals("Failure teardown must destroy actual native map",0,live)
        assertEquals("Failure teardown must close all actual leases",0,VectorRenderLeaseRegistry.activeCount())
        Log.i("BushMeshVectorTest","FAILURE_TEARDOWN_PASS live=$live leases="+VectorRenderLeaseRegistry.activeCount())
      }
      fun ready(previous:String=""):String=await("vector-status"){it.startsWith("VECTOR_READY")&&it!=previous}
      fun requireOverviewEvidence(status:String){
        fun count(key:String)=Regex("$key=([0-9]+)").find(status)?.groupValues?.get(1)?.toInt()?:0
        assertTrue("Tippecanoe overview actual roads, labels, sprite, vehicles and route required: "+status,
          count("roads")>0&&count("labels")>0&&count("sprites")>0&&count("vehicles")>=3&&count("routes")>0)
      }
      fun noRemote(){await("vector-counters"){it.startsWith("Remote attempts: 0 ·")}}
      fun camera():List<Double>{
        val line=await("vector-camera"){it.startsWith("Camera:")}
        return Regex("-?[0-9]+\\.[0-9]+").findAll(line).map{it.value.toDouble()}.toList()
      }
      fun verifyLocalResources():Pair<MapView,VectorNativeObserver.Evidence>{
        val deadline=SystemClock.uptimeMillis()+15000
        var found:Pair<MapView,VectorNativeObserver.Evidence>?=null
        var details=""
        while(SystemClock.uptimeMillis()<deadline&&found==null){
          i.runOnMainSync{
            val active=VectorNativeObserver.active()
            details=VectorNativeObserver.describe()
            if(active.size==1&&VectorNativeObserver.liveCount()==1){
              val (v,e)=active.single()
              val expected=org.json.JSONObject(e.styleJson.ifEmpty{"{}"}).optString("sprite")
              if(e.styleEpoch>0&&e.glyphs>0&&e.sprites>0&&e.errors==0&&e.fullFrames>0&&
                e.glyphRanges.any{it.contains("Noto Sans Regular")&&it.endsWith("0-255")}&&
                expected.startsWith("file://")&&e.spriteUrl.startsWith(expected)&&
                VectorNativeObserver.hasTexture(v))found=v to e
            }
          }
          if(found==null)SystemClock.sleep(100)
        }
        assertNotNull("Actual native local glyph/sprite load callbacks required: "+details,found)
        Log.i("BushMeshVectorTest","RESOURCE_PROOF "+details)
        return checkNotNull(found)
      }
      fun verifyVisibleSymbols(name:String){
        val (v,e)=verifyLocalResources()
        val styleEpoch=e.styleEpoch
        fun sameGeneration(){
          val active=VectorNativeObserver.active()
          assertTrue("Capture must belong to the same native renderer/style epoch",active.size==1&&active.single().first===v&&active.single().second===e&&e.styleEpoch==styleEpoch)
        }
        var nativeMap:MapLibreMap?=null
        val latch=CountDownLatch(1)
        i.runOnMainSync{v.getMapAsync{nativeMap=it;latch.countDown()}}
        assertTrue("Actual SDK map required",latch.await(5,TimeUnit.SECONDS))
        val map=checkNotNull(nativeMap)
        var detailLatitude=-37.053
        var detailLongitude=146.085
        fun detailCameraMatches():Boolean{
          val c=map.cameraPosition
          val target=c.target?:return false
          return kotlin.math.abs(target.latitude-detailLatitude)<0.0002 &&
            kotlin.math.abs(target.longitude-detailLongitude)<0.0002 &&
            kotlin.math.abs(c.zoom-14.0)<0.05 &&
            minOf(kotlin.math.abs(c.bearing),kotlin.math.abs(360-kotlin.math.abs(c.bearing)))<0.1 &&
            kotlin.math.abs(c.tilt)<0.1
        }
        // Read the actual native TextureView surface, not the full-window screenshot.
        // The previous screenshot comparison could capture a pre-commit display frame.
        fun image():Bitmap{
          var b:Bitmap?=null
          i.runOnMainSync{
            sameGeneration()
            assertTrue("Pixel capture must retain native detail camera",detailCameraMatches())
            val texture=checkNotNull(VectorNativeObserver.texture(v))
            assertTrue("Actual TextureView must be available",texture.isAvailable&&texture.width>0&&texture.height>0)
            b=texture.bitmap
          }
          return checkNotNull(b){"TextureView returned no rendered pixels"}
        }
        // Native 13.6.1 Map::Impl::onDidFinishRenderingFrame emits Full
        // even when placement/fade needs another repaint. The map-idle
        // event follows only when those transitions have finished. Capture
        // against that state, never accept the first nonempty feature query.
        // Do not poll for positive pixels or force repeated repaints.
        fun geographicIdle(stage:String,action:()->Unit):Int{
          val idle=CountDownLatch(1)
          var before=0
          var idleFrame=0
          val listener=MapView.OnDidBecomeIdleListener{
            sameGeneration()
            if(detailCameraMatches()&&e.lastFrameFully&&e.fullFrames>before){
              idleFrame=e.fullFrames
              idle.countDown()
            }
          }
          try{
            i.runOnMainSync{
              sameGeneration()
              assertTrue("Detail camera changed",detailCameraMatches())
              before=e.fullFrames
              v.addOnDidBecomeIdleListener(listener)
              Log.i("BushMeshVectorTest","GEOGRAPHIC_IDLE_COMMAND name=$name stage=$stage instance=${e.instance} epoch=$styleEpoch floor=$before elapsedNanos=${SystemClock.elapsedRealtimeNanos()}")
              action()
              map.triggerRepaint()
            }
            val settled=idle.await(10,TimeUnit.SECONDS)
            i.runOnMainSync{
              sameGeneration()
              Log.i("BushMeshVectorTest","GEOGRAPHIC_IDLE_READBACK name=$name stage=$stage instance=${e.instance} epoch=$styleEpoch floor=$before idleFrame=$idleFrame frame=${e.fullFrames} fully=${e.lastFrameFully} settled=$settled camera=${map.cameraPosition} elapsedNanos=${SystemClock.elapsedRealtimeNanos()}")
              assertTrue("Geographic $stage requires post-action native map idle",
                settled&&detailCameraMatches()&&e.lastFrameFully&&idleFrame>before)
            }
            return before
          }finally{
            i.runOnMainSync{v.removeOnDidBecomeIdleListener(listener)}
          }
        }
        fun nextFrame(ids:List<String>,hidden:Boolean,action:()->Unit){
          val before=geographicIdle("${ids.joinToString(",")}:${if(hidden)"hidden" else "restored"}",action)
          // Independent original rendered-feature gate, now after idle.
          // Neither the idle event nor a later SDK capture substitutes for it.
          i.runOnMainSync{
            sameGeneration()
            val rect=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
            val rendered=map.queryRenderedFeatures(rect,*ids.toTypedArray())
            Log.i("BushMeshVectorTest","GEOGRAPHIC_VISIBILITY_READBACK name=$name ids=$ids hidden=$hidden frame=${e.fullFrames} features=${rendered.map{it.getProperty("name")}.distinct()}")
            assertTrue("Expected full native frame after layer visibility change",
              detailCameraMatches()&&e.lastFrameFully&&e.fullFrames>before&&rendered.isEmpty()==hidden)
          }
        }
        fun saveImage(kind:String,state:String,b:Bitmap){
          File(output,"$name-$kind-$state.png").outputStream().use{assertTrue(b.compress(Bitmap.CompressFormat.PNG,100,it))}
        }
        fun diff(a:Bitmap,b:Bitmap):Int{
          assertEquals(a.width,b.width);assertEquals(a.height,b.height)
          var count=0
          for(y in 0 until a.height)for(x in 0 until a.width){
            val p=a.getPixel(x,y);val q=b.getPixel(x,y)
            if(maxOf(kotlin.math.abs(android.graphics.Color.red(p)-android.graphics.Color.red(q)),
              kotlin.math.abs(android.graphics.Color.green(p)-android.graphics.Color.green(q)),
              kotlin.math.abs(android.graphics.Color.blue(p)-android.graphics.Color.blue(q)))>=20)count++
          }
          return count
        }
        fun stableImage():Bitmap{
          val deadline=SystemClock.uptimeMillis()+8000
          var previous=image()
          while(SystemClock.uptimeMillis()<deadline){
            SystemClock.sleep(180)
            val current=image()
            val changed=diff(previous,current)
            previous.recycle()
            if(changed<=5){
              // Reject a blank/uninitialised surface even if it is stable.
              val colors=mutableSetOf<Int>()
              for(y in 0 until current.height step 4)for(x in 0 until current.width step 4)colors.add(current.getPixel(x,y))
              if(colors.size>=12)return current
            }
            previous=current
          }
          previous.recycle()
          error("Actual TextureView pixels did not stabilize")
        }
        // Independent SDK snapshot (renderer readback), alongside the actual displayed texture.
        fun snapshot(kind:String,state:String):Bitmap{
          val latch=CountDownLatch(1)
          var result:Bitmap?=null
          i.runOnMainSync{sameGeneration();map.snapshot{sameGeneration();result=it;latch.countDown()}}
          assertTrue("Native SDK snapshot must complete",latch.await(5,TimeUnit.SECONDS))
          val b=checkNotNull(result)
          saveImage(kind,"sdk-"+state,b)
          return b
        }
        val planetiler=text("vector-status").contains("pack=openmaptiles")
        val labelIds=if(planetiler)listOf("places","road-names","poi-names") else listOf("road-label","place-label")
        val spriteIds=if(planetiler)listOf("camp-icons") else listOf("place-sprite")
        i.runOnMainSync{
          val atlas=checkNotNull(checkNotNull(map.style).getImage(if(planetiler)"camp" else "place")){"Native style lacks decoded local sprite"}
          assertTrue("Decoded native sprite must have nontransparent pixels",(0 until atlas.height).any{y->(0 until atlas.width).any{x->android.graphics.Color.alpha(atlas.getPixel(x,y))>0}})
          Log.i("BushMeshVectorTest","ATLAS_READBACK name=$name instance=${e.instance} epoch=$styleEpoch image=${if(planetiler)"camp" else "place"} width=${atlas.width} height=${atlas.height} density=${atlas.density}")
          atlas.recycle()
        }
        // A camera event is not a render/placement fence. The resource observer
        // can report many completed overview frames before detail tiles arrive.
        // First observe the requested native camera, then require new distinct
        // completed frames with genuine source-backed label and sprite queries.
        // Repaint requests do not change camera, style, collision or tile data.
        val deadline=SystemClock.uptimeMillis()+10000
        var floor=-1
        var last=-1
        var accepted=0
        var details=""
        while(SystemClock.uptimeMillis()<deadline && accepted<2){
          i.runOnMainSync{
            sameGeneration()
            if(!detailCameraMatches()){
              floor=-1;last=-1;accepted=0
            }else if(floor<0){
              floor=e.fullFrames
              last=floor
              Log.i("BushMeshVectorTest","DETAIL_FRAME_FENCE name=$name instance=${e.instance} epoch=$styleEpoch floor=$floor elapsedNanos=${SystemClock.elapsedRealtimeNanos()} camera=${map.cameraPosition}")
            }else if(!e.lastFrameFully){
              accepted=0
            }else if(e.fullFrames>last && e.fullFrames>floor){
              last=e.fullFrames
              val bounds=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
              val labels=map.queryRenderedFeatures(bounds,*labelIds.toTypedArray())
              val sprites=map.queryRenderedFeatures(bounds,*spriteIds.toTypedArray())
              // Diagnose a genuinely absent loaded source separately from an
              // in-viewport source feature not returned by placement queries.
              val source=checkNotNull(checkNotNull(map.style).getSource(if(planetiler)"region" else "basemap") as? VectorSource)
              val candidates=source.querySourceFeatures(arrayOf(if(planetiler)"poi" else "places"),null)
                .filter{!planetiler || it.getProperty("subclass")?.asString in listOf("camp_site","caravan_site")}
                .mapNotNull{f->
                  val point=f.geometry() as? Point ?: return@mapNotNull null
                  val pixel=map.projection.toScreenLocation(LatLng(point.latitude(),point.longitude()))
                  if(!bounds.contains(pixel.x,pixel.y))null
                  else "${f.getProperty("name")}@${pixel.x},${pixel.y}"
                }.distinct()
              accepted=if(labels.isNotEmpty()&&sprites.isNotEmpty())accepted+1 else 0
              details="name=$name instance=${e.instance} epoch=$styleEpoch frame=$last floor=$floor fully=${e.lastFrameFully} camera=${map.cameraPosition} labels=${labels.map{it.getProperty("name")}.distinct().take(20)} sprites=${sprites.map{it.getProperty("name")}.distinct().take(20)} sourceInViewport=$candidates accepted=$accepted"
              Log.i("BushMeshVectorTest","DETAIL_FRAME_SAMPLE elapsedNanos=${SystemClock.elapsedRealtimeNanos()} $details")
            }
            if(accepted<2)map.triggerRepaint()
          }
          if(accepted<2)SystemClock.sleep(100)
        }

        // Diagnostic only. A failing canonical style remains failing even if a
        // temporary variant renders a symbol. Do not modify package files,
        // leases, map source, atlas or the acceptance state/counter.
        if(planetiler && accepted<2 && !org.json.JSONObject(e.styleJson).getString("name").contains("campsite cartography v1")){
          val originalFailure=details
          try{
            val raw=org.json.JSONObject(e.styleJson).getJSONArray("layers")
            val layers=(0 until raw.length()).map{raw.getJSONObject(it)}
            val campJson=layers.single{it.getString("id")=="camp-icons"}
            val poiJson=layers.single{it.getString("id")=="poi-names"}
            // Explicitly guard assumptions before restoring default properties.
            val iconLayout=campJson.getJSONObject("layout")
            val poiLayout=poiJson.getJSONObject("layout")
            check(!iconLayout.has("icon-allow-overlap")&&!iconLayout.has("icon-ignore-placement"))
            check(!poiLayout.has("text-anchor")&&!poiLayout.has("text-offset"))
            Log.i("BushMeshVectorTest","PLACEMENT_CANONICAL name=$name instance=${e.instance} epoch=$styleEpoch layers=${layers.filter{it.getString("type")=="symbol"}}")
            fun symbol(id:String)=checkNotNull(map.style?.getLayer(id) as? SymbolLayer)
            fun settle(stage:String,action:()->Unit):List<String>{
              var floor=0
              i.runOnMainSync{sameGeneration();check(detailCameraMatches());floor=e.fullFrames;action();map.triggerRepaint()}
              var last=floor
              var streak=0
              var previous:List<String>?=null
              var icons=emptyList<String>()
              val until=SystemClock.uptimeMillis()+10000
              while(SystemClock.uptimeMillis()<until&&streak<2){
                i.runOnMainSync{
                  sameGeneration();check(detailCameraMatches())
                  if(!e.lastFrameFully){streak=0;previous=null}
                  else if(e.fullFrames>last){
                    last=e.fullFrames
                    val rect=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
                    fun names(id:String)=map.queryRenderedFeatures(rect,id).map{it.getProperty("name")?.asString?:it.getProperty("subclass")?.asString?:"(unnamed)"}.distinct().sorted()
                    icons=names("camp-icons")
                    val labels=labelIds.flatMap{id->names(id).map{"$id:$it"}}
                    val fingerprint=icons.map{"icon:$it"}+labels
                    streak=if(previous==fingerprint)streak+1 else 1
                    previous=fingerprint
                    val source=checkNotNull(map.style?.getSource("region") as? VectorSource)
                    val candidates=source.querySourceFeatures(arrayOf("poi"),null).filter{it.getProperty("subclass")?.asString in listOf("camp_site","caravan_site")}.mapNotNull{f->
                      val p=f.geometry() as? Point?:return@mapNotNull null
                      val xy=map.projection.toScreenLocation(LatLng(p.latitude(),p.longitude()))
                      if(rect.contains(xy.x,xy.y))"${f.getProperty("name")}@${xy.x},${xy.y}" else null
                    }.distinct()
                    Log.i("BushMeshVectorTest","PLACEMENT_SAMPLE stage=$stage instance=${e.instance} epoch=$styleEpoch floor=$floor frame=$last streak=$streak icons=$icons labels=$labels candidates=$candidates")
                  }
                  if(streak<2)map.triggerRepaint()
                }
                if(streak<2)SystemClock.sleep(100)
              }
              check(streak>=2){"Diagnostic placement did not settle: $stage"}
              return icons
            }
            fun capture(stage:String,kind:String):Pair<Bitmap,Bitmap>{
              val texture=stableImage()
              try{
                saveImage("placement-$stage",kind,texture)
                val sdk=snapshot("placement-$stage",kind)
                return texture to sdk
              }catch(t:Throwable){texture.recycle();throw t}
            }
            fun pixelProof(stage:String){
              // Within the same variant, hide only the actual geographic icon.
              // Query/pixel evidence is never substituted for canonical proof.
              val visible=capture(stage,"visible")
              var hidden:Pair<Bitmap,Bitmap>?=null
              var restored:Pair<Bitmap,Bitmap>?=null
              var original=Property.VISIBLE
              try{
                i.runOnMainSync{original=symbol("camp-icons").visibility.value?:Property.VISIBLE}
                val empty=settle("$stage-icon-hidden"){symbol("camp-icons").setProperties(PropertyFactory.visibility(Property.NONE))}
                check(empty.isEmpty())
                hidden=capture(stage,"hidden")
                val after=settle("$stage-icon-restored"){symbol("camp-icons").setProperties(PropertyFactory.visibility(original))}
                restored=capture(stage,"restored")
                Log.i("BushMeshVectorTest","PLACEMENT_PIXELS stage=$stage textureChanged=${diff(visible.first,hidden.first)} sdkChanged=${diff(visible.second,hidden.second)} textureRestored=${diff(visible.first,restored.first)} sdkRestored=${diff(visible.second,restored.second)} restoredIcons=$after")
              }finally{
                i.runOnMainSync{symbol("camp-icons").setProperties(PropertyFactory.visibility(original))}
                visible.first.recycle();visible.second.recycle()
                hidden?.let{it.first.recycle();it.second.recycle()}
                restored?.let{it.first.recycle();it.second.recycle()}
              }
            }
            fun experiment(stage:String,apply:()->Unit,restore:()->Unit){
              try{
                val before=settle("$stage-before"){}
                check(before.isEmpty()){"Canonical baseline unexpectedly contains icon; do not infer causality"}
                val icons=settle(stage,apply)
                Log.i("BushMeshVectorTest","PLACEMENT_VARIANT stage=$stage icons=$icons")
                try{pixelProof(stage)}catch(t:Throwable){Log.e("BushMeshVectorTest","PLACEMENT_PIXEL_ERROR stage=$stage",t)}
              }catch(t:Throwable){Log.e("BushMeshVectorTest","PLACEMENT_EXPERIMENT_ERROR stage=$stage",t)}
              finally{
                val restored=settle("$stage-baseline-restored",restore)
                Log.i("BushMeshVectorTest","PLACEMENT_RESTORED stage=$stage icons=$restored")
              }
            }
            val visibility=mutableMapOf<String,String>()
            i.runOnMainSync{labelIds.forEach{id->visibility[id]=symbol(id).visibility.value?:Property.VISIBLE}}
            experiment("poi-labels-hidden",
              {symbol("poi-names").setProperties(PropertyFactory.visibility(Property.NONE))},
              {symbol("poi-names").setProperties(PropertyFactory.visibility(checkNotNull(visibility["poi-names"])))})
            experiment("all-geographic-labels-hidden",
              {labelIds.forEach{symbol(it).setProperties(PropertyFactory.visibility(Property.NONE))}},
              {visibility.forEach{(id,value)->symbol(id).setProperties(PropertyFactory.visibility(value))}})
            // Negative control: ignore-placement changes whether the icon
            // blocks other symbols, not whether it may itself overlap.
            experiment("icon-ignore-placement",
              {symbol("camp-icons").setProperties(PropertyFactory.iconIgnorePlacement(true))},
              {symbol("camp-icons").setProperties(PropertyFactory.iconIgnorePlacement(false))})
            // Positive collision probe only: never a release style.
            experiment("icon-allow-overlap",
              {symbol("camp-icons").setProperties(PropertyFactory.iconAllowOverlap(true))},
              {symbol("camp-icons").setProperties(PropertyFactory.iconAllowOverlap(false))})
            // Candidate cartographic policy: move only campsite names away
            // from the icon, retaining default collision checks everywhere.
            // Runtime experiment, NOT a canonical package update.
            experiment("campsite-label-offset",
              {symbol("poi-names").setProperties(
                PropertyFactory.textAnchor(Expression.raw("""["case",["in",["get","subclass"],["literal",["camp_site","caravan_site"]]],"top","center"]""")),
                PropertyFactory.textOffset(Expression.raw("""["case",["in",["get","subclass"],["literal",["camp_site","caravan_site"]]],["literal",[0,1.5]],["literal",[0,0]]]""")))},
              {symbol("poi-names").setProperties(PropertyFactory.textAnchor(Property.TEXT_ANCHOR_CENTER),PropertyFactory.textOffset(arrayOf(0f,0f)))})
            Log.i("BushMeshVectorTest","PLACEMENT_DIAGNOSTICS_ONLY originalCanonicalFailureRetained=true")
          }catch(t:Throwable){
            Log.e("BushMeshVectorTest","PLACEMENT_DIAGNOSTICS_ERROR",t)
          }
          details=originalFailure
        }
        assertTrue("Native geographic sprite features and labels required on two distinct completed detail frames: $details",accepted>=2)
        i.runOnMainSync{
          sameGeneration()
          assertTrue("Native detail camera required",detailCameraMatches())
          assertTrue("Latest native frame must be fully rendered",e.lastFrameFully)
          val bounds=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
          val labels=map.queryRenderedFeatures(bounds,*labelIds.toTypedArray())
          assertTrue("Native geographic label features required",labels.isNotEmpty())
          Log.i("BushMeshVectorTest","NATIVE_LABEL_QUERY instance="+e.instance+" epoch="+styleEpoch+" camera="+map.cameraPosition+" names="+labels.map{it.getProperty("name")}.distinct().take(20))
          assertTrue("Native geographic sprite features required",map.queryRenderedFeatures(bounds,*spriteIds.toTypedArray()).isNotEmpty())
        }
        // For the immutable combined campsite layer, independent opacity
        // contrasts isolate the actual icon and text pixels. Whole-layer
        // visibility proof below remains mandatory and unchanged.
        fun verifyCampsite(viewport:String,expected:String){
          fun layer()=checkNotNull(map.style?.getLayer("camp-icons") as? SymbolLayer)
          fun named():Boolean{
            val rect=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
            return map.queryRenderedFeatures(rect,"camp-icons").any{it.getProperty("name")?.asString==expected}
          }
          fun fence(stage:String,action:()->Unit){
            var floor=0
            i.runOnMainSync{sameGeneration();floor=e.fullFrames;action();map.triggerRepaint()}
            var last=floor
            var n=0
            val until=SystemClock.uptimeMillis()+10000
            while(SystemClock.uptimeMillis()<until&&n<2){
              i.runOnMainSync{
                sameGeneration()
                if(!detailCameraMatches()||!e.lastFrameFully)n=0
                else if(e.fullFrames>last){last=e.fullFrames;n++}
                if(n<2)map.triggerRepaint()
              }
              if(n<2)SystemClock.sleep(100)
            }
            assertTrue("Campsite $stage requires completed native detail frames",n>=2)
          }
          fence("baseline"){}
          i.runOnMainSync{
            val source=checkNotNull(map.style?.getSource("region") as? VectorSource)
            val rect=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
            val pois=source.querySourceFeatures(arrayOf("poi"),null).mapNotNull{f->
              val p=f.geometry() as? Point?:return@mapNotNull null
              val xy=map.projection.toScreenLocation(LatLng(p.latitude(),p.longitude()))
              if(rect.contains(xy.x,xy.y))f.getProperty("name")?.asString?:f.getProperty("subclass")?.asString else null
            }.distinct()
            val placed=map.queryRenderedFeatures(rect,"camp-icons").map{it.getProperty("name")?.asString}.distinct()
            Log.i("BushMeshVectorTest","CAMP_VIEWPORT name=$name viewport=$viewport expected=$expected sourcePoiCount=${pois.size} camera=${map.cameraPosition}")
            Log.i("BushMeshVectorTest","CAMP_BASELINE_READBACK name=$name viewport=$viewport instance=${e.instance} epoch=$styleEpoch frame=${e.fullFrames} fully=${e.lastFrameFully} sourceNames=$pois placedNames=$placed errors=${e.errors}")
            assertTrue("Expected real source campsite",expected in pois)
            assertTrue("Actual named campsite must be rendered: $expected",named())
          }
          for(part in listOf("icon","text")){
            fun opacity(value:Float){
              if(part=="icon")layer().setProperties(PropertyFactory.iconOpacity(value))
              else layer().setProperties(PropertyFactory.textOpacity(value))
            }
            val prefix="camp-$viewport-$part"
            val original=stableImage()
            saveImage(prefix,"visible",original)
            val sdkOriginal=snapshot(prefix,"visible")
            try{
              fence("$part-hidden"){opacity(0f)}
              val hidden=stableImage()
              saveImage(prefix,"hidden",hidden)
              val sdkHidden=snapshot(prefix,"hidden")
              val changed=try{diff(original,hidden)}finally{hidden.recycle()}
              val sdkChanged=try{diff(sdkOriginal,sdkHidden)}finally{sdkHidden.recycle()}
              fence("$part-restored"){opacity(1f)}
              val restored=stableImage()
              saveImage(prefix,"restored",restored)
              val sdkRestored=snapshot(prefix,"restored")
              val restoration=try{diff(original,restored)}finally{restored.recycle()}
              val sdkRestoration=try{diff(sdkOriginal,sdkRestored)}finally{sdkRestored.recycle()}
              i.runOnMainSync{assertTrue("Named campsite absent after opacity restoration",named())}
              Log.i("BushMeshVectorTest","CAMP_PIXEL_PROOF name=$name viewport=$viewport part=$part expected=$expected textureChanged=$changed sdkChanged=$sdkChanged textureRestored=$restoration sdkRestored=$sdkRestoration")
              assertTrue("Actual campsite $part pixels absent",changed>=20&&sdkChanged>=20)
              assertTrue("Campsite $part restoration failed",restoration<changed&&sdkRestoration<sdkChanged)
            }finally{
              i.runOnMainSync{opacity(1f)}
              original.recycle();sdkOriginal.recycle()
            }
          }
          repeat(2){cycle->
            nextFrame(spriteIds,true){layer().setProperties(PropertyFactory.visibility(Property.NONE))}
            nextFrame(spriteIds,false){layer().setProperties(PropertyFactory.visibility(Property.VISIBLE))}
            i.runOnMainSync{assertTrue("Named campsite must restore after visibility cycle $cycle",named())}
            Log.i("BushMeshVectorTest","CAMP_VISIBILITY_RESTORED name=$name viewport=$viewport cycle=$cycle expected=$expected")
          }
        }
        // A genuine road layer is the positive capture/visibility control, not a synthetic symbol.
        val roadIds=if(planetiler)listOf("roads","major-roads","tracks") else listOf("roads")
        for((kind,ids) in listOf("roads-control" to roadIds,"labels" to labelIds,"sprites" to spriteIds)){
          geographicIdle("$kind-visible"){}
          fun captureReadback(state:String,texture:Bitmap,sdk:Bitmap){
            // Record actual paired-image disagreement, not a replacement
            // criterion. Keep independent original hide/restore comparisons.
            val disagreement=diff(texture,sdk)
            i.runOnMainSync{
              sameGeneration()
              assertTrue("Paired capture must retain detail camera",detailCameraMatches())
              val rect=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
              val placed=map.queryRenderedFeatures(rect,*ids.toTypedArray()).map{it.getProperty("name")}.distinct()
              Log.i("BushMeshVectorTest","GEOGRAPHIC_CAPTURE_PAIR name=$name kind=$kind state=$state instance=${e.instance} epoch=$styleEpoch frame=${e.fullFrames} fully=${e.lastFrameFully} textureVsSdk=$disagreement placed=$placed elapsedNanos=${SystemClock.elapsedRealtimeNanos()}")
            }
          }
          val original=stableImage()
          saveImage(kind,"visible",original)
          val sdkOriginal=snapshot(kind,"visible")
          captureReadback("visible",original,sdkOriginal)
          val visibility=mutableMapOf<String,String>()
          try{
            nextFrame(ids,true){
              val style=checkNotNull(map.style)
              for(id in ids){
                val layer=checkNotNull(style.getLayer(id)){"Missing actual geographic layer "+id}
                visibility[id]=layer.visibility.value?:Property.VISIBLE
                layer.setProperties(PropertyFactory.visibility(Property.NONE))
              }
            }
            i.runOnMainSync{
              val style=checkNotNull(map.style)
              for(id in ids)assertEquals(Property.NONE,checkNotNull(style.getLayer(id)).visibility.value)
              val rect=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
              assertTrue("Hidden native layers must not return rendered features",map.queryRenderedFeatures(rect,*ids.toTypedArray()).isEmpty())
              Log.i("BushMeshVectorTest","LAYER_HIDDEN instance="+e.instance+" kind="+kind+" fullFrames="+e.fullFrames)
            }
            val hidden=stableImage()
            saveImage(kind,"hidden",hidden)
            val sdkHidden=snapshot(kind,"hidden")
            captureReadback("hidden",hidden,sdkHidden)
            val sdkChanged=try{diff(sdkOriginal,sdkHidden)}finally{sdkHidden.recycle()}
            val changed=try{diff(original,hidden)}finally{hidden.recycle()}
            nextFrame(ids,false){
              val style=checkNotNull(map.style)
              visibility.forEach{(id,value)->checkNotNull(style.getLayer(id)).setProperties(PropertyFactory.visibility(value))}
            }
            val restored=stableImage()
            saveImage(kind,"restored",restored)
            val sdkRestored=snapshot(kind,"restored")
            captureReadback("restored",restored,sdkRestored)
            val sdkRestoredDiff=try{diff(sdkOriginal,sdkRestored)}finally{sdkRestored.recycle()}
            val restoredDiff=try{diff(original,restored)}finally{restored.recycle()}
            Log.i("BushMeshVectorTest","PIXEL_COMPARISON "+name+" instance="+e.instance+" kind="+kind+" textureChanged="+changed+" textureRestored="+restoredDiff+" sdkChanged="+sdkChanged+" sdkRestored="+sdkRestoredDiff)
            assertTrue("Actual "+kind+" pixels absent in instance "+e.instance+": changed="+changed,changed>=20)
            assertTrue("Independent SDK "+kind+" pixels absent: changed="+sdkChanged,sdkChanged>=20)
            assertTrue("Independent SDK layer restoration failed",sdkRestoredDiff<sdkChanged)
            assertTrue("Layer restoration failed: restored="+restoredDiff+" changed="+changed,restoredDiff<changed)
            i.runOnMainSync{visibility.forEach{(id,value)->assertEquals(value,checkNotNull(map.style).getLayer(id)!!.visibility.value?:Property.VISIBLE)}}
            Log.i("BushMeshVectorTest","VISIBLE_SYMBOL_PROOF "+name+" instance="+e.instance+" kind="+kind+" changed="+changed+" restoredDiff="+restoredDiff)
          }finally{original.recycle();sdkOriginal.recycle()}
        }
        if(planetiler){
          verifyCampsite("dense","High Country Holiday Park")
          // Genuine King Hut feature independently decoded from the same
          // pinned z14 PMTiles, in a sparse alpine viewport. No synthetic POI.
          try{
            detailLatitude=-37.088489620833734
            detailLongitude=146.57229959964752
            // MapLibre Native 13.6.1 provides a map-idle notification distinct
            // from camera idle and frame completion. Register BEFORE the
            // camera command. Do not drive continuous repaints while waiting
            // for idle or call snapshot from its callback (SDK warns of
            // recursive idle callbacks). No positive-hit retry is used:
            // the independent source, placement and pixel assertions follow.
            val idle=CountDownLatch(1)
            var floor=0
            var idleFrame=0
            val listener=MapView.OnDidBecomeIdleListener{
              sameGeneration()
              if(detailCameraMatches()&&e.lastFrameFully&&e.fullFrames>floor){
                idleFrame=e.fullFrames
                Log.i("BushMeshVectorTest","SPARSE_MAP_IDLE name=$name instance=${e.instance} epoch=$styleEpoch floor=$floor frame=$idleFrame camera=${map.cameraPosition} elapsedNanos=${SystemClock.elapsedRealtimeNanos()}")
                idle.countDown()
              }
            }
            i.runOnMainSync{
              sameGeneration()
              floor=e.fullFrames
              v.addOnDidBecomeIdleListener(listener)
              Log.i("BushMeshVectorTest","SPARSE_CAMERA_COMMAND name=$name instance=${e.instance} epoch=$styleEpoch floor=$floor elapsedNanos=${SystemClock.elapsedRealtimeNanos()} target=$detailLatitude,$detailLongitude")
              map.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(detailLatitude,detailLongitude),14.0))
            }
            try{
              val settled=idle.await(10,TimeUnit.SECONDS)
              i.runOnMainSync{
                sameGeneration()
                val rect=android.graphics.RectF(0f,0f,v.width.toFloat(),v.height.toFloat())
                val source=checkNotNull(map.style?.getSource("region") as? VectorSource)
                val candidates=source.querySourceFeatures(arrayOf("poi"),null).mapNotNull{f->
                  val p=f.geometry() as? Point?:return@mapNotNull null
                  val xy=map.projection.toScreenLocation(LatLng(p.latitude(),p.longitude()))
                  if(rect.contains(xy.x,xy.y))"${f.getProperty("name")}@${xy.x},${xy.y}" else null
                }.distinct()
                val placed=map.queryRenderedFeatures(rect,"camp-icons").map{it.getProperty("name")}.distinct()
                Log.i("BushMeshVectorTest","SPARSE_IDLE_READBACK name=$name instance=${e.instance} epoch=$styleEpoch idle=$settled floor=$floor idleFrame=$idleFrame frame=${e.fullFrames} fully=${e.lastFrameFully} camera=${map.cameraPosition} candidates=$candidates placed=$placed errors=${e.errors}")
                assertTrue("Sparse camera requires actual post-move map idle",settled&&detailCameraMatches()&&idleFrame>floor)
              }
            }finally{
              i.runOnMainSync{v.removeOnDidBecomeIdleListener(listener)}
            }
            verifyCampsite("sparse","King Hut - Alpine NP")
          }catch(t:Throwable){
            // Capture the failing viewport BEFORE the camera restoration.
            // Evidence collection must not mask the original assertion.
            runCatching{
              val actual=image()
              try{saveImage("camp-sparse","failure-texture",actual)}
              finally{actual.recycle()}
              snapshot("camp-sparse","failure").recycle()
            }.onFailure{Log.e("BushMeshVectorTest","SPARSE_FAILURE_CAPTURE_ERROR",it)}
            throw t
          }finally{
            detailLatitude=-37.053;detailLongitude=146.085
            i.runOnMainSync{map.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(detailLatitude,detailLongitude),14.0))}
          }
          await("vector-camera"){it.contains("-37.05300,146.08500")&&it.contains("zoom=15.00")}
        }
      }
      fun detail(){
        tap("Symbol detail")
        await("vector-camera"){line->line.contains("-37.05300,146.08500")&&line.contains("zoom=15.00")}
      }
      fun overview(){
        tap("Reset camera")
        await("vector-camera"){line->line.contains("-37.05300,146.08800")&&line.contains("zoom=13.00")}
      }
      var first=ready()
      requireOverviewEvidence(first)
      noRemote()
      // Recreate with monitor installed so resource callbacks cannot be missed
      // during synchronous initial activity startup. This is an extra cycle.
      tap("Cycle renderer");first=ready(first);requireOverviewEvidence(first);verifyLocalResources()
      screenshot(if(online)"vector-overview-online" else "vector-overview-offline")
      detail();verifyVisibleSymbols("tippecanoe")
      screenshot(if(online)"vector-online" else "vector-offline")
      Log.i("BushMeshVectorTest",first)
      if(online) {
        tap("Planetiler"); val second=ready(first)
        assertTrue(second.contains("pack=openmaptiles"))
        verifyVisibleSymbols("planetiler-online");noRemote();screenshot("planetiler-online");Log.i("BushMeshVectorTest",second)
        tap("Missing package");await("vector-status"){it.startsWith("RASTER_FALLBACK")}
        assertEquals("Online fallback must retire native leases",0,VectorRenderLeaseRegistry.activeCount())
        return
      }
      // Fence on actual source revision and camera, NOT successful point hits.
      // The independent native exact-point assertions and original JS bridge
      // checks run only after two distinct completed frames of that source.
      fun checkVehicle(revision:Int,latitude:Double,longitude:Double){
        val (view,e)=verifyLocalResources()
        val epoch=e.styleEpoch
        val latch=CountDownLatch(1)
        var result:MapLibreMap?=null
        i.runOnMainSync{view.getMapAsync{result=it;latch.countDown()}}
        assertTrue("Actual SDK map for operational hit proof",latch.await(5,TimeUnit.SECONDS))
        val map=checkNotNull(result)
        val current=LatLng(-37.049+revision*0.004,146.096)
        val old=LatLng(-37.049+(revision-1)*0.004,146.096)
        val deadline=SystemClock.uptimeMillis()+10000
        var floor=-1
        var last=-1
        var completed=0
        var details=""
        fun cameraMatches():Boolean{
          val c=map.cameraPosition
          val target=c.target?:return false
          return kotlin.math.abs(target.latitude-latitude)<0.0002 &&
            kotlin.math.abs(target.longitude-longitude)<0.0002 &&
            kotlin.math.abs(c.zoom-12.0)<0.05
        }
        fun sameGeneration(){
          val active=VectorNativeObserver.active()
          assertTrue("Operational query changed native instance/style",active.size==1&&
            active.single().first===view&&active.single().second===e&&e.styleEpoch==epoch)
        }
        while(SystemClock.uptimeMillis()<deadline&&completed<2){
          i.runOnMainSync{
            sameGeneration()
            val source=map.style?.getSource("bm-operational") as? GeoJsonSource
            val features=source?.querySourceFeatures(null).orEmpty()
            fun revisionOf(f:org.maplibre.geojson.Feature)=f.getProperty("sceneRevision")?.asInt
            val points=features.filter{it.getProperty("featureId")?.asString=="fixture-2"}
            val routes=features.filter{it.getProperty("featureId")?.asString=="fixture-line"}
            val pointReady=points.isNotEmpty()&&points.all{f->
              val p=f.geometry() as? Point
              revisionOf(f)==revision&&p!=null&&kotlin.math.abs(p.latitude()-current.latitude)<0.0001&&
                kotlin.math.abs(p.longitude()-current.longitude)<0.0001
            }
            val routeReady=routes.isNotEmpty()&&routes.all{revisionOf(it)==revision}
            val ready=cameraMatches()&&pointReady&&routeReady
            if(!ready){floor=-1;last=-1;completed=0}
            else if(floor<0){floor=e.fullFrames;last=floor}
            else if(!e.lastFrameFully){completed=0}
            else if(e.fullFrames>last){last=e.fullFrames;completed++}
            details="revision=$revision instance=${e.instance} epoch=$epoch frame=${e.fullFrames} floor=$floor fully=${e.lastFrameFully} camera=${map.cameraPosition} view=${view.width}x${view.height} sourcePoints=${points.map{it.geometry() to revisionOf(it)}} sourceRoutes=${routes.map{revisionOf(it)}} completed=$completed"
            Log.i("BushMeshVectorTest","VEHICLE_FRAME_FENCE elapsedNanos=${SystemClock.elapsedRealtimeNanos()} $details")
            if(completed<2)map.triggerRepaint()
          }
          if(completed<2)SystemClock.sleep(100)
        }
        assertTrue("Current source revision and camera require two completed native frames: $details",completed>=2)
        i.runOnMainSync{
          sameGeneration()
          assertTrue("Native camera changed before exact-point readback",cameraMatches())
          val pixel=map.projection.toScreenLocation(current)
          val previousPixel=map.projection.toScreenLocation(old)
          val hits=map.queryRenderedFeatures(pixel,"bm-points","bm-lines")
          val previousHits=if(revision>0)map.queryRenderedFeatures(previousPixel,"bm-points","bm-lines") else emptyList()
          fun vehicle(f:org.maplibre.geojson.Feature)=f.getProperty("kind")?.asString=="authorised-vehicle"&&f.getProperty("featureId")?.asString=="fixture-2"
          fun route(f:org.maplibre.geojson.Feature)=f.getProperty("kind")?.asString=="route"&&f.getProperty("featureId")?.asString=="fixture-line"
          val currentFound=hits.any{vehicle(it)&&it.getProperty("sceneRevision")?.asInt==revision}
          val oldGone=previousHits.none{vehicle(it)}
          val routeFound=hits.any{route(it)&&it.getProperty("sceneRevision")?.asInt==revision}
          val readback=map.projection.fromScreenLocation(pixel)
          Log.i("BushMeshVectorTest","VEHICLE_NATIVE_QUERY elapsedNanos=${SystemClock.elapsedRealtimeNanos()} revision=$revision instance=${e.instance} epoch=$epoch frame=${e.fullFrames} pixel=$pixel oldPixel=$previousPixel readback=$readback hits=${hits.map{it.properties()}} oldHits=${previousHits.map{it.properties()}} current=$currentFound oldGone=$oldGone route=$routeFound")
          assertTrue("Native projected current point must be within map",pixel.x>=0&&pixel.y>=0&&pixel.x<view.width&&pixel.y<view.height)
          assertTrue("Native current vehicle exact-point query required",currentFound)
          assertTrue("Native previous vehicle position must not return vehicle",oldGone)
          assertTrue("Native route exact-point query required",routeFound)
        }
        tap("Check vehicle");await("vector-hit"){it=="Vehicle hit: PASS"}
      }
      overview()
      checkVehicle(0,-37.053,146.088)
      tap("Move vehicle");await("vector-counters"){it.contains("Scene: 1")}
      checkVehicle(1,-37.053,146.088)
      fun at(latitude:Double,longitude:Double,mode:String){
        await("vector-camera"){ line->
          val p=Regex("-?[0-9]+\\.[0-9]+").findAll(line).map{it.value.toDouble()}.toList()
          p.size>=4 && kotlin.math.abs(p[0]-latitude)<0.0002 &&
            kotlin.math.abs(p[1]-longitude)<0.0002 && line.endsWith("mode="+mode)
        }
      }
      tap("Follow self");at(-37.053,146.088,"follow-self")
      tap("Follow vehicle");at(-37.045,146.096,"follow-vehicle")
      tap("Move vehicle");await("vector-counters"){it.contains("Scene: 2")}
      at(-37.041,146.096,"follow-vehicle")
      checkVehicle(2,-37.041,146.096)
      tap("Frame convoy");await("vector-camera"){it.endsWith("mode=frame-convoy")}
      SystemClock.sleep(800);tap("Check frame");await("vector-frame"){it=="Frame hit: PASS"}
      tap("Reset camera");at(-37.053,146.088,"free")
      val oldPresses=text("vector-counters").substringBefore(" · Scene:")
      tap("Overlay")
      val b=bounds("vector-map-host")
      touch(b.left+20f,b.top+20f);SystemClock.sleep(300)
      assertEquals(oldPresses,text("vector-counters").substringBefore(" · Scene:"))
      tap("Close overlay");touch(b.exactCenterX(),b.exactCenterY())
      await("vector-counters"){!it.substringBefore(" · Scene:").equals(oldPresses)}
      val before=camera()
      val t=SystemClock.uptimeMillis()
      for(j in 0..12){
        val action=if(j==0)MotionEvent.ACTION_DOWN else if(j==12)MotionEvent.ACTION_UP else MotionEvent.ACTION_MOVE
        val e=MotionEvent.obtain(t,SystemClock.uptimeMillis(),action,b.exactCenterX()+j*7,b.exactCenterY(),0)
        i.sendPointerSync(e);e.recycle();SystemClock.sleep(22)
      }
      SystemClock.sleep(800)
      val after=camera()
      assertTrue("Pan camera did not change",kotlin.math.abs(after[1]-before[1])>0.00001)
      tap("Reset camera");SystemClock.sleep(700)
      // Read the real SDK camera as well as the renderer's JS camera event.
      // Never set the native camera to manufacture a successful gesture.
      fun nativeCamera():org.maplibre.android.camera.CameraPosition {
        val latch=CountDownLatch(1)
        var result:org.maplibre.android.camera.CameraPosition?=null
        i.runOnMainSync{
          val active=VectorNativeObserver.active()
          assertEquals("Gesture requires one actual renderer",1,active.size)
          active.single().first.getMapAsync{map->result=map.cameraPosition;latch.countDown()}
        }
        assertTrue("Native camera readback must complete",latch.await(5,TimeUnit.SECONDS))
        return checkNotNull(result)
      }
      fun twoFinger(scale:Double,rotation:Double){
        val r=bounds("vector-map-host");val cx=r.exactCenterX();val cy=r.exactCenterY()
        val start=SystemClock.uptimeMillis()
        var previousTime=start
        var previousSpan=90.0
        fun send(action:Int,count:Int,fraction:Double,sync:Boolean){
          val pp=Array(count){j->MotionEvent.PointerProperties().apply{id=j;toolType=MotionEvent.TOOL_TYPE_FINGER}}
          val pc=Array(count){j->MotionEvent.PointerCoords().apply{
            val angle=rotation*fraction
            val radius=45.0*(1+(scale-1)*fraction)
            val sign=if(j==0)-1 else 1
            x=cx+(sign*radius*cos(angle)).toFloat();y=cy+(sign*radius*sin(angle)).toFloat()
            pressure=1f;size=0.1f;touchMajor=8f;touchMinor=8f
            assertTrue("Touch must be inside the actual map",r.contains(x.toInt(),y.toInt()))
          }}
          val now=SystemClock.uptimeMillis()
          val e=MotionEvent.obtain(start,now,action,count,pp,pc,0,0,1f,1f,0,0,android.view.InputDevice.SOURCE_TOUCHSCREEN,0)
          try{assertTrue("Real multitouch input injection must succeed",i.uiAutomation.injectInputEvent(e,sync))}
          finally{e.recycle()}
          if(count==2){
            val span=90.0*(1+(scale-1)*fraction)
            Log.i("BushMeshVectorTest","GESTURE_INPUT action="+action+" pointers="+count+" span="+span+
              " intervalMs="+(now-previousTime)+" spanDelta="+kotlin.math.abs(span-previousSpan)+" angle="+rotation*fraction)
            previousSpan=span
          }
          previousTime=now
        }
        send(MotionEvent.ACTION_DOWN,1,0.0,true)
        send(MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),2,0.0,true)
        // Native 13.6.1 requires minimum scale speed 0.6 dp/ms. The old
        // 20-step, 25 ms sequence moved 5.4 px/step (0.216 px/ms) and
        // could never start scale on the mdpi emulator. Six real moves
        // at 12 ms spacing exercise a normal pinch above that threshold.
        // Asynchronous move injection avoids renderer dispatch delays
        // artificially stretching input timing on software graphics.
        for(j in 1..6){SystemClock.sleep(12);send(MotionEvent.ACTION_MOVE,2,j/6.0,false)}
        send(MotionEvent.ACTION_POINTER_UP or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),2,1.0,true)
        send(MotionEvent.ACTION_UP,1,1.0,true)
      }
      val zoom=camera()[2];val nativeZoomBefore=nativeCamera().zoom
      twoFinger(2.2,0.0);SystemClock.sleep(900)
      val zoomAfter=camera()[2];val nativeZoomAfter=nativeCamera().zoom
      Log.i("BushMeshVectorTest","GESTURE_ZOOM nativeBefore="+nativeZoomBefore+" nativeAfter="+nativeZoomAfter+" jsBefore="+zoom+" jsAfter="+zoomAfter)
      assertTrue("Pinch zoom did not change native camera",nativeZoomAfter>nativeZoomBefore+0.3)
      assertTrue("Pinch zoom did not change",zoomAfter>zoom+0.3)
      assertTrue("Pinch camera event disagrees with native camera",kotlin.math.abs((zoomAfter-zoom)-(nativeZoomAfter-nativeZoomBefore))<0.05)
      tap("Reset camera");SystemClock.sleep(700)
      val rotation=camera()[3];val nativeBearingBefore=nativeCamera().bearing
      twoFinger(1.0,0.7);SystemClock.sleep(900)
      val rotationAfter=camera()[3];val nativeBearingAfter=nativeCamera().bearing
      val bearingDelta=kotlin.math.abs(rotationAfter-rotation)
      val nativeBearingDelta=kotlin.math.abs(nativeBearingAfter-nativeBearingBefore)
      Log.i("BushMeshVectorTest","GESTURE_ROTATE nativeBefore="+nativeBearingBefore+" nativeAfter="+nativeBearingAfter+" jsBefore="+rotation+" jsAfter="+rotationAfter)
      assertTrue("Rotation did not change native bearing",minOf(nativeBearingDelta,360-nativeBearingDelta)>10.0)
      assertTrue("Rotation did not change bearing",minOf(bearingDelta,360-bearingDelta)>10.0)
      assertTrue("Rotation camera event disagrees with native camera",kotlin.math.abs(minOf(bearingDelta,360-bearingDelta)-minOf(nativeBearingDelta,360-nativeBearingDelta))<0.1)
      tap("Reset camera");SystemClock.sleep(800)
      detail()
      tap("Day/night");first=ready(first);verifyVisibleSymbols("tippecanoe-night");screenshot("vector-night")
      tap("Day/night");first=ready(first)
      overview()
      val measures=File(output,"vector-lifecycle.csv")
      measures.writeText("cycle,nativeInstance,pssKb,nativeHeapBytes,status\n")
      var lastInstance=verifyLocalResources().second.instance
      for(cycle in 1..50){
        tap("Cycle renderer")
        first=ready(first)
        requireOverviewEvidence(first)
        noRemote()
        val (view,proof)=verifyLocalResources()
        val instance=proof.instance
        // Independently read the current SDK map after JS qualification.
        // A successful JS evidence snapshot alone cannot establish native
        // camera identity, current style, or the continued presence of symbols.
        val latch=CountDownLatch(1)
        var currentMap:MapLibreMap?=null
        i.runOnMainSync{view.getMapAsync{currentMap=it;latch.countDown()}}
        assertTrue("Lifecycle native map readback",latch.await(5,TimeUnit.SECONDS))
        i.runOnMainSync{
          val active=VectorNativeObserver.active()
          assertTrue("Lifecycle evidence must belong to the current native instance",
            active.size==1 && active.single().first===view && active.single().second===proof)
          val map=checkNotNull(currentMap)
          val c=map.cameraPosition
          val target=checkNotNull(c.target)
          assertTrue("Lifecycle native overview camera",
            kotlin.math.abs(target.latitude+37.053)<0.0002 &&
              kotlin.math.abs(target.longitude-146.088)<0.0002 &&
              kotlin.math.abs(c.zoom-12.0)<0.05)
          val rect=android.graphics.RectF(0f,0f,view.width.toFloat(),view.height.toFloat())
          val roads=map.queryRenderedFeatures(rect,"roads").size
          val labels=map.queryRenderedFeatures(rect,"road-label","place-label").size
          val sprites=map.queryRenderedFeatures(rect,"place-sprite").size
          val vehicles=map.queryRenderedFeatures(rect,"bm-points").size
          val routes=map.queryRenderedFeatures(rect,"bm-lines").size
          Log.i("BushMeshVectorTest","LIFECYCLE_NATIVE_FRAME cycle="+cycle+" instance="+instance+
            " epoch="+proof.styleEpoch+" fullFrames="+proof.fullFrames+" roads="+roads+" labels="+labels+
            " sprites="+sprites+" vehicles="+vehicles+" routes="+routes)
          assertTrue("Lifecycle current native overview feature evidence",
            proof.fullFrames>0 && roads>0 && labels>0 && sprites>0 && vehicles>=3 && routes>0)
        }
        assertTrue("Lifecycle requires new native MapView instance",instance>lastInstance)
        assertEquals("Only current renderer lease may remain",1,VectorRenderLeaseRegistry.activeCount())
        lastInstance=instance
        val row=cycle.toString()+","+instance+","+Debug.getPss()+","+Debug.getNativeHeapAllocatedSize()+","+first
        measures.appendText(row+"\n")
        Log.i("BushMeshVectorTest","VECTOR_LIFECYCLE "+row)
      }
      screenshot("vector-after-50")
      fun raster(){
        await("vector-status"){it.startsWith("RASTER_FALLBACK")}
        val deadline=SystemClock.uptimeMillis()+45000
        var actual=false
        while(SystemClock.uptimeMillis()<deadline&&!actual){
          i.runOnMainSync{
            val tile=activity.window.decorView.findViewWithTag<View>("convoy-map-loaded-tile")
            actual=tile?.isShown==true&&tile.width>0&&tile.height>0
          }
          if(!actual)SystemClock.sleep(150)
        }
        assertTrue("Fallback requires genuinely loaded raster tile",actual)
        i.runOnMainSync{assertEquals("Raster fallback must release native map",0,VectorNativeObserver.liveCount())}
        val until=SystemClock.uptimeMillis()+15000
        while(VectorRenderLeaseRegistry.activeCount()!=0 && SystemClock.uptimeMillis()<until)SystemClock.sleep(100)
        assertEquals("Raster fallback must close all resource leases after native destruction",0,VectorRenderLeaseRegistry.activeCount())
      }
      val beforePackageSwitch=camera()
      tap("Planetiler");first=ready(first)
      assertTrue(first.contains("pack=openmaptiles"))
      val afterPackageSwitch=camera()
      assertTrue("Package switch must retain overview camera",kotlin.math.abs(beforePackageSwitch[0]-afterPackageSwitch[0])<0.0002 && kotlin.math.abs(beforePackageSwitch[1]-afterPackageSwitch[1])<0.0002 && kotlin.math.abs(beforePackageSwitch[2]-afterPackageSwitch[2])<0.05)
      detail()
      verifyVisibleSymbols("planetiler-offline");noRemote();screenshot("planetiler-offline");Log.i("BushMeshVectorTest",first)
      tap("Day/night");first=ready(first);verifyVisibleSymbols("planetiler-night");screenshot("planetiler-night")
      tap("Day/night");first=ready(first)
      tap("Tippecanoe");first=ready(first)
      assertTrue(first.contains("pack=tippecanoe"))
      overview()
      val saved=camera()
      tap("Missing package");raster();screenshot("raster-missing-vector")
      tap("Cycle renderer");first=ready(first)
      val restored=camera()
      assertTrue("Camera centre lost during fallback",kotlin.math.abs(saved[0]-restored[0])<0.0002 && kotlin.math.abs(saved[1]-restored[1])<0.0002)
      assertTrue("Camera zoom lost during fallback",kotlin.math.abs(saved[2]-restored[2])<0.05)
      assertTrue(text("vector-counters").contains("Scene: 2"))
      tap("Corrupt package");raster();screenshot("raster-corrupt-vector")
      noRemote()
      Log.i("BushMeshVectorTest","VECTOR_FEASIBILITY_INSTRUMENTATION_PASS cycles=50")
    } catch(e:Throwable){
      i.uiAutomation.takeScreenshot()?.let{bmp->
        try{File(output,"vector-failure.png").outputStream().use{bmp.compress(Bitmap.CompressFormat.PNG,100,it)}}finally{bmp.recycle()}
      }
      try{failureTeardown?.invoke()}
      catch(cleanup:Throwable){
        Log.e("BushMeshVectorTest","FAILURE_TEARDOWN_INCOMPLETE",cleanup)
        e.addSuppressed(cleanup)
      }
      throw e
    } finally{
      i.runOnMainSync{activity.window.removeOnFrameMetricsAvailableListener(listener);activity.finish()}
      thread.quitSafely();thread.join(3000)
      val snapshot=synchronized(frames){frames.toList()}
      File(output,"window-frame-duration-nanos.csv").writeText("durationNanos\n"+snapshot.joinToString("\n"))
      var nativeCsv=""
      i.runOnMainSync{nativeCsv=VectorNativeObserver.frameCsv()}
      File(output,"maplibre-native-frames.csv").writeText(nativeCsv)
    }
  }
}
