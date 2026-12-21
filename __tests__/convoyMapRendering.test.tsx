import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Image, StyleSheet, Text, View, TouchableOpacity} from 'react-native';

import {ConvoyMap, ConvoyMapTileSource} from '../src/maps/ConvoyMap';
import {BushMeshMapPackCatalogEntry} from '../src/maps/mapPackCatalog';
import {worldPixel} from '../src/maps/convoyMapModel';

const now = 1_800_000_000_000;
const self = {latitude: -37.5, longitude: 146.1, receivedAtMs: now - 2_000, headingDegrees: 20};
const member = {
  id: 'authorised-lead',
  label: 'Lead',
  position: {...self, longitude: 146.101, receivedAtMs: now - 200_000},
};

function readyPack(): BushMeshMapPackCatalogEntry {
  return {
    manifest: {
      schemaVersion: 1,
      id: 'regional-pack',
      name: 'Regional',
      version: 'v1',
      bounds: {south: -39, west: 145, north: -36, east: 148},
      format: 'pmtiles',
      minZoom: 4,
      maxZoom: 14,
      tileSize: 256,
      expectedBytes: 64,
      sha256: 'f'.repeat(64),
      source: {kind: 'remote', url: 'https://example.test/region.pmtiles'},
    },
    artifact: {
      packId: 'regional-pack',
      manifestVersion: 'v1',
      format: 'pmtiles',
      localUri: 'file:///app/private/region.pmtiles',
      bytes: 64,
      sha256: 'f'.repeat(64),
      verifiedAtMs: now,
    },
    installState: 'ready',
    lastError: null,
  };
}

describe('ConvoyMap component', () => {
  it('does not leak members without an active convoy context', async () => {
    let tree: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <ConvoyMap activeConvoyId={null} authorisedMembers={[member]}
          selfFix={self} packCatalog={[]} nowMs={now} />,
      );
    });
    const snapshot = JSON.stringify(tree!.toJSON());
    expect(snapshot).not.toContain('authorised-lead');
    expect(snapshot).not.toContain('Lead');
    expect(snapshot).toContain('NO ACTIVE CONVOY');
    expect(snapshot).toContain('NO VERIFIED OFFLINE PACK');
    await act(async () => tree!.unmount());
  });

  it('displays age and last-known warnings for authorised members', async () => {
    let tree: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <ConvoyMap activeConvoyId="convoy-one" authorisedMembers={[member]}
          selfFix={self} packCatalog={[]} nowMs={now} />,
      );
    });
    const snapshot = JSON.stringify(tree!.toJSON());
    expect(snapshot).toContain('Lead');
    expect(snapshot).toContain('LAST KNOWN');
    expect(snapshot).toContain('1 AUTHORISED MEMBERS');
    await act(async () => tree!.unmount());
  });

  it('rejects remote tile URIs even from an injected tile source', async () => {
    const readTile = jest.fn(async () => 'https://example.test/tiles/12/3.png');
    const tileSource: ConvoyMapTileSource = {
      isAvailable: () => true,
      readTile,
    };
    let tree: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <ConvoyMap activeConvoyId="convoy-one" authorisedMembers={[]}
          selfFix={self} packCatalog={[readyPack()]}
          tileSource={tileSource} nowMs={now} />,
      );
    });
    expect(readTile).toHaveBeenCalled();
    expect(tree!.root.findAllByType(Image)).toHaveLength(0);
    expect(JSON.stringify(tree!.toJSON())).toContain('LOCAL TILES UNAVAILABLE');
    await act(async () => tree!.unmount());
  });

  it('accepts local raster tile URIs and reports loaded imagery', async () => {
    const tileSource: ConvoyMapTileSource = {
      isAvailable: () => true,
      readTile: async () => 'file:///app/private/tiles/sample.png',
    };
    let tree: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <ConvoyMap activeConvoyId="convoy-one" authorisedMembers={[]}
          selfFix={self} packCatalog={[readyPack()]}
          tileSource={tileSource} nowMs={now} />,
      );
    });
    const images = tree!.root.findAllByType(Image);
    expect(images.length).toBeGreaterThan(0);
    await act(async () => {
      images.forEach(image => image.props.onLoad());
    });
    expect(JSON.stringify(tree!.toJSON())).toContain('OFFLINE BASEMAP READY');
    await act(async () => tree!.unmount());
  });
});

