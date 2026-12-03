package com.bushmeshmain.regional

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import org.json.JSONObject

/** Restricted to the exact Worker 3 engine, graph and config. Structural native
 * inspection of the pinned Valhalla extract index; never extracts archive paths. */
internal object RegionalRoutingInspection {
  const val GRAPH_SHA="4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e"
  const val CONFIG_SHA="ab1877850bacc4c05b19b139e8de8313545f0f1a5416b310554d1b9422796290"
  const val ENGINE_COMMIT="a919bb6b64d61d12f79ea5466d5cf599a39714ad"
  const val SOURCE_SHA="b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3"
  private fun hash(file:File):String {
    val digest=MessageDigest.getInstance("SHA-256")
    file.inputStream().use { stream ->
      val buffer=ByteArray(65536)
      while(true){val n=stream.read(buffer);if(n<0)break;digest.update(buffer,0,n)}
    }
    return digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
  }
  private fun field(b:ByteArray,offset:Int,count:Int)=String(b,offset,count,Charsets.US_ASCII).trimEnd('\u0000',' ')
  private fun octal(b:ByteArray,offset:Int,count:Int)=field(b,offset,count).trimStart().toLong(8)
  private fun header(file:RandomAccessFile,offset:Long):ByteArray {
    require(offset>=0 && offset%512==0L && offset<=file.length()-512)
    val b=ByteArray(512);file.seek(offset);file.readFully(b)
    val sum=b.indices.sumOf { if(it in 148..155)32 else b[it].toInt() and 255 }
    require(octal(b,148,8)==sum.toLong())
    require(b[156].toInt() in listOf(0,48))
    return b
  }
  fun validate(graph:File,config:File) {
    require(graph.isFile && graph.length()==5283840L && hash(graph)==GRAPH_SHA)
    require(config.isFile && config.length() in 1..1048576L && hash(config)==CONFIG_SHA)
    val m=JSONObject(config.readText()).getJSONObject("mjolnir")
    require(m.getString("tile_extract")=="/data/graph.tar" && m.getString("tile_dir")=="/data/tiles")
    require(!m.has("tile_url"))
    // Pinned upstream extract format: first tar member index.bin, entries <QLL>.
    RandomAccessFile(graph,"r").use { f ->
      val indexHeader=header(f,0)
      require(field(indexHeader,0,100)=="index.bin")
      val size=octal(indexHeader,124,12)
      require(size in 16..1048576L && size%16==0L)
      val index=ByteArray(size.toInt());f.seek(512);f.readFully(index)
      val entries=ByteBuffer.wrap(index).order(ByteOrder.LITTLE_ENDIAN)
      val ids=HashSet<Long>();val ranges=mutableListOf<Pair<Long,Long>>()
      val afterIndex=512L+((size+511)/512)*512
      while(entries.hasRemaining()) {
        val offset=entries.long;val tileId=entries.int.toLong() and 0xffffffffL
        val bytes=entries.int.toLong() and 0xffffffffL
        require(ids.add(tileId) && bytes>=40 && offset>=afterIndex+512 && offset<=f.length()-bytes)
        val h=header(f,offset-512)
        val name=field(h,0,100)
        require(name.matches(Regex("[0-2]/[0-9/]+[.]gph")) && octal(h,124,12)==bytes)
        val level=name.substringBefore('/').toLong()
        val number=name.substringAfter('/').removeSuffix(".gph").replace("/","").toLong()
        require((number shl 3 or level)==tileId)
        ranges.add(offset-512 to offset+((bytes+511)/512)*512)
      }
      val sorted=ranges.sortedBy { it.first }
      require(sorted.zipWithNext().all { (a,b)->a.second<=b.first } && sorted.last().second<=f.length()-1024)
    }
  }
}
