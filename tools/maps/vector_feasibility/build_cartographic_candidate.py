#!/usr/bin/env python3
"""Derive an isolated, deterministic style-only candidate from verified Worker 2 assets."""
import copy, hashlib, json, sys
from pathlib import Path

BASE_SHA = 'c8d336499b3ce14f368054fda5d18ad4841b72581af99f374156d195c03399d1'
BASE_ID = 'bushmesh-vic-high-country-vector-v2'
CANDIDATE_ID = 'bushmesh-vic-high-country-vector-v2-carto-v1'
VERSION = 'feasibility-b271c01b7197-carto-v1'
TILE_SHA = '0d0806384083ee65f1558e833aa87a646f277febc7ac5bfe72496404f73a3e10'
CANDIDATE_SHA = '9fcc933a404bca27cf14b9bae629b22d1a6b14e7ec72d8f0632c14334e56678a'
CAMP = ['in', ['get', 'subclass'], ['literal', ['camp_site', 'caravan_site']]]

def digest(data):
    return hashlib.sha256(data).hexdigest()

def encode(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n').encode('utf-8')

def derive_style(raw):
    style = json.loads(raw)
    layers = style['layers']
    camp = next(x for x in layers if x['id'] == 'camp-icons')
    poi = next(x for x in layers if x['id'] == 'poi-names')
    assert camp['filter'] == CAMP and camp['layout'] == {'icon-image': 'camp', 'icon-size': 1}
    assert 'filter' not in poi and poi['minzoom'] == 13
    # One feature owns icon and optional name. Preserve collision checks.
    # Highest geographic symbol layer has placement priority. Below z13
    # retain the original icon-only policy.
    camp['layout'].update(copy.deepcopy(poi['layout']))
    camp['layout'].update({'text-field': ['step', ['zoom'], '', 13, copy.deepcopy(poi['layout']['text-field'])],
                           'text-anchor': 'top', 'text-offset': [0, 1.1],
                           'text-optional': True, 'icon-optional': False,
                           'icon-allow-overlap': False, 'icon-ignore-placement': False,
                           'text-allow-overlap': False, 'text-ignore-placement': False})
    camp['paint'] = copy.deepcopy(poi['paint'])
    poi['filter'] = ['!', copy.deepcopy(CAMP)]
    layers.remove(camp)
    layers.append(camp)
    style['name'] += ' campsite cartography v1'
    return encode(style)

def build(source, dest):
    raw = (source / 'manifest.json').read_bytes()
    assert digest(raw) == BASE_SHA
    base = json.loads(raw)
    assert base['packageId'] == BASE_ID and len(base['components']) == 267
    candidate = copy.deepcopy(base)
    candidate['packageId'] = CANDIDATE_ID
    candidate['packageVersion'] = VERSION
    # Original source snapshot timestamps retained; no new geographic dataset.
    dest.mkdir(parents=True, exist_ok=False)
    for row in candidate['components']:
        rel = row['relativePath']
        p = (source / rel).resolve()
        assert p.is_relative_to(source.resolve()) and p.is_file()
        data = p.read_bytes()
        assert len(data) == row['expectedBytes'] and digest(data) == row['sha256']
        if row['kind'] in ('style-day', 'style-night'):
            data = derive_style(data)
            row['expectedBytes'], row['sha256'] = len(data), digest(data)
        q = dest / rel
        q.parent.mkdir(parents=True, exist_ok=True)
        q.write_bytes(data)
    manifest = encode(candidate)
    assert digest(manifest) == CANDIDATE_SHA
    (dest / 'manifest.json').write_bytes(manifest)
    assert (source / 'manifest.json').read_bytes() == raw
    assert digest((dest / 'high-country.pmtiles').read_bytes()) == TILE_SHA
    changed = [x['relativePath'] for x,y in zip(candidate['components'],base['components']) if x != y]
    assert sorted(changed) == ['day.json','night.json']
    print('CARTO_CANDIDATE package='+CANDIDATE_ID+' manifestSha256='+digest(manifest)+' unchangedComponents=265')
    for row in candidate['components']:
        if row['kind'] in ('style-day','style-night','vector-map'):
            print(row['relativePath'], row['sha256'], row['expectedBytes'])

if __name__ == '__main__':
    build(*(Path(x).resolve() for x in sys.argv[1:]))
