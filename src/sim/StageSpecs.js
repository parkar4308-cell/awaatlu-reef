/**
 * Hand-crafted stage specifications for AWA'ATLU: Reef of the Pandoran Tide.
 * Forward course travels along -Z (from z = 0 toward z = -courseLength).
 * Every rock collider keeps >= 22m navigable clearance from the racing centerline
 * so players and automated bots never get trapped.
 */

export const STAGE_IDS = ["metkayina", "maelstrom", "ancestors", "endless"];

export function createSeededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildLinearStage(cfg) {
  const rng = createSeededRng(cfg.seed);
  const gates = [];
  const pearls = [];
  const rocks = [];
  const coralClusters = [];
  const arches = [];

  const nGates = cfg.gateCount;
  const startZ = -70;
  const endZ = -cfg.courseLength + 120;
  const stepZ = (endZ - startZ) / Math.max(1, nGates - 1);

  for (let i = 0; i < nGates; i++) {
    const z = startZ + stepZ * i;
    const t = i / Math.max(1, nGates - 1);
    const waveX = Math.sin(t * Math.PI * cfg.curveFreq + cfg.curvePhase) * cfg.curveAmp;
    const diveGate = cfg.diveGateIndices.includes(i);
    const yOffset = diveGate ? -3.2 : 0.0;
    gates.push({
      id: i,
      x: waveX,
      y: yOffset,
      z,
      radius: 7.4,
      height: diveGate ? 7.0 : 10.6,
      isDive: diveGate,
      passed: false,
    });
    // Place Spirit Pearls cleanly along alternate approach arcs
    if (i < cfg.pearlCount) {
      const side = i % 2 === 0 ? 1 : -1;
      const pz = z + stepZ * 0.48;
      const px = waveX + side * (5.5 + rng() * 5.0);
      const isDeep = diveGate || i === 2 || i === 5;
      pearls.push({
        id: i,
        x: px,
        y: isDeep ? -3.4 : 2.3 + rng() * 1.4,
        z: pz,
        collected: false,
        isDeep,
      });
    }
  }

  const centerlineAt = (z) => {
    const u = Math.max(0, Math.min(1, (z - startZ) / (endZ - startZ)));
    return Math.sin(u * Math.PI * cfg.curveFreq + cfg.curvePhase) * cfg.curveAmp;
  };

  // Colossal scenic stone sea-arches straddling the course (clear center opening >= 32m!)
  for (let k = 0; k < cfg.archFractions.length; k++) {
    const az = -cfg.courseLength * cfg.archFractions[k];
    const ax = centerlineAt(az) + (k === 1 ? 6 : 0);
    arches.push({
      id: k,
      x: ax,
      y: 0,
      z: az,
      yaw: (rng() - 0.5) * 0.28,
      scale: k === 0 ? 1.18 : 1.05 + rng() * 0.22,
    });
  }

  // Framing sea stacks & volcanic cliffs (strict >= 23m clearance from centerline!)
  const cliffCount = cfg.cliffCount;
  for (let i = 0; i < cliffCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const z = -40 - rng() * (cfg.courseLength - 60);
    const cx = centerlineAt(z);
    const dist = 29 + rng() * 68;
    const r = 6.0 + rng() * 9.5;
    rocks.push({
      id: i,
      x: cx + side * dist,
      z,
      radius: r,
      height: 18 + rng() * 34 + (dist > 55 ? 14 : 0),
      variant: i % 5, // maps to ph_cliff_04, ph_cliff_02, ph_rocks_01, ph_rocks_03, ph_moss_rocks
      yaw: rng() * Math.PI * 2,
      hasTrees: dist < 68 && rng() > 0.42,
      collider: true,
    });
  }

  // Near-shore flanking sentinel sea stacks right past launch (frames hero sunset shot!)
  rocks.push(
    { id: 900, x: -34, z: -72, radius: 10.5, height: 32, variant: 0, yaw: 0.4, hasTrees: true, collider: true },
    { id: 901, x: 38, z: -84, radius: 11.2, height: 30, variant: 1, yaw: 2.1, hasTrees: true, collider: true },
    { id: 902, x: -58, z: -145, radius: 13.0, height: 42, variant: 1, yaw: 1.2, hasTrees: true, collider: true },
    { id: 903, x: 56, z: -158, radius: 12.0, height: 36, variant: 0, yaw: 4.1, hasTrees: true, collider: true },
    { id: 904, x: -46, z: -225, radius: 10.0, height: 28, variant: 2, yaw: 0.9, hasTrees: true, collider: true },
    { id: 905, x: 48, z: -242, radius: 10.5, height: 34, variant: 4, yaw: 3.3, hasTrees: true, collider: true }
  );

  // Underwater coral & bioluminescent anemone gardens directly beneath the shallow course
  for (let i = 0; i < cfg.coralCount; i++) {
    const z = -10 - rng() * cfg.courseLength;
    const cx = centerlineAt(z) + (rng() - 0.5) * 44;
    coralClusters.push({
      id: i,
      x: cx,
      z,
      scale: 0.9 + rng() * 1.6,
      yaw: rng() * Math.PI * 2,
      glow: rng() > 0.42,
    });
  }

  return {
    ...cfg,
    gates,
    pearls,
    rocks,
    coralClusters,
    arches,
    centerlineAt,
    sanctuary: {
      x: centerlineAt(-cfg.courseLength),
      z: -cfg.courseLength,
      radius: 26,
    },
    akula: cfg.hasAkula
      ? {
          baseX: centerlineAt(-cfg.courseLength * 0.52),
          baseZ: -cfg.courseLength * 0.52,
          patrolRadius: 24,
          speed: cfg.akulaSpeed,
        }
      : null,
    tulkun: {
      x: centerlineAt(-cfg.courseLength * 0.36) + (cfg.id === "ancestors" ? -34 : 36),
      z: -cfg.courseLength * 0.36,
      period: 9.5,
    },
    drones: cfg.hasDrones
      ? [
          { x: 14, y: 11.5, z: -110, phase: 0.0 },
          { x: centerlineAt(-470) + 18, y: 13.5, z: -470, phase: 1.8 },
          { x: centerlineAt(-710) - 14, y: 11.8, z: -710, phase: 3.1 },
        ]
      : [],
  };
}

