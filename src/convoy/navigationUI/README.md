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

## Pinned cross-stream reconciliation (read-only)

The other branches advanced during this assignment. Their initial implementation commits were inspected without merging or importing files absent from the common base. Integration should use these canonical interfaces directly, not copy them into navigationUI:

| Worker | Inspected commit and interface | Projection and current limit |
| --- | --- | --- |
| 1 | f499f6b1276010850148aa48650115382bc12db0, src/maps/vector/rendererContract.ts | RendererPressEvent.hits / RendererFeatureHit (mapped-place, mapped-road, waypoint); long press event.coordinate; reject stale rendererGeneration. RendererHandle.setCamera / fitBounds and RendererHealth.capabilities gate controls. Diagnostic vehicle hits are not authorised membership. VerifiedRenderPackage.feasibilityOnly is true; no production mount. |
| 2 | ee6706658e231f5405f820c6202dc637ad07eb4f, docs/AUSTRALIAN_VECTOR_MAPS_V2.md | PMTiles/MVT feasibility data only. No runtime search/availability interface yet, no terrain/routing/search readiness asserted. Search actions must remain unavailable until actual index and validated package contract arrive. |
| 3 | e6e9b627e64d6d507c1a77b75b1bc63eeb1f7b0e, docs/CONVOY_OFFLINE_ROUTING_V2.md | Separate research Android app, no production registration or session extension. Existing route types imported from baseline; preview/active phase, actual remaining duration, engine readiness and runtime integration still require canonical session extension. No operational 4WD profile. |
| 4 | d256c24ff2725bc2271b8fde5fd8e1a8a3917420, src/location/positionSourceContracts.ts | Project SelectedPositionV2.activeSource, state, reason, live/lastKnown from PositionReadPortV2. PositionObservationV2.speedKmh is already km/h. NODE_NAVIGATION_ENABLED, AUTOMATIC_NODE_PREFERENCE_ENABLED and NODE_POSITION_SHARING_ENABLED are false. Never label node telemetry/configuration/simulation as eligible live node GPS; do not derive eligibility from a coordinate alone. |
| 5 | 88e1794f4c852ff2d6e45d9c18f52bcbfa9f6f4d, src/convoy/sharedNavigation/runtime.d.ts | Proposal has only unverified-private-channel provenance; no verified constructor or sender authority. Bind explicit acceptance to planId, revision, scopeGeneration, current time; handle null and conflicts. Only destination/waypoint proposals appear here; withdraw/cancel removes proposal but does not cancel local route. AcceptanceIntent plan-route means preview, save-waypoint means explicit local save. compatibility() is a hint, not proof of a compatible graph. AdmissionSimulator is not a production transport. |

No V2 interface module is copied into this branch. The integration owner must supply real projection callbacks and verify the revised canonical interfaces after merging specialist branches. The presentation intentionally cannot portray an authenticated shared proposal in this restricted version.
