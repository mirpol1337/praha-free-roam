'use strict';
/* ────────────────────────────────────────────────────────────────────────
   Isometric renderer.

   World space is metres (x east, y south, z up). The ground plane is drawn
   under a single canvas transform so real OSM polygons and road polylines
   project for free; anything with height is projected by hand and drawn
   back-to-front by its (x + y) depth key.
   ──────────────────────────────────────────────────────────────────────── */

const ISO_K = 0.70710678;   // cos 45° — the map rotation
const ISO_TILT = 0.52;      // vertical squash: how far we lean over the city
const ISO_Z = 0.78;         // screen-up per metre of height

const Render = {
  canvas: null, ctx: null,
  w: 0, h: 0, dpr: 1,
  cam: { x: 0, y: 0, zoom: 7, shake: 0 },
  view: { x0: 0, y0: 0, x1: 0, y1: 0 },
  buf: [], buf2: [], drawList: [],

  init(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.resize();
    addEventListener('resize', () => this.resize());
  },

  resize() {
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = innerWidth; this.h = innerHeight;
    this.canvas.width = (this.w * this.dpr) | 0;
    this.canvas.height = (this.h * this.dpr) | 0;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this._vig = null;
  },

  /* ── projection ────────────────────────────────────────────────────── */
  px(x, y) { return (x - y) * ISO_K; },
  py(x, y) { return (x + y) * ISO_K * ISO_TILT; },
  sx(x, y) { return ((x - y) * ISO_K - this.cpx) * this.cam.zoom + this.w / 2; },
  sy(x, y, z) { return ((x + y) * ISO_K * ISO_TILT - (z || 0) * ISO_Z - this.cpy) * this.cam.zoom + this.h / 2; },

  /** Screen point (z = 0 ground plane) back to world metres. */
  unproject(sxp, syp) {
    const PX = (sxp - this.w / 2) / this.cam.zoom + this.cpx;
    const PY = (syp - this.h / 2) / this.cam.zoom + this.cpy;
    const u = PX / ISO_K, v = PY / (ISO_K * ISO_TILT);
    return { x: (u + v) / 2, y: (v - u) / 2 };
  },

  /** Screen direction (ix,iy) expressed as a world-space direction. */
  screenDirToWorld(ix, iy) {
    const wx = ix + iy / ISO_TILT;
    const wy = iy / ISO_TILT - ix;
    const l = Math.hypot(wx, wy);
    return l < 1e-6 ? { x: 0, y: 0 } : { x: wx / l, y: wy / l };
  },

  updateView() {
    this.cpx = this.px(this.cam.x, this.cam.y);
    this.cpy = this.py(this.cam.x, this.cam.y);
    // world AABB of the visible screen, padded for tall buildings off-screen
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [a, b] of [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]]) {
      const p = this.unproject(a, b);
      if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
    }
    const padTop = 120;                       // tall blocks poke down into view
    this.view.x0 = x0 - 20; this.view.y0 = y0 - 20;
    this.view.x1 = x1 + padTop; this.view.y1 = y1 + padTop;
  },

  /* ── frame ─────────────────────────────────────────────────────────── */
  draw(dt) {
    const ctx = this.ctx, cam = this.cam;
    if (cam.shake > 0) cam.shake = Math.max(0, cam.shake - dt * 26);
    const shx = (Math.random() - .5) * cam.shake, shy = (Math.random() - .5) * cam.shake;

    this.updateView();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.save();
    ctx.translate(shx, shy);

    this.drawGround();
    this.drawTall();
    this.drawParticles();
    this.drawNight();
    this.drawLabels();
    this.drawRaceGate();
    this.drawMissionTarget();
    this.drawFloatTexts();
    this.drawOverlayFx();

    ctx.restore();
    this.drawMinimap();
    this.drawMissionHud();
  },

  /** Apply the world→screen matrix so plain world coordinates can be drawn. */
  setWorldTransform(zOffset) {
    const z = this.cam.zoom, d = this.dpr;
    const a = ISO_K * z, b = ISO_K * ISO_TILT * z;
    const e = -this.cpx * z + this.w / 2;
    const f = -this.cpy * z + this.h / 2 - (zOffset || 0) * ISO_Z * z;
    this.ctx.setTransform(a * d, b * d, -a * d, b * d, e * d, f * d);
  },
  clearWorldTransform() { this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); },

  tracePoly(p) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath();
  },
  traceLine(p) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
  },

  /* ── ground plane ──────────────────────────────────────────────────── */
  drawGround() {
    const ctx = this.ctx, v = this.view;
    ctx.fillStyle = '#151820';
    ctx.fillRect(0, 0, this.w, this.h);

    this.setWorldTransform(0);

    // base ground
    ctx.fillStyle = '#4e5c3c';
    ctx.fillRect(-500, -500, World.w + 1000, World.h + 1000);

    // landuse / parks / water
    const areas = World.idxA.query(v.x0, v.y0, v.x1, v.y1, this.buf);
    areas.sort((a, b) => b - a);               // exporter ordered big → small
    for (const i of areas) {
      const a = World.areas[i];
      const st = AREA_STYLE[a.t];
      if (!st) continue;
      ctx.fillStyle = st.c;
      this.tracePoly(a.p);
      ctx.fill();
    }

    // streams
    ctx.strokeStyle = '#2b5a76';
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const s of World.streams) {
      if (s.bb[2] < v.x0 || s.bb[0] > v.x1 || s.bb[3] < v.y0 || s.bb[1] > v.y1) continue;
      ctx.lineWidth = s.w;
      this.traceLine(s.p); ctx.stroke();
    }

    // roads: pavement casing first, then the carriageway, minor class first
    const roads = World.idxR.query(v.x0, v.y0, v.x1, v.y1, this.buf2);
    roads.sort((a, b) => World.roads[b].c - World.roads[a].c);

    for (const i of roads) {
      const r = World.roads[i];
      if (r.c === RC.SERVICE) continue;
      ctx.strokeStyle = '#7d8189';
      ctx.lineWidth = r.w + (r.c <= RC.TERTIARY ? 4.4 : 3.0);
      this.traceLine(r.p); ctx.stroke();
    }
    for (const i of roads) {
      const r = World.roads[i];
      ctx.strokeStyle = ROAD_STYLE[r.c].fill;
      ctx.lineWidth = r.w;
      this.traceLine(r.p); ctx.stroke();
    }

    // lane markings
    if (this.cam.zoom > 3.4) {
      ctx.strokeStyle = 'rgba(230,226,208,.5)';
      ctx.lineWidth = 0.22;
      ctx.setLineDash([3.5, 4.5]);
      for (const i of roads) {
        const r = World.roads[i];
        if (!ROAD_STYLE[r.c].dash || r.one) continue;
        this.traceLine(r.p); ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // railway
    for (const r of World.rails) {
      if (r.bb[2] < v.x0 || r.bb[0] > v.x1 || r.bb[3] < v.y0 || r.bb[1] > v.y1) continue;
      ctx.strokeStyle = '#4a443c'; ctx.lineWidth = 5.2;
      this.traceLine(r.p); ctx.stroke();
      ctx.strokeStyle = '#7d8590'; ctx.lineWidth = 0.5;
      this.traceLine(r.p); ctx.stroke();
    }

    // ground decals (blood, scorch)
    for (const d of Game.decals) {
      if (d.x < v.x0 || d.x > v.x1 || d.y < v.y0 || d.y > v.y1) continue;
      ctx.globalAlpha = d.a;
      ctx.fillStyle = d.c;
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;

    this.clearWorldTransform();
  },

  /* ── everything with height, sorted back to front ──────────────────── */
  drawTall() {
    const v = this.view;
    const list = this.drawList;
    list.length = 0;

    for (const i of World.idxB.query(v.x0, v.y0, v.x1, v.y1, this.buf)) {
      const b = World.buildings[i];
      list.push({ d: b.depth, k: 0, o: b });
    }
    if (this.cam.zoom > 2.6) {
      for (const i of World.idxT.query(v.x0, v.y0, v.x1, v.y1, this.buf2)) {
        const t = World.trees[i];
        list.push({ d: t.x + t.y, k: 1, o: t });
      }
    }
    for (const veh of Game.vehicles) {
      if (veh.x < v.x0 - 20 || veh.x > v.x1 || veh.y < v.y0 - 20 || veh.y > v.y1) continue;
      list.push({ d: veh.x + veh.y, k: 2, o: veh });
    }
    for (const p of Game.peds) {
      if (p.x < v.x0 || p.x > v.x1 || p.y < v.y0 || p.y > v.y1) continue;
      list.push({ d: p.x + p.y + (p.dead ? -0.2 : 0), k: 3, o: p });
    }
    for (const p of Game.pickups) {
      if (p.cool > 0 || p.x < v.x0 || p.x > v.x1 || p.y < v.y0 || p.y > v.y1) continue;
      list.push({ d: p.x + p.y, k: 4, o: p });
    }
    const pl = Game.player;
    if (!pl.vehicle) list.push({ d: pl.x + pl.y + .01, k: 5, o: pl });

    list.sort((a, b) => a.d - b.d);

    for (const it of list) {
      switch (it.k) {
        case 0: this.drawBuilding(it.o); break;
        case 1: this.drawTree(it.o); break;
        case 2: this.drawVehicle(it.o); break;
        case 3: this.drawPed(it.o); break;
        case 4: this.drawPickup(it.o); break;
        case 5: this.drawPlayer(it.o); break;
      }
    }
  },

  /** Extrude a world polygon into an isometric prism. */
  drawPrism(p, h, wallC, roofC, ccw, outline) {
    const ctx = this.ctx;
    const n = p.length;
    const night = Game.nightFactor;

    // side faces: only those whose outward normal points at the camera (+x,+y)
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const ax = p[j], ay = p[j + 1], bx = p[i], by = p[i + 1];
      const dx = bx - ax, dy = by - ay;
      const nx = ccw ? dy : -dy, ny = ccw ? -dx : dx;
      if (nx + ny <= 0) continue;                       // facing away
      // shade by orientation so the two faces read differently
      const l = Math.hypot(nx, ny) || 1;
      const f = 0.52 + 0.30 * (nx / l);
      ctx.fillStyle = shade(wallC, (f) * (1 - night * .42));
      ctx.beginPath();
      ctx.moveTo(this.sx(ax, ay), this.sy(ax, ay, 0));
      ctx.lineTo(this.sx(bx, by), this.sy(bx, by, 0));
      ctx.lineTo(this.sx(bx, by), this.sy(bx, by, h));
      ctx.lineTo(this.sx(ax, ay), this.sy(ax, ay, h));
      ctx.closePath();
      ctx.fill();
    }

    // roof
    ctx.fillStyle = shade(roofC, 1 - night * .45);
    ctx.beginPath();
    ctx.moveTo(this.sx(p[0], p[1]), this.sy(p[0], p[1], h));
    for (let i = 2; i < n; i += 2) ctx.lineTo(this.sx(p[i], p[i + 1]), this.sy(p[i], p[i + 1], h));
    ctx.closePath();
    ctx.fill();
    if (outline && this.cam.zoom > 4) {
      ctx.strokeStyle = 'rgba(0,0,0,.30)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  },

  drawBuilding(b) {
    const ctx = this.ctx;
    const night = Game.nightFactor;

    // contact shadow on the ground
    if (this.cam.zoom > 3) {
      ctx.fillStyle = 'rgba(0,0,0,.22)';
      const p = b.p, off = b.h * .18;
      ctx.beginPath();
      ctx.moveTo(this.sx(p[0] + off, p[1] + off), this.sy(p[0] + off, p[1] + off, 0));
      for (let i = 2; i < p.length; i += 2)
        ctx.lineTo(this.sx(p[i] + off, p[i + 1] + off), this.sy(p[i] + off, p[i + 1] + off, 0));
      ctx.closePath(); ctx.fill();
    }

    this.drawPrism(b.p, b.h, b.wall, b.roof, b.ccw, true);

    // lit windows: a warm wash over the camera-facing walls
    if (night > .2 && b.lit && b.h > 4 && this.cam.zoom > 3.2) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(255,201,112,' + (0.06 + night * 0.17).toFixed(3) + ')';
      const p = b.p, n = p.length;
      for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
        const ax = p[j], ay = p[j + 1], bx = p[i], by = p[i + 1];
        const dx = bx - ax, dy = by - ay;
        const nx = b.ccw ? dy : -dy, ny = b.ccw ? -dx : dx;
        if (nx + ny <= 0) continue;
        ctx.beginPath();
        ctx.moveTo(this.sx(ax, ay), this.sy(ax, ay, 0));
        ctx.lineTo(this.sx(bx, by), this.sy(bx, by, 0));
        ctx.lineTo(this.sx(bx, by), this.sy(bx, by, b.h));
        ctx.lineTo(this.sx(ax, ay), this.sy(ax, ay, b.h));
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    if (b.name && this.cam.zoom > 5.5 && b.h > 5) {
      ctx.save();
      ctx.font = '700 11px system-ui,sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const x = this.sx(b.cx, b.cy), y = this.sy(b.cx, b.cy, b.h) - 4;
      const tw = ctx.measureText(b.name).width;
      ctx.fillStyle = 'rgba(0,0,0,.5)';
      ctx.fillRect(x - tw / 2 - 5, y - 8, tw + 10, 16);
      ctx.fillStyle = '#ffe9b0';
      ctx.fillText(b.name, x, y);
      ctx.restore();
    }
  },

  drawTree(t) {
    const ctx = this.ctx;
    const night = Game.nightFactor;
    const x = this.sx(t.x, t.y);
    const yb = this.sy(t.x, t.y, 0);
    const yt = this.sy(t.x, t.y, t.h);
    const rz = t.r * this.cam.zoom;

    ctx.fillStyle = 'rgba(0,0,0,.22)';
    ctx.beginPath();
    ctx.ellipse(x + t.r * .5 * this.cam.zoom, yb + t.r * .3 * this.cam.zoom,
      rz * .9, rz * .9 * ISO_TILT, 0, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = shade('#4a3826', 1 - night * .4);
    ctx.lineWidth = Math.max(1, t.r * .28 * this.cam.zoom);
    ctx.beginPath(); ctx.moveTo(x, yb); ctx.lineTo(x, yt + rz * .5); ctx.stroke();

    ctx.fillStyle = shade(t.c, 1 - night * .45);
    ctx.beginPath(); ctx.arc(x, yt, rz, 0, TAU); ctx.fill();
    ctx.fillStyle = shade(t.c, 1.28 - night * .5);
    ctx.beginPath(); ctx.arc(x - rz * .28, yt - rz * .3, rz * .55, 0, TAU); ctx.fill();
  },

  /* ── vehicles ──────────────────────────────────────────────────────── */
  drawVehicle(v) {
    const ctx = this.ctx;
    const night = Game.nightFactor;
    const c = Math.cos(v.a), s = Math.sin(v.a);
    const hl = v.l / 2, hw = v.w / 2;
    // body outline in world space
    const local = (fx, fy) => [v.x + c * fx - s * fy, v.y + s * fx + c * fy];
    const poly = [];
    const shape = [
      [hl, -hw * .72], [hl * .93, -hw], [-hl * .93, -hw], [-hl, -hw * .72],
      [-hl, hw * .72], [-hl * .93, hw], [hl * .93, hw], [hl, hw * .72]
    ];
    for (const [fx, fy] of shape) { const q = local(fx, fy); poly.push(q[0], q[1]); }

    // shadow
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath();
    for (let i = 0; i < poly.length; i += 2) {
      const X = this.sx(poly[i] + .35, poly[i + 1] + .35);
      const Y = this.sy(poly[i] + .35, poly[i + 1] + .35, 0);
      i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
    }
    ctx.closePath(); ctx.fill();

    if (v.dead) {
      this.drawPrism(poly, 0.9, '#2b2724', '#241f1c', polyArea2(poly) > 0, false);
      return;
    }

    const bodyH = v.type === 'bus' || v.type === 'truck' || v.type === 'van' ? 1.5 : 0.75;
    const ccw = polyArea2(poly) > 0;
    this.drawPrism(poly, bodyH, v.color, shade(v.color, 1.12), ccw, false);

    // cabin sitting on the body
    const cab = [];
    const cs = v.type === 'bus' || v.type === 'truck'
      ? [[hl * .55, -hw * .92], [hl * .92, -hw * .92], [hl * .92, hw * .92], [hl * .55, hw * .92]]
      : [[hl * .42, -hw * .86], [-hl * .34, -hw * .86], [-hl * .34, hw * .86], [hl * .42, hw * .86]];
    for (const [fx, fy] of cs) { const q = local(fx, fy); cab.push(q[0], q[1]); }
    const cabTop = bodyH + (v.type === 'bus' || v.type === 'truck' ? 1.2 : 0.62);
    this.ctx.save();
    this.ctx.translate(0, -bodyH * ISO_Z * this.cam.zoom);
    this.drawPrism(cab, cabTop - bodyH, shade(v.color, .82), '#232a33', polyArea2(cab) > 0, false);
    this.ctx.restore();

    // markings
    if (v.type === 'police' || v.type === 'ambo') {
      const on = (Game.time * 6 + v.lightPhase) % 1 < .5;
      const bar = local(0, 0);
      const X = this.sx(bar[0], bar[1]), Y = this.sy(bar[0], bar[1], cabTop + .18);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (v.sirenOn) {
        const g = ctx.createRadialGradient(X, Y, 0, X, Y, 5 * this.cam.zoom);
        g.addColorStop(0, on ? 'rgba(80,140,255,.95)' : 'rgba(255,70,70,.95)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(X, Y, 5 * this.cam.zoom, 0, TAU); ctx.fill();
      }
      ctx.restore();
      ctx.fillStyle = v.sirenOn ? (on ? '#4d8bff' : '#ff4d4d') : '#2a3550';
      ctx.fillRect(X - 0.5 * this.cam.zoom, Y - 0.22 * this.cam.zoom,
        1.0 * this.cam.zoom, 0.44 * this.cam.zoom);
    }

    // headlights
    if (night > .25 && v.speed > 1) {
      const f = local(hl, 0);
      const X = this.sx(f[0], f[1]), Y = this.sy(f[0], f[1], .6);
      const dir = local(hl + 26, 0);
      const DX = this.sx(dir[0], dir[1]), DY = this.sy(dir[0], dir[1], .6);
      const g = ctx.createLinearGradient(X, Y, DX, DY);
      g.addColorStop(0, 'rgba(255,240,190,' + (.20 * night).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,240,190,0)');
      const l1 = local(hl + 26, -9), l2 = local(hl + 26, 9);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(X, Y);
      ctx.lineTo(this.sx(l1[0], l1[1]), this.sy(l1[0], l1[1], .3));
      ctx.lineTo(this.sx(l2[0], l2[1]), this.sy(l2[0], l2[1], .3));
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    // passenger aboard — a small bobbing marker over the roof
    if (v.driver === 'player' && Game.mission && Game.mission.phase === 'dropoff') {
      const X = this.sx(v.x, v.y), Y = this.sy(v.x, v.y, cabTop + 1.1 + Math.sin(Game.time * 3) * .15);
      ctx.fillStyle = Game.mission.vip ? '#b565f0' : '#ffd166';
      ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(X, Y, 3.5, 0, TAU); ctx.fill(); ctx.stroke();
    }

    // bounty target — a pulsing ring and a warning mark over the roof (gold for a jackpot wave)
    if (v.bounty) {
      const t = Game.time;
      const golden = Game.mission && Game.mission.type === 'bounty' && Game.mission.golden;
      const col = golden ? '#ffd700' : '#ff5a52';
      const X0 = this.sx(v.x, v.y), Y0 = this.sy(v.x, v.y, 0);
      const pulse = 1 + Math.sin(t * 4) * .15;
      ctx.save();
      ctx.strokeStyle = golden ? 'rgba(255,215,0,.9)' : 'rgba(255,90,82,.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(X0, Y0, 1.3 * this.cam.zoom * pulse, 1.3 * this.cam.zoom * ISO_TILT * pulse, 0, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 3;
      ctx.font = '800 20px system-ui,sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const iy = this.sy(v.x, v.y, cabTop + 1.6 + Math.sin(t * 3) * .15);
      const icon = golden ? '$' : '!';
      ctx.strokeText(icon, X0, iy);
      ctx.fillText(icon, X0, iy);
      ctx.restore();
    }
  },

  /* ── people ────────────────────────────────────────────────────────── */
  drawFigure(x, y, a, shirt, pants, skin, walk, moving, dead, scale) {
    const ctx = this.ctx, z = this.cam.zoom;
    const S = scale || 1;
    const X = this.sx(x, y), Yb = this.sy(x, y, 0);
    const night = Game.nightFactor;

    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath();
    ctx.ellipse(X + .2 * z, Yb + .1 * z, .45 * z * S, .45 * z * S * ISO_TILT, 0, 0, TAU);
    ctx.fill();

    if (dead) {
      ctx.fillStyle = shade(shirt, .7);
      ctx.beginPath();
      ctx.ellipse(X, Yb - .1 * z, .8 * z * S, .38 * z * S, a, 0, TAU);
      ctx.fill();
      return;
    }

    const sw = moving ? Math.sin(walk) * .18 : 0;
    const col = (c, f) => shade(c, (f || 1) * (1 - night * .4));
    // legs
    ctx.strokeStyle = col(pants, .95);
    ctx.lineWidth = .26 * z * S;
    ctx.lineCap = 'round';
    for (const o of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(X + o * .16 * z * S, this.sy(x, y, .85 * S));
      ctx.lineTo(X + (o * .16 + sw * o) * z * S, Yb);
      ctx.stroke();
    }
    // torso
    ctx.strokeStyle = col(shirt);
    ctx.lineWidth = .52 * z * S;
    ctx.beginPath();
    ctx.moveTo(X, this.sy(x, y, .82 * S));
    ctx.lineTo(X, this.sy(x, y, 1.45 * S));
    ctx.stroke();
    // arms hint the facing direction
    const ax = Math.cos(a) * .42 * S, ay = Math.sin(a) * .42 * S;
    ctx.strokeStyle = col(shirt, .85);
    ctx.lineWidth = .2 * z * S;
    ctx.beginPath();
    ctx.moveTo(X, this.sy(x, y, 1.32 * S));
    ctx.lineTo(this.sx(x + ax, y + ay), this.sy(x + ax, y + ay, 1.18 * S));
    ctx.stroke();
    // head
    ctx.fillStyle = col(skin);
    ctx.beginPath();
    ctx.arc(X, this.sy(x, y, 1.66 * S), .27 * z * S, 0, TAU);
    ctx.fill();
  },

  drawPed(p) {
    this.drawFigure(p.x, p.y, p.a, p.shirt, p.pants, p.skin, p.walk, p.speed > .3, p.dead, 1);
    if (p.kind === 'cop' && !p.dead && this.cam.zoom > 4) {
      const ctx = this.ctx;
      ctx.fillStyle = '#12315c';
      const X = this.sx(p.x, p.y), Y = this.sy(p.x, p.y, 1.8);
      ctx.fillRect(X - .28 * this.cam.zoom, Y - .12 * this.cam.zoom,
        .56 * this.cam.zoom, .22 * this.cam.zoom);
    }
    if (p.kind === 'fare' && !p.dead) {
      const ctx = this.ctx, z = this.cam.zoom, t = Game.time;
      const col = p.vip ? '#b565f0' : '#ffd166';
      const X = this.sx(p.x, p.y), Y = this.sy(p.x, p.y, 0);
      const pulse = 1 + Math.sin(t * 4) * .15;
      ctx.save();
      ctx.strokeStyle = p.vip ? 'rgba(181,101,240,.85)' : 'rgba(255,209,102,.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(X, Y, 1.1 * z * pulse, 1.1 * z * ISO_TILT * pulse, 0, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 3;
      ctx.font = '800 20px system-ui,sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const iy = this.sy(p.x, p.y, 2.3 + Math.sin(t * 3) * .15);
      const icon = p.vip ? '$' : '?';
      ctx.strokeText(icon, X, iy);
      ctx.fillText(icon, X, iy);
      ctx.restore();
    }
  },

  drawPlayer(p) {
    // a faint ring so you never lose yourself among the pedestrians
    const ctx = this.ctx, z = this.cam.zoom;
    const X = this.sx(p.x, p.y), Y = this.sy(p.x, p.y, 0);
    ctx.strokeStyle = 'rgba(255,220,140,.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(X, Y, .95 * z, .95 * z * ISO_TILT, 0, 0, TAU);
    ctx.stroke();

    this.drawFigure(p.x, p.y, p.a, '#e8552f', '#232838', '#efc49a', p.walk, p.speed > .3, p.dead, 1.06);
    // aim line so the crosshair reads at this angle
    if (!p.dead && p.weapon !== 'fists') {
      const ctx = this.ctx;
      const tx = p.x + Math.cos(p.a) * 2.2, ty = p.y + Math.sin(p.a) * 2.2;
      ctx.strokeStyle = 'rgba(255,220,120,.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.sx(p.x, p.y), this.sy(p.x, p.y, 1.25));
      ctx.lineTo(this.sx(tx, ty), this.sy(tx, ty, 1.15));
      ctx.stroke();
    }
  },

  drawPickup(p) {
    const ctx = this.ctx, z = this.cam.zoom;
    const bob = .25 + Math.sin(Game.time * 3 + p.t) * .12;
    const X = this.sx(p.x, p.y), Y = this.sy(p.x, p.y, bob + .5);
    const col = {
      pistol: '#d8dde4', smg: '#c2c8d0', shotgun: '#c08a4a',
      armor: '#4aa8ff', health: '#3ddc84', money: '#ffd166'
    }[p.type] || '#fff';

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(X, Y, 0, X, Y, 2.6 * z);
    g.addColorStop(0, col + 'bb'); g.addColorStop(1, col + '00');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(X, Y, 2.6 * z, 0, TAU); ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(X, Y);
    ctx.rotate(Math.sin(Game.time * 1.2 + p.t) * .35);
    ctx.fillStyle = col;
    const s = .34 * z;
    if (p.type === 'health' || p.type === 'armor') {
      ctx.fillRect(-s * .35, -s, s * .7, s * 2);
      ctx.fillRect(-s, -s * .35, s * 2, s * .7);
    } else if (p.type === 'money') {
      ctx.fillRect(-s * 1.1, -s * .6, s * 2.2, s * 1.2);
      ctx.fillStyle = '#8a6a12';
      ctx.fillRect(-s * .7, -s * .25, s * 1.4, s * .5);
    } else {
      ctx.fillRect(-s * 1.1, -s * .3, s * 2.2, s * .6);
      ctx.fillRect(s * .3, -s * .1, s * .5, s * .9);
    }
    ctx.restore();
  },

  /* ── particles & tracers ───────────────────────────────────────────── */
  drawParticles() {
    const ctx = this.ctx, z = this.cam.zoom;
    ctx.save();
    for (const p of Game.particles) {
      const a = clamp(p.life / p.max, 0, 1);
      const X = this.sx(p.x, p.y), Y = this.sy(p.x, p.y, p.z || 0);
      ctx.globalCompositeOperation = (p.kind === 'fire' || p.kind === 'spark') ? 'lighter' : 'source-over';
      ctx.globalAlpha = a * (p.kind === 'smoke' ? .5 : 1);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(X, Y, Math.max(.6, p.size * z), 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(255,236,170,.85)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (const b of Game.bullets) {
      ctx.moveTo(this.sx(b.px, b.py), this.sy(b.px, b.py, 1.1));
      ctx.lineTo(this.sx(b.x, b.y), this.sy(b.x, b.y, 1.1));
    }
    ctx.stroke();
    ctx.restore();
  },

  /* ── night ─────────────────────────────────────────────────────────── */
  drawNight() {
    const n = Game.nightFactor;
    if (n <= .02) return;
    const ctx = this.ctx, v = this.view, z = this.cam.zoom;
    ctx.save();
    ctx.fillStyle = 'rgba(10,16,42,' + (n * .52).toFixed(3) + ')';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = 'lighter';
    const r = 14 * z;
    for (const l of World.lights) {
      if (l.x < v.x0 || l.x > v.x1 || l.y < v.y0 || l.y > v.y1) continue;
      const X = this.sx(l.x, l.y), Y = this.sy(l.x, l.y, 0);
      const g = ctx.createRadialGradient(X, Y, 0, X, Y, r);
      g.addColorStop(0, 'rgba(255,206,128,' + (.55 * n).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,212,140,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(X, Y, r, r * ISO_TILT * 1.5, 0, 0, TAU); ctx.fill();
      // the lamp head itself
      const Yh = this.sy(l.x, l.y, 7);
      const lamp = ctx.createRadialGradient(X, Yh, 0, X, Yh, 1.6 * z);
      lamp.addColorStop(0, 'rgba(255,236,196,' + (.85 * n).toFixed(3) + ')');
      lamp.addColorStop(1, 'rgba(255,214,150,0)');
      ctx.fillStyle = lamp;
      ctx.beginPath(); ctx.arc(X, Yh, 1.6 * z, 0, TAU); ctx.fill();
    }
    ctx.restore();
  },

  /* ── place labels ──────────────────────────────────────────────────── */
  drawLabels() {
    const ctx = this.ctx, v = this.view, z = this.cam.zoom;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const l of World.labels) {
      if (l.x < v.x0 || l.x > v.x1 || l.y < v.y0 || l.y > v.y1) continue;
      let size = 0, color = null;
      if (l.t === 'place') {
        if (l.rank > 1 && z < 5) continue;
        size = l.rank === 0 ? 20 : 15;
        color = 'rgba(255,255,255,.30)';
      } else if (l.t === 'green') {
        if (z < 4) continue;
        size = 13; color = 'rgba(200,230,190,.42)';
      } else if (l.t === 'metro') {
        if (z < 4) continue;
        size = 12; color = 'rgba(140,200,255,.75)';
      } else if (l.t === 'garage') {
        size = 13; color = 'rgba(255,209,102,.9)';
      }
      if (!color) continue;
      ctx.font = '800 ' + size + 'px system-ui,sans-serif';
      ctx.fillStyle = color;
      const X = this.sx(l.x, l.y), Y = this.sy(l.x, l.y, l.t === 'garage' ? 6 : 0);
      if (l.t === 'metro' || l.t === 'garage') {
        const tw = ctx.measureText(l.text).width;
        ctx.fillStyle = 'rgba(0,0,0,.45)';
        ctx.fillRect(X - tw / 2 - 5, Y - 9, tw + 10, 18);
        ctx.fillStyle = color;
      }
      ctx.fillText(l.text, X, Y);
    }
    ctx.restore();
  },

  /* ── mission markers ───────────────────────────────────────────────── */
  /** Ground beacon target — only where a beacon should actually render (not a moving ped/car). */
  missionBeaconPos() {
    const m = Game.mission;
    if (!m) return null;
    if (m.type === 'race') return m.checkpoints[m.idx];
    if (m.type === 'bounty' || m.type === 'stunt') return null;
    if (m.phase !== 'dropoff') return null;
    return { x: m.dropX, y: m.dropY };
  },

  /** Closest still-alive bounty target to the player — the wave's current objective. */
  nearestBountyTarget() {
    const m = Game.mission;
    if (!m || m.type !== 'bounty') return null;
    const alive = m.targets.filter(t => !t.dead);
    if (!alive.length) return null;
    const p = Game.player;
    const px = p.vehicle ? p.vehicle.x : p.x, py = p.vehicle ? p.vehicle.y : p.y;
    let best = alive[0], bd = dist2(alive[0].x, alive[0].y, px, py);
    for (const t of alive) {
      const d = dist2(t.x, t.y, px, py);
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  },

  /** Any current objective, including the pickup-phase fare — used by the compass and minimap. */
  missionBlipPos() {
    const m = Game.mission;
    if (!m) return null;
    if (m.type === 'stunt') return null;
    if (m.type === 'race') return m.checkpoints[m.idx];
    if (m.type === 'bounty') {
      const t = this.nearestBountyTarget();
      return t ? { x: t.x, y: t.y } : null;
    }
    return m.phase === 'pickup' ? { x: m.ped.x, y: m.ped.y } : { x: m.dropX, y: m.dropY };
  },

  /**
   * Single source of truth for "what color represents this objective" — the compass
   * arrow, minimap dot, and race gate marker all defer to this instead of each
   * re-implementing the same type/golden/vip lookup.
   * Accepts either a Game.mission object or a Game.raceGate object (the gate has no
   * .type field, which is exactly how the two are told apart here).
   */
  missionColor(m) {
    if (!m) return null;
    if (!m.type) return m.golden ? '#ffd700' : '#ffd166';           // race gate
    if (m.type === 'race') return m.golden ? '#ffd700' : '#3ddc84';
    if (m.type === 'bounty') return m.golden ? '#ffd700' : '#ff5a52';
    if (m.phase === 'pickup') return m.vip ? '#b565f0' : '#ffd166'; // fare
    return '#3ddc84';                                                // fare dropoff
  },

  drawRaceGate() {
    const g = Game.raceGate;
    if (!g) return;
    const ctx = this.ctx, t = Game.time;
    const col = this.missionColor(g);

    this.setWorldTransform(0);
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = .3;
    ctx.setLineDash([.5, .4]);
    ctx.beginPath(); ctx.arc(g.x, g.y, 3 + Math.sin(t * 3) * .3, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    this.clearWorldTransform();

    const X = this.sx(g.x, g.y);
    const Y0 = this.sy(g.x, g.y, 0);
    const Y1 = this.sy(g.x, g.y, 10 + Math.sin(t * 2));
    ctx.save();
    ctx.strokeStyle = g.golden ? 'rgba(255,215,0,.9)' : 'rgba(255,209,102,.8)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X, Y0); ctx.lineTo(X, Y1); ctx.stroke();
    ctx.font = '800 13px system-ui,sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const label = g.golden ? 'ZLATÝ ZÁVOD' : 'ZÁVOD';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(0,0,0,.5)';
    ctx.fillRect(X - tw / 2 - 6, Y1 - 10, tw + 12, 20);
    ctx.fillStyle = col;
    ctx.fillText(label, X, Y1);
    ctx.restore();
  },

  drawMissionTarget() {
    const tp = this.missionBeaconPos();
    if (!tp) return;
    const ctx = this.ctx, t = Game.time;
    const golden = Game.mission && Game.mission.type === 'race' && Game.mission.golden;
    const rgb = golden ? '255,215,0' : '61,220,132';

    this.setWorldTransform(0);
    const r = 2.2 + Math.sin(t * 3) * .3;
    ctx.save();
    ctx.strokeStyle = 'rgb(' + rgb + ')';
    ctx.lineWidth = .3;
    ctx.beginPath(); ctx.arc(tp.x, tp.y, r, 0, TAU); ctx.stroke();
    ctx.strokeStyle = 'rgba(' + rgb + ',.5)';
    ctx.lineWidth = .18;
    ctx.setLineDash([.6, .5]);
    ctx.beginPath(); ctx.arc(tp.x, tp.y, r * 1.6, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    this.clearWorldTransform();

    const X = this.sx(tp.x, tp.y);
    const Y0 = this.sy(tp.x, tp.y, 0);
    const Y1 = this.sy(tp.x, tp.y, 14 + Math.sin(t * 2) * 1.5);
    const g = ctx.createLinearGradient(X, Y1, X, Y0);
    g.addColorStop(0, 'rgba(' + rgb + ',0)');
    g.addColorStop(1, 'rgba(' + rgb + ',.8)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X, Y0); ctx.lineTo(X, Y1); ctx.stroke();
  },

  drawFloatTexts() {
    if (!Game.floatTexts.length) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '800 15px system-ui,sans-serif';
    for (const f of Game.floatTexts) {
      const elapsed = f.max - f.life;
      const X = this.sx(f.x, f.y);
      const Y = this.sy(f.x, f.y, 1.6 + elapsed * 1.6);
      ctx.globalAlpha = clamp(f.life / f.max, 0, 1);
      ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 3;
      ctx.strokeText(f.text, X, Y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, X, Y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  },

  /** Stunt runs have no target position — just a pulsing progress/timer label, no compass arrow. */
  drawStuntHud(m) {
    const ctx = this.ctx;
    let fontSize = 13, col = '#7ad1ff';
    if (m.timeLeft > 0 && m.timeLeft <= 5) {
      fontSize = 13 * (1 + Math.sin(Game.time * 10) * .18);
      col = '#ff5a52';
    }
    let label = 'KASKADÉR ' + m.count + '/' + m.target + ' · ' + Math.max(0, m.timeLeft | 0) + ' s';
    if (Game.missionStreak > 0) label += '  ✦' + Game.missionStreak;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '700 ' + fontSize.toFixed(1) + 'px system-ui,sans-serif';
    ctx.fillStyle = col;
    ctx.shadowColor = '#000'; ctx.shadowBlur = 6;
    ctx.fillText(label, this.w / 2, this.h - 96);
    ctx.restore();
  },

  drawMissionHud() {
    if (Game.state !== 'playing') return;
    const m = Game.mission;
    const gate = Game.raceGate;
    if (!m && !gate) return;
    if (m && m.type === 'stunt') { this.drawStuntHud(m); return; }
    const blip = m ? this.missionBlipPos() : gate;
    if (!blip) return;   // e.g. a bounty wave resolving this frame with nothing left alive to point at
    const ctx = this.ctx;
    const p = Game.player;
    const px = p.vehicle ? p.vehicle.x : p.x, py = p.vehicle ? p.vehicle.y : p.y;

    const tx = blip.x, ty = blip.y, col = this.missionColor(m || gate);
    let label;

    const dx = this.sx(tx, ty) - this.w / 2;
    const dy = this.sy(tx, ty, 0) - this.h / 2;
    const ang = Math.atan2(dy, dx);
    const R = Math.min(this.w, this.h) * .38;

    if (Math.hypot(dx, dy) > R) {
      const cx = this.w / 2 + Math.cos(ang) * R, cy = this.h / 2 + Math.sin(ang) * R;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(14, 0); ctx.lineTo(-8, -9); ctx.lineTo(-8, 9); ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.restore();
    }

    const d = dist(px, py, tx, ty);
    let timeLeft = null;
    if (m && m.type === 'race') {
      timeLeft = m.timeLeft;
      const raceName = m.golden ? 'ZLATÝ ZÁVOD' : 'ZÁVOD';
      label = raceName + ' ' + (m.idx + 1) + '/' + m.checkpoints.length + ' · ' + Math.round(d) + ' m · ' + Math.max(0, timeLeft | 0) + ' s';
    } else if (m && m.type === 'bounty') {
      timeLeft = m.timeLeft;
      const name = m.golden ? 'ZLATÝ BOUNTY' : 'BOUNTY';
      label = (m.targets.length > 1 ? name + ' ' + m.targets.length + '× · ' : name + ' · ')
        + Math.round(d) + ' m · ' + Math.max(0, timeLeft | 0) + ' s';
    } else if (m) {
      timeLeft = m.phase === 'pickup' ? m.waitT : m.timeLeft;
      const fareName = m.phase === 'pickup' ? (m.vip ? 'VIP ZÁKAZNÍK' : 'ZÁKAZNÍK') : 'CÍL';
      label = fareName + ' · ' + Math.round(d) + ' m · ' + Math.max(0, timeLeft | 0) + ' s';
    } else {
      label = (gate.golden ? 'ZLATÝ ZÁVOD · ' : 'ZÁVOD · ') + Math.round(d) + ' m';
    }
    if (m && Game.missionStreak > 0) label += '  ✦' + Game.missionStreak;

    // urgency pulse — grow and flash red as a running timer nears zero
    let fontSize = 13, textCol = col;
    if (timeLeft !== null && timeLeft > 0 && timeLeft <= 5) {
      fontSize = 13 * (1 + Math.sin(Game.time * 10) * .18);
      textCol = '#ff5a52';
    }
    ctx.save();
    ctx.textAlign = 'center';
    ctx.font = '700 ' + fontSize.toFixed(1) + 'px system-ui,sans-serif';
    ctx.fillStyle = textCol;
    ctx.shadowColor = '#000'; ctx.shadowBlur = 6;
    ctx.fillText(label, this.w / 2, this.h - 96);
    ctx.restore();
  },

  drawOverlayFx() {
    const ctx = this.ctx;
    const f = Game.damageFlash;
    if (f > 0) {
      const g = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * .25,
        this.w / 2, this.h / 2, Math.max(this.w, this.h) * .7);
      g.addColorStop(0, 'rgba(190,20,20,0)');
      g.addColorStop(1, 'rgba(190,20,20,' + (f * 1.6).toFixed(3) + ')');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.w, this.h);
    }
    if (!this._vig) {
      const g = ctx.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * .34,
        this.w / 2, this.h / 2, Math.max(this.w, this.h) * .74);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(0,0,0,.45)');
      this._vig = g;
    }
    ctx.fillStyle = this._vig;
    ctx.fillRect(0, 0, this.w, this.h);
  },

  /* ── minimap (north-up, 2D) ────────────────────────────────────────── */
  drawMinimap() {
    const c = document.getElementById('minimap');
    if (!c || !World.minimap) return;
    const g = c.getContext('2d');
    const S = c.width;
    const span = 340;                       // metres across the minimap
    const p = Game.player;
    const px = p.vehicle ? p.vehicle.x : p.x;
    const py = p.vehicle ? p.vehicle.y : p.y;
    const sc = World.minimapScale;

    g.save();
    g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 1, 0, TAU); g.clip();
    g.fillStyle = '#0d1016'; g.fillRect(0, 0, S, S);
    g.drawImage(World.minimap,
      (px - span / 2) * sc, (py - span / 2) * sc, span * sc, span * sc,
      0, 0, S, S);

    const k = S / span;
    const mx = x => (x - px) * k + S / 2;
    const my = y => (y - py) * k + S / 2;

    for (const gr of World.garages) { g.fillStyle = '#ffd166'; g.fillRect(mx(gr.x) - 3, my(gr.y) - 3, 6, 6); }
    for (const v of Game.vehicles) {
      if (v.dead || v.type !== 'police') continue;
      g.fillStyle = '#4d9bff'; g.fillRect(mx(v.x) - 2.5, my(v.y) - 2.5, 5, 5);
    }
    for (const pd of Game.peds) {
      if (pd.dead || pd.kind !== 'cop') continue;
      g.fillStyle = '#4d9bff'; g.fillRect(mx(pd.x) - 2, my(pd.y) - 2, 4, 4);
    }
    for (const pk of Game.pickups) {
      if (pk.cool > 0) continue;
      g.fillStyle = pk.type === 'health' ? '#3ddc84' : pk.type === 'armor' ? '#4aa8ff' : '#e8e8e8';
      g.fillRect(mx(pk.x) - 1.5, my(pk.y) - 1.5, 3, 3);
    }
    if (Game.raceGate) {
      const gt = Game.raceGate;
      g.fillStyle = this.missionColor(gt);
      g.beginPath();
      g.moveTo(mx(gt.x) - 4, my(gt.y)); g.lineTo(mx(gt.x) + 4, my(gt.y) - 4); g.lineTo(mx(gt.x) + 4, my(gt.y) + 4);
      g.closePath(); g.fill();
    }
    const tp = this.missionBlipPos();
    if (tp) {
      g.fillStyle = this.missionColor(Game.mission);
      g.beginPath(); g.arc(mx(tp.x), my(tp.y), 4, 0, TAU); g.fill();
    }
    g.translate(S / 2, S / 2);
    g.rotate(p.vehicle ? p.vehicle.a : p.a);
    g.fillStyle = '#fff';
    g.beginPath(); g.moveTo(8, 0); g.lineTo(-6, -5.5); g.lineTo(-3, 0); g.lineTo(-6, 5.5); g.closePath(); g.fill();
    g.restore();
  },

  /* ── big map ───────────────────────────────────────────────────────── */
  drawBigMap() {
    const c = document.getElementById('bigmap-canvas');
    if (!World.minimap) return;
    const g = c.getContext('2d');
    const S = c.width;
    g.clearRect(0, 0, S, S);
    g.fillStyle = '#0d1016'; g.fillRect(0, 0, S, S);

    const k = Math.min(S / World.w, S / World.h);
    const ox = (S - World.w * k) / 2, oy = (S - World.h * k) / 2;
    g.drawImage(World.minimap, ox, oy, World.w * k, World.h * k);

    const MX = x => ox + x * k, MY = y => oy + y * k;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const l of World.labels) {
      if (l.t === 'place') g.font = '700 ' + (l.rank === 0 ? 15 : 12) + 'px system-ui,sans-serif';
      else if (l.t === 'metro') g.font = '600 10px system-ui,sans-serif';
      else continue;
      g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 3;
      g.strokeText(l.text, MX(l.x), MY(l.y));
      g.fillStyle = l.t === 'metro' ? '#8fc9ff' : '#fff';
      g.fillText(l.text, MX(l.x), MY(l.y));
    }
    for (const gr of World.garages) { g.fillStyle = '#ffd166'; g.fillRect(MX(gr.x) - 4, MY(gr.y) - 4, 8, 8); }
    for (const st of World.policeStations) {
      g.fillStyle = '#4d9bff';
      g.fillRect(MX(st.x) - 4, MY(st.y) - 4, 8, 8);
    }
    for (const hs of World.hospitals) {                    // red cross
      g.fillStyle = '#ff5a52';
      g.fillRect(MX(hs.x) - 1.5, MY(hs.y) - 5, 3, 10);
      g.fillRect(MX(hs.x) - 5, MY(hs.y) - 1.5, 10, 3);
    }

    const p = Game.player;
    const px = p.vehicle ? p.vehicle.x : p.x, py = p.vehicle ? p.vehicle.y : p.y;
    g.save();
    g.translate(MX(px), MY(py));
    g.rotate(p.vehicle ? p.vehicle.a : p.a);
    g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(11, 0); g.lineTo(-8, -8); g.lineTo(-4, 0); g.lineTo(-8, 8); g.closePath();
    g.fill(); g.stroke();
    g.restore();
  }
};
