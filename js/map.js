'use strict';
/* ────────────────────────────────────────────────────────────────────────
   Praha 13 — world built from real OpenStreetMap geometry.

   data/prague13.json holds the district projected to local metres
   (north = -y), covering 50.023–50.060 N, 14.295–14.365 E: Stodůlky,
   Lužiny, Nové Butovice, Velká Ohrada, Třebonice, Zličín and the
   Prokopské údolí valley. Every street, building footprint and building
   height in the game is the real one. All game units are metres.
   ──────────────────────────────────────────────────────────────────────── */

const CELL = 2;          // collision grid resolution, metres
const IDX_CELL = 128;    // spatial index bucket, metres

/* Road classes, matching the exporter. */
const RC = {
  MOTORWAY: 0, TRUNK: 1, PRIMARY: 2, SECONDARY: 3, TERTIARY: 4,
  RESIDENTIAL: 5, LIVING: 6, PEDESTRIAN: 7, SERVICE: 8
};

const ROAD_STYLE = [
  { fill: '#3d424b', edge: '#2b2f36', dash: true },   // motorway
  { fill: '#3d424b', edge: '#2b2f36', dash: true },   // trunk
  { fill: '#3f444d', edge: '#2c3038', dash: true },   // primary
  { fill: '#3e434c', edge: '#2c3038', dash: true },   // secondary
  { fill: '#3c414a', edge: '#2c3038', dash: true },   // tertiary
  { fill: '#3a3f48', edge: '#2b2f36', dash: false },  // residential
  { fill: '#3a3f47', edge: '#2b2f36', dash: false },  // living street
  { fill: '#6f6a63', edge: '#565049', dash: false },  // pedestrian
  { fill: '#383c44', edge: '#2a2e35', dash: false }   // service
];

/* Area classes, matching the exporter. */
const AREA_STYLE = [
  null,
  { c: '#2f4a25' },   // 1 forest
  { c: '#3e6130' },   // 2 park / grass
  { c: '#6d6a3a' },   // 3 farmland / allotments
  { c: '#43552f' },   // 4 scrub
  { c: '#26536f' },   // 5 water
  { c: '#4a6b3c' },   // 6 pitch / sports
  { c: '#44474e' },   // 7 parking
  { c: '#4b4a48' },   // 8 industrial / retail
  { c: '#43483f' },   // 9 residential landuse
  { c: '#4a5340' }    // 10 cemetery
];

/* ── spatial index ───────────────────────────────────────────────────── */
class Index {
  constructor(w, h, count) {
    this.gw = Math.ceil(w / IDX_CELL) + 1;
    this.gh = Math.ceil(h / IDX_CELL) + 1;
    this.cells = new Array(this.gw * this.gh);
    this.mark = new Int32Array(count);
    this.mark.fill(-1);
    this.stamp = 0;
  }
  add(i, x0, y0, x1, y1) {
    const cx0 = clamp((x0 / IDX_CELL) | 0, 0, this.gw - 1);
    const cx1 = clamp((x1 / IDX_CELL) | 0, 0, this.gw - 1);
    const cy0 = clamp((y0 / IDX_CELL) | 0, 0, this.gh - 1);
    const cy1 = clamp((y1 / IDX_CELL) | 0, 0, this.gh - 1);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const k = cy * this.gw + cx;
        (this.cells[k] || (this.cells[k] = [])).push(i);
      }
  }
  /** Collect unique item indices whose bucket overlaps the box, into `out`. */
  query(x0, y0, x1, y1, out) {
    out.length = 0;
    const s = ++this.stamp;
    const cx0 = clamp((x0 / IDX_CELL) | 0, 0, this.gw - 1);
    const cx1 = clamp((x1 / IDX_CELL) | 0, 0, this.gw - 1);
    const cy0 = clamp((y0 / IDX_CELL) | 0, 0, this.gh - 1);
    const cy1 = clamp((y1 / IDX_CELL) | 0, 0, this.gh - 1);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const list = this.cells[cy * this.gw + cx];
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const id = list[i];
          if (this.mark[id] === s) continue;
          this.mark[id] = s;
          out.push(id);
        }
      }
    return out;
  }
}

/* ── building looks ──────────────────────────────────────────────────── */
const PANEL_WALLS = ['#d9d3c3', '#c9d5dd', '#e1cdb1', '#cfd8c6', '#d9c4c4',
  '#bdc9d6', '#e3d9c0', '#cdc6b4', '#d6dbe0'];
