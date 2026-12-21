import React from 'react';
import {
  TouchableOpacity, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import type {MapCoordinate} from '../../maps/offlineMapPacks';
import type {
  BushMeshRouteEngineCapabilities, BushMeshRoutePlan, BushMeshRouteProfile,
} from '../../navigation/offlineRouting';
import type {BushMeshRouteProgress} from '../../navigation/routeProgress';

// Presentation-only props. No providers, engines, persistence, timers or radio
// subscriptions. The integration owner projects canonical specialist snapshots.
type Appearance = 'day' | 'night';
const palettes = {
  night: {surface: '#111A20', inset: '#17232B', text: '#F4F7F8', secondary: '#B7C6CF',
    border: '#62737D', accent: '#D7FF4A', onAccent: '#111A20', warning: '#FFD28A'},
  day: {surface: '#FFFFFF', inset: '#EDF2F4', text: '#17232B', secondary: '#3D515C',
    border: '#687C86', accent: '#315E23', onAccent: '#FFFFFF', warning: '#824400'},
};
type Palette = typeof palettes.day;

export type PresentationAction = {
  onPress: () => void;
  disabledReason?: string | null;
};

function Copy({children, palette, heading = false, warning = false}: {
  children: React.ReactNode; palette: Palette; heading?: boolean; warning?: boolean;
}) {
  return <Text accessibilityRole={heading ? 'header' : undefined}
    style={[heading ? styles.heading : styles.copy,
      {color: warning ? palette.warning : heading ? palette.text : palette.secondary}]}>
    {children}
  </Text>;
}

function Action({label, action, palette, primary = false, blocked, selected, testID}: {
  label: string; action?: PresentationAction; palette: Palette;
  primary?: boolean; blocked?: string | null; selected?: boolean; testID?: string;
}) {
  if (!action) return null;
  const reason = blocked || action.disabledReason;
  const disabled = !!reason;
  const filled = primary && !disabled;
  return <View style={styles.actionGroup}>
    <TouchableOpacity testID={testID} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{disabled, ...(selected !== undefined ? {selected} : {})}}
      accessibilityHint={reason || undefined}
      disabled={disabled}
      onPress={disabled ? undefined : action.onPress}
      style={[styles.action, {backgroundColor: filled ? palette.accent : palette.inset,
        borderColor: selected ? palette.accent : palette.border}]}>
      <Text style={[styles.actionText, {color: filled ? palette.onAccent : palette.text}]}>
        {label}{selected ? ' (selected)' : ''}
      </Text>
    </TouchableOpacity>
    {reason ? <Copy palette={palette} warning>{reason}</Copy> : null}
  </View>;
}

function Section({title, appearance, children}: {
  title: string; appearance: Appearance; children: React.ReactNode;
}) {
  const palette = palettes[appearance];
  return <View style={[styles.section, {backgroundColor: palette.surface, borderColor: palette.border}]}>
    <Copy heading palette={palette}>{title}</Copy>
    {children}
  </View>;
}

/**
 * Bounded in-flow panel; mount only inside a centrally approved map layout.
 * The caller supplies the EXISTING operational microphone, not a second one.
 * Keeping it outside the scroll view prevents a long sheet hiding the mic.
 */
export function NavigationPanel({appearance, children, microphone}: {
  appearance: Appearance; children: React.ReactNode; microphone: React.ReactElement;
}) {
  return <View testID="navigation-presentation" style={[styles.panel, {backgroundColor: palettes[appearance].surface}]}>
    <ScrollView testID="navigation-panel-content" style={styles.scroll}
      contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
    <View testID="navigation-existing-microphone" style={styles.microphone}>{microphone}</View>
  </View>;
}

// A visual row projection, not an offline search result or renderer feature DTO.
export type SearchResultRow = {
  key: string; title: string; detail?: string | null; select: PresentationAction;
};

