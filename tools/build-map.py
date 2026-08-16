#!/usr/bin/env python3
"""Turn raw Overpass JSON for Prague 13 into a compact game map file.

Coordinates are projected to local metres with north = -y (screen up),
origin at the north-west corner of the bounding box.
"""
import json, math, os, sys

S, W, N, E = 50.0230, 14.2950, 50.0600, 14.3650
LAT0 = (S + N) / 2
MPD_LAT = 111320.0
MPD_LON = 111320.0 * math.cos(math.radians(LAT0))

WORLD_W = (E - W) * MPD_LON
WORLD_H = (N - S) * MPD_LAT


def proj(lat, lon):
    return ((lon - W) * MPD_LON, (N - lat) * MPD_LAT)


def r(v):
    return round(v, 1)


# ── road classification ────────────────────────────────────────────────
ROAD_CLASS = {
    'motorway': (0, 15.0), 'motorway_link': (0, 8.0),
    'trunk': (1, 13.0), 'trunk_link': (1, 8.0),
    'primary': (2, 11.5), 'primary_link': (2, 7.5),
    'secondary': (3, 10.0), 'secondary_link': (3, 7.0),
    'tertiary': (4, 8.5), 'tertiary_link': (4, 6.5),
    'unclassified': (5, 6.5), 'residential': (5, 6.5),
    'living_street': (6, 5.5), 'pedestrian': (7, 5.0),
    'service': (8, 4.0),
}

BUILDING_LEVELS = {
    'apartments': 8, 'residential': 5, 'house': 2, 'detached': 2, 'terrace': 2,
    'semidetached_house': 2, 'bungalow': 1, 'hut': 1, 'shed': 1, 'garage': 1,
    'garages': 1, 'roof': 1, 'carport': 1, 'greenhouse': 1, 'conservatory': 1,
    'retail': 2, 'commercial': 4, 'office': 6, 'industrial': 3, 'warehouse': 3,
    'supermarket': 2, 'kindergarten': 2, 'school': 3, 'university': 4,
    'hospital': 5, 'church': 3, 'chapel': 2, 'public': 4, 'civic': 4,
    'sports_centre': 3, 'sports_hall': 3, 'stadium': 4, 'hotel': 6,
    'dormitory': 6, 'service': 1, 'transformer_tower': 1, 'water_tower': 3,
}

AREA_KIND = {
    # code: rendering class
    'forest': 1, 'wood': 1,
    'park': 2, 'garden': 2, 'village_green': 2, 'grass': 2, 'meadow': 2,
    'grassland': 2, 'recreation_ground': 2, 'nature_reserve': 2,
    'farmland': 3, 'farmyard': 3, 'orchard': 3, 'vineyard': 3, 'allotments': 3,
    'scrub': 4, 'heath': 4,
    'water': 5, 'reservoir': 5, 'basin': 5, 'wetland': 5,
    'pitch': 6, 'playground': 6, 'sports_centre': 6, 'golf_course': 6, 'stadium': 6,
    'parking': 7,
    'industrial': 8, 'commercial': 8, 'retail': 8, 'construction': 8, 'quarry': 8,
    'brownfield': 8, 'landfill': 8, 'railway': 8, 'garages': 8,
    'residential': 9, 'school': 9, 'hospital': 9, 'cemetery': 10,
}


def load(name):
    with open(os.path.join(os.path.dirname(__file__), name)) as f:
        return json.load(f)['elements']


def geom_pts(el):
    g = el.get('geometry')
    if not g:
        return None
    pts = []
    for p in g:
        if p is None or 'lat' not in p:
            return None
        x, y = proj(p['lat'], p['lon'])
        pts.append((x, y))
    return pts


def simplify(pts, eps=0.6):
    """Drop points that barely bend the line (perpendicular distance)."""
    if len(pts) < 3:
        return pts
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        ax, ay = out[-1]
        bx, by = pts[i]
        cx, cy = pts[i + 1]
        dx, dy = cx - ax, cy - ay
        L = math.hypot(dx, dy)
        d = abs(dy * bx - dx * by + cx * ay - cy * ax) / L if L > 1e-6 else 0.0
        if d > eps:
            out.append(pts[i])
    out.append(pts[-1])
    return out


def flat(pts):
    out = []
    for x, y in pts:
        out.append(r(x)); out.append(r(y))
    return out


