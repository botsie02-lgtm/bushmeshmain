package com.bushmeshmain.regional

import android.system.Os
import android.system.OsConstants
import android.util.AtomicFile
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID

/** Native-only feasibility package store. No caller-provided local filesystem URI is trusted.
 * V1 raster provisioning remains untouched. No publisher-signature claim is made. */
internal object RegionalPackageStore {
  private const val MAX_BYTES = 512L * 1024 * 1024
  private const val MAX_MANIFEST = 1024 * 1024
  private const val RESERVE = 8L * 1024 * 1024
  private val idPattern = Regex("[A-Za-z0-9][A-Za-z0-9._-]{2,127}")
  private val hashPattern = Regex("[a-f0-9]{64}")
  private val generationPattern = Regex("g-[a-f0-9-]{36}")
  private val supportedKinds = setOf("vector-map","style-day","style-night","glyphs","sprites","destination-search","license-notices","provenance")
  internal data class Component(val id: String, val path: String, val kind: String, val format: String, val version: String, val bytes: Long, val sha: String)
  internal data class Bounds(val west: Double, val south: Double, val east: Double, val north: Double)
  internal data class Coverage(val capability: String, val ids: Set<String>, val bounds: Bounds, val datasetId: String, val datasetVersion: String, val minZoom: Int?, val maxZoom: Int?)
  internal data class Manifest(val id: String,val version: String,val components: List<Component>,val coverage: List<Coverage>,val attribution: String)
  internal data class Receipt(val packageId: String,val packageVersion: String,val manifestSha256: String,val verifiedAtMs: Long,val components: List<Component>,val trust: String = "operator-reviewed")
  private data class Generation(val name: String, val sha: String, val at: Long)
  private data class Pointer(val current: Generation,val previous: Generation?)
  private data class Active(val packageFolder: File,val directory: File,val manifest: Manifest,val generation: Generation)
  private val leases = mutableMapOf<String, Active>()

