/**
 * DOM-free 360° open-ocean Tsurak Hunting & Whaling Boat Ambush simulation.
 * Used identically by the browser Three.js engine and scripts/verify_sim.mjs (150 bot runs).
 *
 * Locomotion modes (faithful to Avatar: The Way of Water Skimwing biomechanics):
 *   - "skimming":   Sits IN the waterline (y = waveY + 0.06), wings locked taut, lower tail fin submerged whipping.
 *   - "underwater": Wings tucked sleekly back, fast S-wave tail swim, 30s breath, stealth approach beneath boats.
 *   - "breaching":  Erupts 12–15m over whaling boats with low-arc gravity & Hunter Focus slow-mo (timeScale = 0.32)!
 */

import { sampleWaveHeight, sampleSeabedY } from "./WaveField.js";
import { HUNT_STAGES } from "./HuntStages.js";

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (a) => {
  let x = (a + Math.PI) % (Math.PI * 2);
  if (x < 0) x += Math.PI * 2;
  return x - Math.PI;
};

// Local weakpoint offsets matching whaling_boats.glb (Three.js -Z forward, +Y up!)
const PICADOR_PARTS = [
  { key: "gunner", label: "GUNNER", lx: -0.18, ly: 1.55, lz: 0.45, radius: 1.35, hp: 35, critMult: 2.0 },
  { key: "fuel", label: "FUEL DRUM", lx: 0.68, ly: 1.15, lz: 2.55, radius: 1.45, hp: 40, critMult: 2.8, explosive: true },
  { key: "turret", label: "HARPOON", lx: 0.0, ly: 1.45, lz: -3.2, radius: 1.4, hp: 50, critMult: 1.6 },
  { key: "engine", label: "ENGINE", lx: 0.0, ly: 0.85, lz: 4.35, radius: 1.45, hp: 45, critMult: 1.7 },
];

const MATADOR_PARTS = [
  { key: "gunner", label: "GUNNER", lx: 0.0, ly: 3.15, lz: -4.2, radius: 1.6, hp: 45, critMult: 2.0 },
  { key: "turret", label: "RAILGUN", lx: 0.0, ly: 3.35, lz: -5.6, radius: 1.9, hp: 85, critMult: 1.6 },
  { key: "fuel0", label: "FUEL DRUM", lx: -1.35, ly: 2.75, lz: 6.2, radius: 1.55, hp: 45, critMult: 2.4, explosive: true },
  { key: "fuel1", label: "FUEL DRUM", lx: 0.0, ly: 2.75, lz: 6.4, radius: 1.55, hp: 45, critMult: 2.4, explosive: true },
  { key: "fuel2", label: "FUEL DRUM", lx: 1.35, ly: 2.75, lz: 6.2, radius: 1.55, hp: 45, critMult: 2.4, explosive: true },
  { key: "engine", label: "THRUSTERS", lx: 0.0, ly: 1.65, lz: 8.8, radius: 2.1, hp: 75, critMult: 1.7 },
];

export const WEAPONS = {
  spear: { id: "spear", label: "WAR-SPEAR", cooldown: 0.56, speed: 96, gravity: 6.2, baseDmg: 56, range: 145 },
  bow: { id: "bow", label: "HEAVY BOW", cooldown: 0.24, speed: 132, gravity: 3.0, baseDmg: 30, range: 165 },
};

export function boatLocalToWorld(boat, lx, ly, lz) {
  const c = Math.cos(boat.yaw);
  const s = Math.sin(boat.yaw);
  return {
    x: boat.x + lx * c + lz * s,
    y: boat.y + ly,
    z: boat.z - lx * s + lz * c,
  };
}

export class HuntSimulation {
  constructor(stageId = "metkayina") {
    this.stageId = HUNT_STAGES[stageId] ? stageId : "metkayina";
    this.stage = HUNT_STAGES[this.stageId];
    this.events = [];
    this.reset(this.stageId);
  }

  reset(stageId = this.stageId) {
    this.stageId = HUNT_STAGES[stageId] ? stageId : "metkayina";
    this.stage = HUNT_STAGES[this.stageId];
    this.time = 0;
    this.realTime = 0;
    this.status = "playing"; // "playing" | "victory" | "defeat"
    this.timeScale = 1.0;
    this.focusActive = false;
    this.wave = 1;
    this.events = [];
    this._nextProjId = 1;
    this._nextFishId = 1;
    this._nextBoatId = 1;
    this._nextHarpoonId = 1;

    const startY = sampleWaveHeight(this.stage.startX, this.stage.startZ, 0, this.stage.waveAmp) + 0.06;
    this.player = {
      x: this.stage.startX,
      y: startY,
      z: this.stage.startZ,
      vx: 0,
      vy: 0,
      vz: -20,
      yaw: this.stage.startYaw || 0,
      pitch: 0,
      roll: 0,
      yawVel: 0,
      aimYaw: this.stage.startYaw || 0,
      aimPitch: 0,
      speed: 20,
      mode: "skimming", // "skimming" | "underwater" | "breaching"
      inWater: false,
      surfContact: 1.0,
      swimCycle: 0,
      tailPhase: 0,
      hp: 100,
      maxHp: 100,
      breath: 30,
      maxBreath: 30,
      focus: 100,
      maxFocus: 100,
      weapon: "spear",
      fireCooldown: 0,
      throwAnimTimer: 0,
      hitFlash: 0,
      invulnTimer: 0,
      breachCooldown: 0,
      diveIntent: false,
      aiming: false,
      fishCaught: 0,
      fishTarget: this.stage.fishTarget,
      boatsSunk: 0,
      boatsTotal: this.stage.boatSpecs.length,
      combo: 0,
      comboTimer: 0,
      score: 0,
      xp: 0,
      distanceTraveled: 0,
      targetLock: null,
      breachPeakY: startY,
    };

    // Build boats from stage specs
    this.boats = this.stage.boatSpecs.map((spec) => this._createBoat(spec));
    this.fish = [];
    this._spawnAllFish();
    this.projectiles = [];
    this.harpoons = [];
    this.stuckProjectiles = [];
    this.flyingGunners = [];

    // Apex Akula shark (Stage 3 & Endless)
    this.akula = this.stage.hasAkula
      ? { active: true, x: 42, y: -3.2, z: -78, yaw: 0.9, speed: 12, hp: 140, stunTimer: 0, attackCooldown: 4.5, phase: 0 }
      : { active: false, x: 999, y: -4, z: 999, yaw: 0, speed: 0, hp: 0, stunTimer: 0, attackCooldown: 0, phase: 0 };

    // Distant ambient Tulkun whale
    this.tulkun = this.stage.hasTulkun
      ? { active: true, x: this.stage.tulkunPos.x, y: -1.8, z: this.stage.tulkunPos.z, yaw: -0.6, phase: 0 }
      : { active: false, x: 999, y: -4, z: 999, yaw: 0, phase: 0 };
  }

