import React from 'react';
import type {ComponentProps} from 'react';
import {Text, StyleSheet} from 'react-native';
import {
  NavigationPanel, NavigationAvailability, PositionIndicator, OfflineDestinationSearch,
  DestinationSheet, VehicleInformation, MapPresentationControls, RoutePreview, ActiveDrivingGuidance,
} from './NavigationPresentation';
import type {RoutePresentation} from './presentationAdapters';

type Props = {
  appearance: 'day' | 'night';
  microphone: React.ReactElement;
  availability: Omit<ComponentProps<typeof NavigationAvailability>, 'appearance'>;
  position: Omit<ComponentProps<typeof PositionIndicator>, 'appearance'>;
  search: Omit<ComponentProps<typeof OfflineDestinationSearch>, 'appearance'>;
  controls: Omit<ComponentProps<typeof MapPresentationControls>, 'appearance'>;
  destination?: Omit<ComponentProps<typeof DestinationSheet>, 'appearance'>;
  vehicle?: Omit<ComponentProps<typeof VehicleInformation>, 'appearance'>;
  route: RoutePresentation;
};

/** Optional isolated composition; real map stays with Worker 1.
 * Never generates a route, result, vehicle, or microphone. Not mounted.
 */
export function MapDemonstrationPanel({appearance, microphone, availability,
  position, search, controls, destination, vehicle, route}: Props) {
  return <NavigationPanel appearance={appearance} microphone={microphone}>
    <PositionIndicator appearance={appearance} {...position}/>
    <NavigationAvailability appearance={appearance} {...availability}/>
    <OfflineDestinationSearch appearance={appearance} {...search} available={availability.search.available && search.available}/>
    {destination ? <DestinationSheet appearance={appearance} {...destination}
      navigate={availability.routing.available ? destination.navigate : undefined}
      addStop={availability.routing.available ? destination.addStop : undefined}/> : null}
    {vehicle ? <VehicleInformation appearance={appearance} {...vehicle}/> : null}
    {route.kind === 'preview' ? <RoutePreview appearance={appearance} {...route.props}
      routingAvailable={availability.routing.available && route.props.routingAvailable}/> : null}
    {route.kind === 'active' ? <ActiveDrivingGuidance appearance={appearance} {...route.props}
      routingAvailable={availability.routing.available && route.props.routingAvailable}/> : null}
    {route.kind === 'none' && route.notice ? <Text accessibilityLiveRegion="polite"
      style={[styles.notice, appearance === 'day' ? styles.day : styles.night]}>{route.notice}</Text> : null}
    <MapPresentationControls appearance={appearance} {...controls}/>
  </NavigationPanel>;
}

const styles = StyleSheet.create({
  notice: {fontSize: 15, padding: 12, flexShrink: 1},
  day: {color: '#824400'},
  night: {color: '#FFD28A'},
});