describe('offline map pack viewing without a GPS fix', () => {
  it('can jump to a verified pack without plotting unverified contacts', async () => {
    const tileSource: ConvoyMapTileSource = {
      isAvailable: () => true,
      readTile: async () => 'file:///app/private/tiles/genuine-test.png',
    };
    let tree: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <ConvoyMap activeConvoyId={null} authorisedMembers={[member]}
          selfFix={null} packCatalog={[readyPack()]} nowMs={now}
          tileSource={tileSource} />,
      );
    });
    expect(JSON.stringify(tree!.toJSON())).toContain('TAP VIEW PACK OR START GPS');
    const pressable = tree!.root.findAll(node =>
      typeof node.props.onPress === 'function' &&
      node.findAllByType(Text).some(child => child.props.children === 'VIEW PACK'),
    )[0];
    expect(pressable).toBeDefined();
    await act(async () => {
      pressable.props.onPress();
    });
    expect(tree!.root.findAllByType(Image).length).toBeGreaterThan(0);
    expect(JSON.stringify(tree!.toJSON())).not.toContain('authorised-lead');
    await act(async () => tree!.unmount());
  });
});


it('loads verified Melbourne pack tiles using VIEW PACK without GPS or convoy authority', async () => {
  const original = readyPack();
  const digest = '2801b85fff3eb42dca50179a6c729a523ae239258112cfe96f2ca7201689fb70';
  const melbourne: BushMeshMapPackCatalogEntry = {
    ...original,
    manifest: {
      ...original.manifest,
      id: 'melbourne-cbd-osm-roads-v1',
      name: 'Melbourne CBD - real OSM roads',
      version: 'bbbike-20261109',
      bounds: {south: -37.84, west: 144.94, north: -37.78, east: 145.02},
      minZoom: 12,
      maxZoom: 15,
      format: 'mbtiles',
      expectedBytes: 1331200,
      sha256: digest,
      source: {kind: 'import', displayName: 'melbourne-cbd-roads.mbtiles'},
    },
    artifact: {
      ...original.artifact!,
      packId: 'melbourne-cbd-osm-roads-v1',
      manifestVersion: 'bbbike-20261109',
      format: 'mbtiles',
      bytes: 1331200,
      sha256: digest,
    },
  };
  const readTile = jest.fn<ReturnType<ConvoyMapTileSource['readTile']>,
    Parameters<ConvoyMapTileSource['readTile']>>(async () =>
      'file:///app/private/map-tiles/example.png');
  const tileSource: ConvoyMapTileSource = {isAvailable: () => true, readTile};
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <ConvoyMap activeConvoyId={null} authorisedMembers={[member]}
        selfFix={null} packCatalog={[melbourne]}
        tileSource={tileSource} nowMs={now} />,
    );
  });
  expect(JSON.stringify(tree.toJSON())).toContain('TAP VIEW PACK OR START GPS');
  const press = tree.root.findAll(node =>
    typeof node.props.onPress === 'function' &&
    node.findAllByType(Text).some(child => child.props.children === 'VIEW PACK'),
  )[0];
  expect(press).toBeDefined();
  await act(async () => {
    press.props.onPress();
  });
  expect(readTile).toHaveBeenCalled();
  const centerPixel = worldPixel({latitude: -37.81, longitude: 144.98}, 13);
  expect(readTile.mock.calls.some(([tile]) =>
    tile.pack.manifest.id === melbourne.manifest.id &&
    tile.z === 13 &&
    tile.x === Math.floor(centerPixel.x / 256) &&
    tile.y === Math.floor(centerPixel.y / 256),
  )).toBe(true);
  expect(tree.root.findAllByType(Image).length).toBeGreaterThan(0);
  // This simulates Image.onLoad; only physical testing can confirm real pixels.
  await act(async () => {
    tree.root.findAllByType(Image).forEach(image => image.props.onLoad());
  });
  expect(JSON.stringify(tree.toJSON())).toContain('OFFLINE BASEMAP READY');
  expect(JSON.stringify(tree.toJSON())).not.toContain('authorised-lead');
  await act(async () => tree.unmount());
});

