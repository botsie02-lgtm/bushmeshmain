package com.bushmeshmain.regional

import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.GZIPInputStream

/** Dedicated V3 MVT inspection; the existing raster-only inspection is unchanged.
 * Checks sections, directory entries and a real MVT sample. Full per-tile geographic
 * qualification is performed by the independent build validator. */
internal object RegionalVectorInspection {
  private const val MAX = 32*1024*1024
  private data class Section(val offset: Long,val length: Long)
  private data class Entry(val id: Long,val run: Long,val length: Long,val offset: Long)
  private fun decode(bytes: ByteArray,compression: Int): ByteArray {
    if(compression==1)return bytes
    require(compression==2)
    return GZIPInputStream(ByteArrayInputStream(bytes)).use { input ->
      val result=ByteArrayOutputStream();val b=ByteArray(65536)
      while(true){val n=input.read(b);if(n<0)break;require(result.size()<=MAX-n);result.write(b,0,n)}
      result.toByteArray()
    }
  }
  private fun read(f: RandomAccessFile,section: Section): ByteArray {
    require(section.offset>=127 && section.length in 1..MAX.toLong() && section.offset<=f.length()-section.length)
    return ByteArray(section.length.toInt()).also { f.seek(section.offset);f.readFully(it) }
  }
  private class Var(private val bytes: ByteArray) {
    var pos=0
    fun next(): Long {
      var v=0L
      for(i in 0..8){
        require(pos<bytes.size);val b=bytes[pos++].toInt() and 255
        v=v or ((b and 127).toLong() shl (i*7))
        if(b<128)return v
      }
      error("Invalid bounded varint")
    }
    fun skip(n: Long) { require(n>=0 && n<=bytes.size-pos);pos+=n.toInt() }
    fun done()=pos==bytes.size
  }
  private fun directory(data: ByteArray): List<Entry> {
    val v=Var(data);val count=v.next();require(count in 1..1000000)
    val n=count.toInt();val ids=LongArray(n);val runs=LongArray(n);val lengths=LongArray(n);val offsets=LongArray(n)
    var prev=-1L;var id=0L
    for(i in 0 until n){val delta=v.next();require(delta<=Long.MAX_VALUE-id);id+=delta;require(id>prev);ids[i]=id;prev=id}
    for(i in 0 until n)runs[i]=v.next()
    for(i in 0 until n){lengths[i]=v.next();require(lengths[i]>0)}
    for(i in 0 until n){val o=v.next();offsets[i]=if(o==0L){require(i>0 && offsets[i-1]<=Long.MAX_VALUE-lengths[i-1]);offsets[i-1]+lengths[i-1]}else o-1}
    require(v.done());return (0 until n).map { Entry(ids[it],runs[it],lengths[it],offsets[it]) }
  }
  private fun sub(parent: Section,e: Entry): Section {
    require(e.offset>=0 && e.length>0 && e.offset<=parent.length-e.length)
    return Section(parent.offset+e.offset,e.length)
  }
  fun assertVector(file: File) {
    RandomAccessFile(file,"r").use { f ->
      require(f.length()>=127);val h=ByteArray(127);f.readFully(h)
      require(String(h,0,7,Charsets.US_ASCII)=="PMTiles" && h[7].toInt()==3 && h[99].toInt()==1)
      val b=ByteBuffer.wrap(h).order(ByteOrder.LITTLE_ENDIAN)
      fun section(offset: Int): Section {
        val s=Section(b.getLong(offset),b.getLong(offset+8))
        require(s.offset in 127..f.length() && s.length>=0 && s.length<=f.length()-s.offset);return s
      }
      val root=section(8);val metadata=section(24);val leaves=section(40);val tiles=section(56)
      val dc=h[97].toInt();val tc=h[98].toInt()
      require(dc in 1..2 && tc in 1..2 && b.getLong(72)>0 && b.getLong(80)>0 && b.getLong(88)>0)
      val min=h[100].toInt() and 255;val max=h[101].toInt() and 255;require(min in 0..22 && max in min..22)
      val meta=JSONObject(decode(read(f,metadata),dc).toString(Charsets.UTF_8))
      require(meta.getJSONArray("vector_layers").length()>0)
      var sample: Section?=null;var count=0L;var addressed=0L
      fun walk(s: Section,depth: Int) {
        require(depth<=3)
        for(e in directory(decode(read(f,s),dc))) {
          if(e.run==0L)walk(sub(leaves,e),depth+1)
          else {
            val tile=sub(tiles,e);require(tile.length<=MAX)
            require(count<Long.MAX_VALUE && addressed<=Long.MAX_VALUE-e.run);count++;addressed+=e.run
            if(sample==null)sample=tile
          }
        }
      }
      walk(root,0);require(count==b.getLong(80) && addressed==b.getLong(72))
      val data=decode(read(f,requireNotNull(sample)),tc);val v=Var(data);var actualLayer=false
      while(!v.done()) {
        val tag=v.next();val wire=(tag and 7).toInt()
        when(wire){0->v.next();1->v.skip(8);5->v.skip(4);2->{val len=v.next();if(tag shr 3==3L && len>0)actualLayer=true;v.skip(len)};else->error("Bad MVT protobuf")}
      }
      require(actualLayer) { "No MVT layer payload" }
    }
  }
}
