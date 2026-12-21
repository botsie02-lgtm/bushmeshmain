import React, {useEffect, useMemo} from 'react';
import {useLocationSession} from './LocationSessionContext';
import {RouteSessionProvider, useRouteSession} from './RouteSessionContext';
import {PlannedRouteDraftProvider} from './PlannedRouteDraftContext';
import {NavigationSpeechProvider} from './NavigationSpeechContext';
import {createNativeRoutingPort} from '../native/NativeOfflineRouting';
import {ValhallaOfflineRouteEngine} from '../navigation/valhallaOfflineEngine';
import type {SelectedPositionV2} from '../location/positionSourceContracts';

export function navigationInput(selected: SelectedPositionV2 | null | undefined) {
  return {observation: selected?.live ?? null, navigationEligible:
    selected?.state === 'live' && selected.activeSource === 'android-gps'};
}

function NativeRoutingOwner() {
  const {attachEngine} = useRouteSession();
  useEffect(() => {
    const port = createNativeRoutingPort();
    if (!port) return;
    const engine = new ValhallaOfflineRouteEngine(port);
    let current = true;
    void engine.isReady().then(ready => {if (current && ready) attachEngine(engine);}).catch(() => undefined);
    return () => {current = false; attachEngine(null);};
  }, [attachEngine]);
  return null;
}

export function CanonicalRouteSessionProvider({children}: {children: React.ReactNode}) {
  const {selectedPosition} = useLocationSession();
  const input = useMemo(() => navigationInput(selectedPosition), [selectedPosition]);
  return <RouteSessionProvider navigationEligibility={input}><NativeRoutingOwner /><NavigationSpeechProvider><PlannedRouteDraftProvider>{children}</PlannedRouteDraftProvider></NavigationSpeechProvider></RouteSessionProvider>;
}
