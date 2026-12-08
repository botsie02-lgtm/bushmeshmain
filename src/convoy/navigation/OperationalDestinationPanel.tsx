import React, {useEffect, useMemo, useState} from 'react';
import {Keyboard, Switch, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {ActiveDrivingGuidance, DestinationSheet, OfflineDestinationSearch, PositionIndicator, RoutePreview} from '../navigationUI/NavigationPresentation';
import {projectCoordinateEntry, projectPosition} from '../navigationUI/presentationAdapters';
import {parseDestinationCoordinate} from '../../maps/search/offlineDestinationTypes';
import type {MapCoordinate} from '../../maps/offlineMapPacks';
import {useLocationSession} from '../../state/LocationSessionContext';
import {useRouteSession} from '../../state/RouteSessionContext';
import {useNavigationSpeech} from '../../state/NavigationSpeechContext';
import {eligibleNavigationFix} from '../../navigation/navigationEligibility';
import {navigationInput} from '../../state/CanonicalRouteSessionProvider';
import {createRegionalSearchPort, type NativeDestination} from '../../native/NativeRegionalSearch';
import {colors} from '../../theme/colors';

type Selection = {coordinate: MapCoordinate; name: string | null; detail: string};
export function OperationalDestinationPanel({mapSelection, save, canSave, returnToMap}: {
  mapSelection: MapCoordinate | null; save: (coordinate: MapCoordinate) => Promise<boolean>; canSave: boolean; returnToMap: () => void;
}) {
  const route = useRouteSession();
  const speech = useNavigationSpeech();
  const {selectedPosition} = useLocationSession();
  const [selection, setSelection] = useState<Selection | null>(() => mapSelection ? {coordinate: mapSelection, name: null, detail: 'Selected map centre'} : null);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const searchPort = useMemo(createRegionalSearchPort, []);
  const [searchReady, setSearchReady] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [rows, setRows] = useState<NativeDestination[]>([]);
  useEffect(() => {
    let active = true;
    if (searchPort) void searchPort.ready().then(ready => {if (active) setSearchReady(ready);}).catch(() => undefined);
    return () => {active = false;};
  }, [searchPort]);
  useEffect(() => {
    let active = true;
    setRows([]);
    setSearchError(null);
    setSearching(!!searchQuery.trim() && searchReady);
    if (!searchPort || !searchReady || !searchQuery.trim()) return () => {active = false;};
    const timer = setTimeout(() => {
      void searchPort.search(searchQuery).then(next => {if (active) setRows(next);})
        .catch(() => {if (active) setSearchError('Verified offline search unavailable');})
        .finally(() => {if (active) setSearching(false);});
    }, 300);
    return () => {active = false; clearTimeout(timer);};
  }, [searchPort, searchReady, searchQuery]);
  useEffect(() => {
    if (mapSelection) setSelection({coordinate: mapSelection, name: null, detail: 'Selected map centre'});
  }, [mapSelection]);
  const fix = eligibleNavigationFix(navigationInput(selectedPosition), Date.now(), performance.now());
  const position = projectPosition(selectedPosition ?? null, fix);
  const capabilities = route.engineInfo ? {worksOffline: true, profiles: route.engineInfo.profiles, supportedAvoidances: route.engineInfo.avoidances} : null;
  const blocked = route.navigating ? 'End active navigation before selecting a new route' :
    route.status === 'planning' ? 'Route calculation in progress' :
    !route.engineInfo ? 'Verified offline routing graph unavailable' : !fix ? 'Fresh phone GPS required' : null;
  const parsed = projectCoordinateEntry(query, parseDestinationCoordinate);
  // Selection is independent of the search query and IME lifecycle. Commit
  // the actual row first, collapse results, and explicitly dismiss input.
  const selectDestination = (next: Selection) => {
    setSelection(next);
    setMessage('');
    setSearchQuery('');
    Keyboard.dismiss();
  };
  return <View style={{gap: 8}}>
    <PositionIndicator appearance="night" {...position} />
    <OfflineDestinationSearch appearance="night" query={searchQuery} onQueryChange={value => setSearchQuery(value.slice(0,240))}
      available={searchReady} unavailableReason="Verified High Country search data unavailable" searching={searching} error={searchError}
      rows={rows.map(row => ({key: row.id, title: row.name, detail: [row.category,row.locality,row.locationKind,'Access: '+row.access].filter(Boolean).join(' · '),
        select: {onPress: () => selectDestination({coordinate:{latitude:row.latitude,longitude:row.longitude},name:row.name,
          detail: row.locationKind+' · Access: '+row.access+' · High Country offline index'})}}))} />
    <Text style={{color: colors.textPrimary}}>Enter latitude, longitude</Text>
    <TextInput accessibilityLabel="Destination coordinates" value={query} onChangeText={setQuery}
      autoCorrect={false} maxLength={80} placeholder="-37.05, 146.09" placeholderTextColor={colors.textSecondary}
      style={{color: colors.textPrimary, borderColor: colors.border, borderWidth: 1, minHeight: 48, padding: 8}} />
    <TouchableOpacity testID="operational-select-coordinates" accessibilityRole="button" accessibilityLabel="Select entered coordinates"
      accessibilityState={{disabled: !parsed}} disabled={!parsed} onPress={() => {
        if (parsed) selectDestination({...parsed, detail: 'User-entered coordinate'});
      }} style={{minHeight: 48, justifyContent: 'center'}}>
      <Text style={{color: colors.textPrimary}}>Select entered coordinates</Text>
    </TouchableOpacity>
    {selection ? <View testID="operational-selected-destination"><DestinationSheet appearance="night" coordinate={selection.coordinate} name={selection.name}
      detail={selection.detail} navigationBlockedReason={blocked} navigate={{onPress: () => {
        if (!blocked && !route.navigating) void route.planTo(selection.coordinate);
      }}} save={{disabledReason: canSave ? null : 'Waypoint storage unavailable', onPress: () => {
        if (canSave) void save(selection.coordinate).then(ok => setMessage(ok ? 'Waypoint saved locally' : 'Waypoint not saved')).catch(() => setMessage('Waypoint not saved'));
      }}} dismiss={{onPress: () => setSelection(null)}} /></View> : null}
    {(route.status === 'preview' || route.navigating) ? <View style={{gap: 4}}>
      <View style={{flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48}}>
        <Text style={{color: colors.textPrimary, flex: 1}}>Spoken navigation</Text>
        <Switch accessibilityLabel="Spoken navigation" value={speech.enabled} disabled={!speech.available && !speech.enabled}
          onValueChange={speech.setEnabled} />
      </View>
      <Text style={{color: colors.textSecondary}}>{speech.available ? 'Local offline guidance only · off when the app restarts' : 'Installed offline speaking voice unavailable · visual guidance remains available'}</Text>
    </View> : null}
    {route.status === 'preview' && route.activePlan ? <RoutePreview appearance="night" plan={route.activePlan}
      capabilities={capabilities} routingAvailable={!!route.engineInfo} positionEligible={!!fix}
      start={{onPress: () => {if (!route.startNavigation(route.activePlan!.id)) setMessage('Route start rejected: check current position and preview'); else returnToMap();}}}
      close={{onPress: () => {void route.clearRoute();}}} /> : null}
    {route.status === 'preview' && route.activePlan ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="View route on map"
      onPress={returnToMap} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:colors.textPrimary}}>View route on map</Text></TouchableOpacity> : null}
    {route.navigating || route.status === 'arrived' ? <ActiveDrivingGuidance appearance="night"
      progress={route.progress} routingAvailable={!!route.engineInfo} positionEligible={!!fix}
      remainingDurationSeconds={route.progress?.estimatedRemainingDurationSeconds ?? null} statusDetail={route.errorMessage}
      cancel={{onPress: () => {void route.clearRoute();}}} /> : null}
    {route.errorMessage || message ? <Text accessibilityLiveRegion="polite" style={{color: colors.textPrimary}}>{route.errorMessage || message}</Text> : null}
  </View>;
}
