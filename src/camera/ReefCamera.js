import * as THREE from "three";
import { sampleWaveHeight, sampleSeabedY } from "../sim/WaveField.js";

const VALID_MODES = ["fpv", "chase", "lookback", "reunion", "photo"];
const CYCLE_ORDER = ["fpv", "chase", "lookback"];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Multi-mode cinematic camera rig for AWA'ATLU: Reef of the Pandoran Tide.
 *
 * Default mode is "fpv": seated tightly above the Skimwing shell saddle
 * (0, 1.62, 0.42) looking forward toward (0, 0.96, -7.2) in skimwingRoot space
 * so the rider's forearms, braided reins, saddle, dragon neck, and sweeping
 * wingtips frame the ocean horizon, sunset glare, and upcoming gates.
 */
export class ReefCamera {
  constructor(camera) {
    this.camera = camera;
    this.mode = "fpv";
    this._initialized = false;

    // Pre-allocated scratch vectors/quaternions (zero per-frame GC)
    this._desiredPos = new THREE.Vector3();
    this._desiredTarget = new THREE.Vector3();
    this._currentTarget = new THREE.Vector3();
    this._desiredUp = new THREE.Vector3(0, 1, 0);
    this._currentUp = new THREE.Vector3(0, 1, 0);
    this._worldUp = new THREE.Vector3(0, 1, 0);
    this._localUp = new THREE.Vector3(0, 1, 0);
    this._localEye = new THREE.Vector3();
    this._localLook = new THREE.Vector3();
    this._euler = new THREE.Euler(0, 0, 0, "YXZ");
    this._quat = new THREE.Quaternion();
    this._tmpVec = new THREE.Vector3();
    this._anchor = new THREE.Vector3();

    // Smooth secondary state
    this._bobY = 0;
    this._swayX = 0;
    this._prevPlayer = null;
    this._targetFov = 68;

    // Photo mode orbit state
    this._photoYaw = 0.68;
    this._photoPitch = 0.22;
    this._photoDist = 9.8;
    this._curPhotoYaw = 0.68;
    this._curPhotoPitch = 0.22;
    this._curPhotoDist = 9.8;
  }

  setMode(mode) {
    if (!VALID_MODES.includes(mode)) return;
    if (mode === this.mode) return;
    this.mode = mode;

    // Seed photo orbit around a heroic front 3/4 angle so the first frame gleams
    if (mode === "photo" && this._prevPlayer) {
      this._photoYaw = this._prevPlayer.yaw + 0.68;
      this._photoPitch = 0.22;
      this._photoDist = 9.6;
      this._curPhotoYaw = this._photoYaw;
      this._curPhotoPitch = this._photoPitch;
      this._curPhotoDist = this._photoDist;
    }

    // Snap immediately when switching into FPV so forearms/reins frame crisply
    if (mode === "fpv" || mode === "lookback") {
      this._initialized = false;
    }
  }

  getMode() {
    return this.mode;
  }

  cycleMode() {
    const idx = CYCLE_ORDER.indexOf(this.mode);
    const next = idx === -1 ? "fpv" : CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
    this.setMode(next);
    return next;
  }

  orbitPhoto(dx, dy, dz = 0) {
    this._photoYaw -= dx * 0.0065;
    this._photoPitch = clamp(this._photoPitch + dy * 0.0055, -0.32, 1.18);
    if (dz !== 0) {
      this._photoDist = clamp(this._photoDist + dz * 0.015, 5.2, 26.0);
    }
  }