export function OfflineDestinationSearch({appearance, query, onQueryChange, available,
  unavailableReason, searching, rows, error}: {
  appearance: Appearance; query: string; onQueryChange: (query: string) => void;
  available: boolean; unavailableReason?: string | null; searching: boolean;
  rows: readonly SearchResultRow[]; error?: string | null;
}) {
  const palette = palettes[appearance];
  return <Section title="Offline destination search" appearance={appearance}>
    <TextInput accessibilityLabel="Search offline destinations"
      accessibilityState={{disabled: !available}} editable={available}
      value={query} onChangeText={available ? onQueryChange : undefined}
      placeholder="Town, road or place" placeholderTextColor={palette.secondary}
      autoCorrect={false} returnKeyType="search"
      style={[styles.input, {color: palette.text, borderColor: palette.border, backgroundColor: palette.inset}]}/>
    {!available ? <Copy palette={palette} warning>{unavailableReason || 'Offline search data unavailable'}</Copy>
      : searching ? <Copy palette={palette}>Searching offline…</Copy>
      : error ? <Copy palette={palette} warning>{error}</Copy>
      : query.trim() && rows.length === 0 ? <Copy palette={palette}>No offline results</Copy>
      : query.trim() ? rows.map((row, index) => <View key={row.key} style={styles.result}>
        <Action testID={'offline-destination-result-' + index} label={row.title} action={row.select} palette={palette}/>
        {row.detail ? <Copy palette={palette}>{row.detail}</Copy> : null}
      </View>) : null}
  </Section>;
}

function validCoordinate(point: MapCoordinate) {
  return Number.isFinite(point.latitude) && Number.isFinite(point.longitude) &&
    Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180;
}

export function DestinationSheet({appearance, coordinate, name, detail, navigate,
  share, save, addStop, dismiss, navigationBlockedReason, addStopBlockedReason, shareScopeLabel}: {
  appearance: Appearance; coordinate: MapCoordinate; name: string | null; detail?: string | null;
  navigate?: PresentationAction; share?: PresentationAction; save?: PresentationAction;
  addStop?: PresentationAction; dismiss: PresentationAction;
  navigationBlockedReason?: string | null; addStopBlockedReason?: string | null; shareScopeLabel?: string | null;
}) {
  const palette = palettes[appearance];
  const valid = validCoordinate(coordinate);
  const invalid = valid ? null : 'Invalid selected coordinate';
  return <Section appearance={appearance} title={valid ? name?.trim() || 'Selected coordinate' : 'Destination unavailable'}>
    <Copy palette={palette} warning={!valid}>{valid ?
      coordinate.latitude.toFixed(5) + ', ' + coordinate.longitude.toFixed(5) : invalid}</Copy>
    {valid && detail ? <Copy palette={palette}>{detail}</Copy> : null}
    <Action label="Navigate" action={navigate} palette={palette} primary blocked={invalid || navigationBlockedReason}/>
    {shareScopeLabel && valid ? <Copy palette={palette}>Share to: {shareScopeLabel}</Copy> : null}
    <Action label="Share destination" action={share} palette={palette}
      blocked={invalid || (!shareScopeLabel ? 'Select and verify a sharing destination' : null)}/>
    <Action label="Save waypoint" action={save} palette={palette} blocked={invalid}/>
    <Action label="Add stop" action={addStop} palette={palette} blocked={invalid || (addStopBlockedReason === undefined ? navigationBlockedReason : addStopBlockedReason)}/>
    <Action label="Close destination" action={dismiss} palette={palette}/>
  </Section>;
}

type AvailabilityRow = {
  label: string; detail?: string | null; available: boolean;
};
export function NavigationAvailability({appearance, map, routing, search}: {
  appearance: Appearance; map: AvailabilityRow; routing: AvailabilityRow; search: AvailabilityRow;
}) {
  const palette = palettes[appearance];
  return <Section title="Offline availability" appearance={appearance}>
    {([['Map', map], ['Routing', routing], ['Search', search]] as const).map(([name, row]) =>
      <View key={name} style={styles.result}>
        <Copy palette={palette} warning={!row.available}>{name}: {row.label}</Copy>
        {row.detail ? <Copy palette={palette}>{row.detail}</Copy> : null}
      </View>)}
  </Section>;
}

