'use strict';
/* All units are metric: metres, m/s, m/s², radians. */

const VEHICLE_TYPES = {
  sedan:  { name: 'Oktáv 1.9',   l: 4.5, w: 1.80, max: 34, acc: 6.4, grip: .88, turn: 2.5, hp: 100, mass: 1 },
  hatch:  { name: 'Fabián',      l: 4.0, w: 1.72, max: 32, acc: 6.6, grip: .89, turn: 2.7, hp: 90,  mass: .92 },
  old:    { name: 'Trabi 601',   l: 3.5, w: 1.50, max: 23, acc: 4.0, grip: .82, turn: 2.6, hp: 65,  mass: .75 },
  sport:  { name: 'Kanec GT',    l: 4.4, w: 1.90, max: 52, acc: 11.0, grip: .91, turn: 2.6, hp: 90, mass: 1.05 },
  van:    { name: 'Dodávka',     l: 5.4, w: 2.00, max: 28, acc: 5.0, grip: .84, turn: 2.0, hp: 140, mass: 1.6 },
  truck:  { name: 'Tatra 815',   l: 8.2, w: 2.50, max: 24, acc: 3.6, grip: .79, turn: 1.4, hp: 240, mass: 3.2 },
  bus:    { name: 'Autobus 184', l: 12.0, w: 2.55, max: 22, acc: 3.2, grip: .79, turn: 1.2, hp: 260, mass: 3.6 },
  taxi:   { name: 'Taxi Praha',  l: 4.5, w: 1.80, max: 35, acc: 6.7, grip: .88, turn: 2.5, hp: 100, mass: 1 },
  police: { name: 'Policie ČR',  l: 4.7, w: 1.85, max: 44, acc: 9.0, grip: .91, turn: 2.7, hp: 130, mass: 1.1 },
  ambo:   { name: 'Sanitka',     l: 5.6, w: 2.10, max: 33, acc: 6.0, grip: .86, turn: 2.1, hp: 150, mass: 1.5 }
};

const CIVILIAN_TYPES = ['sedan', 'hatch', 'hatch', 'old', 'sport', 'van', 'truck',
  'bus', 'taxi', 'sedan', 'hatch', 'old', 'sedan'];

const CAR_COLORS = ['#c9433a', '#2f6ea8', '#d8d8d8', '#3b3f45', '#4f8f4a', '#e0b53c',
  '#8a5aa8', '#2b2b2f', '#b9b2a4', '#3f8f8a', '#d1663a', '#6c7a8a'];

const WEAPONS = {
  fists:   { name: 'Pěsti',      dmg: 10, rate: .38, melee: true, range: 1.8, ammo: Infinity },
  pistol:  { name: 'Pistole',    dmg: 26, rate: .26, speed: 150, spread: .022, pellets: 1 },
  smg:     { name: 'Samopal',    dmg: 15, rate: .075, speed: 160, spread: .085, pellets: 1 },
  shotgun: { name: 'Brokovnice', dmg: 14, rate: .78, speed: 140, spread: .20, pellets: 7 }
};
const WEAPON_ORDER = ['fists', 'pistol', 'smg', 'shotgun'];

/* ────────────────────────────────────────────────────────────────────── */
class Vehicle {
  constructor(x, y, angle, typeKey, color) {
    const t = VEHICLE_TYPES[typeKey];
    this.type = typeKey;
    this.def = t;
    this.x = x; this.y = y; this.a = angle;
    this.vx = 0; this.vy = 0;
    this.l = t.l; this.w = t.w;
    this.color = color || '#c9433a';
    this.hp = t.hp; this.maxHp = t.hp;
    this.driver = null;
    this.ai = false;
    this.throttle = 0; this.steer = 0; this.brake = 0; this.handbrake = false;
    this.smokeT = 0; this.burning = 0; this.dead = false;
    this.node = null; this.prev = null;
    this.stuck = 0; this.honk = 0;
    this.blame = -99;                 // when the player last damaged this car
    this.collideCd = 0;               // brief window after a real hit — excludes it from near-miss credit
    this.siren = typeKey === 'police' || typeKey === 'ambo';
    this.sirenOn = false;
    this.lightPhase = Math.random() * TAU;
  }

