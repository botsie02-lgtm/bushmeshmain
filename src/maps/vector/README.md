# Isolated vector feasibility — not production
Authorised parent: e9352dacd6c2c60e64bd59ce96048cdf7afb3e3b.
Only -PvectorFeasibility switches the release entry point and app ID to com.bushmeshmain.vectorfeasibility. Existing App and ConvoyMap unchanged.
MapLibre React Native 11.5.1 / Native OpenGL 13.6.1; TextureView. Exact CI-resolved package-lock.json is committed (Git blob 6d59137ac5f6ecfc165a08948c7cb9fc364bca71, SHA-256 c3ade23bfd682236727d43c3ff018da134a6c9ea3d980a12eb818e9b40dd3ee6, originating run 47001896366 artifact 15670860839). Qualification uses npm ci with no lock mutation.
Fixture: accepted raw OSM clip artifact 15347395738 from run 46351522554, fixed SHA256, pinned Tippecanoe; roads/places only, no route or access claims. Local Noto Sans glyphs and original sprite. Positions and route geometry are test fixtures, never transmitted.
Signed APK asset manifest is the isolated trust root, not a production package installer. Each resource is hashed before exposure; digest-named private directory, with explicit missing/corrupt tests. MapLibre HTTP call factory counts attempts and denies transport in the separate feasibility process. Production package lifetime management and shared UX integration pending.
Fallback is existing ConvoyMap using the existing verified Australian raster archive.
No qualification claims until actual CI evidence.