export function PositionIndicator({appearance, sourceLabel, freshnessLabel, eligible, detail}: {
  appearance: Appearance; sourceLabel: string | null; freshnessLabel: string;
  eligible: boolean; detail?: string | null;
}) {
  const palette = palettes[appearance];
  return <View accessibilityLiveRegion="polite" style={[styles.section, {backgroundColor: palette.surface, borderColor: palette.border}]}>
    <Copy palette={palette} warning={!eligible}>{sourceLabel || 'GPS source unknown'} · {freshnessLabel}</Copy>
    {!eligible ? <Copy palette={palette} warning>Position not suitable for navigation</Copy> : null}
    {detail ? <Copy palette={palette}>{detail}</Copy> : null}
  </View>;
}

const profileLabels: Record<BushMeshRouteProfile, string> = {
  car: 'Car', walking: 'Walking', '4wd-standard': '4WD standard', '4wd-conservative': '4WD conservative',
};

export function RouteProfileChoices({appearance, capabilities, selected, onSelect}: {
  appearance: Appearance; capabilities: BushMeshRouteEngineCapabilities | null;
  selected: BushMeshRouteProfile; onSelect: (profile: BushMeshRouteProfile) => void;
}) {
  const palette = palettes[appearance];
  const supported = capabilities?.worksOffline ? capabilities.profiles : [];
  return <Section title="Routing profile" appearance={appearance}>
    {supported.length === 0 ? <Copy palette={palette} warning>No offline routing profiles available</Copy> : null}
    {supported.map(profile => <Action key={profile} label={profileLabels[profile]} palette={palette}
      selected={profile === selected} action={{onPress: () => onSelect(profile)}}/>)}
  </Section>;
}

function distance(meters: number | null | undefined) {
  if (meters == null || !Number.isFinite(meters) || meters < 0) return 'Unavailable';
  return meters < 1000 ? Math.round(meters) + ' m' : (meters / 1000).toFixed(1) + ' km';
}
function duration(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return 'Unavailable';
  if (seconds === 0) return '0 min';
  const mins = Math.ceil(seconds / 60);
  return mins < 60 ? mins + ' min' : Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min';
}

export function RoutePreview({appearance, plan, capabilities, routingAvailable, positionEligible,
  coverageDetail, start, close}: {
  appearance: Appearance; plan: BushMeshRoutePlan | null;
  capabilities: BushMeshRouteEngineCapabilities | null; routingAvailable: boolean;
  positionEligible: boolean; coverageDetail?: string | null;
  start: PresentationAction; close: PresentationAction;
}) {
  const palette = palettes[appearance];
  const supported = !!plan && !!capabilities?.worksOffline && capabilities.profiles.includes(plan.profile);
  const blocked = !routingAvailable ? 'Offline routing unavailable' : !plan ? 'No route plan available'
    : !supported ? 'Routing profile unsupported' : !positionEligible ? 'Current navigation position required' : null;
  return <Section appearance={appearance} title="Route preview">
    {plan && routingAvailable && supported ? <>
      <Copy palette={palette}>Route distance: {distance(plan.distanceMeters)}</Copy>
      <Copy palette={palette}>Estimated journey time: {duration(plan.estimatedDurationSeconds)}</Copy>
      <Copy palette={palette}>Profile: {profileLabels[plan.profile]}</Copy>
      <Copy palette={palette}>Routing data: {plan.sourceDataVersion || 'Unknown'}</Copy>
    </> : <Copy palette={palette} warning>{blocked || 'Route unavailable'}</Copy>}
    {coverageDetail ? <Copy palette={palette}>{coverageDetail}</Copy> : null}
    <Copy palette={palette}>Review before starting. Track access and conditions may change.</Copy>
    <Action label="Start navigation" action={start} palette={palette} primary blocked={blocked}/>
    <Action label="Close route preview" action={close} palette={palette}/>
  </Section>;
}

