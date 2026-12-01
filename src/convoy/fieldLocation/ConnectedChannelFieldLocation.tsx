import React, {useEffect} from 'react';
import {useChatManagement} from '../../radio/chatManagement/useChatManagement';
import {useOperationalFieldTracking} from './useOperationalFieldTracking';
import type {FieldChannelPosition} from '../../maps/fieldChannelPositionAdapter';

/** The legacy diagnostic screen uses the same exact-scope consent path.
 * There is no redacted-slot-only transmission fallback. */
export function ConnectedChannelFieldLocation({onPositions}: {
  onPositions: (positions: FieldChannelPosition[]) => void;
}): React.JSX.Element {
  const management = useChatManagement();
  const tracking = useOperationalFieldTracking(management, !management.busy && !management.radioBusy);
  useEffect(() => {onPositions(tracking.positions);}, [onPositions, tracking.positions]);
  useEffect(() => () => {onPositions([]);}, [onPositions]);
  return tracking.panel;
}