  get speed() { return Math.hypot(this.vx, this.vy); }
  get fwdSpeed() { return this.vx * Math.cos(this.a) + this.vy * Math.sin(this.a); }

  /** Sample the hull against the collision grid. */
  blockedAt(x, y) {
    const c = Math.cos(this.a), s = Math.sin(this.a);
    const hl = this.l / 2 - .15, hw = this.w / 2 - .15;
    for (const [ox, oy] of [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw], [0, hw], [0, -hw], [hl, 0], [-hl, 0]]) {
      if (World.isSolid(x + c * ox - s * oy, y + s * ox + c * oy)) return true;
    }
    return false;
  }

  update(dt) {
    if (this.dead) { this.burning -= dt; return; }
    const d = this.def;
    const fwd = this.fwdSpeed;

    let ax = 0, ay = 0;
    const engine = this.throttle * d.acc * (fwd < 0 ? 1.5 : 1);
    ax += Math.cos(this.a) * engine; ay += Math.sin(this.a) * engine;

    if (this.brake) {
      if (fwd > .5) { ax -= Math.cos(this.a) * 9 * this.brake; ay -= Math.sin(this.a) * 9 * this.brake; }
      else { ax -= Math.cos(this.a) * d.acc * .5 * this.brake; ay -= Math.sin(this.a) * d.acc * .5 * this.brake; }
    }

    // rolling + aero drag, scaled so terminal speed lands on def.max
    const sp0 = this.speed;
    if (sp0 > .02) {
      const engineBrake = (!this.throttle && !this.brake) ? 1.3 : 0;   // lifting off slows you
      const dec = .12 * d.acc + engineBrake + d.acc * (sp0 / d.max) * (sp0 / d.max)
        + (this.handbrake ? 7 : 0);
      ax -= (this.vx / sp0) * dec;
      ay -= (this.vy / sp0) * dec;
    } else { this.vx *= .9; this.vy *= .9; }

    this.vx += ax * dt; this.vy += ay * dt;

    // steering authority builds with speed, reverses when backing up
    const sp = this.speed;
    const auth = Math.min(1, sp / 6.5) * (1 - Math.min(.45, sp / d.max * .45));
    this.a += this.steer * d.turn * auth * (fwd < -.5 ? -1 : 1) * dt;

    // lateral grip — the handbrake breaks traction so the back steps out
    const c = Math.cos(this.a), s = Math.sin(this.a);
    const grip = this.handbrake ? .30 : d.grip;
    const keep = Math.pow(1 - grip, dt * 60);
    const lat = (-this.vx * s + this.vy * c) * keep;
    const f = clamp(this.vx * c + this.vy * s, -d.max * .4, d.max);
    this.vx = c * f - s * lat;
    this.vy = s * f + c * lat;

    // move, sliding along walls per axis
    const nx = this.x + this.vx * dt, ny = this.y + this.vy * dt;
    let hit = 0;
    if (!this.blockedAt(nx, this.y)) this.x = nx;
    else { hit = Math.abs(this.vx); this.vx *= -.25; }
    if (!this.blockedAt(this.x, ny)) this.y = ny;
    else { hit = Math.max(hit, Math.abs(this.vy)); this.vy *= -.25; }
    if (hit > 5) this.damage(hit * 1.6);

    this.x = clamp(this.x, 2, World.w - 2);
    this.y = clamp(this.y, 2, World.h - 2);

    // damage smoke
    if (this.hp < this.maxHp * .32 && this.hp > 0) {
      this.smokeT += dt;
      if (this.smokeT > .13) {
        this.smokeT = 0;
        Game.smoke(this.x + (Math.random() - .5) * 1.4, this.y + (Math.random() - .5) * 1.4,
          this.hp < this.maxHp * .15);
        this.hp -= dt * 5;
        if (this.hp <= 0) this.explode();
      }
    }
    if (this.honk > 0) this.honk -= dt;
    if (this.collideCd > 0) this.collideCd -= dt;
  }

  damage(n, byPlayer) {
    if (this.dead) return;
    this.hp -= n;
    if (byPlayer) this.blame = Game.time;
    if (this.hp <= 0) this.explode();
  }

  explode() {
    if (this.dead) return;
    this.dead = true; this.hp = 0; this.burning = 2.4;
    const driver = this.driver;
    this.driver = null;
    const byPlayer = driver === 'player' || Game.time - this.blame < 6;
    Game.explosion(this.x, this.y, 9, byPlayer);
    if (driver && driver !== 'player') driver.kill(true, byPlayer);
    if (driver === 'player') Game.player.hurt(200, 'exploded');
  }
}

