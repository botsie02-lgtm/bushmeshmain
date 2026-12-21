#!/usr/bin/env python3
"""Restore byte-identical accepted Australia raster from the qualified
Worker 1.1 APK. Regional standalone MBTiles are not present and not forged."""
from pathlib import Path
from zipfile import ZipFile
import hashlib, json, sqlite3, sys
apk, destination = map(Path, sys.argv[1:])
expected_apk = 'c365171a8b8c404671a07631d2e6064a0bdb3d48a59aeee87611bd0d2698da6a'
with apk.open('rb') as source:
    assert hashlib.file_digest(source,'sha256').hexdigest()==expected_apk
assert apk.stat().st_size==141349449
targets = {
'australia.mbtiles':('052af46c30144dce3abfcb4473c2a47240765afe1af9ce42808ab75b1b74b7ad',3080192),
'australia.manifest.json':('358050ff52a36156ecd54c395b77f641b9bde113d463ff806af4c7dc62e8a08b',523),
'regions.json':('6d906c9c2d7ad23723d7e96c74f2d58cb43ecfb0ce125a7644c7597b66628760',1380)}
destination.mkdir(parents=True,exist_ok=False)
with ZipFile(apk) as source:
    for name,(digest,size) in targets.items():
        member='assets/bushmesh-maps/'+name
        assert source.getinfo(member).file_size==size
        data=source.read(member)
        assert len(data)==size and hashlib.sha256(data).hexdigest()==digest
        (destination/name).write_bytes(data)
manifest=json.loads((destination/'australia.manifest.json').read_text())
assert manifest['id']=='bushmesh-au-builtin-v1'
assert manifest['sha256']==targets['australia.mbtiles'][0]
regions=json.loads((destination/'regions.json').read_text())
assert len(regions)==2
expected=[
('melbourne','bushmesh-melbourne-region-v1','551d789d960a27d58308c0720388afe37fa4cfaafd4e9a158ef18ab885ded997',90525696),
('high-country','bushmesh-vic-high-country-v1','9058991c435b30164428f0f03614b1d62ee1a294b1cfe9d2c3afbfecc6332993',24162304)]
for entry,(name,identity,sha,size) in zip(regions,expected):
    assert entry['id']==identity and entry['sha256']==sha and entry['expectedBytes']==size
    assert entry['format']=='mbtiles' and entry['tileSize']==256
    (destination/(name+'.manifest.json')).write_text(json.dumps(entry,indent=2)+'\n')
    assert not (destination/(name+'.mbtiles')).exists()
(destination/'australia.sha256').write_text(targets['australia.mbtiles'][0]+'  australia.mbtiles\n')
(destination/'ACCEPTED-MAP-SOURCE.txt').write_text(
  'Original accepted source 1d6685c96673780b9cf42a9c21a4b4a132b70bc2 run 46351522554; '
  'byte-identical national raster recovered from accepted Worker 1.1 APK '
  'c365171a8b8c404671a07631d2e6064a0bdb3d48a59aeee87611bd0d2698da6a '
  'run 47990709136 artifact 16138330996. '
  'Regional Melbourne and High Country raster MBTiles not present: reference manifest only.\n')
with sqlite3.connect((destination/'australia.mbtiles').resolve().as_uri()+'?mode=ro',uri=True) as db:
    assert db.execute('PRAGMA integrity_check').fetchone()==('ok',)
    assert db.execute('SELECT COUNT(*) FROM tiles').fetchone()[0]==1721
print('ACCEPTED_AUSTRALIA_RASTER_RECOVERED_FROM_QUALIFIED_APK sha256='+targets['australia.mbtiles'][0]+' tiles=1721')
print('REGIONAL_RASTER_REFERENCE_ONLY Melbourne and High Country MBTiles not recovered')