const HOUSE_WALLS = ['#e6ddca', '#dcc9ad', '#d2bda0', '#e8d6b9', '#d8d2c4'];
const OFFICE_WALLS = ['#8a9aa8', '#75899a', '#9dabb6', '#7f90a1', '#66798c'];
const WORK_WALLS = ['#a6a29a', '#96a0a4', '#b0a894', '#8f9490'];

function buildingStyle(kind, h, hash) {
  const p = (n, arr) => arr[n % arr.length];
  switch (kind) {
    case 'house': case 'detached': case 'terrace': case 'semidetached_house':
    case 'bungalow': case 'farm': case 'farm_auxiliary':
      return { wall: p(hash, HOUSE_WALLS), roof: '#8e4632', pitched: true };
    case 'garage': case 'garages': case 'shed': case 'hut': case 'carport':
    case 'roof': case 'greenhouse': case 'service':
      return { wall: '#9a978f', roof: '#565a5e', pitched: false };
    case 'industrial': case 'warehouse': case 'manufacture':
      return { wall: p(hash, WORK_WALLS), roof: '#5d6064', pitched: false };
    case 'commercial': case 'retail': case 'supermarket': case 'office':
    case 'hotel': case 'kiosk':
      return { wall: p(hash, OFFICE_WALLS), roof: '#485058', pitched: false };
    case 'church': case 'chapel': case 'cathedral':
      return { wall: '#efe6d2', roof: '#7d3b2c', pitched: true };
    case 'school': case 'kindergarten': case 'university': case 'college':
      return { wall: '#d7dbdd', roof: '#5a6068', pitched: false };
    case 'hospital':
      return { wall: '#e9eef2', roof: '#b8403c', pitched: false };
    default:
      // apartments and everything unlabelled: the panelák palette
      return { wall: p(hash, PANEL_WALLS), roof: h > 20 ? '#55565c' : '#5f6066', pitched: false };
  }
}

/* ── the world ───────────────────────────────────────────────────────── */
const World = {
  w: 0, h: 0,
  roads: [], buildings: [], areas: [], rails: [], streams: [],
  trees: [], lights: [], labels: [], garages: [], pois: [],
  nodes: [], nodeX: null, nodeY: null,
  solid: null, gw: 0, gh: 0,
  idxB: null, idxR: null, idxA: null, idxT: null, idxN: null,
  minimap: null,
  spawn: { x: 0, y: 0 },
  hospitals: [], policeStations: [],

  isSolid(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return true;
    return this.solid[((y / CELL) | 0) * this.gw + ((x / CELL) | 0)] === 1;
  }
};

/* ── geometry helpers ────────────────────────────────────────────────── */
function polyBBox(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    if (p[i] < x0) x0 = p[i];
    if (p[i] > x1) x1 = p[i];
    if (p[i + 1] < y0) y0 = p[i + 1];
    if (p[i + 1] > y1) y1 = p[i + 1];
  }
  return [x0, y0, x1, y1];
}

function polyArea2(p) {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i += 2) {
    const j = (i + 2) % n;
    a += p[i] * p[j + 1] - p[j] * p[i + 1];
  }
  return a;
}