def in_world(pts):
    return any(-200 <= x <= WORLD_W + 200 and -200 <= y <= WORLD_H + 200 for x, y in pts)


# ── roads ──────────────────────────────────────────────────────────────
roads = []
for el in load('roads.json'):
    t = el.get('tags', {})
    hw = t.get('highway')
    if hw not in ROAD_CLASS:
        continue
    pts = geom_pts(el)
    if not pts or len(pts) < 2 or not in_world(pts):
        continue
    cls, width = ROAD_CLASS[hw]
    try:
        lanes = int(float(t.get('lanes', 0)))
        if lanes > 0:
            width = max(width, lanes * 3.1 + 0.8)
    except ValueError:
        pass
    if t.get('tunnel') in ('yes', 'building_passage') or t.get('covered') == 'yes':
        continue
    rec = {'c': cls, 'w': round(width, 1), 'p': flat(pts)}
    rec['_nodes'] = el.get('nodes') or []
    name = t.get('name')
    if name:
        rec['n'] = name
    if t.get('oneway') in ('yes', '1', 'true'):
        rec['o'] = 1
    if t.get('bridge') in ('yes', 'viaduct'):
        rec['b'] = 1
    roads.append(rec)

# ── buildings ──────────────────────────────────────────────────────────
buildings = []
for el in load('buildings.json'):
    t = el.get('tags', {})
    pts = geom_pts(el)
    if not pts or len(pts) < 4 or not in_world(pts):
        continue
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    pts = simplify(pts, 0.5)
    if len(pts) < 3:
        continue

    h = None
    for key in ('height', 'building:height'):
        if key in t:
            try:
                h = float(str(t[key]).split()[0])
            except ValueError:
                pass
    if h is None:
        lv = None
        for key in ('building:levels', 'levels'):
            if key in t:
                try:
                    lv = float(str(t[key]).split(';')[0])
                except ValueError:
                    pass
        if lv is None:
            lv = BUILDING_LEVELS.get(t.get('building'), 3)
        h = lv * 3.15 + 1.2
    h = max(2.5, min(90.0, h))

    kind = t.get('building', 'yes')
    rec = {'h': round(h, 1), 'k': kind, 'p': flat(pts)}
    name = t.get('name')
    if name:
        rec['n'] = name
    if t.get('amenity'):
        rec['a'] = t['amenity']
    if t.get('shop'):
        rec['a'] = 'shop'
    buildings.append(rec)

# ── areas, water, rail ─────────────────────────────────────────────────
areas, rails, streams = [], [], []
for el in load('areas.json'):
    t = el.get('tags', {})
    pts = geom_pts(el)
    if not pts or not in_world(pts):
        continue

    if t.get('railway'):
        if len(pts) >= 2 and t.get('tunnel') not in ('yes',) and t.get('railway') in ('rail', 'light_rail', 'tram', 'subway'):
            if t.get('subway') == 'yes' and t.get('tunnel') == 'yes':
                continue
            rails.append({'p': flat(simplify(pts, 0.8)),
                          'k': t['railway'],
                          't': 1 if t.get('tunnel') == 'yes' else 0})
        continue

    if t.get('waterway') in ('stream', 'river', 'ditch', 'drain', 'canal'):
        if len(pts) >= 2:
            streams.append({'p': flat(simplify(pts, 0.8)),
                            'w': 4.0 if t['waterway'] == 'river' else 2.0})
        continue

    key = (t.get('leisure') or t.get('natural') or t.get('landuse')
           or t.get('amenity') or '')
    if t.get('natural') == 'water' or t.get('water'):
        key = 'water'
    code = AREA_KIND.get(key)
    if code is None:
        continue
    if len(pts) < 4:
        continue
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    pts = simplify(pts, 1.0)
    if len(pts) < 3:
        continue
    rec = {'t': code, 'p': flat(pts)}
    name = t.get('name')
    if name and code in (1, 2, 5, 6):
        rec['n'] = name
    areas.append(rec)

# render bigger areas first so small ones sit on top
areas.sort(key=lambda a: -len(a['p']))

# ── routing graph, straight from the real road topology ───────────────
DRIVABLE = {0, 1, 2, 3, 4, 5, 6, 8}     # everything except pedestrian (7)
node_index = {}
gx, gy = [], []
edges = []