/* ────────────────────────────────────────────────────────────────────── */
const PED_SHIRTS = ['#d1503f', '#3d6fa8', '#e0c04a', '#4f9a52', '#b6b0a4',
  '#8a5aa8', '#dfdfdf', '#2f3238', '#c97b3a', '#6a8fa8'];
const PED_PANTS = ['#33384a', '#4a4a4a', '#5a4634', '#2c3a2c', '#3a3a52'];
const PED_SKIN = ['#e8bd94', '#c99368', '#8d6144', '#f0cfae'];

class Ped {
  constructor(x, y, kind) {
    this.x = x; this.y = y;
    this.a = Math.random() * TAU;
    this.kind = kind || 'civ';
    this.hp = this.kind === 'cop' ? 60 : 40;
    this.speed = 0;
    this.state = 'wander';
    this.tx = x; this.ty = y;
    this.think = Math.random() * 2;
    this.dead = false; this.deadT = 0;
    this.shirt = this.kind === 'cop' ? '#1f3a5f' : this.kind === 'fare' ? '#ffd166' : pick(Math.random, PED_SHIRTS);
    this.pants = this.kind === 'cop' ? '#20242e' : pick(Math.random, PED_PANTS);
    this.skin = pick(Math.random, PED_SKIN);
    this.walk = Math.random() * TAU;
    this.shootCd = Math.random();
    this.panic = 0;
  }

  kill(_silent, byPlayer) {
    if (this.dead) return;
    this.dead = true; this.deadT = 0;
    Game.blood(this.x, this.y);
    Game.onPedKilled(this, !!byPlayer);
  }

  hurt(n, byPlayer) {
    if (this.dead) return;
    this.hp -= n;
    Game.blood(this.x, this.y, .5);
    if (this.hp <= 0) this.kill(false, byPlayer);
    else { this.state = 'flee'; this.panic = 6; }
  }

  moveTo(tx, ty, spd, dt) {
    const ang = Math.atan2(ty - this.y, tx - this.x);
    this.a += angDiff(this.a, ang) * Math.min(1, dt * 9);
    const nx = this.x + Math.cos(this.a) * spd * dt;
    const ny = this.y + Math.sin(this.a) * spd * dt;
    if (!World.isSolid(nx, this.y)) this.x = nx; else this.a += (Math.random() - .5) * 2;
    if (!World.isSolid(this.x, ny)) this.y = ny; else this.a += (Math.random() - .5) * 2;
    this.speed = spd;
    this.walk += spd * dt * 3.2;
  }

  update(dt) {
    if (this.dead) { this.deadT += dt; return; }
    if (this.kind === 'fare') { this.speed = 0; return; }     // waits in place for a pickup
    const p = Game.player;
    const px = p.vehicle ? p.vehicle.x : p.x, py = p.vehicle ? p.vehicle.y : p.y;
    const dp = dist(this.x, this.y, px, py);

    if (this.panic > 0) this.panic -= dt;
    this.think -= dt;

    if (this.kind === 'cop' && p.wanted > 0) {
      this.state = 'chase';
      if (dp > 6) this.moveTo(px, py, 4.1, dt); else this.speed = 0;
      this.shootCd -= dt;
      if (dp < 34 && this.shootCd <= 0 && Game.hasLineOfSight(this.x, this.y, px, py)) {
        this.shootCd = .55 + Math.random() * .5;
        const ang = Math.atan2(py - this.y, px - this.x) + (Math.random() - .5) * .12;
        Game.bullets.push(new Bullet(this.x + Math.cos(ang) * 1.2, this.y + Math.sin(ang) * 1.2,
          ang, 140, 9, 'cop'));
      }
      return;
    }

    const threat = (p.wanted > 0 && dp < 20) || this.panic > 0 ||
      (p.vehicle && dp < 16 && p.vehicle.speed > 14);
    if (threat) {
      this.state = 'flee';
      const ang = Math.atan2(this.y - py, this.x - px);
      this.moveTo(this.x + Math.cos(ang) * 12, this.y + Math.sin(ang) * 12, 4.4, dt);
      return;
    }

    this.state = 'wander';
    if (this.think <= 0 || dist2(this.x, this.y, this.tx, this.ty) < 4) {
      this.think = 2 + Math.random() * 5;
      for (let i = 0; i < 10; i++) {
        const ang = Math.random() * TAU, r = 6 + Math.random() * 26;
        const tx = this.x + Math.cos(ang) * r, ty = this.y + Math.sin(ang) * r;
        if (!World.isSolid(tx, ty)) { this.tx = tx; this.ty = ty; break; }
      }
    }
    this.moveTo(this.tx, this.ty, 1.35, dt);
  }
}