  _createBoat(spec) {
    const isMatador = spec.kind === "matador";
    const template = isMatador ? MATADOR_PARTS : PICADOR_PARTS;
    const parts = {};
    for (const pt of template) {
      parts[pt.key] = { ...pt, hp: pt.hp, maxHp: pt.hp, alive: true };
    }
    const id = this._nextBoatId++;
    const x = spec.cx + Math.cos(spec.phase) * spec.rx;
    const z = spec.cz + Math.sin(spec.phase) * spec.rz;
    const y = sampleWaveHeight(x, z, this.time, this.stage.waveAmp);
    return {
      id,
      kind: spec.kind,
      cx: spec.cx,
      cz: spec.cz,
      rx: spec.rx,
      rz: spec.rz,
      orbitPhase: spec.phase,
      orbitSpeed: spec.speed,
      x,
      y,
      z,
      vx: 0,
      vz: 0,
      yaw: spec.phase + Math.PI * 0.5,
      roll: 0,
      pitch: 0,
      hp: isMatador ? 220 : 110,
      maxHp: isMatador ? 220 : 110,
      state: "patrol", // "patrol" | "burning" | "sinking" | "sunk"
      sinkTimer: 0,
      hitFlash: 0,
      radius: isMatador ? 9.2 : 5.1,
      halfLen: isMatador ? 9.4 : 4.8,
      halfWid: isMatador ? 3.2 : 1.9,
      turretYaw: 0,
      telegraphTimer: 0, // >0 means orange harpoon laser warning active!
      attackCooldown: 2.2 + (id % 3) * 1.1,
      parts,
      burningSmokeTimer: 0,
    };
  }

  _spawnAllFish() {
    this.fish = [];
    for (const sc of this.stage.schools) {
      for (let i = 0; i < sc.count; i++) {
        this._spawnSchoolFish(sc, i);
      }
    }
  }

  _spawnSchoolFish(sc, idx) {
    const id = this._nextFishId++;
    const phase = (idx / Math.max(1, sc.count)) * Math.PI * 2 + sc.id * 0.6;
    const r = sc.orbitR * (0.65 + (idx % 3) * 0.24);
    const x = sc.cx + Math.cos(phase) * r;
    const z = sc.cz + Math.sin(phase) * r;
    const maxHp = sc.species === "gar" ? 30 : sc.species === "ray" ? 28 : 20;
    this.fish.push({
      id,
      schoolId: sc.id,
      species: sc.species,
      cx: sc.cx,
      cz: sc.cz,
      orbitR: r,
      orbitSpeed: sc.speed * (sc.id % 2 === 0 ? 1 : -1),
      phase,
      baseDepth: sc.depth + ((idx % 3) - 1) * 0.45,
      x,
      y: sc.depth,
      z,
      vx: 0,
      vz: 0,
      yaw: phase,
      alive: true,
      hp: maxHp,
      maxHp,
      radius: sc.species === "ray" ? 1.55 : sc.species === "gar" ? 1.45 : 1.15,
      respawnTimer: 0,
      jumpPhase: (idx * 1.7 + sc.id) % (Math.PI * 2),
      swimPhase: idx * 0.9,
      hitFlash: 0,
    });
  }

  consumeEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  _emit(evt) {
    this.events.push(evt);
  }

  _getAimDir(yaw = this.player.aimYaw, pitch = this.player.aimPitch) {
    const cp = Math.cos(pitch);
    return {
      x: -Math.sin(yaw) * cp,
      y: Math.sin(pitch),
      z: -Math.cos(yaw) * cp,
    };
  }

  /**
   * Find best boat weakpoint or fish inside aim cone (used for reticle diamond + 55% lead assist!).
   */
  findBestAimTarget(maxDist = 135, coneDeg = 10.5) {
    const p = this.player;
    const fwd = this._getAimDir(p.aimYaw, p.aimPitch);
    const minCos = Math.cos((coneDeg * Math.PI) / 180);
    const eyeY = p.y + 1.65;
    let best = null;
    let bestScore = Infinity;

    const weap = WEAPONS[p.weapon] || WEAPONS.spear;

    const consider = (type, entityId, partKey, label, wx, wy, wz, vx, vy, vz, bonus = 0, radius = 1.4, hp = 1, maxHp = 1) => {
      const dx = wx - p.x;
      const dy = wy - eyeY;
      const dz = wz - p.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 2.2 || dist > maxDist) return;
      const dot = (dx * fwd.x + dy * fwd.y + dz * fwd.z) / dist;
      if (dot < minCos) return;
      const angleErr = 1.0 - dot;
      const score = angleErr * 100 + dist * 0.045 - bonus;
      if (score < bestScore) {
        bestScore = score;
        const tof = dist / weap.speed;
        const leadX = wx + vx * tof * 0.55;
        const leadY = wy + vy * tof * 0.55 + 0.5 * weap.gravity * tof * tof * 0.45;
        const leadZ = wz + vz * tof * 0.55;
        best = {
          type,
          entityId,
          partKey,
          label,
          worldPos: { x: wx, y: wy, z: wz },
          leadPos: { x: leadX, y: leadY, z: leadZ },
          dist,
          angleErr,
          radius,
          hp,
          maxHp,
        };
      }
    };

