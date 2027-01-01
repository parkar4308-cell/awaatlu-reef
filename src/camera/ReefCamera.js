import * as THREE from "three";
import { sampleWaveHeight, sampleSeabedY } from "../sim/WaveField.js";

const VALID_MODES = ["action", "fpv", "chase", "lookback", "photo"];
const CYCLE_ORDER = ["action", "fpv", "chase", "lookback"];
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Multi-mode cinematic hunting camera for AWA'ATLU v2.
 * Default is "action": over-the-shoulder 3rd-person hunter cam showcasing the
 * Tsurak's sweeping butterfly wings, whipping submerged tail, AND full Na'vi
 * warrior rider hurling spears or drawing his heavy bow over whaling boats!
 */
export class ReefCamera {
  constructor(camera) {
    this.camera = camera;
    this.mode = "action";
    this._initialized = false;

    this._desiredPos = new THREE.Vector3();
    this._desiredTarget = new THREE.Vector3();
    this._currentTarget = new THREE.Vector3();
    this._desiredUp = new THREE.Vector3(0, 1, 0);
    this._currentUp = new THREE.Vector3(0, 1, 0);
    this._worldUp = new THREE.Vector3(0, 1, 0);
    this._localEye = new THREE.Vector3();
    this._localLook = new THREE.Vector3();
    this._euler = new THREE.Euler(0, 0, 0, "YXZ");
    this._quat = new THREE.Quaternion();
    this._anchor = new THREE.Vector3();
    this._tmpVec = new THREE.Vector3();
    this._targetFov = 68;
    this._prevPlayer = null;
    this._shake = 0;

    // Photo mode orbit
    this._photoYaw = 0.68;
    this._photoPitch = 0.22;
    this._photoDist = 11.2;
    this._curPhotoYaw = 0.68;
    this._curPhotoPitch = 0.22;
    this._curPhotoDist = 11.2;
  }

  addShake(amount = 0.4) {
    this._shake = Math.min(1.0, this._shake + amount);
  }