export function ActiveDrivingGuidance({appearance, progress, positionEligible, routingAvailable,
  remainingDurationSeconds, statusDetail, cancel}: {
  appearance: Appearance; progress: BushMeshRouteProgress | null; positionEligible: boolean;
  routingAvailable: boolean; remainingDurationSeconds: number | null;
  statusDetail?: string | null; cancel: PresentationAction;
}) {
  const palette = palettes[appearance];
  const usable = positionEligible && routingAvailable && !!progress;
  const onRoute = usable && progress?.status === 'on-route';
  return <Section appearance={appearance} title="Active navigation">
    {!usable ? <Copy palette={palette} warning>{!positionEligible ? 'GPS unavailable or stale · Guidance suspended'
      : !routingAvailable ? 'Routing unavailable · Guidance suspended' : 'Route progress unavailable'}</Copy>
      : progress?.status === 'arrived' ? <Copy palette={palette}>Arrived</Copy>
      : progress?.status === 'off-route' ? <Copy palette={palette} warning>Off route · Await routing update</Copy>
      : <>
        <Copy heading palette={palette}>{progress?.nextManeuver?.instruction || 'Next instruction unavailable'}</Copy>
        <Copy palette={palette}>Distance to instruction: {distance(progress?.distanceToNextManeuverMeters)}</Copy>
        {progress?.nextManeuver?.roadName ? <Copy palette={palette}>{progress.nextManeuver.roadName}</Copy> : null}
      </>}
    <Copy palette={palette}>Remaining distance: {onRoute ? distance(progress?.remainingDistanceMeters) : 'Unavailable'}</Copy>
    <Copy palette={palette}>Estimated time remaining: {onRoute ? duration(remainingDurationSeconds) : 'Unavailable'}</Copy>
    {statusDetail ? <Copy palette={palette}>{statusDetail}</Copy> : null}
    <Action label="End navigation" action={cancel} palette={palette}/>
  </Section>;
}

export function ResumeNavigation({appearance, reason, resume, cancel}: {
  appearance: Appearance; reason: string; resume: PresentationAction; cancel: PresentationAction;
}) {
  const palette = palettes[appearance];
  return <Section appearance={appearance} title="Navigation suspended">
    <Copy palette={palette} warning>{reason}</Copy>
    <Action label="Resume navigation" action={resume} palette={palette} primary/>
    <Action label="End navigation" action={cancel} palette={palette}/>
  </Section>;
}

// Caller supplies only the authorised or explicitly consented presentation
// projection; this view never derives identity or freshness from coordinates.
export function VehicleInformation({appearance, name, provenanceLabel, freshnessLabel, current,
  accuracyMeters, separationMeters, speedKmh, headingDegrees, follow, close}: {
  appearance: Appearance; name: string; provenanceLabel: string; freshnessLabel: string; current: boolean;
  accuracyMeters: number | null; separationMeters: number | null; speedKmh: number | null;
  headingDegrees: number | null; follow?: PresentationAction; close: PresentationAction;
}) {
  const palette = palettes[appearance];
  const speed = speedKmh != null && Number.isFinite(speedKmh) &&
    speedKmh >= 0 ? Math.round(speedKmh) + ' km/h' : 'Unknown';
  const heading = headingDegrees != null && Number.isFinite(headingDegrees) &&
    headingDegrees >= 0 && headingDegrees < 360 ? Math.floor(headingDegrees) + '°' : 'Unknown';
  return <Section appearance={appearance} title={name}>
    <Copy palette={palette}>{provenanceLabel}</Copy>
    <Copy palette={palette} warning={!current}>{freshnessLabel}{!current ? ' · Last known or unavailable' : ''}</Copy>
    <Copy palette={palette}>Accuracy: {distance(accuracyMeters)}</Copy>
    <Copy palette={palette}>Separation: {current ? distance(separationMeters) : 'Unavailable'}</Copy>
    <Copy palette={palette}>Speed: {current ? speed : 'Unknown'}</Copy>
    <Copy palette={palette}>Heading: {current ? heading : 'Unknown'}</Copy>
    <Action label="Follow vehicle" action={follow} palette={palette} blocked={current ? null : 'Current vehicle position required'}/>
    <Action label="Close vehicle information" action={close} palette={palette}/>
  </Section>;
}