    for (const b of this.boats) {
      if (b.state === "sinking" || b.state === "sunk") continue;
      for (const key of Object.keys(b.parts)) {
        const pt = b.parts[key];
        if (!pt.alive) continue;
        const wp = boatLocalToWorld(b, pt.lx, pt.ly, pt.lz);
        const bonus = pt.explosive ? 2.2 : pt.key === "gunner" ? 1.4 : 0.8;
        consider("boat_part", b.id, pt.key, pt.label, wp.x, wp.y, wp.z, b.vx, 0, b.vz, bonus, pt.radius, pt.hp, pt.maxHp);
      }
      // Also allow locking hull center
      consider("boat_hull", b.id, "hull", b.kind === "matador" ? "MATADOR" : "PICADOR", b.x, b.y + 1.5, b.z, b.vx, 0, b.vz, 0.2, b.radius * 0.7, b.hp, b.maxHp);
    }

    for (const f of this.fish) {
      if (!f.alive) continue;
      // Slightly prefer fish underwater or jumping near player
      const bonus = p.mode === "underwater" ? 2.0 : 0.5;
      consider("fish", f.id, "fish", f.species.toUpperCase(), f.x, f.y, f.z, f.vx, 0, f.vz, bonus, f.radius, f.hp, f.maxHp);
    }

    if (this.akula.active && this.akula.hp > 0) {
      consider("akula", 0, "akula", "AKULA", this.akula.x, this.akula.y + 0.5, this.akula.z, 0, 0, 0, 1.0, 2.8, this.akula.hp, 140);
    }

