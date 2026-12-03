import type {MapBounds} from '../offlineMapPacks';

export const REGIONAL_MAX_BYTES = 512 * 1024 * 1024;
export const REGIONAL_MAX_MANIFEST_BYTES = 1024 * 1024;
export type GeographicCapability = 'map' | 'terrain' | 'search' | 'routing';
export type RegionalComponentKind = 'vector-map' | 'terrain-dem' | 'contours' |
  'destination-search' | 'routing-graph' | 'routing-config' | 'style-day' | 'style-night' |
  'glyphs' | 'sprites' | 'license-notices' | 'provenance';

export interface GeographicSourceSnapshotV2 {
  sourceId: string; provider: string; sourceUrl: string; datasetVersion: string;
  dataTimestampUtc?: string; acquiredAtUtc: string; sha256: string;
  expectedBytes: number; licenseId: string; licenseUrl: string; attribution: string;
}
export interface RegionalComponentV2 {
  componentId: string; kind: RegionalComponentKind; relativePath: string;
  format: string; formatVersion: string; expectedBytes: number; sha256: string;
  required: boolean; sourceSnapshotIds: string[];
  compatibility: {contractId: string; contractVersion: string};
}
export interface RegionalCoverageV2 {
  capability: GeographicCapability; componentIds: string[]; bounds: MapBounds;
  coverageGeometryId?: string; datasetId: string; datasetVersion: string;
  minZoom?: number; maxZoom?: number; detailLevel: 'overview' | 'regional' | 'detailed';
}
export interface RegionalPackageManifestV2 {
  schemaVersion: 2; packageId: string; regionId: string; packageVersion: string;
  createdAtUtc: string; sourceSnapshots: GeographicSourceSnapshotV2[];
  components: RegionalComponentV2[]; coverage: RegionalCoverageV2[];
  compatibility: {packageContractVersion: number; minimumReaderVersion: number};
  attribution: string[];
  routingCompatibility?: {engineId: 'valhalla-mobile'; engineVersion: '0.6.6/3.9.2'; engineCommit: string};
}
export interface VerifiedRegionalPackageReceipt {
  packageId: string; packageVersion: string; manifestSha256: string; verifiedAtMs: number;
  trust: 'bundled' | 'publisher-signed' | 'operator-reviewed';
  components: Array<{componentId: string; bytes: number; sha256: string}>;
}
export interface VerifiedRenderPackage {
  packId: string; layerProfile: 'tippecanoe' | 'openmaptiles'; version: string; handleId: string; manifestSha256: string;
  dayStyle: string; nightStyle: string; bounds: MapBounds;
  minZoom: number; maxZoom: number; attribution: string; feasibilityOnly: true;
}
const kinds = new Set<RegionalComponentKind>(['vector-map','terrain-dem','contours','destination-search','routing-graph','routing-config','style-day','style-night','glyphs','sprites','license-notices','provenance']);
const capabilityKind: Record<GeographicCapability, RegionalComponentKind> = {
  map: 'vector-map', terrain: 'terrain-dem', search: 'destination-search', routing: 'routing-graph',
};
function requireValid(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error('Invalid regional package: '+message);
}
const sha = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,127}$/.test(v);
const str = (v: unknown, limit=240): v is string => typeof v === 'string' && v.length > 0 && v.length <= limit && !/[\x00-\x1f\x7f]/.test(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const timestamp = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v));
export function validRegionalPath(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 240 && /^[A-Za-z0-9._ /@-]+$/.test(v) &&
    v.split('/').every(p => p.length>0 && p!=='.' && p!=='..') &&
    !['manifest.json','current','current.bak'].includes(v.toLowerCase());
}
export function validateRegionalManifest(raw: unknown): asserts raw is RegionalPackageManifestV2 {
  requireValid(raw && typeof raw === 'object', 'object required');
  const m = raw as RegionalPackageManifestV2;
  requireValid(m.schemaVersion === 2 && id(m.packageId) && id(m.regionId) && str(m.packageVersion,120) && timestamp(m.createdAtUtc), 'identity');
  requireValid(m.compatibility?.packageContractVersion === 2 && positive(m.compatibility.minimumReaderVersion) && m.compatibility.minimumReaderVersion <= 2,'reader compatibility');
  requireValid(Array.isArray(m.sourceSnapshots) && m.sourceSnapshots.length>0 && m.sourceSnapshots.length<=64,'source count');
  const sources = new Map<string, GeographicSourceSnapshotV2>();
  for (const s of m.sourceSnapshots) {
    requireValid(s && id(s.sourceId) && !sources.has(s.sourceId) && sha(s.sha256) && positive(s.expectedBytes) &&
      str(s.provider) && str(s.datasetVersion) && timestamp(s.acquiredAtUtc) && (!s.dataTimestampUtc || timestamp(s.dataTimestampUtc)) &&
      str(s.sourceUrl,2048) && s.sourceUrl.startsWith('https://') && str(s.licenseId) &&
      str(s.licenseUrl,2048) && s.licenseUrl.startsWith('https://') && str(s.attribution,2048),'source record');
    sources.set(s.sourceId,s);
  }
  requireValid(Array.isArray(m.components) && m.components.length>0 && m.components.length<=1024,'component count');
  const components = new Map<string, RegionalComponentV2>(), paths = new Set<string>();
  let total=0;
  for (const c of m.components) {
    requireValid(c && str(c.componentId) && !components.has(c.componentId) && kinds.has(c.kind) &&
      validRegionalPath(c.relativePath) && !paths.has(c.relativePath.toLowerCase()) && positive(c.expectedBytes) &&
      sha(c.sha256) && typeof c.required==='boolean' && str(c.format) && str(c.formatVersion) &&
      c.compatibility?.contractId===c.kind && c.compatibility.contractVersion==='2' &&
      Array.isArray(c.sourceSnapshotIds) && c.sourceSnapshotIds.every(s=>sources.has(s)),'component record');
    total+=c.expectedBytes;
    requireValid(total<=REGIONAL_MAX_BYTES,'aggregate storage ceiling');
    components.set(c.componentId,c);paths.add(c.relativePath.toLowerCase());
  }
  requireValid(Array.isArray(m.coverage) && m.coverage.length>0 && m.coverage.length<=16,'coverage count');
  for (const c of m.coverage) {
    requireValid(c && Object.prototype.hasOwnProperty.call(capabilityKind,c.capability) && Array.isArray(c.componentIds) &&
      c.componentIds.length>0 && new Set(c.componentIds).size===c.componentIds.length && c.componentIds.every(i=>components.has(i)) &&
      c.componentIds.some(i=>components.get(i)?.kind===capabilityKind[c.capability]) &&
      sources.get(c.datasetId)?.datasetVersion===c.datasetVersion && ['overview','regional','detailed'].includes(c.detailLevel),'coverage identity');
    const b=c.bounds;
    requireValid(b && [b.west,b.east,b.south,b.north].every(Number.isFinite) && b.west>=-180 && b.east<=180 && b.west<b.east &&
      b.south>=-85.05112878 && b.north<=85.05112878 && b.south<b.north,'coverage bounds');
    if(c.capability==='routing') {
      const members=c.componentIds.map(i=>components.get(i)!);
      requireValid(members.filter(i=>i.kind==='routing-graph').length===1 && members.filter(i=>i.kind==='routing-config').length===1 &&
        m.routingCompatibility?.engineId==='valhalla-mobile' && m.routingCompatibility.engineVersion==='0.6.6/3.9.2' &&
        /^[a-f0-9]{40}$/.test(m.routingCompatibility.engineCommit),'routing graph/config compatibility');
    }
    if(c.capability==='map') {
      requireValid(Number.isInteger(c.minZoom) && Number.isInteger(c.maxZoom) && c.minZoom!>=0 && c.maxZoom!<=22 && c.minZoom!<=c.maxZoom!,'zoom');
      for (const kind of ['style-day','style-night','glyphs','sprites'] as const)
        requireValid(c.componentIds.some(i=>components.get(i)?.kind===kind),'missing map resource '+kind);
    }
  }
  requireValid(Array.isArray(m.attribution) && m.attribution.length>0 && m.attribution.length<=64 && m.attribution.every(v=>str(v,2048)),'attribution');
}
export function decodeRegionalManifest(raw: string): RegionalPackageManifestV2 {
  // Conservative UTF-16 upper bound, native also enforces exact UTF-8 bytes.
  requireValid(raw.length>0 && raw.length<=REGIONAL_MAX_MANIFEST_BYTES/4,'manifest length');
  const m: unknown=JSON.parse(raw);validateRegionalManifest(m);return m;
}
/** Receipt + declared coverage never proves actual renderer or graph availability. */
export function declaredCapability(m: RegionalPackageManifestV2, r: VerifiedRegionalPackageReceipt | null,
  capability: GeographicCapability): 'not-installed' | 'incompatible' | 'partial' {
  const coverage=m.coverage.filter(c=>c.capability===capability);
  if (!coverage.length || !r) return 'not-installed';
  if (r.packageId!==m.packageId || r.packageVersion!==m.packageVersion || !sha(r.manifestSha256)) return 'incompatible';
  const verified=new Map(r.components.map(c=>[c.componentId,c]));
  return coverage.some(c=>c.componentIds.every(i=>{
    const expected=m.components.find(x=>x.componentId===i),actual=verified.get(i);
    return expected && actual && actual.bytes===expected.expectedBytes && actual.sha256===expected.sha256;
  }))?'partial':'incompatible';
}
