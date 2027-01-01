/**
 * Shared 6-train Gerstner WaveField used identically by:
 * - DOM-free Node simulation (src/sim/ReefSimulation.js & scripts/verify_sim.mjs)
 * - Ocean vertex/fragment GLSL shader (src/shaders/ocean.glsl.js)
 * - Floating wildlife/gate/buoy bobbing (src/world/ReefStageBuilder.js)
 */

export const WAVE_TRAINS = [
  // [dirX, dirZ, amplitude, wavelength, steepness, speed]
  [0.24, 0.97, 0.58, 34.0, 0.34, 1.35],
  [-0.42, 0.91, 0.36, 21.0, 0.28, 1.65],
  [0.68, 0.73, 0.24, 14.5, 0.24, 1.95],
  [-0.78, 0.62, 0.16, 9.6, 0.22, 2.35],
  [0.12, -0.99, 0.12, 7.2, 0.20, 2.15],
  [-0.28, -0.96, 0.08, 4.8, 0.18, 2.75],
];

/**
 * Evaluate exact vertical ocean height (approx Gerstner displacement) at (x, z, t).
 * Multiplied by stage `waveAmp` (0.65 calm turquoise lagoon -> 1.65 maelstrom!).
 */
export function sampleWaveHeight(x, z, t, waveAmp = 1.0) {
  let y = 0.0;
  for (let i = 0; i < WAVE_TRAINS.length; i++) {
    const w = WAVE_TRAINS[i];
    const k = (Math.PI * 2.0) / w[3];
    const phase = k * (w[0] * x + w[1] * z) - w[5] * t * Math.sqrt(9.81 * k) * 0.32;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    // Smooth trochoid sharpening (no sharp sawtooths)
    y += (w[2] * waveAmp) * (s + 0.24 * w[4] * (c * c - 0.5));
  }
  return y;
}

/**
 * Finite-difference wave normal at (x, z, t) for pitch/roll skimming & buoyancy.
 */
export function sampleWaveNormal(x, z, t, waveAmp = 1.0) {
  const e = 0.65;
  const hL = sampleWaveHeight(x - e, z, t, waveAmp);
  const hR = sampleWaveHeight(x + e, z, t, waveAmp);
  const hD = sampleWaveHeight(x, z - e, t, waveAmp);
  const hU = sampleWaveHeight(x, z + e, t, waveAmp);
  const nx = hL - hR;
  const ny = 2.0 * e;
  const nz = hD - hU;
  const inv = 1.0 / Math.hypot(nx, ny, nz);
  return { x: nx * inv, y: ny * inv, z: nz * inv };
}

/**
 * Exact seabed depth below y=0 (positive meters down) so shallow reefs show
 * crystal-clear coral sand right under the Skimwing's path, dropping deeper in channels.
 */
export function sampleSeabedY(x, z, baseDepth = -6.2) {
  // Corridor meanders slightly around x=0 where water stays shallow & glowing turquoise
  const channel = Math.abs(x) * 0.025;
  const ridge =
    Math.sin(x * 0.065 + z * 0.042) * 1.45 +
    Math.cos(x * 0.13 - z * 0.085) * 0.72 +
    Math.sin(z * 0.024) * 1.1;
  return baseDepth + ridge + Math.min(3.2, channel * 2.4) * 0.35 - Math.max(0, Math.abs(x) - 55) * 0.08;
}

/**
 * GLSL snippet exported verbatim into ocean.glsl.js so rendered wave peaks
 * always match the physics simulation height!
 */
export const GERSTNER_GLSL = `
float sampleWaveHeight(vec2 xz, float t, float amp) {
  float y = 0.0;
  ${WAVE_TRAINS.map((w) => {
    const k = ((Math.PI * 2.0) / w[3]).toFixed(5);
    const omega = (w[5] * Math.sqrt(9.81 * ((Math.PI * 2.0) / w[3])) * 0.32).toFixed(5);
    return `{
    float ph = ${k} * (${w[0].toFixed(3)} * xz.x + ${w[1].toFixed(3)} * xz.y) - ${omega} * t;
    float s = sin(ph);
    float c = cos(ph);
    y += (${w[2].toFixed(3)} * amp) * (s + ${(0.24 * w[4]).toFixed(3)} * (c * c - 0.5));
  }`;
  }).join("\n  ")}
  return y;
}
`;
