# Restricted navigation presentation V2

This directory contains isolated React Native presentation components. It is **not mounted** in production. No map, routing, GPS, search, radio, waypoint or speech service is introduced.

The authorised base is e9352dacd6c2c60e64bd59ce96048cdf7afb3e3b. At initial inspection all five dependency branches were at this base; V2 canonical interfaces were not present. Do not treat the display props as canonical data/session contracts. The existing MapCoordinate, BushMeshRoutePlan, BushMeshRouteProgress and BushMeshRouteEngineCapabilities types are consumed directly. The remaining props are projections for isolated UI tests only until integration is coordinated.

## Integration gate

- Worker 1: project real feature/coordinate selection and camera callbacks, supply approved local style selection; the panel has no geographic hit testing.
- Worker 2: project real search index results and independent map, routing and search availability; cancel/supersede search requests upstream.
- Worker 3: project canonical preview vs navigating vs suspended phases, authoritative capability and readiness checks, validated duration and route progress; only mount ActiveDrivingGuidance after explicit start. Revalidate on resume and prevent stale results after cancel.
- Worker 4: project PositionObservationV2 and selection eligibility/freshness; never infer current source from display labels. Supply current-only vehicle values.
- Worker 5: project scoped proposal and acceptance policy; bind callbacks to exact proposal revision/scope and revalidate at invocation. Acceptance is for local review, not automatic navigation. Proposal decline/cancellation must not mutate the current local route. Share destination uses caller-supplied verified scope and revalidation.
- Master: mount in the AppProviders → AppShell → MapScreen → ConvoyOperationalMap → ConvoyMap surface only after agreeing overlay layout. Supply existing microphone as a sibling of the bounded scroll content; do not instantiate a second recognizer. Ensure keyboard, settings, quick messages and navigation controls remain reachable.
- All absent optional actions are hidden. Disabled action explanations are visible; callback guards are not a security boundary. Services recheck scope, freshness, capabilities, revision and persistence.
- Remaining time is passed in from the canonical session; no ETA from distance/speed. Day/night here styles the presentation only, not map tiles.
- Coordinate selection is supplied by renderer; no fake feature lookup, search data, route lines or map rendering.

## Qualification
Isolated tests live in __tests__/convoyNavigationPresentationV2.test.tsx; test-only fixtures must never be imported into production. Actual Android screenshots, font-scale/geometry measurements, microphone arbitration, routing, GPS, search and synchronisation remain dependent on central integration. The baseline CI workflow does not trigger on this feature branch; no workflow files are changed by this stream.
