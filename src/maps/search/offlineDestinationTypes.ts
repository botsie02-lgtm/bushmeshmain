export type DestinationCategory = 'town'|'suburb'|'locality'|'road'|'track'|'campsite'|'hut'|'fuel'|'parking'|'peak'|'water'|'poi'|'coordinate';
export interface OfflineDestination {
  id: string; name: string; category: DestinationCategory; latitude: number; longitude: number;
  locality?: string; regionId: string; sourceDatasetId: string; sourceDatasetVersion: string;
  locationKind: 'mapped-point'|'representative-point'|'user-coordinate'; access?: 'public'|'restricted'|'unknown';
}
/** Explicit latitude, longitude order. Reject ambiguous swapped, malformed and non-finite inputs. */
export function parseDestinationCoordinate(query: string): {latitude:number;longitude:number}|null {
  const m=/^\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*[,;]\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/.exec(query);
  if(!m) return null;
  const latitude=Number(m[1]),longitude=Number(m[2]);
  return Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180?{latitude,longitude}:null;
}