describe('Wave 5 field positions are never convoy-member authority', () => {
  it('hides radio observations by default and labels them when explicitly enabled', async () => {
    const fieldPosition = {
      id: 'radio-only', label: 'FieldTest', coordinate: {
        latitude: self.latitude, longitude: self.longitude,
      },
      receivedAtMs: now - 3000, accuracyMeters: 25, simulated: false,
      trust: 'unverified-channel' as const,
    };
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <ConvoyMap activeConvoyId={null} authorisedMembers={[member]}
          selfFix={self} packCatalog={[]} fieldChannelPositions={[fieldPosition]}
          nowMs={now} />,
      );
    });
    expect(JSON.stringify(tree.toJSON())).not.toContain('UNVERIFIED RADIO');
    expect(JSON.stringify(tree.toJSON())).not.toContain('authorised-lead');
    const press = tree.root.findAll(node =>
      typeof node.props.onPress === 'function' &&
      node.findAllByType(Text).some(child => child.props.children === 'RADIO DIAG OFF'),
    )[0];
    expect(press).toBeDefined();
    await act(async () => press.props.onPress());
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('UNVERIFIED RADIO');
    expect(text).toContain('NOT A CONVOY MEMBER');
    expect(text).toContain('NO ACTIVE CONVOY');
    expect(text).not.toContain('authorised-lead');
    await act(async () => tree.unmount());
  });

  it('draws recorded trail separately from a local routing plan', async () => {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <ConvoyMap activeConvoyId={null} authorisedMembers={[]}
          selfFix={self} packCatalog={[]} nowMs={now}
          overlays={[{
            id: 'recorded-only', kind: 'trail', label: 'Saved trail',
            points: [self, {...self, longitude: self.longitude + 0.0003}],
          }]} />,
      );
    });
    expect(JSON.stringify(tree.toJSON())).toContain('#64D6C0');
    await act(async () => tree.unmount());
  });
});

describe('operational full-screen map', () => {
  it.each([{width: 320, height: 480}, {width: 412, height: 760}, {width: 760, height: 320}])(
    'fills measured content area at %j with centred accessible floating controls',
    async ({width, height}) => {
      const onOpenRadio = jest.fn();
      const onOpenConvoy = jest.fn();
      const readTile = jest.fn(async () => 'file:///app/private/tiles/test.png');
      let tree!: TestRenderer.ReactTestRenderer;
      await act(async () => {
        tree = TestRenderer.create(<ConvoyMap activeConvoyId="convoy-one"
          authorisedMembers={[member]} selfFix={self} packCatalog={[readyPack()]}
          tileSource={{isAvailable: () => true, readTile}} nowMs={now}
          operationalControls={{onOpenRadio, onOpenConvoy}} />);
      });
      const view = (id: string) => tree.root.findAllByType(View).find(node => node.props.testID === id)!;
      const button = (id: string) => tree.root.findAllByType(TouchableOpacity).find(node => node.props.testID === id)!;
      const canvas = view('convoy-map-canvas');
      expect(StyleSheet.flatten(canvas.props.style)).toMatchObject({flex: 1, borderWidth: 0});
      await act(async () => {canvas.props.onLayout({nativeEvent: {layout: {width, height, x: 0, y: 0}}});});
      expect(tree.root.findAllByType(View).some(node =>
        StyleSheet.flatten(node.props.style)?.width === width &&
        StyleSheet.flatten(node.props.style)?.height === height)).toBe(true);
      const text = JSON.stringify(tree.toJSON());
      expect(text).toContain('Lead');
      expect(text).not.toContain('Offline convoy map');
      expect(text).not.toContain('LOCAL MAP PACK');
      expect(text).not.toContain('AUTHORISED MEMBERS');
      expect(text).not.toContain('Vehicles');
      expect(text).not.toContain('Convoy spread');
      expect(text).not.toContain('Speed');
      expect(readTile).toHaveBeenCalled();
      const row = view('convoy-floating-controls');
      expect(StyleSheet.flatten(row.props.style)).toMatchObject({
        position: 'absolute', left: 0, right: 0, justifyContent: 'center', flexDirection: 'row',
      });
      expect(row.findAllByType(TouchableOpacity).map(node => node.props.testID)).toEqual([
        'convoy-control-left', 'convoy-control-microphone', 'convoy-control-right',
      ]);
      const left = button('convoy-control-left');
      const mic = button('convoy-control-microphone');
      const right = button('convoy-control-right');
      expect(StyleSheet.flatten(left.props.style).width).toBe(56);
      expect(StyleSheet.flatten(right.props.style).width).toBe(56);
      expect(StyleSheet.flatten(mic.props.style).width).toBe(68);
      await act(async () => {left.props.onPress();});
      expect(JSON.stringify(tree.toJSON())).toContain('VIEW PACK');
      await act(async () => {left.props.onPress();});
      expect(JSON.stringify(tree.toJSON())).not.toContain('VIEW PACK');
      await act(async () => {mic.props.onPress(); right.props.onPress();});
      expect(onOpenRadio).toHaveBeenCalledTimes(1);
      expect(onOpenConvoy).toHaveBeenCalledTimes(1);
      await act(async () => {tree.unmount();});
    },
  );
});