  update(dtRaw, sim, skimwingRoot, time = 0) {
    if (!this.camera || !sim || !sim.player) return;
    const dt = clamp(dtRaw || 0.016, 0.001, 0.05);
    const p = sim.player;
    this._prevPlayer = p;

    const waveAmp = sim.stage ? sim.stage.waveAmp : 0.72;
    const seabedDepth = sim.stage ? sim.stage.seabedDepth : -5.4;

    if (skimwingRoot) {
      this._anchor.copy(skimwingRoot.position);
    } else {
      this._anchor.set(p.x, p.y, p.z);
    }

    const surging = p.surgeTimer > 0;
    const speedRatio = clamp((p.speed - 20) / 19, 0, 1);
    const dampFast = 1 - Math.exp(-12.0 * dt);
    const dampMed = 1 - Math.exp(-6.5 * dt);
    const dampSlow = 1 - Math.exp(-3.8 * dt);

    if (this.mode === "fpv") {
      // Micro wave-bob & carving sway damping for grounded, exhilarated rider feel
      const targetBob =
        Math.sin(time * 2.4) * (p.inWater ? 0.018 : 0.022) +
        clamp(p.vy * 0.006, -0.05, 0.05);
      const targetSway = clamp(-p.yawVel * 0.045, -0.075, 0.075);
      this._bobY += (targetBob - this._bobY) * dampFast;
      this._swayX += (targetSway - this._swayX) * dampMed;

      const surgePullBack = surging ? 0.14 : 0.0;
      const diveLift = p.inWater ? 0.12 : 0.0;

      // Seated snugly behind rider hands & low-profile saddle in skimwingRoot local frame
      this._localEye.set(this._swayX, 1.48 + this._bobY + diveLift, -0.02 + surgePullBack);
      this._localLook.set(
        clamp(-p.yawVel * 0.48, -0.85, 0.85),
        1.00 + (p.inWater ? -0.18 : 0.0) + clamp(p.vy * 0.02, -0.25, 0.25),
        -9.0
      );

      if (skimwingRoot) {
        skimwingRoot.updateMatrixWorld(true);
        // Apply full heading/pitch and partial roll for exhilarating yet horizon-steady carving
        this._euler.set(p.pitch * 0.72, p.yaw, p.roll * 0.42, "YXZ");
        this._quat.setFromEuler(this._euler);
        this._desiredPos.copy(this._localEye).applyQuaternion(this._quat).add(this._anchor);
        this._desiredTarget.copy(this._localLook).applyQuaternion(this._quat).add(this._anchor);

        // Blend subtle bank roll into up vector so horizon leans gracefully
        this._localUp.set(0, 1, 0).applyQuaternion(skimwingRoot.quaternion);
        this._desiredUp.copy(this._worldUp).lerp(this._localUp, 0.36).normalize();
      } else {
        this._euler.set(p.pitch * 0.72, p.yaw, p.roll * 0.42, "YXZ");
        this._quat.setFromEuler(this._euler);
        this._desiredPos.copy(this._localEye).applyQuaternion(this._quat).add(this._anchor);
        this._desiredTarget.copy(this._localLook).applyQuaternion(this._quat).add(this._anchor);
        this._desiredUp.set(0, 1, 0);
      }

      // Clamp gently above seabed when diving deep
      const floorY = sampleSeabedY(this._desiredPos.x, this._desiredPos.z, seabedDepth) + 0.55;
      if (this._desiredPos.y < floorY) {
        this._desiredPos.y = floorY;
      }

      this._targetFov = 72 + speedRatio * 2.6 + (surging ? 3.8 : 0);

      if (!this._initialized) {
        this.camera.position.copy(this._desiredPos);
        this._currentTarget.copy(this._desiredTarget);
        this._currentUp.copy(this._desiredUp);
        this.camera.fov = this._targetFov;
        this.camera.updateProjectionMatrix();
        this._initialized = true;
      } else {
        this.camera.position.lerp(this._desiredPos, 1 - Math.exp(-26.0 * dt));
        this._currentTarget.lerp(this._desiredTarget, 1 - Math.exp(-22.0 * dt));
        this._currentUp.lerp(this._desiredUp, dampFast).normalize();
      }
    } else if (this.mode === "chase") {
      this._euler.set(0, p.yaw, 0, "YXZ");
      this._quat.setFromEuler(this._euler);
      const surgeZ = surging ? 1.6 : 0;
      const underwaterOffsetY = p.inWater ? -1.4 : 0;
      this._localEye.set(clamp(p.yawVel * 0.9, -1.6, 1.6), 4.6 + underwaterOffsetY, 11.8 + surgeZ);
      this._localLook.set(0, 1.5, -10.0);

      this._desiredPos.copy(this._localEye).applyQuaternion(this._quat).add(this._anchor);
      this._desiredTarget.copy(this._localLook).applyQuaternion(this._quat).add(this._anchor);
      this._desiredUp.set(0, 1, 0);

      // Avoid clipping underwater troughs when surface-skimming or seabed when diving
      const minFloor = sampleSeabedY(this._desiredPos.x, this._desiredPos.z, seabedDepth) + 0.85;
      if (p.inWater) {
        this._desiredPos.y = Math.max(minFloor, this._desiredPos.y);
      } else {
        const surfY = sampleWaveHeight(this._desiredPos.x, this._desiredPos.z, time, waveAmp);
        this._desiredPos.y = Math.max(surfY + 1.8, minFloor, this._desiredPos.y);
      }

      this._targetFov = 64 + speedRatio * 3.0 + (surging ? 4.5 : 0);

      if (!this._initialized) {
        this.camera.position.copy(this._desiredPos);
        this._currentTarget.copy(this._desiredTarget);
        this._currentUp.copy(this._desiredUp);
        this._initialized = true;
      } else {
        this.camera.position.lerp(this._desiredPos, dampMed);
        this._currentTarget.lerp(this._desiredTarget, dampFast);
        this._currentUp.lerp(this._desiredUp, dampMed).normalize();
      }
    } else if (this.mode === "lookback") {
      this._euler.set(0, p.yaw, 0, "YXZ");
      this._quat.setFromEuler(this._euler);
      this._localEye.set(0.75, p.inWater ? 1.6 : 2.35, -8.1);
      this._localLook.set(0, 0.72, 5.4);

      this._desiredPos.copy(this._localEye).applyQuaternion(this._quat).add(this._anchor);
      this._desiredTarget.copy(this._localLook).applyQuaternion(this._quat).add(this._anchor);
      this._desiredUp.set(0, 1, 0);

      const minFloor = sampleSeabedY(this._desiredPos.x, this._desiredPos.z, seabedDepth) + 0.8;
      if (!p.inWater) {
        const surfY = sampleWaveHeight(this._desiredPos.x, this._desiredPos.z, time, waveAmp);
        this._desiredPos.y = Math.max(surfY + 1.15, minFloor, this._desiredPos.y);
      } else {
        this._desiredPos.y = Math.max(minFloor, this._desiredPos.y);
      }

      this._targetFov = 62;

      if (!this._initialized) {
        this.camera.position.copy(this._desiredPos);
        this._currentTarget.copy(this._desiredTarget);
        this._currentUp.copy(this._desiredUp);
        this._initialized = true;
      } else {
        this.camera.position.lerp(this._desiredPos, 1 - Math.exp(-10.0 * dt));
        this._currentTarget.lerp(this._desiredTarget, 1 - Math.exp(-14.0 * dt));
        this._currentUp.lerp(this._desiredUp, dampFast).normalize();
      }
    } else if (this.mode === "reunion") {
      const m = sim.mother || { x: p.x, y: p.y, z: p.z };
      const pup = sim.pup || m;
      const midX = m.x * 0.68 + pup.x * 0.32;
      const midY = m.y * 0.68 + pup.y * 0.32 + 0.6;
      const midZ = m.z * 0.68 + pup.z * 0.32;

      const orbitAngle = time * 0.24 + 0.55;
      const radius = 10.6;
      this._desiredPos.set(
        midX + Math.sin(orbitAngle) * radius,
        midY + 3.1 + Math.sin(time * 0.38) * 0.55,
        midZ + Math.cos(orbitAngle) * radius
      );
      this._desiredTarget.set(midX, midY - 0.15, midZ);
      this._desiredUp.set(0, 1, 0);

      const surfY = sampleWaveHeight(this._desiredPos.x, this._desiredPos.z, time, waveAmp);
      this._desiredPos.y = Math.max(surfY + 1.5, this._desiredPos.y);

      this._targetFov = 58;

      if (!this._initialized) {
        this.camera.position.copy(this._desiredPos);
        this._currentTarget.copy(this._desiredTarget);
        this._currentUp.copy(this._desiredUp);
        this._initialized = true;
      } else {
        this.camera.position.lerp(this._desiredPos, dampSlow);
        this._currentTarget.lerp(this._desiredTarget, dampMed);
        this._currentUp.lerp(this._desiredUp, dampMed).normalize();
      }
    } else if (this.mode === "photo") {
      const orbitLerp = 1 - Math.exp(-10.0 * dt);
      this._curPhotoYaw += (this._photoYaw - this._curPhotoYaw) * orbitLerp;
      this._curPhotoPitch += (this._photoPitch - this._curPhotoPitch) * orbitLerp;
      this._curPhotoDist += (this._photoDist - this._curPhotoDist) * orbitLerp;

      const cosP = Math.cos(this._curPhotoPitch);
      const sinP = Math.sin(this._curPhotoPitch);
      this._tmpVec.set(
        Math.sin(this._curPhotoYaw) * cosP * this._curPhotoDist,
        sinP * this._curPhotoDist + 1.1,
        Math.cos(this._curPhotoYaw) * cosP * this._curPhotoDist
      );

      this._desiredPos.copy(this._anchor).add(this._tmpVec);
      this._desiredTarget.set(this._anchor.x, this._anchor.y + 0.9, this._anchor.z - 0.6);
      this._desiredUp.set(0, 1, 0);

      const minFloor = sampleSeabedY(this._desiredPos.x, this._desiredPos.z, seabedDepth) + 0.6;
      if (!p.inWater) {
        const surfY = sampleWaveHeight(this._desiredPos.x, this._desiredPos.z, time, waveAmp);
        this._desiredPos.y = Math.max(surfY + 0.75, minFloor, this._desiredPos.y);
      } else {
        this._desiredPos.y = Math.max(minFloor, this._desiredPos.y);
      }

      this._targetFov = 56;
      if (!this._initialized) {
        this.camera.position.copy(this._desiredPos);
        this._currentTarget.copy(this._desiredTarget);
        this._currentUp.copy(this._desiredUp);
        this._initialized = true;
      } else {
        this.camera.position.lerp(this._desiredPos, dampFast);
        this._currentTarget.lerp(this._desiredTarget, dampFast);
        this._currentUp.lerp(this._desiredUp, dampFast).normalize();
      }
    }

    // Smooth FOV kick
    if (Math.abs(this.camera.fov - this._targetFov) > 0.02) {
      this.camera.fov += (this._targetFov - this.camera.fov) * (1 - Math.exp(-7.0 * dt));
      this.camera.updateProjectionMatrix();
    }

    this.camera.up.copy(this._currentUp);
    this.camera.lookAt(this._currentTarget);
  }
}
