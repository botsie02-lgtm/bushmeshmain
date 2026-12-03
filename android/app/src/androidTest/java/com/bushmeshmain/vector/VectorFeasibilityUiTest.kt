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
import android.view.ViewGroup
import android.view.ViewTreeObserver
import org.maplibre.android.maps.MapView
import java.util.WeakHashMap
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
    // Listen to the actual SDK resource callbacks on every native MapView.
    // The global-layout hook is installed before React's initial map mount.
    data class Resources(var glyphs:Int=0,var sprites:Int=0,var errors:Int=0)
    val resources=WeakHashMap<MapView,Resources>()
    val nativeFrames=Collections.synchronizedList(mutableListOf<String>())
    var instance=0
    fun attach(v:View){
      if(v is MapView && !resources.containsKey(v)){
        val r=Resources();resources[v]=r
        val id=++instance
        v.addOnDidFinishRenderingFrameListener(MapView.OnDidFinishRenderingFrameWithStatsListener { fully,stats ->
          if(nativeFrames.size<20000)nativeFrames.add(listOf(id,SystemClock.elapsedRealtimeNanos(),fully,stats.encodingTime,stats.renderingTime,stats.numDrawCalls,stats.memTextures,stats.memBuffers).joinToString(","))
        })
        v.addOnGlyphsLoadedListener { stack,start,end -> r.glyphs++;Log.i("BushMeshVectorTest","LOCAL_GLYPH_LOADED stack="+stack.joinToString()+" range="+start+"-"+end) }
        v.addOnGlyphsErrorListener { stack,start,end -> r.errors++;Log.e("BushMeshVectorTest","LOCAL_GLYPH_ERROR stack="+stack.joinToString()+" range="+start+"-"+end) }
        v.addOnSpriteLoadedListener { _,url -> if(url.startsWith("file://"))r.sprites++ else r.errors++;Log.i("BushMeshVectorTest","LOCAL_SPRITE_LOADED "+url) }
        v.addOnSpriteErrorListener { _,url -> r.errors++;Log.e("BushMeshVectorTest","LOCAL_SPRITE_ERROR "+url) }
      }
      if(v is ViewGroup)for(j in 0 until v.childCount)attach(v.getChildAt(j))
    }
    val observer=ViewTreeObserver.OnGlobalLayoutListener{attach(activity.window.decorView)}
    i.runOnMainSync{activity.window.decorView.viewTreeObserver.addOnGlobalLayoutListener(observer);attach(activity.window.decorView)}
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
      fun ready(previous:String=""):String=await("vector-status"){it.startsWith("VECTOR_READY")&&it!=previous}
      fun noRemote(){await("vector-counters"){it.startsWith("Remote attempts: 0 ·")}}
      fun camera():List<Double>{
        val line=await("vector-camera"){it.startsWith("Camera:")}
        return Regex("-?[0-9]+\\.[0-9]+").findAll(line).map{it.value.toDouble()}.toList()
      }
      fun verifyLocalResources(){
        val deadline=SystemClock.uptimeMillis()+15000
        var passed=false;var details=""
        while(SystemClock.uptimeMillis()<deadline&&!passed){
          i.runOnMainSync{
            val active=resources.entries.filter{it.key.isAttachedToWindow}
            details=active.joinToString{it.value.toString()}
            passed=active.size==1&&active.single().value.let{it.glyphs>0&&it.sprites>0&&it.errors==0}
          }
          if(!passed)SystemClock.sleep(100)
        }
        assertTrue("Actual native local glyph/sprite load callbacks required: "+details,passed)
      }
      var first=ready()
      noRemote()
      // Recreate with monitor installed so resource callbacks cannot be missed
      // during synchronous initial activity startup. This is an extra cycle.
      tap("Cycle renderer");first=ready(first);verifyLocalResources()
      screenshot(if(online)"vector-online" else "vector-offline")
      Log.i("BushMeshVectorTest",first)
      if(online) {
        tap("Planetiler"); val second=ready(first)
        assertTrue(second.contains("pack=openmaptiles"))
        verifyLocalResources();noRemote();screenshot("planetiler-online");Log.i("BushMeshVectorTest",second)
        return
      }
      tap("Check vehicle");await("vector-hit"){it=="Vehicle hit: PASS"}
      tap("Move vehicle");await("vector-counters"){it.contains("Scene: 1")}
      SystemClock.sleep(700);tap("Check vehicle");await("vector-hit"){it=="Vehicle hit: PASS"}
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
      tap("Check vehicle");await("vector-hit"){it=="Vehicle hit: PASS"}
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
      fun twoFinger(scale:Double,rotation:Double){
        val r=bounds("vector-map-host");val cx=r.exactCenterX();val cy=r.exactCenterY()
        val start=SystemClock.uptimeMillis()
        fun send(action:Int,count:Int,fraction:Double){
          val pp=Array(count){j->MotionEvent.PointerProperties().apply{id=j;toolType=MotionEvent.TOOL_TYPE_FINGER}}
          val pc=Array(count){j->MotionEvent.PointerCoords().apply{
            val angle=rotation*fraction
            val radius=45.0*(1+(scale-1)*fraction)
            val sign=if(j==0)-1 else 1
            x=cx+(sign*radius*cos(angle)).toFloat();y=cy+(sign*radius*sin(angle)).toFloat()
            pressure=1f;size=0.1f
          }}
          val e=MotionEvent.obtain(start,SystemClock.uptimeMillis(),action,count,pp,pc,0,0,1f,1f,0,0,android.view.InputDevice.SOURCE_TOUCHSCREEN,0)
          i.sendPointerSync(e);e.recycle()
        }
        send(MotionEvent.ACTION_DOWN,1,0.0)
        send(MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),2,0.0)
        for(j in 1..20){send(MotionEvent.ACTION_MOVE,2,j/20.0);SystemClock.sleep(25)}
        send(MotionEvent.ACTION_POINTER_UP or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),2,1.0)
        send(MotionEvent.ACTION_UP,1,1.0)
      }
      val zoom=camera()[2];twoFinger(2.2,0.0);SystemClock.sleep(900)
      assertTrue("Pinch zoom did not change",camera()[2]>zoom+0.3)
      tap("Reset camera");SystemClock.sleep(700)
      val rotation=camera()[3];twoFinger(1.0,0.7);SystemClock.sleep(900)
      val bearingDelta=kotlin.math.abs(camera()[3]-rotation)
      assertTrue("Rotation did not change bearing",minOf(bearingDelta,360-bearingDelta)>10.0)
      tap("Reset camera");SystemClock.sleep(800)
      tap("Day/night");first=ready(first);screenshot("vector-night")
      tap("Day/night");first=ready(first)
      val measures=File(output,"vector-lifecycle.csv")
      measures.writeText("cycle,pssKb,nativeHeapBytes,status\n")
      for(cycle in 1..50){
        tap("Cycle renderer")
        first=ready(first)
        noRemote()
        val row=cycle.toString()+","+Debug.getPss()+","+Debug.getNativeHeapAllocatedSize()+","+first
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
      }
      tap("Planetiler");first=ready(first)
      assertTrue(first.contains("pack=openmaptiles"))
      verifyLocalResources();noRemote();screenshot("planetiler-offline");Log.i("BushMeshVectorTest",first)
      tap("Day/night");first=ready(first);screenshot("planetiler-night")
      tap("Day/night");first=ready(first)
      tap("Tippecanoe");first=ready(first)
      assertTrue(first.contains("pack=tippecanoe"))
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
      throw e
    } finally{
      i.runOnMainSync{activity.window.decorView.viewTreeObserver.removeOnGlobalLayoutListener(observer);activity.window.removeOnFrameMetricsAvailableListener(listener);activity.finish()}
      thread.quitSafely();thread.join(3000)
      val snapshot=synchronized(frames){frames.toList()}
      File(output,"window-frame-duration-nanos.csv").writeText("durationNanos\n"+snapshot.joinToString("\n"))
      val nativeSnapshot=synchronized(nativeFrames){nativeFrames.toList()}
      File(output,"maplibre-native-frames.csv").writeText("instance,elapsedNanos,fully,encodingSeconds,renderingSeconds,drawCalls,textureBytes,bufferBytes\n"+nativeSnapshot.joinToString("\n"))
    }
  }
}