  setMode(mode) {
    if (!VALID_MODES.includes(mode)) return;
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === "photo" && this._prevPlayer) {
      this._photoYaw = this._prevPlayer.yaw + 0.72;
      this._photoPitch = 0.20;
      this._photoDist = 11.2;
      this._curPhotoYaw = this._photoYaw;
      this._curPhotoPitch = this._photoPitch;
      this._curPhotoDist = this._photoDist;
    }
    if (mode === "fpv" || mode === "lookback") {
      this._initialized = false;
    }
  }

  getMode() {
    return this.mode;
  }

  cycleMode() {
    const idx = CYCLE_ORDER.indexOf(this.mode);
    const next = idx === -1 ? "action" : CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
    this.setMode(next);
    return next;
  }

  orbitPhoto(dx, dy, dz = 0) {
    this._photoYaw -= dx * 0.0065;
    this._photoPitch = clamp(this._photoPitch + dy * 0.0055, -0.32, 1.18);
    if (dz !== 0) this._photoDist = clamp(this._photoDist + dz * 0.015, 5.5, 28.0);
  }

  update(dtRaw, sim, skimwingRoot, time = 0) {
    if (!this.camera || !sim || !sim.player) return;
    const dt = clamp(dtRaw || 0.016, 0.001, 0.05);
    const p = sim.player;
    this._prevPlayer = p;
    this._shake = Math.max(0, this._shake - dt * 3.4);

    const waveAmp = sim.stage ? sim.stage.waveAmp : 0.65;
    const seabedDepth = sim.stage ? sim.stage.seabedDepth : -5.6;
    if (skimwingRoot) this._anchor.copy(skimwingRoot.position);
    else this._anchor.set(p.x, p.y, p.z);

    const aimYaw = p.aimYaw !== undefined ? p.aimYaw : p.yaw;
    const aimPitch = p.aimPitch !== undefined ? p.aimPitch : p.pitch;
    const tightAim = Boolean(p.aiming || sim.focusActive);
    const dampFast = 1 - Math.exp(-15.0 * dt);
    const dampMed = 1 - Math.exp(-8.5 * dt);

    if (this.mode === "action") {
      // Heroic over-the-shoulder hunter camera: sees full Tsurak + whipping tail + Na'vi rider + spear/bow!
      this._euler.set(aimPitch * 0.45, aimYaw, 0, "YXZ");
      this._quat.setFromEuler(this._euler);
      if (tightAim) {
        this._localEye.set(1.28, p.inWater ? 1.85 : 2.38, 5.4);
        this._localLook.set(0.18, 1.65 + Math.sin(aimPitch) * 6.0, -24.0);
        this._targetFov = 61;
      } else if (p.mode === "breaching") {
        this._localEye.set(1.55, 2.75, 8.6);
        this._localLook.set(0.0, 0.8 + Math.sin(aimPitch) * 5.0, -22.0);
        this._targetFov = 70;
      } else {
        this._localEye.set(1.38, p.inWater ? 2.1 : 2.95, p.inWater ? 8.2 : 9.4);
        this._localLook.set(0.0, p.inWater ? 0.6 : 1.1, -18.0);
        this._targetFov = 66 + (p.speed > 25 ? 2.5 : 0);
      }
      this._desiredPos.copy(this._localEye).applyQuaternion(this._quat).add(this._anchor);
      this._desiredTarget.copy(this._localLook).applyQuaternion(this._quat).add(this._anchor);
      this._desiredUp.set(0, 1, 0);

      const floorY = sampleSeabedY(this._desiredPos.x, this._desiredPos.z, seabedDepth) + 0.75;
      if (p.inWater) {
        this._desiredPos.y = Math.max(floorY, this._desiredPos.y);
      } else {
        const surfY = sampleWaveHeight(this._desiredPos.x, this._desiredPos.z, time, waveAmp);
        this._desiredPos.y = Math.max(surfY + 1.05, floorY, this._desiredPos.y);
      }

      if (!this._initialized) {
        this.camera.position.copy(this._desiredPos);
        this._currentTarget.copy(this._desiredTarget);
        this._currentUp.copy(this._desiredUp);
        this._initialized = true;
      } else {
        this.camera.position.lerp(this._desiredPos, dampMed);
        this._currentTarget.lerp(this._desiredTarget, dampFast);
        this._currentUp.lerp(this._desiredUp, dampFast).normalize();
      }
    } else if (this.mode === "fpv") {
      // Seated cleanly ahead of saddle torso looking over neck crests, weapon hands & wings!
      this._euler.set(aimPitch * 0.72, aimYaw, p.roll * 0.25, "YXZ");
      this._quat.setFromEuler(this._euler);
      this._localEye.set(0.0, p.inWater ? 1.88 : 2.02, -1.16);
      this._localLook.set(0.0, 1.55 + Math.sin(aimPitch) * 8.0, -24.0);
      this._desiredPos.copy(this._localEye).applyQuaternion(this._quat).add(this._anchor);
      this._desiredTarget.copy(this._localLook).applyQuaternion(this._quat).add(this._anchor);
      this._desiredUp.set(0, 1, 0);

      const floorY = sampleSeabedY(this._desiredPos.x, this._desiredPos.z, seabedDepth) + 0.55;
      if (this._desiredPos.y < floorY) this._desiredPos.y = floorY;
      this._targetFov = tightAim ? 62 : 72;

      if (!this._initialized) {
        this.camera.position.copy(this._desiredPos);
        this._currentTarget.copy(this._desiredTarget);
        this._currentUp.copy(this._desiredUp);
        this._initialized = true;
      } else {
        this.camera.position.lerp(this._desiredPos, 1 - Math.exp(-26 * dt));
        this._currentTarget.lerp(this._desiredTarget, 1 - Math.exp(-22 * dt));
        this._currentUp.lerp(this._desiredUp, dampFast).normalize();
      }
    } else if (this.mode === "chase") {
      this._euler.set(0, p.yaw, 0, "YXZ");
      this._quat.setFromEuler(this._euler);
      this._localEye.set(clamp(p.yawVel * 0.8, -1.6, 1.6), p.inWater ? 3.2 : 5.2, 13.8);
      this._localLook.set(0, 1.2, -12.0);
      this._desiredPos.copy(this._localEye).applyQuaternion(this._quat).add(this._anchor);
      this._desiredTarget.copy(this._localLook).applyQuaternion(this._quat).add(this._anchor);
      this._desiredUp.set(0, 1, 0);
      const floorY = sampleSeabedY(this._desiredPos.x, this._desiredPos.z, seabedDepth) + 0.85;
      if (p.inWater) this._desiredPos.y = Math.max(floorY, this._desiredPos.y);
      else {
        const surfY = sampleWaveHeight(this._desiredPos.x, this._desiredPos.z, time, waveAmp);
        this._desiredPos.y = Math.max(surfY + 1.8, floorY, this._desiredPos.y);
      }
      this._targetFov = 64;
      this.camera.position.lerp(this._desiredPos, dampMed);
      this._currentTarget.lerp(this._desiredTarget, dampFast);
      this._currentUp.lerp(this._desiredUp, dampMed).normalize();
    } else if (this.mode === "lookback") {
      this._euler.set(0, p.yaw, 0, "YXZ");
      this._quat.setFromEuler(this._euler);
      this._localEye.set(0.95, p.inWater ? 1.8 : 2.6, -9.8);
      this._localLook.set(0, 0.85, 5.2);
      this._desiredPos.copy(this._localEye).applyQuaternion(this._quat).add(this._anchor);
      this._desiredTarget.copy(this._localLook).applyQuaternion(this._quat).add(this._anchor);
      this._desiredUp.set(0, 1, 0);
      this._targetFov = 62;
      this.camera.position.lerp(this._desiredPos, dampFast);
      this._currentTarget.lerp(this._desiredTarget, dampFast);
      this._currentUp.copy(this._desiredUp);
    } else if (this.mode === "photo") {
      const orbitLerp = 1 - Math.exp(-10 * dt);
      this._curPhotoYaw += (this._photoYaw - this._curPhotoYaw) * orbitLerp;
      this._curPhotoPitch += (this._photoPitch - this._curPhotoPitch) * orbitLerp;
      this._curPhotoDist += (this._photoDist - this._curPhotoDist) * orbitLerp;
      const cosP = Math.cos(this._curPhotoPitch);
      this._tmpVec.set(
        Math.sin(this._curPhotoYaw) * cosP * this._curPhotoDist,
        Math.sin(this._curPhotoPitch) * this._curPhotoDist + 1.4,
        Math.cos(this._curPhotoYaw) * cosP * this._curPhotoDist
      );
      this._desiredPos.copy(this._anchor).add(this._tmpVec);
      this._desiredTarget.set(this._anchor.x, this._anchor.y + 0.9, this._anchor.z - 0.5);
      this._desiredUp.set(0, 1, 0);
      this._targetFov = 54;
      this.camera.position.lerp(this._desiredPos, dampFast);
      this._currentTarget.lerp(this._desiredTarget, dampFast);
      this._currentUp.copy(this._worldUp);
    }

    // Resolve camera collision against islands, arch pillars, and whale so camera NEVER clips inside geometry!
    this._resolveCollision(this.camera.position, sim);

    // Subtle impact screen-shake on explosions & hits
    if (this._shake > 0.01) {
      const s = this._shake * 0.28;
      this.camera.position.x += Math.sin(time * 62) * s;
      this.camera.position.y += Math.cos(time * 54) * s;
    }

    if (Math.abs(this.camera.fov - this._targetFov) > 0.02) {
      this.camera.fov += (this._targetFov - this.camera.fov) * (1 - Math.exp(-8.0 * dt));
      this.camera.updateProjectionMatrix();
    }
    this.camera.up.copy(this._currentUp);
    this.camera.lookAt(this._currentTarget);
  }

  _resolveCollision(camPos, sim) {
    if (!sim || !sim.stage) return;
    const pushOut = (cx, cz, minR) => {
      const dx = camPos.x - cx;
      const dz = camPos.z - cz;
      const dist = Math.hypot(dx, dz);
      if (dist < minR) {
        const nx = dist > 0.001 ? dx / dist : 1;
        const nz = dist > 0.001 ? dz / dist : 0;
        camPos.x = cx + nx * (minR + 0.15);
        camPos.z = cz + nz * (minR + 0.15);
      }
    };
    for (const isl of sim.stage.islands || []) {
      pushOut(isl.x, isl.z, isl.radius + 2.4);
    }
    for (const a of sim.stage.arches || []) {
      const off = a.pillarOffset || 10.5 * a.scale;
      const pRad = (a.pillarRadius || 4.8 * a.scale) + 1.8;
      const c = Math.cos(a.rotY);
      const s = Math.sin(a.rotY);
      pushOut(a.x - c * off, a.z + s * off, pRad);
      pushOut(a.x + c * off, a.z - s * off, pRad);
    }
    if (sim.tulkun && sim.tulkun.active) {
      const dx = camPos.x - sim.tulkun.x;
      const dy = camPos.y - sim.tulkun.y;
      const dz = camPos.z - sim.tulkun.z;
      const d = Math.hypot(dx, dy * 1.3, dz);
      const minR = (sim.tulkun.radius || 9.0) + 1.6;
      if (d < minR && d > 0.001) {
        const p = minR - d;
        camPos.x += (dx / d) * p;
        camPos.z += (dz / d) * p;
      }
    }
    const bedY = sampleSeabedY(camPos.x, camPos.z, sim.stage.seabedDepth || -5.6);
    if (camPos.y < bedY + 0.7) camPos.y = bedY + 0.7;
  }
}