describe('bundled Australia overview', () => {
  function builtInPack(): BushMeshMapPackCatalogEntry {
    const entry = readyPack();
    const id = 'bushmesh-au-builtin-v1';
    return {...entry, manifest: {...entry.manifest, id, name: 'Australia overview',
      bounds: {south: -46, west: 110, north: -9, east: 155},
      minZoom: 3, maxZoom: 8}, artifact: {...entry.artifact!, packId: id}};
  }

  it('loads the national overview on first launch without GPS or membership', async () => {
    const readTile = jest.fn(async () => 'file:///app/private/builtin.png');
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(<ConvoyMap activeConvoyId={null} authorisedMembers={[]}
        selfFix={null} packCatalog={[builtInPack()]} nowMs={now}
        operationalControls={{onOpenConvoy: jest.fn(), onOpenRadio: jest.fn()}}
        tileSource={{isAvailable: () => true, readTile}} />);
    });
    expect(readTile).toHaveBeenCalledWith(expect.objectContaining({z: 3}));
    expect(tree.root.findAllByType(Image).length).toBeGreaterThan(0);
    expect(JSON.stringify(tree.toJSON())).not.toContain('No position to center on');
    await act(async () => tree.unmount());
  });

  it('tries actual regional coverage then falls back to the bundled overview on missing tiles', async () => {
    const readTile = jest.fn<ReturnType<ConvoyMapTileSource['readTile']>, Parameters<ConvoyMapTileSource['readTile']>>(async ({pack}) =>
      pack.manifest.id === 'regional-pack' ? null : 'file:///app/private/overview.png');
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(<ConvoyMap activeConvoyId={null} authorisedMembers={[]}
        selfFix={self} packCatalog={[builtInPack(), readyPack()]} nowMs={now}
        operationalControls={{onOpenConvoy: jest.fn(), onOpenRadio: jest.fn()}}
        tileSource={{isAvailable: () => true, readTile}} />);
    });
    expect(readTile.mock.calls.some(([tile]) => tile.pack.manifest.id === 'regional-pack')).toBe(true);
    expect(readTile.mock.calls.some(([tile]) => tile.pack.manifest.id === 'bushmesh-au-builtin-v1')).toBe(true);
    expect(tree.root.findAllByType(Image).length).toBeGreaterThan(0);
    await act(async () => tree.unmount());
  });
});