for ri, rec in enumerate(roads):
    if rec['c'] not in DRIVABLE:
        continue
    ids = rec.pop('_nodes', [])
    xs = rec['p']
    if len(ids) * 2 != len(xs):
        continue
    idx = []
    for k, nid in enumerate(ids):
        if nid not in node_index:
            node_index[nid] = len(gx)
            gx.append(xs[k * 2]); gy.append(xs[k * 2 + 1])
        idx.append(node_index[nid])
    for k in range(len(idx) - 1):
        a, b = idx[k], idx[k + 1]
        if a != b:
            edges.append((a, b, ri))

for rec in roads:
    rec.pop('_nodes', None)

gnodes = []
for x, y in zip(gx, gy):
    gnodes.append(x); gnodes.append(y)
gedges = []
for a, b, ri in edges:
    gedges.append(a); gedges.append(b); gedges.append(ri)

# ── labelled points ───────────────────────────────────────────────────
PLACE_RANK = {'suburb': 0, 'quarter': 1, 'neighbourhood': 2, 'village': 1,
              'town': 0, 'locality': 3}
pois = []
for el in load('pois.json'):
    t = el.get('tags', {})
    name = t.get('name')
    if el['type'] == 'node':
        lat, lon = el.get('lat'), el.get('lon')
    else:
        c = el.get('center') or {}
        lat, lon = c.get('lat'), c.get('lon')
    if lat is None:
        continue
    x, y = proj(lat, lon)
    if not (0 <= x <= WORLD_W and 0 <= y <= WORLD_H):
        continue
    if t.get('place'):
        pois.append({'x': r(x), 'y': r(y), 'n': name, 't': 'place',
                     'r': PLACE_RANK.get(t['place'], 3)})
    elif t.get('railway') == 'station' or t.get('public_transport') == 'station':
        pois.append({'x': r(x), 'y': r(y), 'n': name, 't': 'metro'})
    elif t.get('amenity') == 'fuel':
        pois.append({'x': r(x), 'y': r(y), 'n': name or 'Benzina', 't': 'fuel'})
    elif t.get('amenity') == 'police':
        pois.append({'x': r(x), 'y': r(y), 'n': name or 'Policie', 't': 'police'})
    elif t.get('amenity') in ('hospital', 'clinic', 'doctors'):
        # Prague 13 has no hospital proper — its polyclinics are tagged
        # clinic/doctors, and they are where the ambulance would take you.
        pois.append({'x': r(x), 'y': r(y), 'n': name or 'Poliklinika',
                     't': 'medical', 'r': {'hospital': 0, 'clinic': 1, 'doctors': 2}[t['amenity']]})

out = {
    'world': [round(WORLD_W, 1), round(WORLD_H, 1)],
    'origin': {'south': S, 'west': W, 'north': N, 'east': E},
    'roads': roads,
    'buildings': buildings,
    'areas': areas,
    'rails': rails,
    'streams': streams,
    'pois': pois,
    'graph': {'n': gnodes, 'e': gedges},
}

dest = sys.argv[1]
with open(dest, 'w') as f:
    json.dump(out, f, separators=(',', ':'), ensure_ascii=False)

# Also emit a plain-script copy, so the game runs from file:// with no server.
js_dest = os.path.splitext(dest)[0] + '.js'
with open(js_dest, 'w') as f:
    f.write('/* Generated from %s by tools/build-map.py - do not edit.\n'
            % os.path.basename(dest))
    f.write('   Loaded as a plain script so the game runs from file:// with no server. */\n')
    f.write('window.PRAGUE13 = ')
    json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
    f.write(';\n')

print('world %.0f x %.0f m' % (WORLD_W, WORLD_H))
print('roads     ', len(roads))
print('buildings ', len(buildings))
print('areas     ', len(areas))
print('rails     ', len(rails))
print('streams   ', len(streams))
print('graph      %d nodes / %d edges' % (len(gnodes) // 2, len(gedges) // 3))
print('pois      ', len(pois))
print('size      %.2f MB (+ %s)' % (os.path.getsize(dest) / 1e6, os.path.basename(js_dest)))

named = sorted({r['n'] for r in roads if 'n' in r})
print('named streets', len(named))
for n in named:
    if 'trbok' in n or 'hrad' in n:
        print('  ->', n)
