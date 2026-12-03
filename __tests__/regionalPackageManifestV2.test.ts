import {declaredCapability,validateRegionalManifest,validRegionalPath,type RegionalPackageManifestV2} from '../src/maps/regions/regionalPackageManifest';
import {parseDestinationCoordinate} from '../src/maps/search/offlineDestinationTypes';
const hash='a'.repeat(64);
function manifest(): RegionalPackageManifestV2 {
  return {schemaVersion:2,packageId:'test-region-v2',regionId:'vic-high-country',packageVersion:'v1',createdAtUtc:'2026-12-03T00:00:00Z',
    sourceSnapshots:[{sourceId:'osm-test',provider:'OSM',sourceUrl:'https://example.org/raw',datasetVersion:hash,acquiredAtUtc:'2026-12-03T00:00:00Z',sha256:hash,expectedBytes:10,licenseId:'ODbL-1.0',licenseUrl:'https://www.openstreetmap.org/copyright',attribution:'OSM'}],
    components:[{componentId:'search',kind:'destination-search',relativePath:'destinations.sqlite',format:'sqlite',formatVersion:'1',expectedBytes:12,sha256:hash,required:true,sourceSnapshotIds:['osm-test'],compatibility:{contractId:'destination-search',contractVersion:'2'}}],
    coverage:[{capability:'search',componentIds:['search'],bounds:{west:146.05,south:-37.55,east:147.65,north:-36.65},datasetId:'osm-test',datasetVersion:hash,detailLevel:'regional'}],compatibility:{packageContractVersion:2,minimumReaderVersion:2},attribution:['OSM']};
}
test('search coverage does not establish map, terrain or routing availability',()=>{
  const m=manifest();validateRegionalManifest(m);
  const receipt={packageId:m.packageId,packageVersion:m.packageVersion,manifestSha256:hash,verifiedAtMs:1,trust:'operator-reviewed' as const,components:[{componentId:'search',bytes:12,sha256:hash}]};
  expect(declaredCapability(m,receipt,'search')).toBe('partial');
  for(const capability of ['map','routing','terrain'] as const)expect(declaredCapability(m,receipt,capability)).toBe('not-installed');
  expect(declaredCapability(m,{...receipt,components:[]},'search')).toBe('incompatible');
});
test('rejects traversal, duplicate paths, incorrect dataset and excessive aggregate bytes',()=>{
  for(const p of ['../region','/region','a/../b','a//b','a\\b','manifest.json'])expect(validRegionalPath(p)).toBe(false);
  const m=manifest();m.components[0].expectedBytes=512*1024*1024+1;expect(()=>validateRegionalManifest(m)).toThrow();
  const n=manifest();n.coverage[0].datasetVersion='wrong';expect(()=>validateRegionalManifest(n)).toThrow();
  const o=manifest();o.components.push({...o.components[0],componentId:'search2'});expect(()=>validateRegionalManifest(o)).toThrow();
});
test('coordinate parsing is independent of installed data',()=>{
  expect(parseDestinationCoordinate('-37.053,146.088')).toEqual({latitude:-37.053,longitude:146.088});
  expect(parseDestinationCoordinate('146.088,-37.053')).toBeNull();
  expect(parseDestinationCoordinate('NaN,2')).toBeNull();
});
