/**
 * DOM-free simulation core for AWA'ATLU: Reef of the Pandoran Tide.
 * Tested headlessly in Node via scripts/verify_sim.mjs (300 bot runs).
 *
 * Key gameplay systems:
 * - Surface Skimwing carving (heading/turn rate, wave-following pitch/roll, bank lean)
 * - Wave-crest Jump (Space / button)
 * - Tide Flow / Neural Surge burst (Shift / button, 3-charge bar refilled by gates/pearls)
 * - Seamless Underwater Dive (S / Dive button, 14.0s breath gauge, seabed floor clamp)
 * - Baby Ilu Pup spline chase & Mother Ilu Sanctuary reunion (contact <= 0.18m gap)
 * - Akula reef shark patrol + evade window & rock collision push-out (zero traps!)
 */

import { sampleWaveHeight, sampleWaveNormal, sampleSeabedY } from "./WaveField.js";
import { cloneStageSpec } from "./StageSpecs.js";

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class ReefSimulation {
  constructor(stageId = "metkayina") {
    this.events = [];
    this.reset(stageId);
  }

  reset(stageId = "metkayina") {
    this.stage = cloneStageSpec(stageId);
    this.time = 0;
    this.elapsed = 0;
    this.phase = "riding"; // "riding" | "finished"
    this.score = 0;
    this.gatesPassed = 0;
    this.pearlsCollected = 0;
    this.combo = 1;
    this.comboTimer = 0;
    this.bestSpeed = 0;
    this.lap = 1;

    // Player Skimwing state (forward = -Z, yaw=0 faces -Z!)
    const startH = sampleWaveHeight(0, 0, 0, this.stage.waveAmp);
    this.player = {
      x: 0,
      y: startH + 0.9,
      z: 0,
      vx: 0,
      vy: 0,
      vz: -21,
      yaw: 0,
      yawVel: 0,
      pitch: 0,
      roll: 0,
      speed: 21.0,
      baseSpeed: 23.0,
      maxSpeed: 39.0,
      inWater: false, // true when diving beneath surface
      airborne: false,
      jumpTimer: 0,
      diveDepth: 0, // 0 surface .. 6.2 deep dive
      breath: 14.0,
      maxBreath: 14.0,
      flow: 1.0, // 0..3 charges
      maxFlow: 3.0,
      surgeTimer: 0,
      hitTimer: 0,
      wingPhase: 0,
      surfContact: 1.0, // 1 = skimming water, 0 = high air/deep
    };

    // Baby Ilu Pup swims along the course just ahead/right until Sanctuary reunion
    this.pup = {
      x: 4.5,
      y: startH + 0.1,
      z: -18,
      yaw: 0,
      pitch: 0,
      spine: Array.from({ length: 7 }, (_, i) => ({ x: 4.5, y: startH + 0.1, z: -18 + i * 0.9 })),
      rescued: true,
    };

    // Mother Ilu waits gracefully at the Sanctuary
    this.mother = {
      x: this.stage.sanctuary.x,
      y: 0.2,
      z: this.stage.sanctuary.z,
      yaw: 0,
    };

    // Akula shark patrol state
    this.akula = this.stage.akula
      ? {
          x: this.stage.akula.baseX + this.stage.akula.patrolRadius,
          y: -0.6,
          z: this.stage.akula.baseZ,
          yaw: 0,
          lungeTimer: 0,
          cooldown: 0,
          alert: false,
        }
      : null;

    // Tulkun breach state
    this.tulkun = {
      x: this.stage.tulkun.x,
      y: -14,
      z: this.stage.tulkun.z,
      pitch: 0,
      phase: 0,
      breaching: false,
    };

    this.reunionGap = 10.0;
    this.events.length = 0;
  }

  popEvents() {
    if (!this.events.length) return [];
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }

  /**
   * Step simulation by dt seconds (clamped <= 0.05s for deterministic physics).
   * input = { steer: -1..1, throttle: -1..1, jump: bool, dive: bool, surge: bool }
   */
  step(dtRaw, input = {}) {
    const dt = clamp(dtRaw || 0.016, 0.001, 0.05);
    this.time += dt;

    if (this.phase === "finished") {
      this._stepReunion(dt);
      return;
    }

    this.elapsed += dt;
    const p = this.player;
    const stage = this.stage;

    const steer = clamp(input.steer || 0, -1, 1);
    const throttle = clamp(input.throttle || 0, -0.5, 1);
    const wantJump = Boolean(input.jump);
    const wantDive = Boolean(input.dive);
    const wantSurge = Boolean(input.surge);

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 1;
    }
    if (p.hitTimer > 0) p.hitTimer = Math.max(0, p.hitTimer - dt);

    // Tide Flow / Neural Surge burst (consumes 1 full flow charge)
    if (wantSurge && p.flow >= 1.0 && p.surgeTimer <= 0.1) {
      p.flow = Math.max(0, p.flow - 1.0);
      p.surgeTimer = 2.6;
      this.events.push({ type: "surge" });
    }
    if (p.surgeTimer > 0) {
      p.surgeTimer = Math.max(0, p.surgeTimer - dt);
    }

    // Steering & lean
    const turnRate = p.inWater ? 1.55 : p.airborne ? 1.15 : 1.72;
    const targetYawVel = -steer * turnRate;
    p.yawVel += (targetYawVel - p.yawVel) * Math.min(1, dt * 7.5);
    p.yaw += p.yawVel * dt;
    // Keep heading pointing generally downrange so players never accidentally backtrack forever
    p.yaw = clamp(p.yaw, -1.08, 1.08);

    // Gentle corridor bank feel
    const targetSpeed =
      p.baseSpeed +
      throttle * 8.0 +
      (p.surgeTimer > 0 ? 14.5 : 0) -
      (p.hitTimer > 0 ? 7.5 : 0) -
      Math.abs(steer) * 1.4;
    p.speed += (clamp(targetSpeed, 14.0, p.maxSpeed) - p.speed) * Math.min(1, dt * 3.8);
    if (p.speed > this.bestSpeed) this.bestSpeed = p.speed;

    // Horizontal motion (yaw=0 -> forward -Z)
    const dirX = -Math.sin(p.yaw);
    const dirZ = -Math.cos(p.yaw);
    p.vx = dirX * p.speed;
    p.vz = dirZ * p.speed;
    p.x += p.vx * dt;
    p.z += p.vz * dt;

    // Soft lateral boundary keep-in (gentle guiding reef current beyond ±78m)
    const centerAt = stage.centerlineAt(p.z);
    const offCenter = p.x - centerAt;
    if (Math.abs(offCenter) > 74) {
      p.x = centerAt + Math.sign(offCenter) * 74;
      p.yawVel -= Math.sign(offCenter) * 0.9 * dt * 8;
    }

    // Local ocean surface & seabed
    const waveY = sampleWaveHeight(p.x, p.z, this.time, stage.waveAmp);
    const waveN = sampleWaveNormal(p.x, p.z, this.time, stage.waveAmp);
    const seabedY = sampleSeabedY(p.x, p.z, stage.seabedDepth);

    // Dive vs Surface vs Jump vertical dynamics
    const prevInWater = p.inWater;
    const prevAirborne = p.airborne;

    if (wantDive && p.breath > 0.25 && !p.airborne) {
      p.inWater = true;
      p.diveDepth = Math.min(Math.max(2.6, Math.abs(seabedY) - 1.35), p.diveDepth + dt * 7.8);
      p.breath = Math.max(0, p.breath - dt);
      p.flow = Math.min(p.maxFlow, p.flow + dt * 0.16);
      const targetY = Math.max(seabedY + 1.15, waveY - p.diveDepth);
      p.vy += (targetY - p.y) * 8.0 * dt;
      p.vy *= 0.85;
      p.y += p.vy * dt;
      if (p.y < seabedY + 1.05) {
        p.y = seabedY + 1.05;
        p.vy = 0;
      }
      p.surfContact = 0.0;
    } else {
      // Emerging back to surface
      if (p.inWater) {
        p.diveDepth = Math.max(0, p.diveDepth - dt * 10.5);
        if (p.diveDepth <= 0.2) {
          p.inWater = false;
        }
      }
      p.breath = Math.min(p.maxBreath, p.breath + dt * 3.4);

      if (wantJump && !p.airborne && !p.inWater) {
        p.airborne = true;
        p.vy = 9.2 + (p.surgeTimer > 0 ? 2.6 : 0);
        p.jumpTimer = 0.15;
        this.events.push({ type: "jump" });
      }

      if (p.airborne) {
        p.jumpTimer = Math.max(0, p.jumpTimer - dt);
        p.vy -= 17.5 * dt;
        p.y += p.vy * dt;
        const surfTarget = waveY + 0.85;
        if (p.y <= surfTarget && p.jumpTimer <= 0) {
          p.y = surfTarget;
          p.vy = 0;
          p.airborne = false;
          this.events.push({ type: "splash" });
        }
        p.surfContact = 0.0;
      } else {
        // Skim seamlessly right atop the Gerstner swell!
        const surfY = waveY + (p.inWater ? -p.diveDepth * 0.65 : 0.82);
        const dy = surfY - p.y;
        p.vy = dy * 11.5;
        p.y += p.vy * dt;
        if (p.y < seabedY + 1.0) p.y = seabedY + 1.0;
        p.surfContact = p.inWater ? 0.0 : clamp(1.0 - Math.abs(dy) * 0.3, 0.2, 1.0);
      }
    }

    if (p.inWater && !prevInWater) this.events.push({ type: "dive_enter" });
    if (!p.inWater && prevInWater) this.events.push({ type: "dive_exit" });
    if (!p.airborne && prevAirborne && !p.inWater) this.events.push({ type: "splash" });

    // Organic pitch & roll leaning into wave normals and steering
    const targetRoll = clamp(-p.yawVel * 0.34 - waveN.x * 0.18, -0.58, 0.58);
    const targetPitch = clamp(p.vy * 0.032 + (p.inWater ? -0.14 : 0.02) - waveN.z * 0.12, -0.45, 0.48);
    p.roll += (targetRoll - p.roll) * Math.min(1, dt * 8.0);
    p.pitch += (targetPitch - p.pitch) * Math.min(1, dt * 7.5);
    p.wingPhase += dt * (p.airborne ? 6.2 : p.inWater ? 4.4 : 3.2 + p.speed * 0.10);

    // Rock & sea-stack collision push-out (elastic glance, zero snag!)
    for (let i = 0; i < stage.rocks.length; i++) {
      const r = stage.rocks[i];
      if (!r.collider) continue;
      const dx = p.x - r.x;
      const dz = p.z - r.z;
      const minD = r.radius + 2.4;
      const d2 = dx * dx + dz * dz;
      if (d2 < minD * minD) {
        const d = Math.sqrt(Math.max(0.0001, d2));
        const nx = dx / d;
        const nz = dz / d;
        p.x = r.x + nx * (minD + 0.35);
        p.z = r.z + nz * (minD + 0.35);
        p.speed = Math.max(15.0, p.speed * 0.86);
        p.hitTimer = 0.42;
        this.events.push({ type: "scrape" });
      }
    }

    // Slalom Gate checks (generous pass width; dive gates reward diving through!)
    for (let i = 0; i < stage.gates.length; i++) {
      const g = stage.gates[i];
      if (g.passed) continue;
      if (Math.abs(p.z - g.z) < 4.5 && Math.abs(p.x - g.x) < g.radius + 2.8) {
        g.passed = true;
        this.gatesPassed += 1;
        this.combo = Math.min(5, this.combo + 1);
        this.comboTimer = 5.5;
        this.score += 150 * this.combo + (g.isDive && p.inWater ? 120 : 0);
        p.flow = Math.min(p.maxFlow, p.flow + 0.72);
        this.events.push({ type: "gate", id: g.id, isDive: g.isDive });
      }
    }

    // Spirit Pearl pickup checks
    for (let i = 0; i < stage.pearls.length; i++) {
      const pearl = stage.pearls[i];
      if (pearl.collected) continue;
      const dx = p.x - pearl.x;
      const dy = p.y - pearl.y;
      const dz = p.z - pearl.z;
      if (dx * dx + dz * dz < 42.0 && Math.abs(dy) < 5.6) {
        pearl.collected = true;
        this.pearlsCollected += 1;
        this.score += 250 * this.combo;
        p.flow = Math.min(p.maxFlow, p.flow + 1.0);
        p.breath = Math.min(p.maxBreath, p.breath + 4.0);
        this.events.push({ type: "pearl", id: pearl.id });
      }
    }

    // Akula patrol & lunge near midpoint
    if (this.akula && stage.akula) {
      const a = this.akula;
      const ang = this.time * 0.72;
      const tx = stage.akula.baseX + Math.cos(ang) * stage.akula.patrolRadius;
      const tz = stage.akula.baseZ + Math.sin(ang * 0.85) * 18;
      const dToP = Math.hypot(p.x - a.x, p.z - a.z);
      a.alert = dToP < 48 && Math.abs(p.z - stage.akula.baseZ) < 60;
      const chase = a.alert && p.hitTimer <= 0 && !p.airborne && p.surgeTimer <= 0;
      const goalX = chase ? p.x : tx;
      const goalZ = chase ? p.z : tz;
      const dx = goalX - a.x;
      const dz = goalZ - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const spd = chase ? stage.akula.speed * 1.15 : stage.akula.speed * 0.75;
      a.x += (dx / len) * spd * dt;
      a.z += (dz / len) * spd * dt;
      a.yaw = Math.atan2(-dx, -dz);
      a.y = sampleWaveHeight(a.x, a.z, this.time, stage.waveAmp) + (p.inWater ? -2.4 : -0.35);
      if (a.cooldown > 0) a.cooldown -= dt;
      if (dToP < 6.2 && !p.airborne && p.surgeTimer <= 0 && a.cooldown <= 0) {
        a.cooldown = 3.2;
        p.hitTimer = 0.65;
        p.speed = Math.max(15.0, p.speed * 0.72);
        this.combo = 1;
        this.events.push({ type: "akula_hit" });
      }
    }

    // Tulkun periodic majestic breach!
    if (this.tulkun) {
      const per = stage.tulkun.period;
      const phase = (this.time % per) / per;
      this.tulkun.phase = phase;
      if (phase < 0.38) {
        const u = phase / 0.38;
        const arc = Math.sin(u * Math.PI);
        this.tulkun.y = -11.0 + arc * 26.5;
        this.tulkun.pitch = Math.cos(u * Math.PI) * 0.92;
        this.tulkun.breaching = u > 0.14 && u < 0.85;
        if (Math.abs(u - 0.5) < dt * 2.2) {
          this.events.push({ type: "tulkun_song" });
        }
      } else {
        this.tulkun.y = -14.0;
        this.tulkun.pitch = 0.0;
        this.tulkun.breaching = false;
      }
    }

    // Baby Ilu Pup gracefully leads just ahead & off-shoulder
    this._stepPup(dt);

    // Check Endless Tide seamless wrap vs Stage Sanctuary Finish!
    if (stage.isEndless) {
      if (p.z < -stage.courseLength) {
        p.z += stage.courseLength;
        this.pup.z += stage.courseLength;
        this.pup.spine.forEach((s) => (s.z += stage.courseLength));
        stage.gates.forEach((g) => (g.passed = false));
        stage.pearls.forEach((pe) => (pe.collected = false));
        this.lap += 1;
        this.events.push({ type: "lap", lap: this.lap });
      }
    } else if (p.z <= -stage.courseLength + 12) {
      this.phase = "finished";
      this.score += 500 + Math.round(p.breath * 20);
      this.events.push({ type: "finish" });
    }
  }

  _stepPup(dt) {
    const p = this.player;
    const pup = this.pup;
    const leadZ = p.z - 13.5;
    const leadX = p.x + Math.sin(this.time * 1.1) * 3.8 + 2.6;
    const waveY = sampleWaveHeight(leadX, leadZ, this.time, this.stage.waveAmp);
    const goalY = p.inWater ? Math.min(waveY - 2.2, p.y + 0.3) : waveY + 0.35 + Math.sin(this.time * 2.6) * 0.45;
    pup.x += (leadX - pup.x) * Math.min(1, dt * 3.2);
    pup.y += (goalY - pup.y) * Math.min(1, dt * 3.6);
    pup.z += (leadZ - pup.z) * Math.min(1, dt * 4.5);
    pup.yaw = Math.atan2(-(leadX - pup.x), -(leadZ - pup.z)) * 0.35 + p.yaw * 0.65;
    pup.pitch = Math.cos(this.time * 2.6) * 0.16;

    // 7-point trailing spline solver for silky aquatic movement
    pup.spine[0].x = pup.x;
    pup.spine[0].y = pup.y;
    pup.spine[0].z = pup.z;
    const segLen = 0.72;
    for (let i = 1; i < pup.spine.length; i++) {
      const prev = pup.spine[i - 1];
      const cur = pup.spine[i];
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      const dz = cur.z - prev.z;
      const d = Math.hypot(dx, dy, dz) || 1;
      cur.x = prev.x + (dx / d) * segLen;
      cur.y = prev.y + (dy / d) * segLen;
      cur.z = prev.z + (dz / d) * segLen;
    }
  }

  _stepReunion(dt) {
    // Contact-solved Mother & Baby Ilu reunion (gap <= 0.18m!)
    const m = this.mother;
    const pup = this.pup;
    const wy = sampleWaveHeight(m.x, m.z, this.time, this.stage.waveAmp);
    m.y = wy + 0.4;
    const goalX = m.x + 1.05;
    const goalY = m.y + 0.08;
    const goalZ = m.z + 0.55;
    pup.x += (goalX - pup.x) * Math.min(1, dt * 3.0);
    pup.y += (goalY - pup.y) * Math.min(1, dt * 3.0);
    pup.z += (goalZ - pup.z) * Math.min(1, dt * 3.0);
    this.reunionGap = Math.hypot(pup.x - goalX, pup.y - goalY, pup.z - goalZ);
    // Player glides smoothly to halt beside the reunion sanctuary
    this.player.speed *= Math.max(0, 1 - dt * 2.2);
    this.player.y = wy + 0.85;
    this.player.pitch *= 0.9;
    this.player.roll *= 0.9;
  }

  getProgress() {
    if (this.stage.isEndless) return (Math.abs(this.player.z) % this.stage.courseLength) / this.stage.courseLength;
    return clamp(-this.player.z / this.stage.courseLength, 0, 1);
  }
}
