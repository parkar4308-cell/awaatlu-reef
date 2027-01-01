/**
 * Headless 150-run hunter-bot verification for AWA'ATLU v2 (50 runs x Chapters 1-3).
 * Bot dives to hunt reef fish, swims toward RDA whaling boats, breach-leaps out of the sea
 * in slow-mo, and spears weakpoints (fuel drums, gunners, turrets, engines) until victory!
 */

import { HuntSimulation } from "../src/sim/HuntSimulation.js";

const STAGES = ["metkayina", "maelstrom", "ancestors"];
const RUNS_PER_STAGE = 50;
const DT = 1 / 30;
const MAX_STEPS = 30 * 140; // 140 real seconds cap

let totalRuns = 0;
let victories = 0;
let nanCount = 0;
let stuckCount = 0;

const wrapAngle = (a) => {
  let x = (a + Math.PI) % (Math.PI * 2);
  if (x < 0) x += Math.PI * 2;
  return x - Math.PI;
};

for (const stageId of STAGES) {
  let stageWins = 0;
  let sumTime = 0;
  let sumFish = 0;
  let sumBoats = 0;
  let maxBreach = 0;

  for (let r = 0; r < RUNS_PER_STAGE; r++) {
    totalRuns++;
    const sim = new HuntSimulation(stageId);
    const p = sim.player;
    let lastX = p.x;
    let lastZ = p.z;
    let stuckTimer = 0;

    for (let s = 0; s < MAX_STEPS && sim.status === "playing"; s++) {
      // Pick objective: hunt fish first if target unmet, otherwise ambush nearest live boat!
      let tx = 0;
      let ty = -2;
      let tz = -50;
      let wantFish = p.fishCaught < p.fishTarget;
      let wantBoat = false;
      let targetObj = null;

      if (wantFish) {
        let bestD = Infinity;
        for (const f of sim.fish) {
          if (!f.alive) continue;
          const d = Math.hypot(f.x - p.x, f.z - p.z);
          if (d < bestD) {
            bestD = d;
            targetObj = f;
          }
        }
        if (targetObj) {
          tx = targetObj.x;
          ty = targetObj.y;
          tz = targetObj.z;
        }
      } else {
        let bestD = Infinity;
        for (const b of sim.boats) {
          if (b.state === "sinking" || b.state === "sunk") continue;
          const d = Math.hypot(b.x - p.x, b.z - p.z);
          if (d < bestD) {
            bestD = d;
            targetObj = b;
            wantBoat = true;
          }
        }
        if (targetObj) {
          tx = targetObj.x;
          ty = targetObj.y + 1.8;
          tz = targetObj.z;
        }
      }

      const dx = tx - p.x;
      const dy = ty - (p.y + 1.6);
      const dz = tz - p.z;
      const dist = Math.hypot(dx, dz);
      const desiredYaw = Math.atan2(-dx, -dz);
      const yawErr = wrapAngle(desiredYaw - p.yaw);
      const desiredPitch = Math.atan2(dy, Math.max(1.5, dist));

      const steer = Math.max(-1, Math.min(1, -yawErr * 2.2));
      const weapon = wantBoat ? "spear" : "bow";
      const input = {
        steer,
        throttle: 0.6,
        weapon,
        aim: false,
        dive: false,
        jump: false,
        fire: false,
      };

      if (wantFish) {
        // Dive under water to hunt fish swiftly!
        if (p.mode === "skimming" && dist < 36) input.dive = true;
        if (p.mode === "underwater" && dist < 50 && Math.abs(yawErr) < 0.35) {
          input.aim = true;
          input.aimYawDelta = wrapAngle(desiredYaw - p.aimYaw) * 0.4;
          input.aimPitchDelta = (desiredPitch - p.aimPitch) * 0.4;
          input.fire = true;
        }
      } else if (wantBoat) {
        // Breach leap out of the water over the boat & unleash spears in slow-mo!
        if ((p.mode === "skimming" || p.mode === "underwater") && dist < 58 && Math.abs(yawErr) < 0.55) {
          input.jump = true;
        }
        if (dist < 78 && Math.abs(yawErr) < 0.65) {
          input.aim = true;
          input.aimYawDelta = wrapAngle(desiredYaw - p.aimYaw) * 0.55;
          input.aimPitchDelta = (desiredPitch - p.aimPitch) * 0.55;
          if (Math.abs(wrapAngle(desiredYaw - p.aimYaw)) < 0.25) {
            input.fire = true;
          }
        }
      }

      sim.step(DT, input);
      maxBreach = Math.max(maxBreach, p.breachPeakY);
      if (p.breachSlowTimer > 1.25) {
        throw new Error(`Breach slow-mo exceeded 1.25s cap: ${p.breachSlowTimer}`);
      }
      if (sim.tulkun.active && sim.tulkun.y > 0.5) {
        throw new Error(`Lantern whale floated above water: y=${sim.tulkun.y}`);
      }

      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z) || !Number.isFinite(p.yaw)) {
        nanCount++;
        break;
      }

      if (s % 15 === 0) {
        if (Math.hypot(p.x - lastX, p.z - lastZ) < 0.4) stuckTimer += 0.5;
        else stuckTimer = 0;
        lastX = p.x;
        lastZ = p.z;
        if (stuckTimer > 8) {
          stuckCount++;
          break;
        }
      }
    }

    if (sim.status === "victory") {
      victories++;
      stageWins++;
    }
    sumTime += sim.realTime;
    sumFish += p.fishCaught;
    sumBoats += p.boatsSunk;
  }

  console.log(
    `  [${stageId}] wins=${stageWins}/${RUNS_PER_STAGE}  avgTime=${(sumTime / RUNS_PER_STAGE).toFixed(1)}s  avgFish=${(sumFish / RUNS_PER_STAGE).toFixed(1)}  avgBoats=${(sumBoats / RUNS_PER_STAGE).toFixed(1)}  maxBreach=${maxBreach.toFixed(1)}m`
  );
}

console.log(`=== HUNT SIM VERIFY: ${victories}/${totalRuns} victories, NaNs=${nanCount}, Stuck=${stuckCount} ===`);
if (victories !== totalRuns || nanCount > 0 || stuckCount > 0) {
  process.exit(1);
}
if (victories !== totalRuns || nanCount > 0 || stuckCount > 0) {
  process.exit(1);
}