/* ────────────────────────────────────────────────────────────────────── */
class Bullet {
  constructor(x, y, a, speed, dmg, owner) {
    this.x = x; this.y = y;
    this.px = x; this.py = y;
    this.vx = Math.cos(a) * speed; this.vy = Math.sin(a) * speed;
    this.life = .6; this.dmg = dmg; this.owner = owner;
  }
  update(dt) {
    this.px = this.x; this.py = this.y;
    this.x += this.vx * dt; this.y += this.vy * dt;
    this.life -= dt;
    if (World.isSolid(this.x, this.y)) { Game.sparks(this.x, this.y); this.life = 0; }
  }
}

class Particle {
  constructor(x, y, vx, vy, life, size, color, kind, z, vz) {
    this.x = x; this.y = y; this.z = z || 0;
    this.vx = vx; this.vy = vy; this.vz = vz || 0;
    this.life = life; this.max = life; this.size = size; this.color = color;
    this.kind = kind || 'p';
  }
  update(dt) {
    this.x += this.vx * dt; this.y += this.vy * dt; this.z += this.vz * dt;
    this.vx *= .95; this.vy *= .95;
    if (this.kind === 'smoke') { this.size += dt * 1.6; this.vz += dt * .6; }
    else if (this.kind === 'fire') this.vz += dt * 1.2;
    this.life -= dt;
  }
}

class Pickup {
  constructor(x, y, type) {
    this.x = x; this.y = y; this.type = type;
    this.t = Math.random() * TAU; this.cool = 0;
  }
}

/* ────────────────────────────────────────────────────────────────────── */
class Player {
  constructor(x, y) {
    this.x = x; this.y = y; this.a = -Math.PI / 2;
    this.vehicle = null;
    this.health = 100; this.armor = 0; this.money = 500;
    this.wanted = 0; this.wantedHeat = 0; this.lastCrime = -99; this.bustT = 0;
    this.weapon = 'pistol';
    this.ammo = { fists: Infinity, pistol: 60, smg: 0, shotgun: 0 };
    this.cd = 0; this.walk = 0; this.speed = 0;
    this.dead = false;
    this.enterCd = 0;
    this.kills = 0;
  }

  hurt(n, cause) {
    if (this.dead) return;
    if (this.armor > 0) {
      const a = Math.min(this.armor, n * .7);
      this.armor -= a; n -= a;
    }
    this.health -= n;
    if (n > 0) Game.flashDamage();
    if (this.health <= 0) {
      this.health = 0; this.dead = true;
      Game.onPlayerDown(cause === 'busted' ? 'busted' : 'wasted');
    }
  }

  giveWeapon(w, ammo) {
    this.ammo[w] = (this.ammo[w] === Infinity ? 0 : this.ammo[w] || 0) + ammo;
    this.weapon = w;
  }

  cycleWeapon(dir) {
    let i = WEAPON_ORDER.indexOf(this.weapon);
    for (let n = 0; n < WEAPON_ORDER.length; n++) {
      i = (i + dir + WEAPON_ORDER.length) % WEAPON_ORDER.length;
      const w = WEAPON_ORDER[i];
      if (this.ammo[w] > 0) { this.weapon = w; return; }
    }
  }
}