  private fun sha(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes).hex()
  private fun ByteArray.hex() = joinToString("") { "%02x".format(it.toInt() and 255) }
  private fun bounded(input: InputStream, max: Int): ByteArray {
    val result = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(65536)
    while (true) {
      val n = input.read(buffer)
      if (n < 0) break
      require(result.size() <= max - n) { "Input exceeds bound" }
      result.write(buffer,0,n)
    }
    return result.toByteArray()
  }
  private fun path(root: File, relative: String): File {
    require(relative.length in 1..240 && relative.matches(Regex("[A-Za-z0-9._ /@-]+")))
    require(relative.split('/').all { it.isNotEmpty() && it != "." && it != ".." })
    val f = File(root,relative)
    require(f.canonicalPath == f.absolutePath && f.absolutePath.startsWith(root.absolutePath + "/")) { "Unsafe component path" }
    return f
  }
  private fun packageFolder(filesDir: File, id: String): File {
    require(idPattern.matches(id))
    return path(filesDir.canonicalFile,"bushmesh-regional-v2/$id")
  }
  private fun syncDir(dir: File) {
    // Android's public SDK does not expose O_DIRECTORY. Open the directory
    // read-only, then validate the actual descriptor before syncing it.
    require(dir.isDirectory && dir.canonicalPath == dir.absolutePath)
    val fd = Os.open(dir.absolutePath,OsConstants.O_RDONLY,0)
    try {
      require(OsConstants.S_ISDIR(Os.fstat(fd).st_mode)) { "Expected a directory descriptor" }
      Os.fsync(fd)
    } finally { Os.close(fd) }
  }
  private fun strings(row: JSONObject, key: String, max: Int): List<String> {
    val a = row.getJSONArray(key); require(a.length() in 0..max)
    return (0 until a.length()).map { a.get(it).also { v -> require(v is String) }.toString() }
  }
  private fun number(row: JSONObject,key: String): Long {
    val v = row.get(key); require(v is Number)
    val n=v.toLong();require(v.toDouble()==n.toDouble());return n
  }
  private fun decode(raw: ByteArray,routingQualification: Boolean): Manifest {
    require(raw.size in 1..MAX_MANIFEST)
    val m=JSONObject(raw.toString(Charsets.UTF_8))
    require(number(m,"schemaVersion")==2L)
    val id=m.getString("packageId");val version=m.getString("packageVersion")
    require(idPattern.matches(id) && idPattern.matches(m.getString("regionId")) && version.length in 1..120)
    val compat=m.getJSONObject("compatibility")
    require(number(compat,"packageContractVersion")==2L && number(compat,"minimumReaderVersion") in 1..2)
    val ss=m.getJSONArray("sourceSnapshots");require(ss.length() in 1..64)
    val sources=mutableMapOf<String,String>()
    for (i in 0 until ss.length()) {
      val s=ss.getJSONObject(i);val sid=s.getString("sourceId");val dataVersion=s.getString("datasetVersion")
      require(idPattern.matches(sid) && !sources.containsKey(sid) && dataVersion.isNotBlank() &&
        hashPattern.matches(s.getString("sha256")) && number(s,"expectedBytes")>0 &&
        s.getString("licenseId").isNotBlank() && s.getString("attribution").isNotBlank())
      sources[sid]=dataVersion
    }
    val ca=m.getJSONArray("components");require(ca.length() in 1..1024)
    val components=mutableListOf<Component>();val ids=HashSet<String>();val paths=HashSet<String>();var total=0L
    for (i in 0 until ca.length()) {
      val c=ca.getJSONObject(i);val cid=c.getString("componentId");val relative=c.getString("relativePath");val kind=c.getString("kind")
      require(cid.length in 1..240 && ids.add(cid) && paths.add(relative.lowercase()) && (kind in supportedKinds || (routingQualification && kind in setOf("routing-graph","routing-config"))))
      require(relative.length in 1..240 && relative.matches(Regex("[A-Za-z0-9._ /@-]+")) &&
        relative.split('/').all { it.isNotEmpty() && it!="." && it!=".." } &&
        relative.lowercase() !in setOf("manifest.json","current","current.bak"))
      val bytes=number(c,"expectedBytes");val digest=c.getString("sha256")
      require(bytes>0 && bytes<=MAX_BYTES-total && hashPattern.matches(digest) && c.get("required") is Boolean)
      total+=bytes
      val cc=c.getJSONObject("compatibility")
      require(cc.getString("contractId")==kind && cc.getString("contractVersion")=="2")
      require(strings(c,"sourceSnapshotIds",64).all { it in sources })
      components.add(Component(cid,relative,kind,c.getString("format"),c.getString("formatVersion"),bytes,digest))
    }
    val coverage=m.getJSONArray("coverage");require(coverage.length() in 1..16)
    val cover=mutableListOf<Coverage>()
    for (i in 0 until coverage.length()) {
      val c=coverage.getJSONObject(i);val cap=c.getString("capability")
      val kind=when(cap) {"map"->"vector-map";"search"->"destination-search";"routing"->{require(routingQualification){"Routing qualification only"};"routing-graph"};else->error("Unqualified native capability")}
      val members=strings(c,"componentIds",1024)
      require(members.isNotEmpty() && members.distinct().size==members.size && members.all { it in ids })
      require(components.any { it.id in members && it.kind==kind })
      val dataset=c.getString("datasetId");val dv=c.getString("datasetVersion");require(sources[dataset]==dv)
      val b=c.getJSONObject("bounds");val bounds=Bounds(b.getDouble("west"),b.getDouble("south"),b.getDouble("east"),b.getDouble("north"))
      require(bounds.west in -180.0..180.0 && bounds.east in -180.0..180.0 && bounds.south in -85.05112878..85.05112878 &&
        bounds.north in -85.05112878..85.05112878 && bounds.west<bounds.east && bounds.south<bounds.north)
      val min=if(cap=="map")number(c,"minZoom").toInt() else null;val max=if(cap=="map")number(c,"maxZoom").toInt() else null
      if(cap=="map") {
        require(min!=null && max!=null && min in 0..22 && max in min..22)
        for(k in listOf("style-day","style-night","glyphs","sprites"))require(components.any { it.id in members && it.kind==k })
      }
      cover.add(Coverage(cap,members.toSet(),bounds,dataset,dv,min,max))
    }
    require(cover.map { it.capability }.distinct().size==cover.size)
    val routing=cover.singleOrNull { it.capability=="routing" }
    val routingComponents=components.filter { it.kind in setOf("routing-graph","routing-config") }
    if(routing==null)require(routingComponents.isEmpty())
    else {
      require(routingQualification && routingComponents.size==2 && routingComponents.all { it.id in routing.ids })
      val engine=m.getJSONObject("routingCompatibility")
      require(engine.getString("engineId")=="valhalla-mobile" && engine.getString("engineVersion")=="0.6.6/3.9.2" &&
        engine.getString("engineCommit")==RegionalRoutingInspection.ENGINE_COMMIT)
      require(routing.datasetId=="osm-high-country" && routing.datasetVersion==RegionalRoutingInspection.SOURCE_SHA &&
        routing.bounds==Bounds(146.05,-37.55,147.65,-36.65))
      val graph=routingComponents.single { it.kind=="routing-graph" }
      val config=routingComponents.single { it.kind=="routing-config" }
      require(graph.format=="valhalla-tar" && graph.version=="3.9.2" && graph.sha==RegionalRoutingInspection.GRAPH_SHA && graph.bytes==5283840L)
      require(config.format=="valhalla-json" && config.version=="3.9.2" && config.sha==RegionalRoutingInspection.CONFIG_SHA && config.bytes<=MAX_MANIFEST)
    }
    val attribution=strings(m,"attribution",64);require(attribution.isNotEmpty() && attribution.all { it.isNotBlank() && it.length<=2048 })
    return Manifest(id,version,components,cover,attribution.joinToString(" · "))
  }
  private fun verifyFile(file: File,c: Component) {
    require(file.isFile && file.length()==c.bytes && file.canonicalPath==file.absolutePath)
    val d=MessageDigest.getInstance("SHA-256")
    file.inputStream().use { stream ->
      val buffer=ByteArray(65536);var count=0L
      while(true){val n=stream.read(buffer);if(n<0)break;count+=n;require(count<=c.bytes);d.update(buffer,0,n)}
      require(count==c.bytes)
    }
    require(d.digest().hex()==c.sha && file.length()==c.bytes) { "Component checksum mismatch: "+c.id }
  }
  private fun copy(input: InputStream,file: File,c: Component) {
    require(file.parentFile?.let { it.isDirectory || it.mkdirs() }==true)
    input.use { stream ->
      FileOutputStream(file).use { output ->
        val buffer=ByteArray(65536);var count=0L
        while(true){val n=stream.read(buffer);if(n<0)break;count+=n;require(count<=c.bytes);output.write(buffer,0,n)}
        require(count==c.bytes);output.fd.sync()
      }
    }
    verifyFile(file,c)
  }
  private fun formatCheck(dir: File,m: Manifest) {
    for(c in m.components) when(c.kind) {
      "vector-map" -> { require(c.format=="pmtiles-mvt" && c.version=="3"); RegionalVectorInspection.assertVector(path(dir,c.path)) }
      "destination-search" -> {
        require(c.format=="sqlite" && c.version=="1")
        RegionalDestinationSearch.validateDatabase(path(dir,c.path),m.coverage.single { it.capability=="search" })
      }
    }
    if(m.coverage.any { it.capability=="routing" }) {
      val graph=m.components.single { it.kind=="routing-graph" }
      val config=m.components.single { it.kind=="routing-config" }
      RegionalRoutingInspection.validate(path(dir,graph.path),path(dir,config.path))
    }
    for(c in m.coverage.filter { it.capability=="map" }) {
      val members=m.components.filter { it.id in c.ids }
      val vector=members.single { it.kind=="vector-map" }
      for(kind in listOf("style-day","style-night")) {
        val style=members.single { it.kind==kind }
        val template=path(dir,style.path).inputStream().use { bounded(it,MAX_MANIFEST).toString(Charsets.UTF_8) }
        val j=JSONObject(template);val sources=j.getJSONObject("sources")
        require(j.getInt("version")==8 && sources.length()==1)
        val source=sources.getJSONObject("region")
        require(source.getString("type")=="vector" && source.getString("url")=="pmtiles://file:///__BUSHMESH_VERIFIED_ROOT__/"+vector.path)
        require(j.getString("glyphs")=="file:///__BUSHMESH_VERIFIED_ROOT__/glyphs/{fontstack}/{range}.pbf")
        require(j.getString("sprite")=="file:///__BUSHMESH_VERIFIED_ROOT__/sprites/bushmesh")
        require(!template.contains("http:",true) && !template.contains("https:",true))
      }
      val names=members.map { it.path }.toSet()
      require(names.containsAll(listOf("glyphs/Noto Sans Regular/0-255.pbf","sprites/bushmesh.json","sprites/bushmesh.png","sprites/bushmesh@2x.json","sprites/bushmesh@2x.png")))
    }
  }
  private fun generation(j: JSONObject): Generation {
    val g=Generation(j.getString("name"),j.getString("sha"),number(j,"at"))
    require(generationPattern.matches(g.name) && hashPattern.matches(g.sha) && g.at>0);return g
  }
  private fun json(g: Generation)=JSONObject().put("name",g.name).put("sha",g.sha).put("at",g.at)
  private fun readPointer(folder: File): Pointer? = try {
    val a=AtomicFile(path(folder,"current"))
    val j=a.openRead().use { JSONObject(bounded(it,4096).toString(Charsets.UTF_8)) }
    Pointer(generation(j.getJSONObject("current")),j.optJSONObject("previous")?.let { generation(it) })
  } catch(_: Exception){null}
  private fun writePointer(folder: File,pointer: Pointer) {
    val a=AtomicFile(path(folder,"current"));val j=JSONObject().put("current",json(pointer.current))
    pointer.previous?.let { j.put("previous",json(it)) }
    val out=a.startWrite()
    try {out.write(j.toString().toByteArray(Charsets.UTF_8));a.finishWrite(out)}
    catch(e: Exception){a.failWrite(out);throw e}
    syncDir(folder)
    check(readPointer(folder)==pointer) { "Regional pointer publication failed" }
  }
  private fun verified(folder: File,g: Generation,expectedId: String,routingQualification: Boolean): Active {
    val dir=path(folder,g.name);require(dir.isDirectory)
    val raw=path(dir,"manifest.json").inputStream().use { bounded(it,MAX_MANIFEST) }
    require(sha(raw)==g.sha)
    val m=decode(raw,routingQualification);require(m.id==expectedId)
    for(c in m.components)verifyFile(path(dir,c.path),c)
    formatCheck(dir,m);return Active(folder,dir,m,g)
  }
  private fun clean(folder: File,p: Pointer) {
    val keep=setOf(p.current.name,p.previous?.name)
    for(f in folder.listFiles().orEmpty()) {
      if(f.name.startsWith(".stage-") || (generationPattern.matches(f.name) && f.name !in keep && leases.values.none { it.directory==f })) {
        if(f.canonicalPath==f.absolutePath)f.deleteRecursively()
      }
    }
  }
  private fun receipt(a: Active)=Receipt(a.manifest.id,a.manifest.version,a.generation.sha,a.generation.at,a.manifest.components)

