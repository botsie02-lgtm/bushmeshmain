import {NativeModules, Platform} from 'react-native';
import type {BushMeshRouteRequest} from '../navigation/offlineRouting';
import {validateRouteRequest} from '../navigation/offlineRouting';
import {OfflineRoutingError, type NativeRoutingReadiness, type ValhallaNativeRoutingPort} from '../navigation/valhallaOfflineEngine';

type RoutingModule = {
  readiness(): Promise<string>;
  route(requestJson: string): Promise<string>;
  cancelDelivery(): Promise<'delivery-invalidated'>;
  releaseGraph(): Promise<string>;
};
export function createNativeRoutingPort(): ValhallaNativeRoutingPort | null {
  const module = NativeModules.BushMeshOfflineRouting as RoutingModule | undefined;
  if (Platform.OS !== 'android' || !module) {
    return null;
  }
  return {
    async readiness(): Promise<NativeRoutingReadiness> {
      try {
        return JSON.parse(await module.readiness());
      } catch (error) {
        const code = (error as {code?: string})?.code;
        if (code === 'GRAPH_MISSING' || code === 'GRAPH_CORRUPT' || code === 'GRAPH_INCOMPATIBLE') {
          return {state: code === 'GRAPH_MISSING' ? 'graph-missing' : code === 'GRAPH_CORRUPT' ? 'graph-corrupt' : 'graph-incompatible',
            engineCommit: 'a919bb6b64d61d12f79ea5466d5cf599a39714ad', graphSha256: null};
        }
        throw error;
      }
    },
    async route(request: BushMeshRouteRequest): Promise<unknown> {
      validateRouteRequest(request);
      // Explicit fields only, never pass arbitrary native options.
      const payload = JSON.stringify({start:request.start,destination:request.destination,via:request.via,profile:request.profile,avoid:request.avoid});
      const result = await module.route(payload);
      if (typeof result !== 'string' || result.length > 32000000) {
        throw new OfflineRoutingError('INVALID_RESPONSE','Native route response exceeds bound.');
      }
      return JSON.parse(result);
    },
    cancelDelivery: () => module.cancelDelivery(),
    async releaseGraph():Promise<void>{
      const result=JSON.parse(await module.releaseGraph());
      if(result.state!=='released')throw new OfflineRoutingError('INTERNAL_ERROR','Graph release did not settle.');
    },
  };
}