export function MapPresentationControls({appearance, recentre, frameConvoy, followSelf,
  northUp, headingUp, day, night}: {
  appearance: Appearance; recentre?: PresentationAction; frameConvoy?: PresentationAction;
  followSelf?: PresentationAction; northUp?: PresentationAction; headingUp?: PresentationAction;
  day?: PresentationAction; night?: PresentationAction;
}) {
  const palette = palettes[appearance];
  return <Section appearance={appearance} title="Map controls">
    <Action label="Recentre" action={recentre} palette={palette}/>
    <Action label="Follow self" action={followSelf} palette={palette}/>
    <Action label="Frame convoy" action={frameConvoy} palette={palette}/>
    <Action label="North up" action={northUp} palette={palette}/>
    <Action label="Heading up" action={headingUp} palette={palette}/>
    <Action label="Day style" action={day} palette={palette} selected={appearance === 'day'}/>
    <Action label="Night style" action={night} palette={palette} selected={appearance === 'night'}/>
  </Section>;
}

/** Remote proposal state is deliberately separate from local route state. */
export function SharedDestinationReview({appearance, scopeLabel, kind, coordinate, name,
  reviewDetail, mayAccept, acceptForReview, decline}: {
  appearance: Appearance; scopeLabel?: string | null; kind: 'destination' | 'waypoint';
  coordinate: MapCoordinate; name: string | null; reviewDetail?: string | null; mayAccept: boolean;
  acceptForReview?: PresentationAction; decline: PresentationAction;
}) {
  const palette = palettes[appearance];
  const valid = validCoordinate(coordinate);
  return <Section appearance={appearance} title={kind === 'waypoint' ? 'Shared waypoint proposal' : 'Shared destination proposal'}>
    <Copy palette={palette} warning>Unverified private-channel proposal</Copy>
    {scopeLabel ? <Copy palette={palette}>Channel: {scopeLabel}</Copy> : null}
    <Copy palette={palette}>{valid ? name?.trim() || 'Selected coordinate' : 'Invalid destination'}</Copy>
    {valid ? <Copy palette={palette}>{coordinate.latitude.toFixed(5)}, {coordinate.longitude.toFixed(5)}</Copy> : null}
    {reviewDetail ? <Copy palette={palette}>{reviewDetail}</Copy> : null}
    <Copy palette={palette}>{kind === 'waypoint' ? 'Review before saving this waypoint locally.'
      : 'Review this destination before starting local navigation.'}</Copy>
    <Action label={kind === 'waypoint' ? 'Save proposed waypoint' : 'Accept destination for review'} action={acceptForReview} palette={palette}
      blocked={!valid ? 'Invalid destination' : !mayAccept ? 'Proposal acceptance unavailable' : null}/>
    <Action label="Decline proposal" action={decline} palette={palette}/>
  </Section>;
}

const styles = StyleSheet.create({
  panel: {flexShrink: 1, minHeight: 0, width: '100%'},
  scroll: {flexGrow: 0, flexShrink: 1, minHeight: 0},
  scrollContent: {padding: 8, gap: 8},
  microphone: {flexShrink: 0, alignItems: 'center', padding: 8},
  section: {borderWidth: 1, borderRadius: 12, padding: 12, gap: 8},
  heading: {fontSize: 18, fontWeight: '700', flexShrink: 1},
  copy: {fontSize: 15, flexShrink: 1},
  actionGroup: {gap: 4},
  action: {minHeight: 48, minWidth: 48, borderWidth: 1, borderRadius: 8, padding: 10,
    justifyContent: 'center'},
  actionText: {fontSize: 16, fontWeight: '600', flexShrink: 1},
  input: {minHeight: 48, fontSize: 16, borderWidth: 1, borderRadius: 8, padding: 10},
  result: {gap: 4},
});
