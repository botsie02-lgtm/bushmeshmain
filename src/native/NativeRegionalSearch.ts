import {NativeModules, Platform} from 'react-native';
export type NativeDestination = {id: string; name: string; category: string; latitude: number; longitude: number;
  locality: string | null; locationKind: string; access: string; datasetId: string; datasetVersion: string};
type SearchModule = {readiness(): Promise<string>; search(query: string): Promise<string>};
const manifest = '8255d1c073f6ad5fb526f5d66cfc42b1eabd0e5298a4dc994b78418a8678f152';
export function createRegionalSearchPort() {
  const native = NativeModules.BushMeshRegionalSearch as SearchModule | undefined;
  if (Platform.OS !== 'android' || !native) return null;
  return {
    async ready(): Promise<boolean> {
      const result = JSON.parse(await native.readiness());
      return result.ready === true && result.manifestSha256 === manifest;
    },
    async search(query: string): Promise<NativeDestination[]> {
      if (!query.trim() || query.length > 240) return [];
      const raw = await native.search(query);
      if (typeof raw !== 'string' || raw.length > 262144) throw new Error('Invalid search response');
      const result = JSON.parse(raw);
      if (result.manifestSha256 !== manifest || !Array.isArray(result.rows) || result.rows.length > 20) throw new Error('Invalid search dataset');
      return result.rows.filter((row: NativeDestination) => !!row && typeof row.id === 'string' && typeof row.name === 'string' &&
        typeof row.category === 'string' && Number.isFinite(row.latitude) && Math.abs(row.latitude) <= 85.05112878 &&
        Number.isFinite(row.longitude) && Math.abs(row.longitude) <= 180 && typeof row.datasetId === 'string' &&
        typeof row.datasetVersion === 'string' && typeof row.locationKind === 'string' && typeof row.access === 'string');
    },
  };
}
