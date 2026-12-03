package com.bushmeshmain.regional

import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import java.io.File
import java.text.Normalizer
import java.util.Locale

/** Local-only, verified-handle search. The B-tree implementation never requires FTS5. */
internal object RegionalDestinationSearch {
  internal data class Destination(val id: String,val name: String,val category: String,val latitude: Double,val longitude: Double,
    val locality: String?,val locationKind: String,val access: String)
  private fun open(file: File)=SQLiteDatabase.openDatabase(file.absolutePath,null,SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS)
  fun probeFts5(): Boolean = SQLiteDatabase.create(null).use { db ->
    try {db.execSQL("CREATE VIRTUAL TABLE fts5_probe USING fts5(name)");true}
    catch(_: SQLiteException){false}
  }
  fun validateDatabase(file: File,coverage: RegionalPackageStore.Coverage) {
    open(file).use { db ->
      require(db.version==1)
      val values=mutableMapOf<String,String>()
      db.rawQuery("SELECT key,value FROM metadata",null).use { c -> while(c.moveToNext())values[c.getString(0)]=c.getString(1) }
      require(values["schema"]=="1" && values["sourceDatasetId"]==coverage.datasetId &&
        values["sourceDatasetVersion"]==coverage.datasetVersion && values["indexType"]=="btree-token-prefix")
      db.rawQuery("PRAGMA quick_check",null).use { c -> require(c.moveToFirst() && c.getString(0)=="ok" && !c.moveToNext()) }
      db.rawQuery("SELECT id FROM destinations LIMIT 1",null).use { require(it.moveToFirst()) }
    }
  }
  private fun normalize(s: String): String = Regex("[\\p{L}\\p{N}]+").findAll(
    Normalizer.normalize(s.lowercase(Locale.ROOT),Normalizer.Form.NFKD).replace(Regex("\\p{M}+"),""))
    .joinToString(" ") { it.value }
  fun search(lease: RegionalPackageStore.Lease,query: String,categories: Set<String> = emptySet(),limit: Int=20): List<Destination> {
    require(query.length<=240 && limit in 1..100 && categories.size<=16)
    val coverage=lease.manifest.coverage.single { it.capability=="search" }
    val component=lease.manifest.components.single { it.id in coverage.ids && it.kind=="destination-search" }
    val normalized=normalize(query);val tokens=normalized.split(' ').filter { it.isNotEmpty() }.distinct()
    if(tokens.isEmpty() || tokens.size>8)return emptyList()
    val args=mutableListOf<String>()
    val maxChar=String(Character.toChars(0x10ffff))
    val matching=tokens.joinToString(" INTERSECT ") { t ->
      args.add(t);args.add(t+maxChar)
      "SELECT destination_id FROM search_terms WHERE term>=? AND term<?"
    }
    val filter=if(categories.isEmpty())"" else {
      args.addAll(categories.sorted());" WHERE d.category IN ("+categories.joinToString(",") { "?" }+")"
    }
    args.add(normalized);args.add(limit.toString())
    val sql="SELECT d.id,d.name,d.category,d.latitude,d.longitude,d.locality,d.location_kind,d.access FROM destinations d JOIN ("+
      matching+") m ON m.destination_id=d.id"+filter+" ORDER BY CASE WHEN d.normalized_name=? THEN 0 ELSE 1 END,d.name,d.id LIMIT ?"
    return open(lease.file(component.id)).use { db ->
      db.rawQuery(sql,args.toTypedArray()).use { c ->
        val rows=mutableListOf<Destination>()
        while(c.moveToNext())rows.add(Destination(c.getString(0),c.getString(1),c.getString(2),c.getDouble(3),c.getDouble(4),if(c.isNull(5))null else c.getString(5),c.getString(6),c.getString(7)))
        rows
      }
    }
  }
}