  /** A caller supplies streams, not arbitrary installed paths. All declared bytes are verified.
   * Review must occur outside this class and is not publisher authentication. */
  @Synchronized fun install(filesDir: File,raw: ByteArray,approvedManifestSha: String,reviewConfirmed: Boolean,storageBudgetBytes: Long=Long.MAX_VALUE,routingQualification: Boolean=false,open: (String)->InputStream): Receipt {
    require(reviewConfirmed && hashPattern.matches(approvedManifestSha) && raw.size<=MAX_MANIFEST && sha(raw)==approvedManifestSha)
    val m=decode(raw,routingQualification);val folder=packageFolder(filesDir,m.id);require(folder.isDirectory || folder.mkdirs())
    // Persist newly created directory entries before publishing a generation.
    syncDir(folder.parentFile ?: error("regional root"))
    syncDir(filesDir.canonicalFile)
    val before=readPointer(folder);if(before!=null)clean(folder,before)
    else folder.listFiles().orEmpty().filter { it.name.startsWith(".stage-") && it.canonicalPath==it.absolutePath }.forEach { it.deleteRecursively() }
    require(minOf(folder.usableSpace,storageBudgetBytes)>=m.components.sumOf { it.bytes }+raw.size+RESERVE) { "Insufficient regional staging storage" }
    val uuid=UUID.randomUUID().toString();val stage=path(folder,".stage-"+uuid);val gen=Generation("g-"+uuid,approvedManifestSha,System.currentTimeMillis())
    val target=path(folder,gen.name);require(stage.mkdir())
    try {
      for(c in m.components)copy(open(c.path),path(stage,c.path),c)
      FileOutputStream(path(stage,"manifest.json")).use { it.write(raw);it.fd.sync() }
      formatCheck(stage,m)
      // Durable nested directories before generation rename; pointer commit is last.
      stage.walkBottomUp().filter { it.isDirectory }.forEach { syncDir(it) }
      require(stage.renameTo(target));syncDir(folder)
      val p=Pointer(gen,before?.current)
      writePointer(folder,p)
      clean(folder,p)
      return receipt(Active(folder,target,m,gen))
    } catch(e: Exception){stage.deleteRecursively();throw e}
  }