    return best;
  }

  fireWeapon() {
    const p = this.player;
    if (this.status !== "playing" || p.fireCooldown > 0) return false;
    const weap = WEAPONS[p.weapon] || WEAPONS.spear;
    p.fireCooldown = weap.cooldown;
    p.throwAnimTimer = p.weapon === "spear" ? 0.34 : 0.18;

    const lock = this.findBestAimTarget(weap.range, p.mode === "breaching" ? 13.5 : 10.5);
    const muzzleX = p.x + Math.cos(p.yaw) * 0.45 - Math.sin(p.yaw) * 1.1;
    const muzzleY = p.y + (p.mode === "breaching" ? 2.25 : 1.95);
    const muzzleZ = p.z - Math.sin(p.yaw) * 0.45 - Math.cos(p.yaw) * 1.1;

    let dir = this._getAimDir(p.aimYaw, p.aimPitch);
    if (lock) {
      const dx = lock.leadPos.x - muzzleX;
      const dy = lock.leadPos.y - muzzleY;
      const dz = lock.leadPos.z - muzzleZ;
      const inv = 1 / Math.max(0.01, Math.hypot(dx, dy, dz));
      dir = { x: dx * inv, y: dy * inv, z: dz * inv };
    }

    this.projectiles.push({
      id: this._nextProjId++,
      kind: p.weapon, // "spear" | "bow"
      x: muzzleX,
      y: muzzleY,
      z: muzzleZ,
      vx: dir.x * weap.speed,
      vy: dir.y * weap.speed,
      vz: dir.z * weap.speed,
      gravity: weap.gravity,
      dmg: weap.baseDmg,
      age: 0,
      maxAge: 2.6,
      targetLock: lock ? { type: lock.type, entityId: lock.entityId, partKey: lock.partKey } : null,
      alive: true,
    });

    this._emit({ type: p.weapon === "spear" ? "spear_throw" : "bow_shot", x: muzzleX, y: muzzleY, z: muzzleZ });
    return true;
  }

  step(dtReal, input = {}) {
    if (this.status !== "playing") {
      this.realTime += Math.min(0.05, Math.max(0.001, dtReal));
      this._stepAmbientWorld(Math.min(0.05, Math.max(0.001, dtReal)));
      return;
    }

    const realDt = clamp(dtReal || 0.016, 0.001, 0.05);
    this.realTime += realDt;
    const p = this.player;

    // Weapon swap
    if (input.weapon === "spear" || input.weapon === "bow") {
      p.weapon = input.weapon;
    }

    // Hunter Focus bullet-time: auto-engages while airborne near a boat OR manual aim while breaching/focused!
    const nearBoat = this.boats.some(
      (b) => (b.state === "patrol" || b.state === "burning") && Math.hypot(b.x - p.x, b.z - p.z) < 95
    );
    const wantsFocus = Boolean(
      (p.mode === "breaching" && (input.aim || nearBoat) && p.focus > 4) ||
      (input.focus && p.focus > 8)
    );
    this.focusActive = wantsFocus;
    if (this.focusActive) {
      this.timeScale += (0.32 - this.timeScale) * Math.min(1, realDt * 12);
      p.focus = Math.max(0, p.focus - realDt * 18.0);
    } else {
      this.timeScale += (1.0 - this.timeScale) * Math.min(1, realDt * 10);
      p.focus = Math.min(p.maxFocus, p.focus + realDt * (p.mode === "skimming" ? 8.5 : 5.0));
    }

    // Physics runs at slowed timeScale while player camera/aim stays silky real-time responsive!
    const dt = realDt * this.timeScale;
    this.time += dt;

    p.fireCooldown = Math.max(0, p.fireCooldown - realDt);
    p.throwAnimTimer = Math.max(0, p.throwAnimTimer - realDt);
    p.hitFlash = Math.max(0, p.hitFlash - realDt * 3.0);
    p.invulnTimer = Math.max(0, p.invulnTimer - realDt);
    p.breachCooldown = Math.max(0, p.breachCooldown - realDt);
    p.comboTimer = Math.max(0, p.comboTimer - dt);
    if (p.comboTimer <= 0) p.combo = 0;

    // 360° steering & independent aim deltas (keeps mouse/touch razor-crisp even in slow-mo!)
    const steer = clamp(input.steer || 0, -1, 1);
    const throttle = clamp(input.throttle !== undefined ? input.throttle : 0, -1, 1);
    const aimYawDelta = input.aimYawDelta || 0;
    const aimPitchDelta = input.aimPitchDelta || 0;
    p.aiming = Boolean(input.aim);

    if (p.aiming || this.focusActive) {
      p.aimYaw = wrapAngle(p.aimYaw + aimYawDelta);
      p.aimPitch = clamp(p.aimPitch + aimPitchDelta, -0.78, 0.72);
      // Gently turn mount toward aim while skimming/diving
      if (p.mode !== "breaching") {
        const diff = wrapAngle(p.aimYaw - p.yaw);
        p.yaw = wrapAngle(p.yaw + diff * Math.min(1, realDt * 3.2));
      }
    } else {
      const turnRate = p.mode === "underwater" ? 2.1 : p.mode === "breaching" ? 1.1 : 1.95;
      p.yawVel = -steer * turnRate;
      p.yaw = wrapAngle(p.yaw + p.yawVel * realDt + aimYawDelta);
      p.aimYaw = wrapAngle(p.aimYaw + wrapAngle(p.yaw - p.aimYaw) * Math.min(1, realDt * 12.0));
      p.aimPitch = clamp(p.aimPitch + aimPitchDelta, -0.68, 0.62);
      if (Math.abs(aimPitchDelta) < 0.0001) {
        p.aimPitch += (0 - p.aimPitch) * Math.min(1, realDt * 2.5);
      }
    }

    // Desired speed & roll banking
    const targetRoll = clamp(steer * (p.mode === "breaching" ? 0.25 : 0.42), -0.45, 0.45);
    p.roll += (targetRoll - p.roll) * Math.min(1, realDt * 7.0);

    const waveY = sampleWaveHeight(p.x, p.z, this.time, this.stage.waveAmp);
    const seabedY = sampleSeabedY(p.x, p.z, this.stage.seabedDepth);

    // Handle Dive / Breach transitions
    const wantDive = Boolean(input.dive);
    const wantBreach = Boolean(input.jump || input.breach);

    if (p.mode === "skimming") {
      const baseSpeed = 23.0 + throttle * 6.5;
      p.speed += (clamp(baseSpeed, 12.0, 31.0) - p.speed) * Math.min(1, dt * 4.5);
      p.vx = -Math.sin(p.yaw) * p.speed;
      p.vz = -Math.cos(p.yaw) * p.speed;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      const ny = sampleWaveHeight(p.x, p.z, this.time, this.stage.waveAmp);
      // Authentic Avatar waterline seating: belly & lower tail sit IN the water!
      p.y = ny + 0.06;
      p.vy = (ny - waveY) / Math.max(dt, 0.008);
      p.pitch = clamp((ny - waveY) * 0.25, -0.22, 0.22);
      p.inWater = false;
      p.surfContact = 1.0;
      p.breath = Math.min(p.maxBreath, p.breath + realDt * 9.0);

      if (wantDive) {
        p.mode = "underwater";
        p.vy = -8.5;
        p.y = ny - 0.85;
        p.inWater = true;
        p.surfContact = 0.0;
        this._emit({ type: "dive_enter", x: p.x, y: ny, z: p.z });
      } else if (wantBreach && p.breachCooldown <= 0) {
        p.mode = "breaching";
        p.vy = 19.6; // Launches ~14.5m high above the sea with gravity 13.2!
        p.y = ny + 0.5;
        p.breachPeakY = p.y;
        p.surfContact = 0.0;
        p.breachCooldown = 0.65;
        this._emit({ type: "jump", x: p.x, y: ny, z: p.z });
      }
    } else if (p.mode === "underwater") {
      const baseSpeed = 19.5 + throttle * 5.0;
      p.speed += (clamp(baseSpeed, 11.0, 26.0) - p.speed) * Math.min(1, dt * 4.0);
      const divePitchTarget = wantBreach ? 0.52 : wantDive ? -0.34 : clamp(p.aimPitch * 0.65, -0.35, 0.42);
      p.pitch += (divePitchTarget - p.pitch) * Math.min(1, realDt * 5.5);
      p.vx = -Math.sin(p.yaw) * Math.cos(p.pitch) * p.speed;
      p.vz = -Math.cos(p.yaw) * Math.cos(p.pitch) * p.speed;
      p.vy = Math.sin(p.pitch) * p.speed + (wantBreach ? 10.5 : wantDive ? -2.2 : 0);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.y = Math.max(seabedY + 1.15, p.y);
      p.inWater = true;
      p.surfContact = 0.0;
      p.breath = Math.max(0, p.breath - dt * 1.0);

      if (p.breath <= 0) {
        // Gentle forced surfacing so player never unfairly soft-locks
        p.vy = Math.max(p.vy, 7.5);
      }

      const ny = sampleWaveHeight(p.x, p.z, this.time, this.stage.waveAmp);
      if (p.y >= ny - 0.15) {
        if (wantBreach && p.breachCooldown <= 0) {
          p.mode = "breaching";
          p.vy = 20.4;
          p.y = ny + 0.55;
          p.inWater = false;
          p.breachPeakY = p.y;
          p.breachCooldown = 0.7;
          this._emit({ type: "dive_exit", x: p.x, y: ny, z: p.z });
        } else {
          p.mode = "skimming";
          p.y = ny + 0.06;
          p.vy = 0;
          p.inWater = false;
          p.surfContact = 1.0;
          this._emit({ type: "dive_exit", x: p.x, y: ny, z: p.z });
        }
      }
    } else if (p.mode === "breaching") {
      // Heroic high-arc jump over whaling boats with low-gravity hangtime!
      p.vy -= 13.2 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.breachPeakY = Math.max(p.breachPeakY, p.y);
      p.pitch = clamp(Math.atan2(p.vy, Math.max(10, p.speed)) * 0.78, -0.58, 0.58);
      p.inWater = false;
      p.surfContact = 0.0;
      p.breath = Math.min(p.maxBreath, p.breath + realDt * 12.0);

      const ny = sampleWaveHeight(p.x, p.z, this.time, this.stage.waveAmp);
      if (p.y <= ny + 0.06 && p.vy < 0) {
        this._emit({ type: "splash", x: p.x, y: ny, z: p.z, intensity: clamp((p.breachPeakY - ny) / 14, 0.4, 1.0) });
        if (wantDive) {
          p.mode = "underwater";
          p.y = ny - 1.1;
          p.vy = -7.0;
          p.inWater = true;
          p.surfContact = 0.0;
        } else {
          p.mode = "skimming";
          p.y = ny + 0.06;
          p.vy = 0;
          p.pitch = 0;
          p.surfContact = 1.0;
        }
      }
    }

    // Swimming propulsion tail cadence (faster underwater & skimming!)
    const tailHz = p.mode === "underwater" ? 8.5 : p.mode === "skimming" ? 9.5 : 1.6;
    p.swimCycle += realDt * tailHz;
    p.tailPhase += dt * tailHz;
    p.distanceTraveled += Math.hypot(p.vx, p.vz) * dt;

    // Gentle island & outer arena boundary push-back (zero getting stuck!)
    for (const isl of this.stage.islands) {
      const dx = p.x - isl.x;
      const dz = p.z - isl.z;
      const dist = Math.hypot(dx, dz);
      const minR = isl.radius + 3.2;
      if (dist < minR && dist > 0.001) {
        const push = minR - dist;
        const nx = dx / dist;
        const nz = dz / dist;
        p.x += nx * push;
        p.z += nz * push;
        // Slide velocity tangentially along shore
        const dot = p.vx * nx + p.vz * nz;
        if (dot < 0) {
          p.vx -= nx * dot * 1.1;
          p.vz -= nz * dot * 1.1;
        }
      }
    }
    const maxR = this.stage.arenaRadius - 24;
    const distOrigin = Math.hypot(p.x, p.z);
    if (distOrigin > maxR) {
      const nx = p.x / distOrigin;
      const nz = p.z / distOrigin;
      p.x = nx * maxR;
      p.z = nz * maxR;
      p.yaw = wrapAngle(p.yaw + wrapAngle(Math.atan2(nx, nz) - p.yaw) * Math.min(1, realDt * 4));
    }

    // Fire weapon if triggered
    if (input.fire) {
      this.fireWeapon();
    }

    this._stepBoats(dt);
    this._stepFish(dt);
    this._stepProjectiles(dt);
    this._stepHarpoons(dt);
    this._stepFlyingGunners(dt);
    this._stepAmbientWorld(dt);

    // Update target lock snapshot for HUD diamond reticle
    p.targetLock = this.findBestAimTarget(135, p.mode === "breaching" ? 13.5 : 10.5);

    // Check victory / wave clear / defeat
    if (p.hp <= 0) {
      p.hp = 0;
      this.status = "defeat";
      this._emit({ type: "defeat" });
      return;
    }

    const activeBoats = this.boats.filter((b) => b.state !== "sinking" && b.state !== "sunk").length;
    if (this.stageId === "endless") {
      if (activeBoats === 0 && p.fishCaught >= p.fishTarget) {
        this.wave += 1;
        p.fishTarget += 4;
        p.hp = Math.min(p.maxHp, p.hp + 35);
        this._spawnEndlessWave();
        this._emit({ type: "wave_clear", wave: this.wave });
      }
    } else if (activeBoats === 0 && p.fishCaught >= p.fishTarget) {
      this.status = "victory";
      this._emit({ type: "finish", score: p.score });
    }
  }

  _spawnEndlessWave() {
    const nPic = 2 + Math.min(3, Math.floor(this.wave * 0.6));
    const nMat = Math.min(3, Math.floor((this.wave + 1) * 0.5));
    for (let i = 0; i < nPic + nMat; i++) {
      const ang = (i / (nPic + nMat)) * Math.PI * 2 + this.wave;
      const dist = 75 + (i % 2) * 38;
      this.boats.push(this._createBoat({
        kind: i < nPic ? "picador" : "matador",
        cx: Math.cos(ang) * dist,
        cz: Math.sin(ang) * dist,
        rx: 28 + (i % 3) * 8,
        rz: 20 + (i % 2) * 10,
        phase: ang,
        speed: (i % 2 === 0 ? 1 : -1) * (0.14 + this.wave * 0.015),
      }));
    }
    this.player.boatsTotal = this.boats.length;
  }

  _stepBoats(dt) {
    const p = this.player;
    for (const b of this.boats) {
      b.hitFlash = Math.max(0, b.hitFlash - dt * 4.5);
      if (b.state === "sunk") continue;

      if (b.state === "sinking") {
        b.sinkTimer += dt;
        b.y -= dt * 1.45;
        b.roll = Math.min(0.82, b.roll + dt * 0.42);
        b.pitch = Math.min(0.32, b.pitch + dt * 0.16);
        if (b.sinkTimer > 5.8) {
          b.state = "sunk";
        }
        continue;
      }

      // If engine destroyed, boat slows to a dead drift
      const engineAlive = b.parts.engine ? b.parts.engine.alive : true;
      const prevX = b.x;
      const prevZ = b.z;
      if (engineAlive) {
        b.orbitPhase += b.orbitSpeed * dt;
        b.x = b.cx + Math.cos(b.orbitPhase) * b.rx;
        b.z = b.cz + Math.sin(b.orbitPhase) * b.rz;
      }
      b.vx = (b.x - prevX) / Math.max(dt, 0.008);
      b.vz = (b.z - prevZ) / Math.max(dt, 0.008);
      if (Math.hypot(b.vx, b.vz) > 0.25) {
        const targetYaw = Math.atan2(-b.vx, -b.vz);
        b.yaw = wrapAngle(b.yaw + wrapAngle(targetYaw - b.yaw) * Math.min(1, dt * 3.5));
      }
      b.y = sampleWaveHeight(b.x, b.z, this.time, this.stage.waveAmp) - 0.12;
      b.roll = Math.sin(this.time * 1.4 + b.id) * 0.04 * this.stage.waveAmp;
      b.pitch = Math.cos(this.time * 1.1 + b.id * 0.7) * 0.025 * this.stage.waveAmp;

      // Smoke plume cadence when damaged/burning
      if (b.hp < b.maxHp * 0.65 || b.state === "burning") {
        b.burningSmokeTimer -= dt;
        if (b.burningSmokeTimer <= 0) {
          b.burningSmokeTimer = 0.22;
          this._emit({ type: "boat_smoke", x: b.x, y: b.y + 1.8, z: b.z, boatId: b.id });
        }
      }

      // Boat turret tracking & telegraphed harpoon gun!
      const turretAlive = b.parts.turret ? b.parts.turret.alive : true;
      const gunnerAlive = b.parts.gunner ? b.parts.gunner.alive : true;
      const dx = p.x - b.x;
      const dz = p.z - b.z;
      const dist = Math.hypot(dx, dz);

      if (turretAlive && gunnerAlive && !p.inWater && dist < 138 && dist > 8) {
        const worldAim = Math.atan2(-dx, -dz);
        b.turretYaw = wrapAngle(worldAim - b.yaw);
        if (b.telegraphTimer > 0) {
          b.telegraphTimer -= dt;
          if (b.telegraphTimer <= 0) {
            this._fireBoatHarpoon(b);
            b.attackCooldown = b.kind === "matador" ? 3.2 : 4.2;
          }
        } else {
          b.attackCooldown -= dt;
          if (b.attackCooldown <= 0) {
            b.telegraphTimer = 1.5;
            this._emit({ type: "harpoon_lock", boatId: b.id, x: b.x, y: b.y + 2.4, z: b.z });
          }
        }
      } else {
        b.telegraphTimer = 0;
        b.attackCooldown = Math.max(0.8, b.attackCooldown - dt * 0.4);
      }

      // Prevent player physically clipping straight inside steel hull
      const pd = Math.hypot(p.x - b.x, p.z - b.z);
      if (pd < b.radius + 1.2 && p.y < b.y + (b.kind === "matador" ? 4.2 : 2.2) && p.y > b.y - 1.5) {
        const nx = (p.x - b.x) / Math.max(0.01, pd);
        const nz = (p.z - b.z) / Math.max(0.01, pd);
        p.x = b.x + nx * (b.radius + 1.25);
        p.z = b.z + nz * (b.radius + 1.25);
      }
    }
  }

  _fireBoatHarpoon(boat) {
    const p = this.player;
    const orig = boatLocalToWorld(boat, 0, boat.kind === "matador" ? 3.4 : 1.75, boat.kind === "matador" ? -5.8 : -3.4);
    const tx = p.x + p.vx * 0.25;
    const ty = p.y + 0.9;
    const tz = p.z + p.vz * 0.25;
    const dx = tx - orig.x;
    const dy = ty - orig.y;
    const dz = tz - orig.z;
    const inv = 1 / Math.max(0.01, Math.hypot(dx, dy, dz));
    const spd = boat.kind === "matador" ? 56 : 48;
    this.harpoons.push({
      id: this._nextHarpoonId++,
      x: orig.x,
      y: orig.y,
      z: orig.z,
      vx: dx * inv * spd,
      vy: dy * inv * spd,
      vz: dz * inv * spd,
      age: 0,
      maxAge: 3.2,
      alive: true,
    });
    this._emit({ type: "harpoon_fire", x: orig.x, y: orig.y, z: orig.z });
  }

  _stepFish(dt) {
    const p = this.player;
    for (const f of this.fish) {
      f.hitFlash = Math.max(0, f.hitFlash - dt * 5);
      if (!f.alive) {
        f.respawnTimer -= dt;
        if (f.respawnTimer <= 0) {
          f.alive = true;
          f.hp = f.maxHp;
        }
        continue;
      }

      const prevX = f.x;
      const prevZ = f.z;
      f.phase += f.orbitSpeed * dt;
      f.swimPhase += dt * (f.species === "ray" ? 3.4 : 9.0);
      f.jumpPhase += dt * 1.1;
      f.x = f.cx + Math.cos(f.phase) * f.orbitR;
      f.z = f.cz + Math.sin(f.phase) * f.orbitR;
      f.vx = (f.x - prevX) / Math.max(dt, 0.008);
      f.vz = (f.z - prevZ) / Math.max(dt, 0.008);
      f.yaw = Math.atan2(-f.vx, -f.vz);

      // RazorGar occasionally arcs joyfully above waves so surface hunters spot fish!
      let y = f.baseDepth + Math.sin(f.swimPhase * 0.35) * 0.35;
      if (f.species === "gar") {
        const s = Math.sin(f.jumpPhase);
        if (s > 0.86) {
          y = -0.5 + (s - 0.86) * 18.0;
        }
      }
      f.y = y;

      // Direct catch by swimming straight through fish while diving or low-skimming!
      if (Math.hypot(p.x - f.x, p.z - f.z) < f.radius + 2.35 && Math.abs(p.y - f.y) < 2.3) {
        this._catchFish(f, "catch");
      }
    }
  }

  _catchFish(f, source = "spear") {
    if (!f.alive) return;
    f.alive = false;
    f.respawnTimer = 18.0;
    const p = this.player;
    p.fishCaught += 1;
    p.combo += 1;
    p.comboTimer = 5.0;
    p.hp = Math.min(p.maxHp, p.hp + 14);
    p.focus = Math.min(p.maxFocus, p.focus + 30);
    const pts = (f.species === "gar" ? 150 : f.species === "ray" ? 120 : 100) * Math.min(4, p.combo);
    p.score += pts;
    p.xp += 35;
    this._emit({ type: "fish_caught", species: f.species, source, x: f.x, y: f.y, z: f.z, pts });
    this._emit({ type: "pearl", x: f.x, y: f.y, z: f.z });
  }

  _stepProjectiles(dt) {
    for (const pr of this.projectiles) {
      if (!pr.alive) continue;
      pr.age += dt;
      if (pr.age > pr.maxAge) {
        pr.alive = false;
        continue;
      }

      pr.vy -= pr.gravity * dt;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.z += pr.vz * dt;

      // Check water splash (spears still slice underwater fish cleanly!)
      const wy = sampleWaveHeight(pr.x, pr.z, this.time, this.stage.waveAmp);
      if (pr.y < wy && pr.y > wy - 0.8 && !pr._splashed) {
        pr._splashed = true;
        this._emit({ type: "proj_splash", x: pr.x, y: wy, z: pr.z });
      }
      if (pr.y < sampleSeabedY(pr.x, pr.z, this.stage.seabedDepth) - 0.4) {
        pr.alive = false;
        continue;
      }

      // Check boat weakpoints FIRST, then hull
      let hit = false;
      for (const b of this.boats) {
        if (b.state === "sinking" || b.state === "sunk") continue;
        // Weakpoints
        for (const key of Object.keys(b.parts)) {
          const pt = b.parts[key];
          if (!pt.alive) continue;
          const wp = boatLocalToWorld(b, pt.lx, pt.ly, pt.lz);
          if (Math.hypot(pr.x - wp.x, pr.y - wp.y, pr.z - wp.z) <= pt.radius + 0.95) {
            this._hitBoatPart(b, pt, pr, wp);
            hit = true;
            break;
          }
        }
        if (hit) break;

        // Hull collision
        const dx = pr.x - b.x;
        const dz = pr.z - b.z;
        const c = Math.cos(-b.yaw);
        const s = Math.sin(-b.yaw);
        const lx = dx * c + dz * s;
        const lz = -dx * s + dz * c;
        const ly = pr.y - b.y;
        const topY = b.kind === "matador" ? 4.4 : 2.3;
        if (Math.abs(lx) < b.halfWid + 0.5 && Math.abs(lz) < b.halfLen + 0.6 && ly > -0.6 && ly < topY) {
          this._hitBoatHull(b, pr, lx, ly, lz);
          hit = true;
          break;
        }
      }
      if (hit) continue;

      // Check live fish
      for (const f of this.fish) {
        if (!f.alive) continue;
        if (Math.hypot(pr.x - f.x, pr.y - f.y, pr.z - f.z) <= f.radius + 0.95) {
          f.hp -= pr.dmg;
          f.hitFlash = 1.0;
          pr.alive = false;
          this._emit({ type: "spear_hit", x: f.x, y: f.y, z: f.z, label: f.hp <= 0 ? "CAUGHT!" : `-${Math.round(pr.dmg)}`, crit: f.hp <= 0 });
          if (f.hp <= 0) {
            this._catchFish(f, pr.kind);
          }
          hit = true;
          break;
        }
      }
      if (hit) continue;

      // Check Akula shark
      if (this.akula.active && this.akula.hp > 0) {
        if (Math.hypot(pr.x - this.akula.x, pr.y - this.akula.y, pr.z - this.akula.z) <= 3.1) {
          this.akula.hp -= pr.dmg;
          this.akula.stunTimer = 4.0;
          pr.alive = false;
          this.player.focus = Math.min(this.player.maxFocus, this.player.focus + 20);
          this._emit({ type: "spear_hit", x: this.akula.x, y: this.akula.y, z: this.akula.z, label: `AKULA -${Math.round(pr.dmg)}`, crit: true });
          if (this.akula.hp <= 0) {
            this.akula.active = false;
            this.player.score += 650;
            this._emit({ type: "boat_explode", x: this.akula.x, y: this.akula.y + 0.6, z: this.akula.z, scale: 1.0 });
          }
        }
      }
    }
    this.projectiles = this.projectiles.filter((pr) => pr.alive);
  }

  _hitBoatPart(boat, pt, pr, wp) {
    pr.alive = false;
    const dmg = Math.round(pr.dmg * pt.critMult);
    pt.hp -= dmg;
    boat.hp -= dmg;
    boat.hitFlash = 1.0;

    // Attach stuck spear/arrow visually to boat!
    this.stuckProjectiles.push({
      boatId: boat.id,
      kind: pr.kind,
      lx: pt.lx,
      ly: pt.ly,
      lz: pt.lz,
      dirX: pr.vx,
      dirY: pr.vy,
      dirZ: pr.vz,
    });
    if (this.stuckProjectiles.length > 42) this.stuckProjectiles.shift();

    this.player.combo += 1;
    this.player.comboTimer = 5.0;
    this.player.score += dmg * 3;
    this.player.focus = Math.min(this.player.maxFocus, this.player.focus + 16);

    if (pt.hp <= 0 && pt.alive) {
      pt.alive = false;
      if (pt.key === "gunner") {
        // Knock gunner FLYING overboard like the movie!
        const ang = Math.atan2(pr.vz, pr.vx);
        this.flyingGunners.push({
          x: wp.x,
          y: wp.y,
          z: wp.z,
          vx: Math.cos(ang) * 14,
          vy: 11.5,
          vz: Math.sin(ang) * 14,
          rot: 0,
          age: 0,
        });
        this._emit({ type: "spear_hit", x: wp.x, y: wp.y, z: wp.z, label: "GUNNER DOWN!", crit: true });
      } else if (pt.explosive) {
        // Fiery fuel drum explosion!
        const boomDmg = boat.kind === "picador" ? 999 : 95;
        boat.hp -= boomDmg;
        this._emit({ type: "boat_explode", x: wp.x, y: wp.y + 0.4, z: wp.z, scale: 1.25 });
        this._emit({ type: "spear_hit", x: wp.x, y: wp.y + 0.6, z: wp.z, label: "BOOM!", crit: true });
      } else {
        this._emit({ type: "spear_hit", x: wp.x, y: wp.y, z: wp.z, label: `${pt.label} DESTROYED!`, crit: true });
      }
    } else {
      this._emit({ type: "spear_hit", x: wp.x, y: wp.y, z: wp.z, label: `CRIT ${dmg}`, crit: true });
    }

    if (boat.hp <= 0 && boat.state !== "sinking") {
      this._sinkBoat(boat);
    } else if (boat.hp < boat.maxHp * 0.5) {
      boat.state = "burning";
    }
  }

  _hitBoatHull(boat, pr, lx, ly, lz) {
    pr.alive = false;
    const dmg = Math.round(pr.dmg * 0.72);
    boat.hp -= dmg;
    boat.hitFlash = 0.85;
    this.stuckProjectiles.push({
      boatId: boat.id,
      kind: pr.kind,
      lx,
      ly,
      lz,
      dirX: pr.vx,
      dirY: pr.vy,
      dirZ: pr.vz,
    });
    if (this.stuckProjectiles.length > 42) this.stuckProjectiles.shift();
    this.player.score += dmg * 2;
    this._emit({ type: "spear_hit", x: pr.x, y: pr.y, z: pr.z, label: `-${dmg}`, crit: false });
    if (boat.hp <= 0 && boat.state !== "sinking") {
      this._sinkBoat(boat);
    }
  }

  _sinkBoat(boat) {
    boat.hp = 0;
    boat.state = "sinking";
    boat.sinkTimer = 0;
    boat.telegraphTimer = 0;
    this.player.boatsSunk += 1;
    this.player.score += boat.kind === "matador" ? 1200 : 650;
    this.player.xp += boat.kind === "matador" ? 140 : 80;
    this.player.focus = Math.min(this.player.maxFocus, this.player.focus + 35);
    this._emit({ type: "boat_explode", x: boat.x, y: boat.y + 1.8, z: boat.z, scale: boat.kind === "matador" ? 1.85 : 1.35 });
    this._emit({ type: "boat_sunk", kind: boat.kind, x: boat.x, y: boat.y + 1.2, z: boat.z });
  }

  _stepHarpoons(dt) {
    const p = this.player;
    for (const h of this.harpoons) {
      if (!h.alive) continue;
      h.age += dt;
      if (h.age > h.maxAge) {
        h.alive = false;
        continue;
      }
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.z += h.vz * dt;
      if (h.y < sampleWaveHeight(h.x, h.z, this.time, this.stage.waveAmp) - 0.8) {
        h.alive = false;
        continue;
      }
      if (!p.inWater && p.invulnTimer <= 0 && Math.hypot(h.x - p.x, h.y - (p.y + 0.9), h.z - p.z) < 2.2) {
        h.alive = false;
        p.hp -= 12;
        p.hitFlash = 1.0;
        p.invulnTimer = 0.75;
        this._emit({ type: "akula_hit", x: p.x, y: p.y + 0.9, z: p.z, dmg: 12 });
      }
    }
    this.harpoons = this.harpoons.filter((h) => h.alive);
  }

  _stepFlyingGunners(dt) {
    for (const g of this.flyingGunners) {
      g.age += dt;
      g.vy -= 18.0 * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      g.z += g.vz * dt;
      g.rot += dt * 7.5;
    }
    this.flyingGunners = this.flyingGunners.filter((g) => g.age < 3.0);
  }

  _stepAmbientWorld(dt) {
    const p = this.player;
    if (this.akula.active && this.akula.hp > 0) {
      this.akula.phase += dt * 0.45;
      if (this.akula.stunTimer > 0) {
        this.akula.stunTimer -= dt;
      } else if (p.inWater && Math.hypot(p.x - this.akula.x, p.z - this.akula.z) < 62) {
        // Chase submerged player
        const dx = p.x - this.akula.x;
        const dz = p.z - this.akula.z;
        const dist = Math.max(0.01, Math.hypot(dx, dz));
        const spd = 11.5;
        this.akula.x += (dx / dist) * spd * dt;
        this.akula.z += (dz / dist) * spd * dt;
        this.akula.y += (Math.min(-1.2, p.y) - this.akula.y) * Math.min(1, dt * 2.5);
        this.akula.yaw = Math.atan2(-dx, -dz);
        this.akula.attackCooldown -= dt;
        if (dist < 4.2 && this.akula.attackCooldown <= 0 && p.invulnTimer <= 0) {
          this.akula.attackCooldown = 2.8;
          p.hp -= 14;
          p.hitFlash = 1.0;
          p.invulnTimer = 1.0;
          this._emit({ type: "akula_hit", x: p.x, y: p.y, z: p.z, dmg: 14 });
        }
      } else {
        this.akula.x = 38 + Math.cos(this.akula.phase) * 52;
        this.akula.z = -72 + Math.sin(this.akula.phase) * 44;
        this.akula.yaw = Math.atan2(Math.sin(this.akula.phase), -Math.cos(this.akula.phase));
      }
    }
    if (this.tulkun.active) {
      this.tulkun.phase += dt * 0.35;
      this.tulkun.y = -2.2 + Math.max(0, Math.sin(this.tulkun.phase)) * 6.5;
      this.tulkun.yaw = Math.sin(this.tulkun.phase * 0.5) * 0.45 - 0.6;
    }
  }
}
