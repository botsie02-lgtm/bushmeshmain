package com.bushmeshmain.vector

import android.graphics.PointF
import android.graphics.RectF
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import org.json.JSONObject
import org.maplibre.android.maps.MapView
import java.util.IdentityHashMap

/**
 * Feasibility-only observation at the pinned wrapper's constructor/style/dispose
 * boundaries, before native map initialization. No rendering or request overrides.
 * No retained views after onDestroy; every observation is bound to a real instance.
 */
object VectorNativeObserver {
  class Evidence(val instance: Int) {
    var styleJson = ""
    var styleEpoch = 0
    var glyphs = 0
    var sprites = 0
    var errors = 0
    var fullFrames = 0
    var lastFrameFully = false
    var spriteUrl = ""
    val glyphRanges = linkedSetOf<String>()
    override fun toString() = "instance=$instance epoch=$styleEpoch glyphs=$glyphs sprites=$sprites errors=$errors fullFrames=$fullFrames sprite=$spriteUrl ranges=$glyphRanges"
  }
  private val live = IdentityHashMap<MapView,Evidence>()
  private val frames = mutableListOf<String>()
  private var serial = 0
  private fun main() = check(Looper.myLooper()==Looper.getMainLooper())

  @JvmStatic fun attach(view:MapView) {
    main()
    check(view.context.packageName.endsWith(".vectorfeasibility"))
    check(!live.containsKey(view))
    val e=Evidence(++serial)
    live[view]=e
    Log.i("BushMeshVectorNative","ATTACH instance="+e.instance+" class="+view.javaClass.name)
    view.addOnGlyphsLoadedListener { stack,start,end ->
      e.glyphs++; e.glyphRanges.add(stack.joinToString()+" "+start+"-"+end)
      Log.i("BushMeshVectorNative","LOCAL_GLYPH_LOADED instance="+e.instance+" "+stack.joinToString()+" "+start+"-"+end)
    }
    view.addOnGlyphsRequestedListener { stack,start,end ->
      Log.i("BushMeshVectorNative","GLYPH_REQUEST instance="+e.instance+" "+stack.joinToString()+" "+start+"-"+end)
    }
    view.addOnGlyphsErrorListener { stack,start,end ->
      e.errors++;Log.e("BushMeshVectorNative","LOCAL_GLYPH_ERROR instance="+e.instance+" "+stack.joinToString()+" "+start+"-"+end)
    }
    view.addOnSpriteLoadedListener { _,url ->
      if(url.startsWith("file://"))e.sprites++ else e.errors++
      e.spriteUrl=url
      Log.i("BushMeshVectorNative","LOCAL_SPRITE_LOADED instance="+e.instance+" "+url)
    }
    view.addOnSpriteRequestedListener { _,url ->
      Log.i("BushMeshVectorNative","SPRITE_REQUEST instance="+e.instance+" "+url)
    }
    view.addOnSpriteErrorListener { _,url ->
      e.errors++;Log.e("BushMeshVectorNative","LOCAL_SPRITE_ERROR instance="+e.instance+" "+url)
    }
    view.addOnDidFinishRenderingFrameListener(MapView.OnDidFinishRenderingFrameWithStatsListener { fully,stats ->
      e.lastFrameFully=fully
      if(fully)e.fullFrames++
      if(frames.size<20000)frames.add(listOf(e.instance,SystemClock.elapsedRealtimeNanos(),fully,stats.encodingTime,
        stats.renderingTime,stats.numDrawCalls,stats.memTextures,stats.memBuffers).joinToString(","))
    })
  }
  @JvmStatic fun style(view:MapView,value:String) {
    main()
    val e=checkNotNull(live[view]){"Native observer must precede style"}
    if(e.styleJson==value)return
    e.styleJson=value;e.styleEpoch++;e.glyphs=0;e.sprites=0;e.errors=0;e.fullFrames=0;e.lastFrameFully=false;e.glyphRanges.clear();e.spriteUrl=""
    VectorRenderLeaseRegistry.bind(view,value)
    val j=JSONObject(value)
    require(j.getString("glyphs").startsWith("file://"))
    require(j.getString("sprite").startsWith("file://"))
    Log.i("BushMeshVectorNative","STYLE instance="+e.instance+" epoch="+e.styleEpoch+" glyphs="+j.getString("glyphs")+" sprite="+j.getString("sprite"))
  }
  @JvmStatic fun detach(view:MapView) {
    main()
    live.remove(view)?.let{Log.i("BushMeshVectorNative","DISPOSE "+it)}
    // Called only AFTER SDK MapView.onDestroy returns (native reader and render thread stopped).
    VectorRenderLeaseRegistry.destroyed(view)
  }
  fun active():List<Pair<MapView,Evidence>> {
    main()
    return live.entries.filter{it.key.isAttachedToWindow}.map{it.key to it.value}
  }
  /** One UI-thread SDK readback, fenced to the current registered lease and
   * style epoch. No callback can interleave the synchronous queries. This is
   * post-frame query evidence, not a replacement for actual pixel captures. */
  fun sampleOverview(id:String,night:Boolean,complete:(WritableMap?)->Unit) {
    main()
    val current=active().singleOrNull()
    if(current==null){complete(null);return}
    val (view,e)=current
    fun owned()=live[view]===e && view.isAttachedToWindow &&
      VectorRenderLeaseRegistry.ownsStyle(view,id,night,e.styleJson)
    if(!owned() || !e.lastFrameFully || e.fullFrames==0){complete(null);return}
    val epoch=e.styleEpoch
    view.getMapAsync{map->
      if(!owned() || e.styleEpoch!=epoch || !e.lastFrameFully || e.fullFrames==0){
        complete(null)
      }else{
        val result=runCatching{
          val frame=e.fullFrames
          val target=checkNotNull(map.cameraPosition.target)
          val zoom=map.cameraPosition.zoom
          val rect=RectF(0f,0f,view.width.toFloat(),view.height.toFloat())
          val roads=map.queryRenderedFeatures(rect,"roads").size
          val labels=map.queryRenderedFeatures(rect,"road-label","place-label").size
          val sprites=map.queryRenderedFeatures(rect,"place-sprite").size
          val vehicles=map.queryRenderedFeatures(rect,"bm-points").size
          val routes=map.queryRenderedFeatures(rect,"bm-lines").size
          val projection=map.projection
          val p=projection.toScreenLocation(target)
          val offsets=listOf(0f to 0f,50f to 0f,-50f to 0f,0f to 50f,0f to -50f)
          val error=offsets.maxOf{(dx,dy)->
            val original=PointF(p.x+dx,p.y+dy)
            val again=projection.toScreenLocation(projection.fromScreenLocation(original))
            kotlin.math.hypot((original.x-again.x).toDouble(),(original.y-again.y).toDouble())
          }
          check(owned() && e.styleEpoch==epoch && e.fullFrames==frame && e.lastFrameFully)
          Arguments.createMap().apply{
            putInt("instance",e.instance);putInt("styleEpoch",epoch);putInt("frame",frame)
            putInt("roads",roads);putInt("labels",labels);putInt("spriteFeatures",sprites)
            putInt("vehicles",vehicles);putInt("routes",routes);putDouble("projectionErrorPx",error)
            putDouble("nativeZoom",zoom)
            putMap("center",Arguments.createMap().apply{
              putDouble("latitude",target.latitude);putDouble("longitude",target.longitude)
            })
          }.also{Log.i("BushMeshVectorNative","OVERVIEW_SAMPLE instance=${e.instance} epoch=$epoch frame=$frame roads=$roads labels=$labels sprites=$sprites vehicles=$vehicles routes=$routes projection=$error zoom=$zoom")}
        }.onFailure{Log.w("BushMeshVectorNative","OVERVIEW_SAMPLE_REJECTED",it)}.getOrNull()
        complete(result)
      }
    }
  }
  fun liveCount():Int {main();return live.size}
  fun describe():String {main();return live.entries.joinToString{it.key.javaClass.name+" attached="+it.key.isAttachedToWindow+" "+it.value}}
  fun frameCsv():String {main();return "instance,elapsedNanos,fully,encodingSeconds,renderingSeconds,drawCalls,textureBytes,bufferBytes\n"+frames.joinToString("\n")}
  fun texture(v:View):TextureView? {
    if(v is TextureView)return v
    if(v is ViewGroup)for(j in 0 until v.childCount)texture(v.getChildAt(j))?.let{return it}
    return null
  }
  fun hasTexture(v:View):Boolean = texture(v)!=null
}