describe('operational Convoy settings and quick actions', () => {
  const mic = {label: 'Camp chat', phase: 'idle', detail: '', level: null, active: false, needsDestination: false, onPress: jest.fn(), onCancel: jest.fn()};
  it('keeps map visible with accessible cog, mic and GPS recenter; opens settings locally', async () => {
    const open = jest.fn();
    let tree!: TestRenderer.ReactTestRenderer;
    const view = (page: 'hub' | 'radio' | null, needsDestination = false) => <ConvoyMap activeConvoyId={null} authorisedMembers={[]} selfFix={null}
      packCatalog={[readyPack()]} nowMs={now} operationalControls={{onOpenConvoy: jest.fn(),
        microphone: {...mic, needsDestination}, settingsPage: page, onSettingsPageChange: open}}/>;
    await act(async () => {tree = TestRenderer.create(view(null));});
    const press = (label: string) => tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === label)!.props.onPress();
    await act(async () => {press('Convoy settings');});
    expect(open).toHaveBeenLastCalledWith('hub');
    await act(async () => {tree.update(view('hub'));});
    const text = JSON.stringify(tree.toJSON());
    for (const label of ['Map & display', 'Offline maps', 'Radio & microphone', 'GPS & tracking', 'Convoy management']) expect(text).toContain(label);
    await act(async () => {press('Radio & microphone');});
    expect(open).toHaveBeenLastCalledWith('radio');
    await act(async () => {tree.update(view(null, true));});
    await act(async () => {press('Convoy microphone');});
    expect(open).toHaveBeenLastCalledWith('radio');
    expect(mic.onPress).not.toHaveBeenCalled();
    await act(async () => {tree.update(view(null));});
    await act(async () => {press('Recenter on GPS');});
    expect(JSON.stringify(tree.toJSON())).toContain('No fresh GPS fix');
    await act(async () => {press('Convoy microphone');});
    expect(mic.onPress).toHaveBeenCalledTimes(1);
    await act(async () => tree.unmount());
  });

  it('prioritises offline waypoint actions and exposes secondary panels with accessible expansion', async () => {
    const pack = readyPack();
    pack.manifest.id = 'bushmesh-au-builtin-v1';
    pack.artifact!.packId = pack.manifest.id;
    const save = jest.fn(), navigate = jest.fn(), quick = jest.fn();
    let tree!: TestRenderer.ReactTestRenderer;
    const view = (ready: boolean) => <ConvoyMap activeConvoyId={null} authorisedMembers={[]} selfFix={null}
      packCatalog={[pack]} nowMs={now} operationalControls={{onOpenConvoy: jest.fn(), microphone: mic,
        onSaveWaypoint: save, waypointSavingEnabled: ready, onSettingsPageChange: navigate,
        informationalQuickMessages: <TouchableOpacity accessibilityLabel="Test quick action" onPress={quick}><Text>Test quick action</Text></TouchableOpacity>,
        verifiedOverviewPanel: <Text>Test verified status detail</Text>}} />;
    await act(async () => {tree = TestRenderer.create(view(false));});
    const button = (label: string) => tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === label)!;
    const press = async (label: string) => {await act(async () => {button(label).props.onPress();});};
    const body = () => JSON.stringify(tree.toJSON());
    await press('Map options');
    expect(button('SAVE MAP CENTRE AS WAYPOINT').props.disabled).toBe(true);
    expect(body().indexOf('SAVE MAP CENTRE AS WAYPOINT')).toBeLessThan(body().indexOf('Quick Radio messages'));
    expect(body().indexOf('WAYPOINTS & NAVIGATION')).toBeLessThan(body().indexOf('Authenticated operational status'));
    expect(button('Quick Radio messages').props.accessibilityState.expanded).toBe(false);
    expect(button('Authenticated operational status').props.accessibilityState.expanded).toBe(false);
    expect(body()).not.toContain('Test quick action');
    expect(body()).not.toContain('Test verified status detail');
    await press('Quick Radio messages');
    expect(button('Quick Radio messages').props.accessibilityState.expanded).toBe(true);
    await press('Test quick action');
    expect(quick).toHaveBeenCalledTimes(1);
    await press('Quick Radio messages');
    expect(body()).not.toContain('Test quick action');
    await press('Authenticated operational status');
    expect(body()).toContain('Test verified status detail');
    await act(async () => {tree.update(view(true));});
    expect(button('SAVE MAP CENTRE AS WAYPOINT').props.disabled).toBe(false);
    await press('SAVE MAP CENTRE AS WAYPOINT');
    expect(save).toHaveBeenCalledWith({latitude: -37.5, longitude: 146.5});
    expect(body()).not.toContain('SAVE MAP CENTRE AS WAYPOINT');
    await press('Map options');
    expect(button('Authenticated operational status').props.accessibilityState.expanded).toBe(false);
    await press('WAYPOINTS & NAVIGATION');
    expect(navigate).toHaveBeenCalledWith('navigation');
    await act(async () => tree.unmount());
  });

  it('selects installed packs, persists the choice and returns to automatic selection', async () => {
    const persist = jest.fn();
    const pack = readyPack();
    const other = {...pack, manifest: {...pack.manifest, id: 'other-pack', name: 'Second region'},
      artifact: {...pack.artifact!, packId: 'other-pack'}};
    const readTile = jest.fn(async () => 'file:///app/private/test.png');
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {tree = TestRenderer.create(<ConvoyMap activeConvoyId={null} authorisedMembers={[]} selfFix={self}
      packCatalog={[pack, other]} nowMs={now} tileSource={{isAvailable: () => true, readTile}}
      operationalControls={{onOpenConvoy: jest.fn(), microphone: mic, onMapPreference: persist, settingsPage: 'display'}}/>);});
    const action = (label: string) => tree.root.findAllByType(TouchableOpacity).find(node =>
      node.findAllByType(Text).some(child => child.props.children === label))!;
    await act(async () => {action('Second region').props.onPress();});
    expect(persist).toHaveBeenLastCalledWith('other-pack');
    expect(readTile.mock.calls.length).toBeGreaterThan(0);
    await act(async () => {action('AUTO').props.onPress();});
    expect(persist).toHaveBeenLastCalledWith(null);
    await act(async () => tree.unmount());
  });
});

