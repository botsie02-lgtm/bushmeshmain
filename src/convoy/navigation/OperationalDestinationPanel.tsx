import React, {useEffect, useMemo, useState} from 'react';
import {Alert, Keyboard, Switch, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {ActiveDrivingGuidance, DestinationSheet, OfflineDestinationSearch, PositionIndicator, RoutePreview} from '../navigationUI/NavigationPresentation';
import {projectCoordinateEntry, projectPosition} from '../navigationUI/presentationAdapters';
import {parseDestinationCoordinate} from '../../maps/search/offlineDestinationTypes';
import type {MapCoordinate} from '../../maps/offlineMapPacks';
import {useLocationSession} from '../../state/LocationSessionContext';
import {useRouteSession} from '../../state/RouteSessionContext';
import {useNavigationSpeech} from '../../state/NavigationSpeechContext';
import {usePlannedRouteDraft} from '../../state/PlannedRouteDraftContext';
import {MAX_PLANNED_STOPS, itineraryMatches, legsForPlannedTrip, stopsForRouting} from './plannedRouteModel';
import {eligibleNavigationFix} from '../../navigation/navigationEligibility';
import {navigationInput} from '../../state/CanonicalRouteSessionProvider';
import {createRegionalSearchPort, type NativeDestination} from '../../native/NativeRegionalSearch';
import {colors} from '../../theme/colors';

type Selection = {coordinate: MapCoordinate; name: string | null; detail: string};
// Stable component identity is essential for the long scrolling editor:
// replacing TouchableOpacity during keyboard/focus updates can cancel a tap.
function TripAction({label, onPress, disabled = false, testID}: {
  label:string;onPress:()=>void;disabled?:boolean;testID?:string;
}) {
  return <TouchableOpacity testID={testID} accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
    style={{minHeight:48,borderWidth:1,borderColor:colors.border,borderRadius:8,padding:10,justifyContent:'center',opacity:disabled?0.5:1}}>
    <Text style={{color:colors.textPrimary}}>{label}</Text>
  </TouchableOpacity>;
}
export function OperationalDestinationPanel({mapSelection, save, canSave, returnToMap}: {
  mapSelection: MapCoordinate | null; save: (coordinate: MapCoordinate) => Promise<boolean>; canSave: boolean; returnToMap: () => void;
}) {
  const route = useRouteSession();
  const speech = useNavigationSpeech();
  const planned = usePlannedRouteDraft();
  const [plannedName, setPlannedName] = useState('');
  const [plannedBusy, setPlannedBusy] = useState(false);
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
  const editable = !route.navigating && route.status !== 'planning' && route.status !== 'rerouting';
  const previewMatches = planned.stops.length === 0 || itineraryMatches(planned.stops, route.itinerary);
  const legs = route.activePlan && planned.stops.length && itineraryMatches(planned.stops, route.itinerary)
    ? legsForPlannedTrip(route.activePlan, planned.stops) : null;
  const activeTarget = route.navigating && route.itinerary ?
    (route.remainingStops[0] ?? route.itinerary.destination) : null;
  const nextTargetLabel = activeTarget ?
    (route.remainingStops.length ?
      (route.remainingStops[0].label || 'Stop '+(route.itinerary!.via.length-route.remainingStops.length+1)) :
      (planned.stops.find(s => s.latitude === activeTarget.latitude && s.longitude === activeTarget.longitude)?.label || 'Final destination'))
    : null;
  const editPlanned = (action: () => void) => {
    if (!editable) return;
    if (route.status === 'preview') void route.clearRoute();
    setMessage('');
    action();
  };
  const previewPlanned = async (replaceActive = false) => {
    if ((!editable && !replaceActive) || plannedBusy || !planned.stops.length) return;
    if (!fix || !route.engineInfo) {setMessage('Fresh phone GPS and a verified offline routing graph are required.'); return;}
    setPlannedBusy(true);
    try {
      const {destination, via} = stopsForRouting(planned.stops);
      if (replaceActive) await route.clearRoute();
      const result = await route.planTo(destination, via);
      if (!result) setMessage('Multi-stop route unavailable. Check the verified graph and every stop.');
      else setMessage('Verified road route ready for explicit driver start.');
    } catch {setMessage('Multi-stop route calculation failed.');}
    finally {setPlannedBusy(false);}
  };
  const distance = (m: number) => m < 1000 ? Math.round(m) + ' m' : (m/1000).toFixed(1) + ' km';
  const duration = (seconds: number) => Math.ceil(seconds/60) + ' min';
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
      autoCorrect={false} returnKeyType="done" onSubmitEditing={Keyboard.dismiss}
      maxLength={80} placeholder="-37.05, 146.09" placeholderTextColor={colors.textSecondary}
      style={{color: colors.textPrimary, borderColor: colors.border, borderWidth: 1, minHeight: 48, padding: 8}} />
    <TouchableOpacity testID="operational-select-coordinates" accessibilityRole="button" accessibilityLabel="Select entered coordinates"
      accessibilityState={{disabled: !parsed}} disabled={!parsed} onPress={() => {
        if (parsed) selectDestination({...parsed, detail: 'User-entered coordinate'});
      }} style={{minHeight: 48, justifyContent: 'center'}}>
      <Text style={{color: colors.textPrimary}}>Select entered coordinates</Text>
    </TouchableOpacity>
    {selection ? <View testID="operational-selected-destination"><DestinationSheet appearance="night" coordinate={selection.coordinate} name={selection.name}
      detail={selection.detail} navigationBlockedReason={blocked}
      addStopBlockedReason={!editable ? 'End active navigation or wait for calculation before editing stops' :
        planned.stops.length >= MAX_PLANNED_STOPS ? 'Maximum 19 planned stops' : null}
      navigate={{onPress: () => {
        if (!blocked && !route.navigating) {
          planned.clear();
          void route.planTo(selection.coordinate);
        }
      }}} addStop={{onPress: () => {
        if (!editable || planned.stops.length >= MAX_PLANNED_STOPS) return;
        const ok = planned.append({latitude:selection.coordinate.latitude,longitude:selection.coordinate.longitude,name:selection.name});
        setMessage(ok ? 'Stop added to local planned trip. Preview requires a road route.' : 'Stop could not be added.');
        setSelection(null);
      }}} save={{disabledReason: canSave ? null : 'Waypoint storage unavailable', onPress: () => {
        if (canSave) void save(selection.coordinate).then(ok => setMessage(ok ? 'Waypoint saved locally' : 'Waypoint not saved')).catch(() => setMessage('Waypoint not saved'));
      }}} dismiss={{onPress: () => setSelection(null)}} /></View> : null}
    <View style={{gap:8,marginTop:12}} testID="operational-multi-stop-planner">
      <Text accessibilityRole="header" style={{color:colors.textPrimary,fontSize:17,fontWeight:'700'}}>Planned road trip · {planned.stops.length} stops</Text>
      <Text style={{color:colors.textSecondary}}>Add real search results or selected coordinates. Intermediate stops are visited in order; the last stop is the destination. Editing never automatically replaces live guidance.</Text>
      {planned.stops.map((stop,i)=><View key={stop.id} style={{gap:4}}>
        <Text style={{color:colors.textPrimary}}>Stop {i+1} · {stop.label || stop.latitude.toFixed(5)+', '+stop.longitude.toFixed(5)}{i===planned.stops.length-1?' · Final destination':''}</Text>
        <View style={{flexDirection:'row',gap:4,flexWrap:'wrap'}}>
          <TripAction label={'Move stop '+(i+1)+' up'} disabled={!editable||i===0}
            onPress={()=>editPlanned(()=>planned.move(i,-1))}/>
          <TripAction label={'Move stop '+(i+1)+' down'} disabled={!editable||i===planned.stops.length-1}
            onPress={()=>editPlanned(()=>planned.move(i,1))}/>
          <TripAction label={'Remove stop '+(i+1)} disabled={!editable}
            onPress={()=>editPlanned(()=>planned.remove(stop.id))}/>
        </View>
      </View>)}
      {planned.stops.length>0 ? <>
        <TripAction label="Clear planned trip" disabled={!editable} onPress={()=>editPlanned(planned.clear)}/>
        <TripAction label="Preview planned trip" disabled={!editable||plannedBusy||!fix||!route.engineInfo}
          onPress={()=>{void previewPlanned();}}/>
        {route.navigating ? <TripAction label="Replace active navigation with planned trip" disabled={plannedBusy||!fix||!route.engineInfo}
          onPress={()=>Alert.alert('Replace active route?', 'The current navigation will end. A new road route must be previewed and explicitly started; nothing is sent to other drivers.',[
            {text:'Cancel',style:'cancel'},
            {text:'Review replacement',onPress:()=>{void previewPlanned(true);}},
          ])}/> : null}
        <TextInput accessibilityLabel="Planned route name" placeholder="Name this planned trip"
          placeholderTextColor={colors.textSecondary} value={plannedName} maxLength={80}
          onChangeText={setPlannedName} style={{minHeight:48,borderWidth:1,borderColor:colors.border,padding:10,color:colors.textPrimary}}/>
        <TripAction label="Save planned trip" testID="planned-save-action" disabled={plannedBusy||!planned.saved.ready||planned.saved.busy||!plannedName.trim()}
          onPress={()=>{
            console.info('PLANNED_ROUTE_SAVE_TAPPED');
            Keyboard.dismiss();
            setPlannedBusy(true);
            void planned.save(plannedName).then(ok=>{
              console.info('PLANNED_ROUTE_SAVE_RESULT '+(ok?'committed':'rejected'));
              setMessage(ok?'Planned trip saved in encrypted local storage.':'Planned trip not saved.');
              if(ok)setPlannedName('');
            }).catch(()=>{
              console.info('PLANNED_ROUTE_SAVE_RESULT error');
              setMessage('Planned trip not saved.');
            }).finally(()=>setPlannedBusy(false));
          }}/>
        {plannedBusy ? <Text accessibilityLiveRegion="polite" style={{color:colors.textSecondary}}>Saving planned trip…</Text> : null}
      </>:null}
      <Text style={{color:colors.textSecondary}}>Saved road itineraries · {planned.saved.archive.trips.length}/8 · {planned.saved.ready?'Encrypted local storage ready':'Protected storage unavailable'}. Restoring never starts navigation.</Text>
      {!!planned.saved.error && <Text accessibilityLiveRegion="polite" style={{color:colors.textSecondary}}>{planned.saved.error}</Text>}
      {planned.saved.archive.trips.map(saved=><View key={saved.id} style={{gap:3}}>
        <TripAction label={'Restore planned trip: '+saved.name} disabled={!editable||plannedBusy||!planned.saved.ready}
          onPress={()=>editPlanned(()=>{if(planned.restore(saved.id))setMessage('Saved itinerary restored. Fresh GPS and a verified graph are required to preview.');})}/>
        <TripAction label={'Delete saved planned trip: '+saved.name} disabled={!planned.saved.ready||planned.saved.busy}
          onPress={()=>Alert.alert('Delete saved itinerary?',saved.name,[
            {text:'Cancel',style:'cancel'},
            {text:'Delete',style:'destructive',onPress:()=>{void planned.deleteSaved(saved.id);}},
          ])}/>
      </View>)}
    </View>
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
      start={{disabledReason: !previewMatches ? 'Planned stops changed · preview the route again' : null,
        onPress: () => {if (!previewMatches || !route.startNavigation(route.activePlan!.id)) setMessage('Route start rejected: check current position and preview'); else returnToMap();}}}
      close={{onPress: () => {void route.clearRoute();}}} /> : null}
    {route.status === 'preview' && planned.stops.length>0 ? (
      legs ? <View style={{gap:5}} testID="verified-multi-stop-legs">
        <Text accessibilityRole="header" style={{color:colors.textPrimary,fontWeight:'700'}}>Verified Valhalla route legs · {legs.length}</Text>
        {legs.map(leg=><Text key={leg.index} style={{color:colors.textPrimary}}>
          {'Leg '+leg.index+': '+leg.from+' → '+leg.to+' · '+distance(leg.distanceMeters)+' · '+duration(leg.durationSeconds)}
        </Text>)}
      </View> : <Text accessibilityLiveRegion="polite" style={{color:colors.textSecondary}}>This preview does not match the current planned stops. Preview the edited trip again.</Text>
    ) : null}
    {route.status === 'preview' && route.activePlan ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="View route on map"
      onPress={returnToMap} style={{minHeight:48,justifyContent:'center'}}><Text style={{color:colors.textPrimary}}>View route on map</Text></TouchableOpacity> : null}
    {activeTarget ? <Text accessibilityLiveRegion="polite" style={{color:colors.textPrimary,fontWeight:'700'}}>
      {'Next destination: '+nextTargetLabel}
    </Text> : null}
    {route.navigating || route.status === 'arrived' ? <ActiveDrivingGuidance appearance="night"
      progress={route.progress} routingAvailable={!!route.engineInfo} positionEligible={!!fix}
      remainingDurationSeconds={route.progress?.estimatedRemainingDurationSeconds ?? null} statusDetail={route.errorMessage}
      cancel={{onPress: () => {void route.clearRoute();}}} /> : null}
    {route.errorMessage || message ? <Text accessibilityLiveRegion="polite" style={{color: colors.textPrimary}}>{route.errorMessage || message}</Text> : null}
  </View>;
}
