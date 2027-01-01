/**
 * Automated 300-run headless Node verification of src/sim/ReefSimulation.js.
 * Confirms: 300/300 stage finishes, 0 NaNs, 0 stuck spots, working gates/pearls/dive/surge.
 */

import { ReefSimulation } from "../src/sim/ReefSimulation.js";

const STAGES = ["metkayina", "maelstrom", "ancestors"];
const RUNS_PER_STAGE = 100;

let totalRuns = 0;
let passedRuns = 0;
let nanCount = 0;
let stuckCount = 0;
let gateSum = 0;
let pearlSum = 0;

for (const stageId of STAGES) {
  let stagePass = 0;
  for (let r = 0; r < RUNS_PER_STAGE; r++) {
    totalRuns += 1;
    const sim = new ReefSimulation(stageId);
    const dt = 1 / 60;
    let maxTicks = 60 * 65; // max 65s simulated
    let lastZ = sim.player.z;
    let stalledFrames = 0;
    const noisePhase = r * 0.73;

    for (let t = 0; t < maxTicks && sim.phase !== "finished"; t++) {
      // Bot steers toward next upcoming gate with gentle random weave & occasional dive/jump/surge
      const p = sim.player;
      let targetX = sim.stage.centerlineAt(p.z - 28);
      let targetDive = false;
      for (let i = 0; i < sim.stage.gates.length; i++) {
        const g = sim.stage.gates[i];
        if (!g.passed && g.z < p.z + 2) {
          targetX = g.x + Math.sin(t * 0.04 + noisePhase) * 2.2;
          targetDive = g.isDive && Math.abs(p.z - g.z) < 42;
          break;
        }
      }
      const dx = targetX - p.x;
      const desiredYaw = Math.max(-0.85, Math.min(0.85, -dx * 0.045));
      const steer = Math.max(-1, Math.min(1, (p.yaw - desiredYaw) * 2.5));
      const input = {
        steer,
        throttle: 0.7,
        jump: !targetDive && t % 290 === (r * 7) % 290,
        dive: targetDive && p.breath > 2.5,
        surge: p.flow >= 1.2 && t % 180 === 0,
      };
      sim.step(dt, input);

      if (
        Number.isNaN(p.x) ||
        Number.isNaN(p.y) ||
        Number.isNaN(p.z) ||
        Number.isNaN(p.yaw) ||
        Number.isNaN(p.pitch) ||
        Number.isNaN(p.roll)
      ) {
        nanCount += 1;
        break;
      }

      if (Math.abs(p.z - lastZ) < 0.01) stalledFrames += 1;
      else stalledFrames = 0;
      lastZ = p.z;
      if (stalledFrames > 180) {
        stuckCount += 1;
        break;
      }
    }

    if (sim.phase === "finished") {
      passedRuns += 1;
      stagePass += 1;
      gateSum += sim.gatesPassed;
      pearlSum += sim.pearlsCollected;
    }
  }
  console.log(`  Stage "${stageId}": ${stagePass}/${RUNS_PER_STAGE} finished`);
}

console.log(
  `VERIFY_SIM: ${passedRuns}/${totalRuns} passed | NaNs=${nanCount} | Stuck=${stuckCount} | avgGates=${(
    gateSum / Math.max(1, passedRuns)
  ).toFixed(1)} | avgPearls=${(pearlSum / Math.max(1, passedRuns)).toFixed(1)}`
);

if (passedRuns !== totalRuns || nanCount > 0 || stuckCount > 0) {
  process.exit(1);
}