it('operational field vehicles are visible without diagnostics, selectable, stoppable and never members', async () => {
  const stop = jest.fn();
  const field = {id: 'channel-field:2:peer', label: 'CHANNEL · CarB',
    coordinate: {latitude: self.latitude, longitude: self.longitude + 0.0001},
    receivedAtMs: now - 1000, accuracyMeters: 8, simulated: false,
    trust: 'unverified-channel' as const, freshness: 'recent' as const, vehicleColor: 'blue' as const,
    speedKmh: 35, headingDegrees: 90};
  let tree!: TestRenderer.ReactTestRenderer;
  const view = (show: boolean, freshness: 'recent' | 'stale' | 'lost' = 'recent') =>
    <ConvoyMap activeConvoyId={null} authorisedMembers={[member]} selfFix={self}
    packCatalog={[]} nowMs={now} liveFieldPositions={show ? [{...field, freshness}] : []}
    operationalControls={{onOpenConvoy: jest.fn(), trackingSharing: show ? {label: 'UNVERIFIED SHARING ON', onStop: stop} : undefined}} />;
  await act(async () => {tree = TestRenderer.create(view(true));});
  const body = () => JSON.stringify(tree.toJSON());
  expect(body()).toContain('UNVERIFIED RADIO');
  expect(body()).toContain('CarB');
  expect(body()).not.toContain('authorised-lead');
  const press = (label: string) => tree.root.findAllByType(TouchableOpacity).find(node =>
    node.props.accessibilityLabel === label || node.findAllByType(Text).some(child => child.props.children === label))!.props.onPress();
  await act(async () => {press('Map options');});
  await act(async () => {press('CHANNEL · CarB · RECENT');});
  expect(body()).toContain('35 km/h');
  expect(body()).toContain('straight-line');
  await act(async () => {press('FOLLOW UNVERIFIED VEHICLE');});
  expect(body()).toContain('Following');
  await act(async () => {tree.update(view(true, 'stale'));});
  expect(body()).toContain('Follow paused · last known position');
  expect(body()).not.toContain('Following');
  await act(async () => {tree.update(view(true, 'recent'));});
  expect(body()).toContain('Following');
  expect(body()).not.toContain('Follow paused');
  await act(async () => {tree.update(view(true, 'lost'));});
  expect(body()).not.toContain('Following');
  expect(body()).not.toContain('Follow paused');
  await act(async () => {tree.update(view(true, 'recent'));});
  expect(body()).not.toContain('Following');
  await act(async () => {press('Stop position sharing');});
  expect(stop).toHaveBeenCalledTimes(1);
  await act(async () => {tree.update(view(false));});
  expect(body()).not.toContain('CarB');
  expect(body()).not.toContain('UNVERIFIED SHARING ON');
  await act(async () => tree.unmount());
});

test('integrated microphone without its handler stays on Convoy even if a legacy fallback exists', async () => {
  const legacy = jest.fn(), openChat = jest.fn();
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<ConvoyMap activeConvoyId={null} authorisedMembers={[]} selfFix={null} packCatalog={[]}
      operationalControls={{integratedMicrophone: true, onOpenConvoy: jest.fn(), onOpenRadio: legacy, onOpenConversation: openChat}}/>);
  });
  const microphone = tree.root.findAllByType(TouchableOpacity).find(node => node.props.testID === 'convoy-control-microphone')!;
  expect(microphone.props.disabled).toBe(true);
  expect(microphone.props.accessibilityLabel).toBe('Convoy microphone');
  await act(async () => {microphone.props.onPress();});
  expect(legacy).not.toHaveBeenCalled();
  expect(openChat).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});