  /** Re-read and rehash active generation on acquisition, including after process restart.
   * A native owner must close the lease only AFTER the map/database reader has been destroyed. */
  @Synchronized fun acquire(filesDir: File,id: String,routingQualification: Boolean=false): Lease? {
    return try {
      val folder=packageFolder(filesDir,id);val p=readPointer(folder)?:return null
      val a=verified(folder,p.current,id,routingQualification);clean(folder,p)
      val token=UUID.randomUUID().toString();leases[token]=a;Lease(token,receipt(a),a.manifest)
    } catch(_: Exception){null}
  }
  @Synchronized fun restorePrevious(filesDir: File,id: String,routingQualification: Boolean=false): Boolean {
    return try {
    val folder=packageFolder(filesDir,id);val p=readPointer(folder)?:return false
    val previous=p.previous?:return false
    verified(folder,previous,id,routingQualification)
    val next=Pointer(previous,null);writePointer(folder,next);clean(folder,next);true
    } catch(_: Exception){false}
  }
  @Synchronized private fun resolve(token: String,id: String): File {
    val a=requireNotNull(leases[token]) { "Released regional resource handle" }
    val c=a.manifest.components.single { it.id==id }
    return path(a.directory,c.path)
  }
  @Synchronized private fun release(token: String) {
    val a=leases.remove(token)?:return
    readPointer(a.packageFolder)?.let { clean(a.packageFolder,it) }
  }
  @Synchronized fun remove(filesDir: File,id: String): Boolean {
    val folder=packageFolder(filesDir,id)
    if(leases.values.any { it.packageFolder==folder })return false
    if(folder.exists())return folder.deleteRecursively()
    return true
  }
  /** Canonical renderer-facing values; styles and files belong to the same live lease.
   * No React Native registration, network source or production activation here. */
  internal data class RenderResources(val packId: String,val version: String,val handleId: String,
    val manifestSha256: String,val layerProfile: String,val dayStyle: String,val nightStyle: String,
    val bounds: Bounds,val minZoom: Int,val maxZoom: Int,val attribution: String,
    val feasibilityOnly: Boolean = true)