function pointInPoly(p, x, y) {
  let inside = false;
  for (let i = 0, n = p.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = p[i], yi = p[i + 1], xj = p[j], yj = p[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Scanline-fill a polygon into the collision grid. */
function rasterPoly(p, value) {
  const [bx0, by0, bx1, by1] = polyBBox(p);
  const gy0 = clamp((by0 / CELL) | 0, 0, World.gh - 1);
  const gy1 = clamp((by1 / CELL) | 0, 0, World.gh - 1);
  const xs = [];
  for (let gy = gy0; gy <= gy1; gy++) {
    const wy = (gy + .5) * CELL;
    xs.length = 0;
    for (let i = 0, n = p.length, j = n - 2; i < n; j = i, i += 2) {
      const y1 = p[j + 1], y2 = p[i + 1];
      if ((y1 <= wy && y2 > wy) || (y2 <= wy && y1 > wy)) {
        const t = (wy - y1) / (y2 - y1);
        xs.push(p[j] + t * (p[i] - p[j]));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const row = gy * World.gw;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const gx0 = clamp(Math.round(xs[k] / CELL), 0, World.gw - 1);
      const gx1 = clamp(Math.round(xs[k + 1] / CELL), 0, World.gw - 1);
      for (let gx = gx0; gx < gx1; gx++) World.solid[row + gx] = value;
    }
  }
}

/* ── load & build ────────────────────────────────────────────────────── */
async function loadWorld(url, onProgress) {
  // data/prague13.js normally preloads this, which is what lets the game run
  // straight off the filesystem. Fall back to fetch when it isn't there.
  let data = window.PRAGUE13;
  if (!data) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Cannot load ' + url + ' (' + res.status + ')');
    data = await res.json();
  }
  if (onProgress) onProgress('Stavím Prahu 13…');

  World.w = data.world[0];
  World.h = data.world[1];
  World.gw = Math.ceil(World.w / CELL);
  World.gh = Math.ceil(World.h / CELL);
  World.solid = new Uint8Array(World.gw * World.gh);

  const rng = makeRng(13013);

  /* roads */
  World.roads = data.roads.map(r => {
    const p = Float32Array.from(r.p);
    const bb = polyBBox(p);
    return { n: r.n || null, c: r.c, w: r.w, one: !!r.o, bridge: !!r.b, p, bb };
  });
  World.idxR = new Index(World.w, World.h, World.roads.length);
  World.roads.forEach((r, i) => World.idxR.add(i, r.bb[0], r.bb[1], r.bb[2], r.bb[3]));

  /* areas */
  World.areas = data.areas.map(a => {
    const p = Float32Array.from(a.p);
    return { t: a.t, n: a.n || null, p, bb: polyBBox(p) };
  });
  World.idxA = new Index(World.w, World.h, World.areas.length);
  World.areas.forEach((a, i) => World.idxA.add(i, a.bb[0], a.bb[1], a.bb[2], a.bb[3]));

  /* buildings */
  World.buildings = data.buildings.map((b, i) => {
    const p = Float32Array.from(b.p);
    const bb = polyBBox(p);
    const hash = (i * 2654435761) >>> 0;
    const st = buildingStyle(b.k, b.h, hash % 1024);
    return {
      p, bb, h: b.h, kind: b.k, name: b.n || null, amenity: b.a || null,
      wall: st.wall, roof: st.roof,
      ccw: polyArea2(p) > 0,
      depth: bb[2] + bb[3],                      // painter's-algorithm key
      cx: (bb[0] + bb[2]) / 2, cy: (bb[1] + bb[3]) / 2,
      lit: (hash % 100) < 78
    };
  });
  World.idxB = new Index(World.w, World.h, World.buildings.length);
  World.buildings.forEach((b, i) => World.idxB.add(i, b.bb[0], b.bb[1], b.bb[2], b.bb[3]));

  /* rails & streams */
  World.rails = data.rails.map(r => {
    const p = Float32Array.from(r.p);
    return { p, bb: polyBBox(p), kind: r.k };
  });
  World.streams = data.streams.map(s => {
    const p = Float32Array.from(s.p);
    return { p, bb: polyBBox(s.p), w: s.w };
  });

  if (onProgress) onProgress('Zdím baráky…');

  /* collision: buildings and open water are solid */
  for (const b of World.buildings) rasterPoly(b.p, 1);
  for (const a of World.areas) if (a.t === 5) rasterPoly(a.p, 1);

  /* traffic graph */
  buildGraph(data.graph);

  /* scenery */
  scatterTrees(rng);
  placeStreetLights();

  /* labels, spawn points, garages */
  buildPois(data.pois);

  renderMinimapTexture();
  if (onProgress) onProgress('Hotovo');
  return World;
}

function buildGraph(g) {
  const n = g.n.length / 2;
  World.nodeX = Float32Array.from({ length: n }, (_, i) => g.n[i * 2]);
  World.nodeY = Float32Array.from({ length: n }, (_, i) => g.n[i * 2 + 1]);
  const nodes = new Array(n);
  for (let i = 0; i < n; i++) nodes[i] = { x: World.nodeX[i], y: World.nodeY[i], nb: [], road: -1 };
  for (let e = 0; e < g.e.length; e += 3) {
    const a = g.e[e], b = g.e[e + 1], ri = g.e[e + 2];
    if (a === b) continue;
    nodes[a].nb.push(b); nodes[b].nb.push(a);
    if (nodes[a].road < 0) nodes[a].road = ri;
    if (nodes[b].road < 0) nodes[b].road = ri;
  }
  for (const nd of nodes) nd.nb = nd.nb.map(i => nodes[i]);   // indices → refs
  World.nodes = nodes;
  World.idxN = new Index(World.w, World.h, n);
  for (let i = 0; i < n; i++) {
    if (!nodes[i].nb.length) continue;
    World.idxN.add(i, nodes[i].x, nodes[i].y, nodes[i].x, nodes[i].y);
  }
}

function scatterTrees(rng) {
  const trees = [];
  for (const a of World.areas) {
    if (a.t !== 1 && a.t !== 2 && a.t !== 4) continue;
    const spacing = a.t === 1 ? 11 : a.t === 4 ? 15 : 20;
    const [x0, y0, x1, y1] = a.bb;
    if ((x1 - x0) * (y1 - y0) > 900000) continue;          // skip huge landuse blobs
    for (let y = y0; y < y1; y += spacing) {
      for (let x = x0; x < x1; x += spacing) {
        const px = x + rng() * spacing, py = y + rng() * spacing;
        if (!pointInPoly(a.p, px, py)) continue;
        if (World.isSolid(px, py)) continue;
        trees.push({
          x: px, y: py,
          r: 2.2 + rng() * 2.6,
          h: 4 + rng() * 6,
          c: a.t === 1 ? (rng() < .3 ? '#2c4a22' : '#35562a') : (rng() < .3 ? '#3c6030' : '#456a33')
        });
        if (trees.length > 14000) break;
      }
      if (trees.length > 14000) break;
    }
    if (trees.length > 14000) break;
  }
  // street trees along residential roads
  World.trees = trees;
  World.idxT = new Index(World.w, World.h, trees.length);
  trees.forEach((t, i) => World.idxT.add(i, t.x - t.r, t.y - t.r, t.x + t.r, t.y + t.r));
}

function placeStreetLights() {
  const lights = [];
  for (const r of World.roads) {
    if (r.c > RC.TERTIARY && r.c !== RC.RESIDENTIAL) continue;
    const step = r.c <= RC.SECONDARY ? 32 : 46;
    const off = r.w / 2 + 1.2;
    let carry = 0, side = 1;
    for (let i = 0; i + 3 < r.p.length; i += 2) {
      const ax = r.p[i], ay = r.p[i + 1], bx = r.p[i + 2], by = r.p[i + 3];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < .01) continue;
      const ux = (bx - ax) / len, uy = (by - ay) / len;
      for (let d = carry; d < len; d += step) {
        lights.push({ x: ax + ux * d - uy * off * side, y: ay + uy * d + ux * off * side });
        side = -side;
      }
      carry = (carry - len) % step + step;
    }
    if (lights.length > 7000) break;
  }
  World.lights = lights;
}

function buildPois(pois) {
  World.pois = pois || [];
  for (const p of World.pois) {
    if (p.t === 'place') World.labels.push({ x: p.x, y: p.y, text: p.n, t: 'place', rank: p.r });
    else if (p.t === 'metro') World.labels.push({ x: p.x, y: p.y, text: p.n, t: 'metro' });
  }
  for (const a of World.areas) {
    if (a.n && (a.t === 1 || a.t === 2 || a.t === 5)) {
      World.labels.push({ x: (a.bb[0] + a.bb[2]) / 2, y: (a.bb[1] + a.bb[3]) / 2, text: a.n, t: 'green' });
    }
  }

  // Autoservis = real fuel stations; fall back to big car parks
  const fuel = World.pois.filter(p => p.t === 'fuel');
  for (const f of fuel) World.garages.push({ x: f.x, y: f.y, r: 14, name: f.n || 'Autoservis' });
  if (World.garages.length < 3) {
    for (const a of World.areas) {
      if (a.t !== 7) continue;
      const w = a.bb[2] - a.bb[0], h = a.bb[3] - a.bb[1];
      if (w * h < 1600) continue;
      World.garages.push({ x: (a.bb[0] + a.bb[2]) / 2, y: (a.bb[1] + a.bb[3]) / 2, r: 14, name: 'Autoservis' });
      if (World.garages.length >= 6) break;
    }
  }
  for (const g of World.garages) World.labels.push({ x: g.x, y: g.y, text: 'AUTOSERVIS', t: 'garage' });

  // start on Petrbokova, Velká Ohrada
  const start = findStreet('Petrbokova') || { x: World.w / 2, y: World.h / 2 };
  World.spawn = start;

  // Where you wake up after BUSTED / WASTED. Prague 13 has no hospital proper,
  // so the polyclinics stand in — ranked so a real one wins over a dentist.
  World.policeStations = World.pois.filter(p => p.t === 'police')
    .map(p => ({ x: p.x, y: p.y, n: p.n || 'Policie' }));
  World.hospitals = World.pois.filter(p => p.t === 'medical')
    .sort((a, b) => (a.r === undefined ? 9 : a.r) - (b.r === undefined ? 9 : b.r))
    .map(p => ({ x: p.x, y: p.y, n: p.n || 'Poliklinika' }));

  if (!World.policeStations.length) World.policeStations = [{ x: start.x, y: start.y, n: 'Policie' }];
  if (!World.hospitals.length) World.hospitals = [{ x: start.x, y: start.y, n: 'Poliklinika' }];
}

/** Closest entry of a {x,y} list to a point. */
function nearestOf(list, x, y) {
  let best = list[0], bd = Infinity;
  for (const p of list) {
    const d = dist2(p.x, p.y, x, y);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/** Midpoint of a named street, nudged onto free ground. */
function findStreet(name) {
  for (const r of World.roads) {
    if (r.n !== name) continue;
    const i = ((r.p.length / 2 / 2) | 0) * 2;
    let x = r.p[i], y = r.p[i + 1];
    for (let k = 0; k < 12 && World.isSolid(x, y); k++) { x += 2; y += 2; }
    return { x, y };
  }
  return null;
}

/** Name of the closest road to a point (real OSM street names). */
const _snBuf = [];
function streetNameAt(x, y) {
  World.idxR.query(x - 60, y - 60, x + 60, y + 60, _snBuf);
  let best = null, bestD = 3600;
  for (const i of _snBuf) {
    const r = World.roads[i];
    if (!r.n) continue;
    const p = r.p;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const d = segDist2(x, y, p[k], p[k + 1], p[k + 2], p[k + 3]);
      if (d < bestD) { bestD = d; best = r.n; }
    }
  }
  if (best) return best;
  // otherwise fall back to the district name
  let bd = Infinity, bn = 'Praha 13';
  for (const l of World.labels) {
    if (l.t !== 'place') continue;
    const d = dist2(x, y, l.x, l.y);
    if (d < bd) { bd = d; bn = l.text; }
  }
  return bn;
}

function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 1e-9 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx, cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

/* ── minimap texture ─────────────────────────────────────────────────── */
function renderMinimapTexture() {
  const SC = 0.16;                       // px per metre
  const c = document.createElement('canvas');
  c.width = Math.ceil(World.w * SC);
  c.height = Math.ceil(World.h * SC);
  const g = c.getContext('2d');
  g.fillStyle = '#39412f';
  g.fillRect(0, 0, c.width, c.height);
  g.setTransform(SC, 0, 0, SC, 0, 0);

  const poly = (p) => {
    g.beginPath();
    g.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
    g.closePath();
  };
  for (const a of World.areas) {
    const st = AREA_STYLE[a.t];
    if (!st) continue;
    g.fillStyle = st.c; poly(a.p); g.fill();
  }
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    for (const r of World.roads) {
      if (r.c === RC.PEDESTRIAN) continue;
      const major = r.c <= RC.SECONDARY;
      if ((pass === 0) === major) continue;
      g.strokeStyle = major ? '#8d949e' : '#5d626b';
      g.lineWidth = Math.max(4, r.w * (major ? 1.5 : 1));
      g.beginPath();
      g.moveTo(r.p[0], r.p[1]);
      for (let i = 2; i < r.p.length; i += 2) g.lineTo(r.p[i], r.p[i + 1]);
      g.stroke();
    }
  }
  g.fillStyle = 'rgba(214,208,196,.75)';
  for (const b of World.buildings) { poly(b.p); g.fill(); }
  g.strokeStyle = 'rgba(120,130,140,.9)';
  g.lineWidth = 6;
  for (const r of World.rails) {
    g.beginPath();
    g.moveTo(r.p[0], r.p[1]);
    for (let i = 2; i < r.p.length; i += 2) g.lineTo(r.p[i], r.p[i + 1]);
    g.stroke();
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  World.minimap = c;
  World.minimapScale = SC;
}
