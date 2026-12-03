# Isolated vector feasibility — not production
Authorised parent: e9352dacd6c2c60e64bd59ce96048cdf7afb3e3b.
Only -PvectorFeasibility switches the release entry point and app ID to com.bushmeshmain.vectorfeasibility. Existing App and ConvoyMap unchanged.
MapLibre React Native 11.5.1 / Native OpenGL 13.6.1; TextureView. Exact CI-resolved package-lock.json is committed (Git blob 6d59137ac5f6ecfc165a08948c7cb9fc364bca71, SHA-256 c3ade23bfd682236727d43c3ff018da134a6c9ea3d980a12eb818e9b40dd3ee6, originating run 47001896366 artifact 15670860839). Qualification uses npm ci with no lock mutation.
Fixture: accepted raw OSM clip artifact 15347395738 from run 46351522554, fixed SHA256, pinned Tippecanoe; roads/places only, no route or access claims. Local Noto Sans glyphs and original sprite. Positions and route geometry are test fixtures, never transmitted.
Signed APK asset manifest is the isolated trust root, not a production package installer. Each resource is hashed before exposure; digest-named private directory, with explicit missing/corrupt tests. MapLibre HTTP call factory counts attempts and denies transport in the separate feasibility process. Production package lifetime management and shared UX integration pending.
Fallback is existing ConvoyMap using the existing verified Australian raster archive.
No qualification claims until actual CI evidence.

Worker 2 compatibility: pinned artifact 15670091545 from run 47000628786, commit ee6706658e231f5405f820c6202dc637ad07eb4f. Original v2 manifest and all 267 components are staged unchanged, verified using the same isolated fixture verifier, and exposed with an explicit OpenMapTiles layer profile. No new production installer. Test-only source; auxiliary lake-centreline licence review remains outstanding. SDK initialisation is owned by isolated Application.onCreate on the main thread before React or the HTTP guard. Full Jest regression and dedicated native instrumentation gate delivery.