  /** Shape deliberately matches Worker 3's RoutingGraphLease. No JS path input.
   * Only the qualification entry point can acquire routing generations today. */
  internal class RoutingResources internal constructor(private val lease: Lease): Closeable {
    val packageId get()=lease.receipt.packageId
    val manifestSha256 get()=lease.receipt.manifestSha256
    val graphSha256 get()=RegionalRoutingInspection.GRAPH_SHA
    val engineCommit get()=RegionalRoutingInspection.ENGINE_COMMIT
    val graph get()=lease.file(lease.manifest.components.single { it.kind=="routing-graph" }.id)
    val config get()=lease.file(lease.manifest.components.single { it.kind=="routing-config" }.id)
    val coverage get()=lease.manifest.coverage.single { it.capability=="routing" }.bounds
    override fun close()=lease.close()
  }
  internal fun acquireRoutingForQualification(filesDir: File,packageId: String): RoutingResources {
    val lease=checkNotNull(acquire(filesDir,packageId,routingQualification=true)) { "GRAPH_MISSING_OR_INVALID" }
    try {
      require(lease.manifest.coverage.any { it.capability=="routing" })
      return RoutingResources(lease)
    } catch(e: Throwable){lease.close();throw e}
  }

  internal class Lease internal constructor(val handleId: String,val receipt: Receipt,val manifest: Manifest): Closeable {
    fun file(componentId: String): File = resolve(handleId,componentId)
    fun localStyle(componentKind: String): String {
      require(componentKind=="style-day" || componentKind=="style-night")
      val style=manifest.components.single { it.kind==componentKind }
      val f=file(style.id)
      // Styles were hash and source-graph checked before the handle was granted.
      val root=f.parentFile?:error("style root")
      require(style.path==f.name)
      return f.inputStream().use { bounded(it,MAX_MANIFEST).toString(Charsets.UTF_8) }
        .replace("/__BUSHMESH_VERIFIED_ROOT__",root.absolutePath)
    }
    fun renderResources(): RenderResources {
      val coverage=manifest.coverage.single { it.capability=="map" }
      val day=localStyle("style-day");val night=localStyle("style-night")
      for(style in listOf(day,night)) {
        val layers=JSONObject(style).getJSONArray("layers")
        val sourceLayers=(0 until layers.length()).map { layers.getJSONObject(it).optString("source-layer") }.toSet()
        require(sourceLayers.containsAll(setOf("transportation","transportation_name","place","poi","water"))) {
          "Unqualified vector semantic layer profile"
        }
      }
      // Worker 1's public camera uses a 256px Mercator convention.
      return RenderResources(receipt.packageId,receipt.packageVersion,handleId,receipt.manifestSha256,
        "openmaptiles",day,night,coverage.bounds,requireNotNull(coverage.minZoom)+1,
        requireNotNull(coverage.maxZoom)+1,manifest.attribution)
    }
    override fun close()=release(handleId)
  }
}
