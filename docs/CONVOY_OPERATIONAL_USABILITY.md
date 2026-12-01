
# Convoy operational usability

Base: physically accepted offline maps commit 1d6685c96673780b9cf42a9c21a4b4a132b70bc2. No new transport, security membership, map renderer, continuous listener or wake model.

## Map and settings

The top-right cog opens a scrollable settings surface on the map. The existing left quick actions include installed map selection and automatic mode; the local Offline maps page renders the established map pack manager. GPS/tracking reuses Device GPS settings without starting acquisition. The recenter action requires a fresh real position; no fix means the browsing position is retained. Manual map choice and orientation are persisted in the encrypted device preference record. Camera browsing position remains in the existing map state snapshot.

## Convoy microphone (automatic final only)

Configure a verified conversation in Radio & microphone. A protected identity binds radio ID, configuration HMAC, incarnation, slot and label; stored preference is not authorization and no PSK is stored. The live Radio catalogue and service readback revalidate the exact identity before capture. No other conversation is selected automatically. On disconnect, replacement, retirement or changed identity/incarnation the saved choice remains visibly unavailable until a valid explicit selection is made.

Tap the microphone once; native on-device recognition owns the finite capture, with its existing recognizer end-of-speech detection and 20-second failure timeout. Tap again while listening to request early finish. The X cancels before submission. Only a final nonempty recognition result is admitted. No partial speech, drafts, keyboard, tick or send button on the map. Speech setup remains the existing readiness panel. Native playback and recognition ownership are mutually exclusive; critical alerts interrupt capture. No audible confirmation has been added; brief visual feedback distinguishes firmware acceptance from peer delivery.

The existing verified send service reads exact firmware configuration, commits an encrypted pending history journal, rechecks configuration and uses a final foreground/selection/session guard before issuing RF. The protected preference catalogue is checked again around journal creation. Failure before RF is marked not attempted; a radio timeout or other uncertain outcome is never automatically retried. Unresolved scoped history blocks new automatic submissions until reviewed/resolved. Accepted Radio draft and explicit-send behaviour are retained. Once RF has begun, cancellation cannot recall a radio transmission. No microphone audio is retained.

## Qualification

The dedicated workflow reuses the exact archives from successful accepted run 46351522554, pins their actual SHA-256 and byte counts, decodes all raster tiles and retains all prior isolated APK gates. The historical GitHub artifact is time limited; retain a verified copy of the three archives and manifests for later builds rather than silently regenerating different bytes. Existing generator and licensing docs remain applicable.

The CI emulator can verify settings navigation, no-destination guidance, absence of recording permission grants, actual offline map loading, restart at 130% system font scale and existing Radio regressions. Settings screenshots are captured during both launches. JS fixtures verify scoped final recognition, cancellation, early stop, destination and journal guard, and permission errors. Real speech end-point timing, audio behaviour, RF acceptance, actual message history across upgrade, and accessible large-font layout still need the physical Galaxy S22+ and real MeshCore companion; no physical acceptance is claimed.
