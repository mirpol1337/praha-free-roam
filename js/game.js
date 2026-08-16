'use strict';

const MAX_VEHICLES = 40;
const MAX_PEDS = 55;
const SPAWN_MIN = 70, SPAWN_MAX = 180, DESPAWN = 320;   // metres
const DAY_LENGTH = 720;                                  // seconds per 24 h

const Game = {
  state: 'loading',        // loading | menu | playing | paused | map | down
  time: 0, clock: 9 * 3600, nightFactor: 0,
  player: null,
  vehicles: [], peds: [], bullets: [], particles: [], pickups: [], decals: [], floatTexts: [],
  toastT: 0, hudT: 0, downT: 0, downKind: '',
  damageFlash: 0, userZoom: 1,
  mission: null, missionCd: 25, missionStreak: 0, bestStreak: 0, missionsCompleted: 0,
  raceGate: null, raceCd: 55,
  bountyCd: 65,
  nearMissCd: 0,
  driftT: 0, driftCd: 0,
  stuntCd: 85,
  _buf: [],

  /* ── boot ──────────────────────────────────────────────────────────── */
  async init() {
    const canvas = document.getElementById('game');
    Input.init(canvas);
    Render.init(canvas);

    this.player = new Player(0, 0);
    const status = document.getElementById('load-status');

    try {
      await loadWorld('data/prague13.json', m => { if (status) status.textContent = m; });
    } catch (e) {
      if (status) status.textContent = 'Chyba při načítání mapy: ' + e.message;
      console.error(e);
      return;
    }

    this.player.x = World.spawn.x;
    this.player.y = World.spawn.y;
    Render.cam.x = this.player.x; Render.cam.y = this.player.y;

    this.seedPickups();
    this.populate();

    document.getElementById('menu').classList.add('ready');
    if (status) status.textContent = '';
    this.state = 'menu';

    document.getElementById('btn-start').onclick = () => this.startGame();
    document.getElementById('btn-resume').onclick = () => this.setState('playing');

    let last = performance.now();
    const loop = now => {
      const dt = Math.min(.05, (now - last) / 1000);
      last = now;
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  },

  startGame() {
    this.setState('playing');
    this.toast('Petrbokova, Velká Ohrada\nFree roam — jeď kam chceš.\nNebo si přivydělej — vyzvedni zákazníka na fáru.', 4);
  },

  setState(s) {
    this.state = s;
    document.getElementById('menu').classList.toggle('hidden', s !== 'menu');
    document.getElementById('pause').classList.toggle('hidden', s !== 'paused');
    document.getElementById('bigmap').classList.toggle('hidden', s !== 'map');
    if (s === 'map') Render.drawBigMap();
    if (s === 'paused') document.getElementById('pause-stats').textContent = this.sessionStats();
  },

  /** One-line session recap — money, jobs done, streaks, kills. Shared by the pause and busted/wasted screens. */
  sessionStats() {
    const p = this.player;
    return p.money.toLocaleString('cs-CZ') + ' Kč · zakázky ' + this.missionsCompleted +
      (this.missionStreak > 1 ? ' (série ' + this.missionStreak + '×)' : '') +
      (this.bestStreak > 1 ? ' · nej. série ' + this.bestStreak + '×' : '') +
      ' · zabití ' + p.kills;
  },

  /* ── frame ─────────────────────────────────────────────────────────── */
  frame(dt) {
    this.frames = (this.frames || 0) + 1;
    if (this.state === 'playing' || this.state === 'down') this.update(dt);
    else this.handleGlobalKeys();

    Render.draw(dt);
    this.hudT -= dt;
    if (this.hudT <= 0) { this.updateHud(); this.hudT = .1; }
    Input.endFrame();
  },

  handleGlobalKeys() {
    if (Input.hit('tab', 'm')) this.setState(this.state === 'map' ? 'playing' : 'map');
    if (Input.hit('escape', 'p')) {
      if (this.state === 'paused') this.setState('playing');
      else if (this.state === 'playing') this.setState('paused');
      else if (this.state === 'map') this.setState('playing');
    }
  },

  update(dt) {
    this.time += dt;
    this.clock = (this.clock + dt * (86400 / DAY_LENGTH)) % 86400;
    const hour = this.clock / 3600;
    let n = 0;
    if (hour < 5.5 || hour > 20.5) n = 1;
    else if (hour < 7) n = (7 - hour) / 1.5;
    else if (hour > 19) n = (hour - 19) / 1.5;
    this.nightFactor = clamp(n, 0, 1);

    this.handleGlobalKeys();
    if (this.state !== 'playing' && this.state !== 'down') return;

    if (Input.hit('+', '=')) this.userZoom = clamp(this.userZoom * 1.18, .5, 2.6);
    if (Input.hit('-', '_')) this.userZoom = clamp(this.userZoom / 1.18, .5, 2.6);

    const p = this.player;

    if (this.state === 'down') {
      this.downT -= dt;
      if (this.downT <= 0) this.respawn();
    } else {
      if (p.vehicle) this.controlCar(dt); else this.controlFoot(dt);
      this.handleShooting(dt);
      this.checkPickups(dt);
      this.checkGarages();
    }

    for (const v of this.vehicles) { if (v.ai && !v.dead) this.driveAI(v, dt); v.update(dt); }
    for (const pd of this.peds) pd.update(dt);
    this.updateBullets(dt);
    this.vehicleCollisions();
    this.checkNearMiss(dt);
    this.checkDrift(dt);
    this.updateWanted(dt);
    this.updateParticles(dt);
    this.manageSpawns(dt);
    this.updateMissions(dt);
    this.updateCamera(dt);

    if (this.damageFlash > 0) this.damageFlash -= dt;
    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) document.getElementById('toast').classList.remove('show');
    }
  },

  /* ── on foot ───────────────────────────────────────────────────────── */
  controlFoot(dt) {
    const p = this.player;
    const ax = Input.axisX(), ay = Input.axisY();
    const spd = Input.down('shift') ? 5.4 : 2.3;

    if (ax || ay) {
      // WASD is screen-relative; rotate it onto the isometric ground plane
      const d = Render.screenDirToWorld(ax, ay);
      const nx = p.x + d.x * spd * dt, ny = p.y + d.y * spd * dt;
      if (!World.isSolid(nx, p.y)) p.x = nx;
      if (!World.isSolid(p.x, ny)) p.y = ny;
      p.speed = spd;
      p.walk += spd * dt * 3.4;
      if (!Input.mouse.moved) p.a = Math.atan2(d.y, d.x);
    } else p.speed = 0;

    if (Input.mouse.moved) {
      const w = this.mouseWorld();
      p.a = Math.atan2(w.y - p.y, w.x - p.x);
    }

    p.x = clamp(p.x, 2, World.w - 2);
    p.y = clamp(p.y, 2, World.h - 2);

    if (Input.hit('q')) p.cycleWeapon(-1);
    if (Input.hit('e')) p.cycleWeapon(1);

    p.enterCd -= dt;
    if (Input.hit('f', 'enter') && p.enterCd <= 0) this.tryEnterVehicle();
  },

  tryEnterVehicle() {
    const p = this.player;
    let best = null, bd = 25;                  // 5 m reach
    for (const v of this.vehicles) {
      if (v.dead) continue;
      const d = dist2(p.x, p.y, v.x, v.y);
      if (d < bd) { bd = d; best = v; }
    }
    if (!best) return;
    if (best.driver && best.driver !== 'player') {
      const d = best.driver;
      d.x = best.x - Math.sin(best.a) * (best.w + 1);
      d.y = best.y + Math.cos(best.a) * (best.w + 1);
      d.panic = 8; d.state = 'flee';
    }
    best.driver = 'player';
    best.ai = false;
    p.vehicle = best;
    p.enterCd = .35;
    if (best.type === 'police') this.crime(1, 'Ukradl jsi policejní auto');
    this.toast(best.def.name, .9);
  },

  /* ── driving ───────────────────────────────────────────────────────── */
  controlCar(dt) {
    const p = this.player, v = p.vehicle;
    if (v.dead) { this.exitVehicle(true); return; }

    const ay = Input.axisY();
    v.steer = Input.axisX();
    v.throttle = ay < 0 ? 1 : 0;
    v.brake = ay > 0 ? 1 : 0;
    v.handbrake = Input.down('space');

    if (Input.hit('h')) { v.honk = .4; this.scarePeds(v.x, v.y, 18); }
    if (Input.hit('shift') && v.siren) v.sirenOn = !v.sirenOn;

    p.x = v.x; p.y = v.y; p.a = v.a;
    p.enterCd -= dt;
    if (Input.hit('f', 'enter') && p.enterCd <= 0) this.exitVehicle(false);

    if (v.speed > 5) {
      const r = v.l * .5 + .3;
      for (const pd of this.peds) {
        if (pd.dead) continue;
        if (dist2(pd.x, pd.y, v.x, v.y) < r * r) {
          pd.kill(false, true);
          this.blood(pd.x, pd.y, 1.6);
          Render.cam.shake = 8;
          v.damage(2);
        }
      }
    }
  },

  exitVehicle(forced) {
    const p = this.player, v = p.vehicle;
    if (!v) return;
    const sides = [[-Math.sin(v.a), Math.cos(v.a)], [Math.sin(v.a), -Math.cos(v.a)],
      [Math.cos(v.a), Math.sin(v.a)], [-Math.cos(v.a), -Math.sin(v.a)]];
    let placed = false;
    for (const [dx, dy] of sides) {
      const x = v.x + dx * (v.w / 2 + 1.1), y = v.y + dy * (v.w / 2 + 1.1);
      if (!World.isSolid(x, y)) { p.x = x; p.y = y; placed = true; break; }
    }
    if (!placed) { p.x = v.x; p.y = v.y; }
    v.driver = null;
    v.throttle = 0; v.brake = 1; v.steer = 0;
    p.vehicle = null;
    p.enterCd = .35;
  },

  /* ── shooting ──────────────────────────────────────────────────────── */
  mouseWorld() { return Render.unproject(Input.mouse.x, Input.mouse.y); },

  handleShooting(dt) {
    const p = this.player;
    p.cd -= dt;
    const firing = (Input.down('space') && !p.vehicle) || Input.mouse.down || Input.down('control');
    if (!firing || p.cd > 0) return;

    const w = WEAPONS[p.weapon];
    if (p.ammo[p.weapon] <= 0) { p.weapon = 'fists'; return; }
    p.cd = w.rate;

    const ox0 = p.vehicle ? p.vehicle.x : p.x, oy0 = p.vehicle ? p.vehicle.y : p.y;
    let ang = p.a;
    if (Input.mouse.moved) {
      const m = this.mouseWorld();
      ang = Math.atan2(m.y - oy0, m.x - ox0);
    }
    const reach = p.vehicle ? p.vehicle.l * .6 : 1.0;
    const ox = ox0 + Math.cos(ang) * reach, oy = oy0 + Math.sin(ang) * reach;

    if (w.melee) {
      let hit = false;
      for (const pd of this.peds) {
        if (pd.dead) continue;
        if (dist(pd.x, pd.y, p.x, p.y) < w.range &&
            Math.abs(angDiff(ang, Math.atan2(pd.y - p.y, pd.x - p.x))) < .9) {
          pd.hurt(w.dmg, true); hit = true;
        }
      }
      if (hit) this.crime(.4);
      return;
    }

    if (p.ammo[p.weapon] !== Infinity) p.ammo[p.weapon]--;
    for (let i = 0; i < w.pellets; i++) {
      const a = ang + (Math.random() - .5) * w.spread * 2;
      this.bullets.push(new Bullet(ox, oy, a, w.speed * (.9 + Math.random() * .2), w.dmg, 'player'));
    }
    this.muzzle(ox, oy, ang);
    Render.cam.shake = Math.max(Render.cam.shake, w.pellets > 1 ? 6 : 2.5);
    this.crime(.25);
    this.scarePeds(ox, oy, 26);
  },

  updateBullets(dt) {
    const p = this.player;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.update(dt);
      let consumed = false;

      if (b.owner === 'player') {
        for (const pd of this.peds) {
          if (pd.dead) continue;
          if (dist2(b.x, b.y, pd.x, pd.y) < .45) { pd.hurt(b.dmg, true); consumed = true; break; }
        }
        if (!consumed) for (const v of this.vehicles) {
          if (v.dead) continue;
          const r = v.l * .45;
          if (dist2(b.x, b.y, v.x, v.y) < r * r) {
            v.damage(b.dmg * .55, true);
            this.sparks(b.x, b.y);
            if (v.type === 'police') this.crime(1);
            consumed = true; break;
          }
        }
      } else {
        const tx = p.vehicle ? p.vehicle.x : p.x, ty = p.vehicle ? p.vehicle.y : p.y;
        const r = p.vehicle ? p.vehicle.l * .42 : .55;
        if (dist2(b.x, b.y, tx, ty) < r * r) {
          if (p.vehicle) { p.vehicle.damage(b.dmg * .6); p.hurt(b.dmg * .25); }
          else p.hurt(b.dmg);
          this.sparks(b.x, b.y);
          consumed = true;
        }
      }
      if (consumed || b.life <= 0) this.bullets.splice(i, 1);
    }
  },

  /* ── traffic AI on the real road graph ─────────────────────────────── */
  driveAI(v, dt) {
    const p = this.player;
    const tx0 = p.vehicle ? p.vehicle.x : p.x, ty0 = p.vehicle ? p.vehicle.y : p.y;

    if (v.type === 'police' && p.wanted > 0) {
      v.sirenOn = true;
      const ang = Math.atan2(ty0 - v.y, tx0 - v.x);
      v.steer = clamp(angDiff(v.a, ang) * 1.9, -1, 1);
      const d = dist(v.x, v.y, tx0, ty0);
      v.throttle = d > 9 ? 1 : .3;
      v.brake = (d < 6 && v.speed > 12) ? 1 : 0;
      v.handbrake = false;
      if (d < 4.5 && v.speed > 9) p.hurt(24 * dt);
      return;
    }
    v.sirenOn = false;

    if (!v.node) {
      v.node = this.nearestNode(v.x, v.y);
      if (!v.node) { v.ai = false; return; }
      v.prev = v.node;
    }
    const dx = v.node.x - v.x, dy = v.node.y - v.y;
    const d = Math.hypot(dx, dy);
    if (d < 5) {
      const nbs = v.node.nb.filter(n => n !== v.prev);
      const next = nbs.length ? pick(Math.random, nbs) : v.node.nb[0];
      v.prev = v.node; v.node = next || v.node;
      return;
    }
    // aim at a point offset into the right-hand lane
    const ux = dx / d, uy = dy / d;
    const lane = 1.6;
    const ang = Math.atan2(v.node.y + ux * lane - v.y, v.node.x - uy * lane - v.x);
    const diff = angDiff(v.a, ang);
    v.steer = clamp(diff * 1.7, -1, 1);

    // yield to whatever is directly ahead
    let ahead = false;
    const fx = v.x + Math.cos(v.a) * (v.l * .5 + 4), fy = v.y + Math.sin(v.a) * (v.l * .5 + 4);
    for (const o of this.vehicles) {
      if (o === v || o.dead) continue;
      if (dist2(fx, fy, o.x, o.y) < 12) { ahead = true; break; }
    }
    if (!ahead) for (const pd of this.peds) {
      if (pd.dead) continue;
      if (dist2(fx, fy, pd.x, pd.y) < 4) { ahead = true; break; }
    }
    const cruise = v.bounty ? Math.min(v.def.max * .82, 22) : Math.min(v.def.max * .55, 13);
    v.throttle = (!ahead && v.speed < cruise && Math.abs(diff) < 1.1) ? 1 : 0;
    v.brake = (ahead || Math.abs(diff) > 1.4) ? 1 : 0;

    if (v.speed < 1) v.stuck += dt; else v.stuck = 0;
    if (v.stuck > 5) { v.stuck = 0; v.node = null; v.a += Math.PI; }
  },

  nearestNode(x, y) {
    for (const r of [40, 120, 300]) {
      const hits = World.idxN.query(x - r, y - r, x + r, y + r, this._buf);
      let best = null, bd = Infinity;
      for (const i of hits) {
        const n = World.nodes[i];
        if (!n.nb.length) continue;
        const d = dist2(n.x, n.y, x, y);
        if (d < bd) { bd = d; best = n; }
      }
      if (best) return best;
    }
    return null;
  },

  /* ── collisions ────────────────────────────────────────────────────── */
  vehicleCollisions() {
    const list = this.vehicles;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.dead) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.dead) continue;
        const ra = a.l * .42, rb = b.l * .42;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        const rr = ra + rb;
        if (d2 > rr * rr || d2 < 1e-4) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d;
        const push = (rr - d) * .5;
        const ma = a.def.mass, mb = b.def.mass, mt = ma + mb;
        // separate them apart, but never push a car through solid geometry to do it
        const aNewX = a.x - nx * push * (mb / mt) * 2, aNewY = a.y - ny * push * (mb / mt) * 2;
        const bNewX = b.x + nx * push * (ma / mt) * 2, bNewY = b.y + ny * push * (ma / mt) * 2;
        if (!a.blockedAt(aNewX, aNewY)) { a.x = aNewX; a.y = aNewY; }
        if (!b.blockedAt(bNewX, bNewY)) { b.x = bNewX; b.y = bNewY; }
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          const aSpeedBefore = a.speed, bSpeedBefore = b.speed;
          const imp = -rel * .9;
          a.vx -= nx * imp * (mb / mt); a.vy -= ny * imp * (mb / mt);
          b.vx += nx * imp * (ma / mt); b.vy += ny * imp * (ma / mt);
          const dmg = Math.abs(rel) * 1.5;
          if (dmg > 3) {
            // a real hit, not a graze — keep it out of near-miss credit for a moment even as
            // the cars separate post-impact with leftover tangential speed
            a.collideCd = b.collideCd = .6;
            a.damage(dmg * (mb / mt) * 2);
            b.damage(dmg * (ma / mt) * 2);
            if (a.driver === 'player' || b.driver === 'player') {
              Render.cam.shake = Math.min(16, dmg * .5);
              this.player.hurt(dmg * .25);
              // only credit/blame the player if they were actually moving before impact —
              // getting rear-ended while parked shouldn't hand a free bounty kill or crime charge
              const playerSpeedBefore = a.driver === 'player' ? aSpeedBefore : bSpeedBefore;
              if (playerSpeedBefore > 3) a.blame = b.blame = this.time;
            }
          }
        }
      }
      if (a.speed > 7 && a !== this.player.vehicle) {
        const r = a.l * .5;
        for (const pd of this.peds) {
          if (pd.dead) continue;
          if (dist2(pd.x, pd.y, a.x, a.y) < r * r) { pd.kill(true, false); this.blood(pd.x, pd.y, 1.4); }
        }
      }
    }
  },

  /** A skill flourish for the free-roam driving loop, independent of any mission:
      grazing another fast-moving vehicle without hitting it pays a small reward. */
  checkNearMiss(dt) {
    if (this.nearMissCd > 0) { this.nearMissCd -= dt; return; }
    const v = this.player.vehicle;
    if (!v || v.speed < 6 || v.collideCd > 0) return;
    for (const o of this.vehicles) {
      if (o === v || o.dead || o.collideCd > 0) continue;
      const gap = dist(v.x, v.y, o.x, o.y) - (v.l * .42 + o.l * .42);
      if (gap <= 0 || gap > 1.3) continue;
      const relSpeed = Math.hypot(v.vx - o.vx, v.vy - o.vy);
      if (relSpeed < 8) continue;
      this.nearMissCd = 1.5;
      const reward = 15 + Math.round(Math.random() * 20);
      this.player.money += reward;
      this.floatText(v.x, v.y, '+' + reward + ' Kč  TĚSNĚ!', '#7ad1ff');
      Render.cam.shake = Math.max(Render.cam.shake, 3);
      if (this.mission && this.mission.type === 'stunt') this.hitStunt();
      break;
    }
  },

  /** A second driving skill flourish: sustained handbrake sliding pays out
      every couple of seconds while it's kept up, independent of missions. */
  checkDrift(dt) {
    if (this.driftCd > 0) this.driftCd -= dt;
    const v = this.player.vehicle;
    if (!v || !v.handbrake || v.speed < 6) { this.driftT = 0; return; }
    const lat = Math.abs(-v.vx * Math.sin(v.a) + v.vy * Math.cos(v.a));
    if (lat < 4) { this.driftT = 0; return; }
    this.driftT += dt;
    if (this.driftT >= 1.2 && this.driftCd <= 0) {
      this.driftT = 0;
      this.driftCd = 2;
      const reward = 20 + Math.round(Math.random() * 25);
      this.player.money += reward;
      this.floatText(v.x, v.y, '+' + reward + ' Kč  DRIFT!', '#ffb347');
      Render.cam.shake = Math.max(Render.cam.shake, 2);
      if (this.mission && this.mission.type === 'stunt') this.hitStunt();
    }
  },

  /* ── wanted level ──────────────────────────────────────────────────── */
  crime(n, msg) {
    const p = this.player;
    const before = p.wanted;
    p.wantedHeat = clamp(p.wantedHeat + n, 0, 12);
    p.wanted = clamp(Math.floor(p.wantedHeat / 2), 0, 5);
    p.lastCrime = this.time;
    if (p.wanted > before && msg) this.toast(msg);
  },

  updateWanted(dt) {
    const p = this.player;
    if (this.time - p.lastCrime > 9 && p.wantedHeat > 0) {
      p.wantedHeat = Math.max(0, p.wantedHeat - dt * (p.wanted >= 4 ? .25 : .45));
      p.wanted = clamp(Math.floor(p.wantedHeat / 2), 0, 5);
    }

    if (p.wanted > 0 && !p.vehicle && !p.dead) {
      let close = false;
      for (const pd of this.peds) {
        if (pd.dead || pd.kind !== 'cop') continue;
        if (dist2(pd.x, pd.y, p.x, p.y) < 9) { close = true; break; }
      }
      p.bustT = close ? p.bustT + dt : 0;
      if (p.bustT > 1.3) this.onPlayerDown('busted');
    }

    if (p.wanted > 0) {
      const wantCars = Math.min(6, p.wanted);
      const wantCops = Math.min(8, p.wanted * 2 - 1);
      const cars = this.vehicles.filter(v => v.type === 'police' && !v.dead).length;
      const cops = this.peds.filter(pd => pd.kind === 'cop' && !pd.dead).length;
      this.copSpawnT = (this.copSpawnT || 0) - dt;
      if (this.copSpawnT <= 0) {
        this.copSpawnT = 1.4;
        if (cars < wantCars) this.spawnPoliceCar();
        if (cops < wantCops) this.spawnCop();
      }
    }
  },

  copNearby() {
    const p = this.player;
    if (p.wanted === 0) return false;
    const x = p.vehicle ? p.vehicle.x : p.x, y = p.vehicle ? p.vehicle.y : p.y;
    for (const v of this.vehicles)
      if (v.type === 'police' && !v.dead && dist2(v.x, v.y, x, y) < 120 * 120) return true;
    return false;
  },

  spawnPoliceCar() {
    const n = this.ringNode();
    if (!n || !n.nb.length) return;
    const nb = pick(Math.random, n.nb);
    const v = new Vehicle(n.x, n.y, Math.atan2(nb.y - n.y, nb.x - n.x), 'police', '#e9edf2');
    if (v.blockedAt(v.x, v.y)) return;
    for (const o of this.vehicles) if (dist2(o.x, o.y, v.x, v.y) < 36) return;
    v.ai = true; v.node = nb; v.prev = n; v.sirenOn = true;
    this.vehicles.push(v);
  },

  spawnCop() {
    const pos = this.ringFree();
    if (pos) this.peds.push(new Ped(pos.x, pos.y, 'cop'));
  },

  /* ── missions: taxi fares, street races & bounties ───────────────────── */
  updateMissions(dt) {
    if (this.state !== 'playing') return;
    this.updateRaceGate(dt);
    this.updateBountyOffer(dt);
    this.updateStuntOffer(dt);

    const m = this.mission;
    if (!m) {
      this.missionCd -= dt;
      if (this.missionCd <= 0) { this.missionCd = 45 + Math.random() * 25; this.offerFare(); }
      return;
    }
    const p = this.player;

    if (m.type === 'stunt') {
      m.timeLeft -= dt;
      if (m.timeLeft <= 0) { this.failMission('Kaskadérská jízda vypršela'); return; }
      return;
    }

    if (m.type === 'race') {
      if (!p.vehicle) { this.failMission('Vystoupil jsi z auta, závod zrušen'); return; }
      m.timeLeft -= dt;
      if (m.timeLeft <= 0) { this.failMission('Nestihl jsi závod včas'); return; }
      const cp = m.checkpoints[m.idx];
      if (dist2(p.vehicle.x, p.vehicle.y, cp.x, cp.y) < 100) this.hitCheckpoint(cp);
      return;
    }

    if (m.type === 'bounty') {
      m.timeLeft -= dt;
      for (let i = m.targets.length - 1; i >= 0; i--) {
        const t = m.targets[i];
        if (!t.dead) continue;
        if (this.time - t.blame < 8) {
          const col = m.golden ? '#ffd700' : '#ff5a52';
          const amount = Math.round((180 + Math.round(Math.random() * 220)) * (m.golden ? 2.2 : 1));
          m.earned += amount;
          this.missionBurst(t.x, t.y, col, true);
          this.floatText(t.x, t.y, '+' + amount + ' Kč', col);
        } else t.bounty = false;
        m.targets.splice(i, 1);
      }
      if (m.targets.length === 0) {
        if (m.earned > 0) this.completeBounty(); else this.failMission('Bounty zmizel beze stopy');
        return;
      }
      if (m.timeLeft <= 0) { this.failMission(m.earned > 0 ? 'Zbytek bounty ti utekl' : 'Bounty ti utekl'); return; }
      return;
    }

    if (m.phase === 'pickup') {
      m.waitT -= dt;
      if (m.waitT <= 0) { this.failMission('Zákazník to vzdal a odešel'); return; }
      if (p.vehicle && dist2(p.vehicle.x, p.vehicle.y, m.ped.x, m.ped.y) < 16) this.pickUpFare();
    } else {
      if (!p.vehicle) { this.failMission('Vystoupil jsi z auta, zákazník odešel'); return; }
      m.timeLeft -= dt;
      if (m.timeLeft <= 0) { this.failMission('Nestihl jsi to včas'); return; }
      if (dist2(p.vehicle.x, p.vehicle.y, m.dropX, m.dropY) < 25) this.completeFare();
    }
  },

  /* ── street races: drive into the gate, then chase checkpoints ──────── */
  updateRaceGate(dt) {
    if (this.mission) return;
    if (this.raceGate) {
      this.raceGate.t -= dt;
      if (this.raceGate.t <= 0) { this.raceGate = null; this.raceCd = 40 + Math.random() * 30; return; }
      const p = this.player;
      if (p.vehicle && dist2(p.vehicle.x, p.vehicle.y, this.raceGate.x, this.raceGate.y) < 64) this.startRace();
      return;
    }
    this.raceCd -= dt;
    if (this.raceCd <= 0) { this.raceCd = 70 + Math.random() * 40; this.offerRaceGate(); }
  },

  offerRaceGate() {
    const n = this.ringNode();
    if (!n || !n.nb.length) return;
    const golden = Math.random() < .12;                // rare jackpot race, mirrors golden bounty
    this.raceGate = { x: n.x, y: n.y, node: n, t: 45, golden };
    this.toast(golden ? 'ZLATÝ ZÁVOD! Najeď do brány — dvojnásobná výhra!' : 'V okolí je ZÁVOD — najeď do brány a odstartuj', 2.4);
  },

  buildRaceRoute(startNode, count) {
    const route = [];
    let cur = startNode, prev = null;
    for (let i = 0; i < count; i++) {
      const hops = 3 + ((Math.random() * 3) | 0);
      for (let h = 0; h < hops; h++) {
        const nbs = cur.nb.filter(n => n !== prev);
        const next = nbs.length ? pick(Math.random, nbs) : cur.nb[0];
        if (!next) break;
        prev = cur; cur = next;
      }
      route.push({ x: cur.x, y: cur.y });
    }
    return route;
  },

  startRace() {
    const gate = this.raceGate;
    this.raceGate = null;
    const count = 3 + ((Math.random() * 5) | 0);   // 3–7 checkpoints: short sprint or long circuit
    const route = this.buildRaceRoute(gate.node, count);
    if (route.length < 3) { this.raceCd = 20; return; }
    let total = dist(gate.x, gate.y, route[0].x, route[0].y);
    for (let i = 1; i < route.length; i++) total += dist(route[i - 1].x, route[i - 1].y, route[i].x, route[i].y);
    this.mission = { type: 'race', checkpoints: route, idx: 0, timeLeft: 25 + total * .35, total, golden: gate.golden };
    this.toast((gate.golden ? 'ZLATÝ ZÁVOD! ' : 'ZÁVOD! ') + route.length + ' kontrolních bodů — jeď!', 2);
  },

  hitCheckpoint(cp) {
    const m = this.mission;
    m.idx++;
    if (m.idx >= m.checkpoints.length) {
      const col = m.golden ? '#ffd700' : '#ffd166';
      this.missionBurst(cp.x, cp.y, col, true);
      const base = Math.round(220 + m.total * 1.1 + m.timeLeft * 5) * (m.golden ? 2 : 1);
      const reward = this.payoutMission(Math.round(base));
      this.floatText(cp.x, cp.y, '+' + reward.amount + ' Kč', m.golden ? '#ffd700' : '#3ddc84');
      this.toast('Závod dokončen — +' + reward.amount + ' Kč' + reward.suffix, 2);
      this.mission = null;
      this.raceCd = 50 + Math.random() * 30;
    } else {
      this.missionBurst(cp.x, cp.y, m.golden ? '#ffd700' : '#3ddc84');
      this.toast('Kontrolní bod ' + m.idx + '/' + m.checkpoints.length, 1.1);
    }
  },

  /* ── bounties: chase down a marked car before it gets away ──────────── */
  BOUNTY_TYPES: { sedan: 1, hatch: 1, old: 1, sport: 1, taxi: 1 },

  updateBountyOffer(dt) {
    if (this.mission) return;
    this.bountyCd -= dt;
    if (this.bountyCd <= 0) { this.bountyCd = 60 + Math.random() * 40; this.offerBounty(); }
  },

  offerBounty() {
    const p = this.player;
    const px = p.vehicle ? p.vehicle.x : p.x, py = p.vehicle ? p.vehicle.y : p.y;
    const cands = [];
    for (const v of this.vehicles) {
      if (v.dead || !v.ai || !this.BOUNTY_TYPES[v.type] || v === p.vehicle) continue;
      const d2 = dist2(v.x, v.y, px, py);
      if (d2 < 40 * 40 || d2 > 170 * 170) continue;
      cands.push(v);
    }
    if (!cands.length) return;
    for (let i = cands.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      [cands[i], cands[j]] = [cands[j], cands[i]];
    }
    const n = Math.min(cands.length, 1 + ((Math.random() * 3) | 0));   // 1–3 targets: solo or a wave
    const targets = cands.slice(0, n);
    const golden = Math.random() < .12;                                // rare jackpot payout
    for (const t of targets) t.bounty = true;
    this.mission = { type: 'bounty', targets, timeLeft: 45 + (n - 1) * 20, earned: 0, golden };
    if (golden) {
      this.toast('ZLATÝ BOUNTY! ' + (n > 1 ? n + ' aut' : targets[0].def.name) + ' — velká odměna, znič je rychle!', 2.6);
    } else {
      this.toast(n > 1
        ? 'BOUNTY VLNA: ' + n + ' aut — znič je, než utečou!'
        : 'BOUNTY: ' + targets[0].def.name + ' — znič ho, než uteče!', 2.4);
    }
  },

  completeBounty() {
    const m = this.mission;
    const reward = this.payoutMission(m.earned);
    this.toast('Bounty splněn — +' + reward.amount + ' Kč' + reward.suffix, 1.8);
    this.mission = null;
    this.bountyCd = 40 + Math.random() * 30;
  },

  /* ── stunt runs: chain near-misses and drifts against the clock ──────── */
  updateStuntOffer(dt) {
    if (this.mission) return;
    this.stuntCd -= dt;
    if (this.stuntCd <= 0) { this.stuntCd = 60 + Math.random() * 40; this.offerStunt(); }
  },

  offerStunt() {
    const target = 4 + ((Math.random() * 3) | 0);   // 4-6 stunts
    this.mission = { type: 'stunt', count: 0, target, timeLeft: 45 };
    this.toast('KASKADÉRSKÁ JÍZDA! ' + target + '× těsně nebo drift do 45 s', 2.4);
  },

  /** Called by checkNearMiss/checkDrift when a stunt run is active. */
  hitStunt() {
    const m = this.mission;
    m.count++;
    if (m.count >= m.target) {
      const reward = this.payoutMission(300 + m.target * 40);
      this.toast('Kaskadérská jízda splněna — +' + reward.amount + ' Kč' + reward.suffix, 2);
      this.mission = null;
      this.stuntCd = 45 + Math.random() * 30;
    } else {
      this.toast('Kaskadér ' + m.count + '/' + m.target, 1);
    }
  },

  offerFare() {
    const n = this.ringNode();
    if (!n) return;
    let x = n.x, y = n.y;
    for (let i = 0; i < 10 && World.isSolid(x, y); i++) { x += 1.5; y += 1.5; }
    if (World.isSolid(x, y)) return;
    const ped = new Ped(x, y, 'fare');
    const vipChance = .08 + this.nightFactor * .12;     // nightlife crowd tips better — up to 20% after dark
    const vip = Math.random() < vipChance;
    ped.vip = vip;
    this.peds.push(ped);
    this.mission = { type: 'fare', phase: 'pickup', ped, waitT: 45, vip };
    this.toast(vip ? 'VIP zákazník volá — velké spropitné, najdi ho rychle!' : 'Volá zákazník — najdi ho a nastup do auta', 2.4);
  },

  pickUpFare() {
    const m = this.mission;
    this.missionBurst(m.ped.x, m.ped.y, m.vip ? '#b565f0' : '#ffd166');
    this.peds = this.peds.filter(pd => pd !== m.ped);
    const dn = this.ringNode();
    if (!dn) { this.failMission(); return; }
    const taxi = this.player.vehicle.type === 'taxi';
    const d = dist(this.player.vehicle.x, this.player.vehicle.y, dn.x, dn.y);
    m.dropX = dn.x; m.dropY = dn.y;
    m.reward = Math.round((100 + d * 2.4) * (m.vip ? 1.8 : 1) * (taxi ? 1.3 : 1));
    m.timeLeft = 15 + d * .14;
    m.phase = 'dropoff';
    this.toast((m.vip ? 'VIP jízda na ' : 'Vez zákazníka na ') + streetNameAt(dn.x, dn.y)
      + (taxi ? ' (taxi bonus!)' : '') + '\n+' + m.reward + ' Kč', 2.6);
  },

  completeFare() {
    const m = this.mission;
    const col = m.vip ? '#b565f0' : '#ffd166';
    this.missionBurst(m.dropX, m.dropY, col, true);
    const reward = this.payoutMission(m.reward);
    this.floatText(m.dropX, m.dropY, '+' + reward.amount + ' Kč', col);
    this.toast('Fára doručena — +' + reward.amount + ' Kč' + reward.suffix, 1.8);
    this.mission = null;
    this.missionCd = 12 + Math.random() * 14;
  },

  /** Applies the streak bonus to a base reward, bumps the streak, and pays the player. */
  payoutMission(base) {
    this.missionStreak++;
    this.missionsCompleted++;
    if (this.missionStreak > this.bestStreak) this.bestStreak = this.missionStreak;
    const bonus = Math.min(.5, (this.missionStreak - 1) * .08);
    const milestone = this.missionsCompleted % 5 === 0;
    const amount = Math.round(base * (1 + bonus)) + (milestone ? 250 : 0);
    this.player.money += amount;
    const suffix = (bonus > 0 ? '  (série ' + this.missionStreak + '×)' : '')
      + (milestone ? '  ✦ MILNÍK ' + this.missionsCompleted + '! +250 Kč' : '');
    return { amount, suffix };
  },

  failMission(msg) {
    const m = this.mission;
    if (m) {
      let fx = null, fy = null;
      if (m.type === 'fare') { fx = m.phase === 'pickup' ? m.ped.x : m.dropX; fy = m.phase === 'pickup' ? m.ped.y : m.dropY; }
      else if (m.type === 'race') { fx = m.checkpoints[m.idx].x; fy = m.checkpoints[m.idx].y; }
      else if (m.type === 'bounty' && m.targets.length) { fx = m.targets[0].x; fy = m.targets[0].y; }
      else if (m.type === 'stunt') { const pv = this.player.vehicle; fx = pv ? pv.x : this.player.x; fy = pv ? pv.y : this.player.y; }
      if (fx !== null) this.missionBurst(fx, fy, '#8a8f98');
    }
    if (m && m.type === 'fare' && m.ped && !m.ped.dead) this.peds = this.peds.filter(pd => pd !== m.ped);
    if (m && m.type === 'bounty') for (const t of m.targets) if (!t.dead) t.bounty = false;
    this.mission = null;
    this.missionStreak = 0;
    if (m && m.type === 'race') this.raceCd = 30 + Math.random() * 20;
    else if (m && m.type === 'bounty') this.bountyCd = 35 + Math.random() * 20;
    else if (m && m.type === 'stunt') this.stuntCd = 40 + Math.random() * 25;
    else this.missionCd = 20 + Math.random() * 15;
    if (msg) this.toast(msg, 1.8);
  },

  /* ── down & out ────────────────────────────────────────────────────── */
  onPedKilled(pd, byPlayer) {
    if (this.mission && this.mission.type === 'fare' && pd === this.mission.ped) this.failMission('Zákazník je mrtvý');
    if (!byPlayer) return;                       // AI traffic accidents aren't on you
    this.player.kills++;
    this.crime(pd.kind === 'cop' ? 4 : 2, pd.kind === 'cop' ? 'Zabil jsi policistu!' : null);
    if (Math.random() < .5) {
      const drop = new Pickup(pd.x, pd.y, 'money');
      drop.dropped = true;
      this.pickups.push(drop);
    }
  },

  onPlayerDown(kind) {
    if (this.state === 'down') return;
    this.state = 'down';
    this.downKind = kind;
    this.downT = 2.6;
    const p = this.player;
    p.bustT = 0;
    // remember where you went down, so you wake up at the closest station
    const dx = p.vehicle ? p.vehicle.x : p.x, dy = p.vehicle ? p.vehicle.y : p.y;
    this.downAt = nearestOf(kind === 'busted' ? World.policeStations : World.hospitals, dx, dy);
    const fee = kind === 'busted' ? Math.floor(p.money * .25) : Math.floor(p.money * .15);
    p.money = Math.max(0, p.money - fee);
    if (p.vehicle) { p.vehicle.driver = null; p.vehicle = null; }
    document.getElementById('busted-title').textContent = kind === 'busted' ? 'BUSTED' : 'WASTED';
    // dash instead of a preposition: OSM names can't be declined reliably
    document.getElementById('busted-sub').textContent =
      (kind === 'busted' ? 'Policie tě sebrala' : 'Probral ses') +
      ' — ' + this.downAt.n + ' — pokuta ' + fee + ' Kč';
    document.getElementById('busted-stats').textContent = this.sessionStats();
    document.getElementById('busted').classList.remove('hidden');
  },

  respawn() {
    const p = this.player;
    const spot = this.downAt || World.spawn;
    p.x = spot.x; p.y = spot.y;
    for (let i = 0; i < 30 && World.isSolid(p.x, p.y); i++) { p.x += 2; p.y += 2; }
    p.health = 100; p.armor = 0; p.dead = false;
    p.wanted = 0; p.wantedHeat = 0; p.bustT = 0;
    if (this.downKind === 'busted') { p.ammo.smg = 0; p.ammo.shotgun = 0; p.weapon = 'pistol'; }
    document.getElementById('busted').classList.add('hidden');
    this.state = 'playing';
    Render.cam.x = p.x; Render.cam.y = p.y;
  },

  /* ── pickups & garages ─────────────────────────────────────────────── */
  seedPickups() {
    const types = ['health', 'armor', 'pistol', 'smg', 'shotgun', 'money'];
    const rng = makeRng(4242);
    let placed = 0, tries = 0;
    while (placed < 46 && tries < 4000) {
      tries++;
      const n = World.nodes[(rng() * World.nodes.length) | 0];
      if (!n || !n.nb.length) continue;
      const a = rng() * TAU, r = 4 + rng() * 12;
      const x = n.x + Math.cos(a) * r, y = n.y + Math.sin(a) * r;
      if (World.isSolid(x, y)) continue;
      this.pickups.push(new Pickup(x, y, types[(rng() * types.length) | 0]));
      placed++;
    }
    // a guaranteed starter kit near the spawn
    this.pickups.push(new Pickup(World.spawn.x + 4, World.spawn.y + 3, 'armor'));
    this.pickups.push(new Pickup(World.spawn.x - 4, World.spawn.y + 5, 'smg'));
  },

  checkPickups(dt) {
    const p = this.player;
    const x = p.vehicle ? p.vehicle.x : p.x, y = p.vehicle ? p.vehicle.y : p.y;
    let collected = false;
    for (const pk of this.pickups) {
      if (pk.cool > 0) { pk.cool -= dt; continue; }
      if (dist2(pk.x, pk.y, x, y) > 6.25) continue;         // 2.5 m
      let msg = null;
      switch (pk.type) {
        case 'health': if (p.health >= 100) continue; p.health = 100; msg = 'Zdraví doplněno'; break;
        case 'armor': if (p.armor >= 100) continue; p.armor = 100; msg = 'Neprůstřelná vesta'; break;
        case 'money': { const m = 150 + ((Math.random() * 700) | 0); p.money += m; msg = '+' + m + ' Kč'; break; }
        case 'pistol': p.giveWeapon('pistol', 40); msg = 'Pistole +40'; break;
        case 'smg': p.giveWeapon('smg', 120); msg = 'Samopal +120'; break;
        case 'shotgun': p.giveWeapon('shotgun', 24); msg = 'Brokovnice +24'; break;
      }
      pk.cool = 26;
      if (pk.dropped) { pk.taken = true; collected = true; }
      if (msg) this.toast(msg, 1.1);
    }
    if (collected) this.pickups = this.pickups.filter(pk => !pk.taken);
  },

  checkGarages() {
    const p = this.player;
    if (!p.vehicle) return;
    for (const g of World.garages) {
      if (dist2(p.vehicle.x, p.vehicle.y, g.x, g.y) > g.r * g.r) continue;
      if (this.time < (g.cool || 0)) continue;
      g.cool = this.time + 6;
      const cost = 200 + p.wanted * 250;
      if (p.money < cost) { this.toast('Autoservis: potřebuješ ' + cost + ' Kč', 1.4); return; }
      p.money -= cost;
      p.vehicle.hp = p.vehicle.maxHp;
      p.vehicle.color = pick(Math.random, CAR_COLORS);
      const had = p.wanted;
      p.wanted = 0; p.wantedHeat = 0;
      for (const v of this.vehicles) if (v.type === 'police') v.sirenOn = false;
      this.toast(g.name + '\nOpraveno a přestříkáno' + (had ? ' + čistý rejstřík' : '') + ' — ' + cost + ' Kč', 2);
    }
  },

  /* ── spawning & culling ────────────────────────────────────────────── */
  populate() {
    for (let i = 0; i < 26; i++) this.spawnVehicle(true);
    for (let i = 0; i < 36; i++) this.spawnPed(true);
  },

  ringNode() {
    const p = this.player;
    const x = p.vehicle ? p.vehicle.x : p.x, y = p.vehicle ? p.vehicle.y : p.y;
    const hits = World.idxN.query(x - SPAWN_MAX, y - SPAWN_MAX, x + SPAWN_MAX, y + SPAWN_MAX, this._buf);
    if (!hits.length) return null;
    for (let i = 0; i < 40; i++) {
      const n = World.nodes[hits[(Math.random() * hits.length) | 0]];
      if (!n.nb.length) continue;
      const d = dist(n.x, n.y, x, y);
      if (d > SPAWN_MIN && d < SPAWN_MAX) return n;
    }
    return null;
  },

  ringFree() {
    const p = this.player;
    const x = p.vehicle ? p.vehicle.x : p.x, y = p.vehicle ? p.vehicle.y : p.y;
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * TAU, r = SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
      const tx = x + Math.cos(a) * r, ty = y + Math.sin(a) * r;
      if (tx < 5 || ty < 5 || tx > World.w - 5 || ty > World.h - 5) continue;
      if (!World.isSolid(tx, ty)) return { x: tx, y: ty };
    }
    return null;
  },

  spawnVehicle(initial) {
    let n;
    if (initial) {
      const p = this.player;
      const hits = World.idxN.query(p.x - 220, p.y - 220, p.x + 220, p.y + 220, this._buf);
      if (!hits.length) return;
      n = World.nodes[hits[(Math.random() * hits.length) | 0]];
    } else n = this.ringNode();
    if (!n || !n.nb.length) return;

    const next = pick(Math.random, n.nb);
    const a = Math.atan2(next.y - n.y, next.x - n.x);
    const type = pick(Math.random, CIVILIAN_TYPES);
    const v = new Vehicle(n.x + Math.sin(a) * 1.6, n.y - Math.cos(a) * 1.6, a, type,
      pick(Math.random, CAR_COLORS));
    if (type === 'taxi') v.color = '#f5c531';
    if (type === 'bus') v.color = '#c94040';
    if (v.blockedAt(v.x, v.y)) return;
    for (const o of this.vehicles) if (dist2(o.x, o.y, v.x, v.y) < 36) return;
    v.ai = true; v.node = next; v.prev = n;
    this.vehicles.push(v);
  },

  spawnPed(initial) {
    let pos = null;
    if (initial) {
      const p = this.player;
      for (let i = 0; i < 120; i++) {
        const a = Math.random() * TAU, r = 8 + Math.random() * 160;
        const x = p.x + Math.cos(a) * r, y = p.y + Math.sin(a) * r;
        if (x < 5 || y < 5 || x > World.w - 5 || y > World.h - 5) continue;
        if (!World.isSolid(x, y)) { pos = { x, y }; break; }
      }
    } else pos = this.ringFree();
    if (pos) this.peds.push(new Ped(pos.x, pos.y, 'civ'));
  },

  manageSpawns(dt) {
    const p = this.player;
    const x = p.vehicle ? p.vehicle.x : p.x, y = p.vehicle ? p.vehicle.y : p.y;

    this.vehicles = this.vehicles.filter(v => {
      if (v === p.vehicle) return true;
      if (this.mission && this.mission.type === 'bounty' && !v.dead && this.mission.targets.includes(v)) return true;
      if (v.dead && v.burning <= 0) return false;
      return dist2(v.x, v.y, x, y) < DESPAWN * DESPAWN;
    });
    this.peds = this.peds.filter(pd => {
      if (pd.dead && pd.deadT > 22) return false;
      if (this.mission && this.mission.type === 'fare' && pd === this.mission.ped) return true;
      return dist2(pd.x, pd.y, x, y) < DESPAWN * DESPAWN;
    });
    this.pickups = this.pickups.filter(pk => !(pk.dropped && dist2(pk.x, pk.y, x, y) > DESPAWN * DESPAWN));

    this.spawnT = (this.spawnT || 0) - dt;
    if (this.spawnT <= 0) {
      this.spawnT = .3;
      if (this.vehicles.length < MAX_VEHICLES) this.spawnVehicle(false);
      if (this.peds.length < MAX_PEDS) this.spawnPed(false);
    }
  },

  /* ── camera ────────────────────────────────────────────────────────── */
  updateCamera(dt) {
    const p = this.player, cam = Render.cam, v = p.vehicle;
    const tx = v ? v.x : p.x, ty = v ? v.y : p.y;
    const lead = v ? clamp(v.fwdSpeed * .55, -18, 18) : 0;
    const lx = tx + (v ? Math.cos(v.a) * lead : 0);
    const ly = ty + (v ? Math.sin(v.a) * lead : 0);
    const k = 1 - Math.pow(.0015, dt);
    cam.x = lerp(cam.x, lx, k);
    cam.y = lerp(cam.y, ly, k);
    const base = v ? clamp(9 - v.speed * .12, 5.2, 9) : 9.5;
    cam.zoom = lerp(cam.zoom, base * this.userZoom, 1 - Math.pow(.02, dt));
  },

  /* ── effects ───────────────────────────────────────────────────────── */
  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.update(dt);
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      d.a -= dt * .012;
      if (d.a <= 0) this.decals.splice(i, 1);
    }
    if (this.decals.length > 240) this.decals.splice(0, this.decals.length - 240);
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const f = this.floatTexts[i];
      f.life -= dt;
      if (f.life <= 0) this.floatTexts.splice(i, 1);
    }
    for (const v of this.vehicles) {
      if (v.dead && v.burning > 0 && Math.random() < .5) {
        this.particles.push(new Particle(v.x + (Math.random() - .5) * 1.6, v.y + (Math.random() - .5) * 1.6,
          (Math.random() - .5) * 2, (Math.random() - .5) * 2, .5 + Math.random() * .4,
          .5 + Math.random() * .5, Math.random() < .5 ? '#ff9b3a' : '#ffd05a', 'fire', .6, 2.4));
      }
    }
  },

  smoke(x, y, dark) {
    this.particles.push(new Particle(x, y, (Math.random() - .5) * 1.6, (Math.random() - .5) * 1.6,
      1.0 + Math.random() * .8, .5, dark ? '#3a3a3f' : '#8f9298', 'smoke', .8, 1.8));
  },
  sparks(x, y) {
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * TAU;
      this.particles.push(new Particle(x, y, Math.cos(a) * 8, Math.sin(a) * 8, .18, .18,
        '#ffd98a', 'spark', .8, 2));
    }
  },
  missionBurst(x, y, color, big) {
    const n = big ? 24 : 11;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, sp = 4 + Math.random() * (big ? 12 : 7);
      this.particles.push(new Particle(x, y, Math.cos(a) * sp, Math.sin(a) * sp,
        .3 + Math.random() * (big ? .4 : .2), .32, color, 'spark', .8, big ? 3.4 : 2.4));
    }
    Render.cam.shake = Math.max(Render.cam.shake, big ? 9 : 4.5);
  },
  floatText(x, y, text, color) {
    this.floatTexts.push({ x, y, text, color, life: 1.3, max: 1.3 });
  },
  muzzle(x, y, a) {
    this.particles.push(new Particle(x + Math.cos(a) * .3, y + Math.sin(a) * .3,
      Math.cos(a) * 4, Math.sin(a) * 4, .06, .5, '#ffe9a8', 'spark', 1.1, 0));
  },
  blood(x, y, scale) {
    const s = scale || 1;
    for (let i = 0; i < 6 * s; i++) {
      const a = Math.random() * TAU;
      this.particles.push(new Particle(x, y, Math.cos(a) * 5 * s, Math.sin(a) * 5 * s,
        .3, .2, '#9e1f1f', 'p', .5, 1));
    }
    this.decals.push({ x, y, r: .7 * s + Math.random() * .5, c: '#6d1414', a: .75 });
  },
  explosion(x, y, r, byPlayer) {
    const p = this.player;
    const px = p.vehicle ? p.vehicle.x : p.x, py = p.vehicle ? p.vehicle.y : p.y;
    Render.cam.shake = clamp(300 / Math.max(6, dist(x, y, px, py)), 0, 26);
    for (let i = 0; i < 34; i++) {
      const a = Math.random() * TAU, sp = 3 + Math.random() * 16;
      this.particles.push(new Particle(x, y, Math.cos(a) * sp, Math.sin(a) * sp,
        .35 + Math.random() * .5, .6 + Math.random() * .8,
        Math.random() < .6 ? '#ff8a2a' : '#ffe07a', 'fire', .6, 4));
    }
    for (let i = 0; i < 12; i++) this.smoke(x + (Math.random() - .5) * 3, y + (Math.random() - .5) * 3, true);
    this.decals.push({ x, y, r: 3.4, c: '#1b1512', a: .8 });

    for (const pd of this.peds) if (!pd.dead && dist2(pd.x, pd.y, x, y) < r * r) pd.kill(false, byPlayer);
    for (const v of this.vehicles) if (!v.dead && dist2(v.x, v.y, x, y) < r * r) v.damage(60, byPlayer);
    if (dist2(px, py, x, y) < r * r) p.hurt(45, 'blast');
  },
  flashDamage() { this.damageFlash = .25; },

  scarePeds(x, y, r) {
    for (const pd of this.peds) {
      if (pd.dead) continue;
      if (dist2(pd.x, pd.y, x, y) < r * r) { pd.panic = 5; pd.state = 'flee'; }
    }
  },

  hasLineOfSight(x0, y0, x1, y1) {
    const d = dist(x0, y0, x1, y1);
    const steps = Math.min(60, (d / 1.5) | 0);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (World.isSolid(lerp(x0, x1, t), lerp(y0, y1, t))) return false;
    }
    return true;
  },

  toast(msg, dur) {
    const el = document.getElementById('toast');
    el.innerHTML = String(msg).replace(/\n/g, '<br>');
    el.classList.add('show');
    this.toastT = dur || 2.4;
  },

  /* ── HUD ───────────────────────────────────────────────────────────── */
  updateHud() {
    const p = this.player;
    if (!p) return;
    let stars = '';
    for (let i = 0; i < 5; i++) stars += '<i class="' + (i < p.wanted ? 'on' : '') + '">★</i>';
    document.getElementById('wanted').innerHTML = stars;
    document.getElementById('bar-health').style.width = clamp(p.health, 0, 100) + '%';
    document.getElementById('bar-armor').style.width = clamp(p.armor, 0, 100) + '%';
    document.getElementById('money').textContent = p.money.toLocaleString('cs-CZ') + ' Kč';

    const w = WEAPONS[p.weapon];
    document.getElementById('weapon-name').textContent = w.name;
    document.getElementById('weapon-ammo').textContent =
      p.ammo[p.weapon] === Infinity ? '' : p.ammo[p.weapon];

    const h = (this.clock / 3600) | 0, m = ((this.clock % 3600) / 60) | 0;
    document.getElementById('clock').textContent =
      String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');

    const v = p.vehicle;
    document.getElementById('speed-val').textContent = v ? Math.round(v.speed * 3.6) : 0;
    document.getElementById('vehicle-name').textContent =
      v ? v.def.name + '  ' + Math.max(0, Math.round(v.hp / v.maxHp * 100)) + '%' : '';
    if (World.roads.length) document.getElementById('street').textContent = streetNameAt(p.x, p.y);
  }
};

addEventListener('DOMContentLoaded', () => Game.init());