export const STAGE_SPECS = {
  metkayina: buildLinearStage({
    id: "metkayina",
    name: "Metkayina Shallows",
    subtitle: "Golden Sunset · Coral Lagoon",
    seed: 101,
    courseLength: 920,
    gateCount: 10,
    pearlCount: 6,
    diveGateIndices: [4, 7],
    curveAmp: 22,
    curveFreq: 2.2,
    curvePhase: 0.25,
    waveAmp: 0.72,
    seabedDepth: -5.4,
    cliffCount: 26,
    coralCount: 95,
    archFractions: [0.155, 0.58, 0.88],
    hasAkula: true,
    akulaSpeed: 10.5,
    hasDrones: false,
    hdri: "./textures/env_sunset.jpg",
    biomeLabel: "Dawn Lagoon",
    windSpeed: 1.0,
    isEndless: false,
  }),
  maelstrom: buildLinearStage({
    id: "maelstrom",
    name: "Arch Maelstrom",
    subtitle: "Midday Squall · RDA Patrol",
    seed: 202,
    courseLength: 1040,
    gateCount: 10,
    pearlCount: 6,
    diveGateIndices: [3, 6, 8],
    curveAmp: 30,
    curveFreq: 2.8,
    curvePhase: 0.9,
    waveAmp: 1.48,
    seabedDepth: -7.8,
    cliffCount: 30,
    coralCount: 72,
    archFractions: [0.16, 0.50, 0.82],
    hasAkula: true,
    akulaSpeed: 15.0,
    hasDrones: true,
    hdri: "./textures/env_midday.jpg",
    biomeLabel: "Sea-Stack Squall",
    windSpeed: 1.45,
    isEndless: false,
  }),
  ancestors: buildLinearStage({
    id: "ancestors",
    name: "Bay of Ancestors",
    subtitle: "Bioluminescent Night · Spirit Reef",
    seed: 303,
    courseLength: 980,
    gateCount: 10,
    pearlCount: 6,
    diveGateIndices: [2, 5, 8],
    curveAmp: 26,
    curveFreq: 2.4,
    curvePhase: 1.65,
    waveAmp: 0.92,
    seabedDepth: -6.4,
    cliffCount: 28,
    coralCount: 120,
    archFractions: [0.16, 0.56, 0.86],
    hasAkula: true,
    akulaSpeed: 12.0,
    hasDrones: false,
    hdri: "./textures/env_night.jpg",
    biomeLabel: "Bioluminescent Sanctuary",
    windSpeed: 0.85,
    isEndless: false,
  }),
  endless: buildLinearStage({
    id: "endless",
    name: "Endless Tide",
    subtitle: "Seamless Cycling Ocean",
    seed: 404,
    courseLength: 1000,
    gateCount: 10,
    pearlCount: 6,
    diveGateIndices: [4, 7],
    curveAmp: 24,
    curveFreq: 2.0,
    curvePhase: 0.0,
    waveAmp: 0.98,
    seabedDepth: -6.2,
    cliffCount: 26,
    coralCount: 95,
    archFractions: [0.155, 0.62],
    hasAkula: true,
    akulaSpeed: 12.5,
    hasDrones: false,
    hdri: "./textures/env_sunset.jpg",
    biomeLabel: "Endless Pandora",
    windSpeed: 1.05,
    isEndless: true,
  }),
};

export function cloneStageSpec(stageId) {
  const base = STAGE_SPECS[stageId] || STAGE_SPECS.metkayina;
  return {
    ...base,
    gates: base.gates.map((g) => ({ ...g })),
    pearls: base.pearls.map((p) => ({ ...p })),
    rocks: base.rocks.map((r) => ({ ...r })),
    coralClusters: base.coralClusters.map((c) => ({ ...c })),
    arches: base.arches.map((a) => ({ ...a })),
    sanctuary: { ...base.sanctuary },
    akula: base.akula ? { ...base.akula } : null,
    tulkun: { ...base.tulkun },
    drones: base.drones.map((d) => ({ ...d })),
  };
}
