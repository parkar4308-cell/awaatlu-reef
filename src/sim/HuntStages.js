/**
 * Stage definitions for AWA'ATLU v2: Tsurak Reef Hunt & Whaler Ambush.
 * Deterministic seeded reef layouts (zero island overlaps, open player vista at origin).
 */

export const STAGE_ORDER = ["metkayina", "maelstrom", "ancestors", "endless"];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildIslands() {
  // Single lush sandy tropical home island framed cleanly in the shallow turquoise lagoon!
  return [
    {
      x: -72,
      z: -145,
      variant: 1,
      radius: 26,
      scale: 1.0,
      rotY: 1.8,
      hasBeach: true,
    },
  ];
}

function buildArches() {
  return [];
}

function buildCorals(seed, count, arenaRadius, islands) {
  const rng = mulberry32(seed);
  const out = [];
  const hero = islands[0] || { x: -72, z: -145, radius: 26 };

  // 1. Inner coral reef halo surrounding the sandy home island (radius 30m -> 64m)
  // 2. Outer barrier reef ring marking the boundary between the turquoise lagoon & deep sapphire sea!
  for (let i = 0; i < count; i++) {
    let x, z;
    if (i < Math.floor(count * 0.45)) {
      const ang = rng() * Math.PI * 2;
      const dist = hero.radius + 5 + rng() * 34;
      x = hero.x + Math.cos(ang) * dist;
      z = hero.z + Math.sin(ang) * dist;
    } else {
      // Barrier reef boundary ring around the lagoon (radius ~135m - 175m)
      const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.25;
      const dist = 138 + rng() * 36;
      x = Math.cos(ang) * dist;
      z = Math.sin(ang) * dist;
    }
    if (Math.hypot(x - hero.x, z - hero.z) < hero.radius + 4.0) continue;
    out.push({
      x: Math.round(x * 10) / 10,
      z: Math.round(z * 10) / 10,
      kind: i % 3,
      scale: 0.95 + rng() * 1.15,
      rotY: rng() * Math.PI * 2,
    });
  }
  return out;
}

function buildSchools(seed, schoolCount, totalFish) {
  const rng = mulberry32(seed);
  const centers = [
    { x: -12, z: -28 },
    { x: 24, z: -56 },
    { x: -46, z: -64 },
    { x: 58, z: 22 },
    { x: -64, z: 32 },
    { x: 6, z: 74 },
  ];
  const schools = [];
  for (let i = 0; i < schoolCount; i++) {
    const c = centers[i % centers.length];
    schools.push({
      id: i,
      cx: c.x + (i >= centers.length ? (rng() - 0.5) * 60 : 0),
      cz: c.z + (i >= centers.length ? (rng() - 0.5) * 60 : 0),
      orbitR: 12 + rng() * 14,
      speed: 0.35 + rng() * 0.22,
      count: Math.max(3, Math.round(totalFish / schoolCount)),
      species: i % 3 === 0 ? "dart" : i % 3 === 1 ? "ray" : "gar",
      depth: i % 3 === 1 ? -3.0 : i % 3 === 2 ? -1.4 : -2.1,
    });
  }
  return schools;
}

function makeStage(cfg) {
  const islands = buildIslands();
  const arches = buildArches();
  const corals = buildCorals(cfg.seed + 53, cfg.coralCount, cfg.arenaRadius, islands);
  const schools = buildSchools(cfg.seed + 97, 6, cfg.fishCount);
  return {
    ...cfg,
    islands,
    arches,
    corals,
    schools,
    hasBio: cfg.id === "ancestors",
    hasStorm: cfg.id === "maelstrom",
  };
}

export const HUNT_STAGES = {
  metkayina: makeStage({
    id: "metkayina",
    num: 1,
    name: "Golden Shallows",
    subtitle: "Sunlit Atoll · Spear 5 Reef Fish & Sink 2 Grayhook Skiffs",
    tag: "Golden Shallows",
    seed: 101,
    waveAmp: 0.56,
    seabedDepth: -5.4,
    arenaRadius: 270,
    islandCount: 1,
    archCount: 0,
    coralCount: 120,
    fishCount: 24,
    fishTarget: 5,
    startX: 0,
    startZ: 10,
    startYaw: 0,
    hasAkula: false,
    hasTulkun: true,
    tulkunPos: { x: 118, z: -168 },
    boatSpecs: [
      // Patrol cleanly in open deep water — zero island intersection!
      { kind: "picador", cx: 28, cz: -64, rx: 30, rz: 18, phase: 0.35, speed: 0.16 },
      { kind: "picador", cx: 74, cz: -108, rx: 28, rz: 24, phase: 2.1, speed: -0.14 },
    ],
  }),
  maelstrom: makeStage({
    id: "maelstrom",
    num: 2,
    name: "Storm Reef",
    subtitle: "Squall Seas · 2 Skiffs & 2 Gaff-Class Harpoon Gunboats",
    tag: "Storm Reef",
    seed: 207,
    waveAmp: 1.12,
    seabedDepth: -6.4,
    arenaRadius: 295,
    islandCount: 1,
    archCount: 0,
    coralCount: 115,
    fishCount: 24,
    fishTarget: 6,
    startX: 0,
    startZ: 14,
    startYaw: 0,
    hasAkula: false,
    hasTulkun: true,
    tulkunPos: { x: 132, z: -175 },
    boatSpecs: [
      { kind: "picador", cx: 28, cz: -60, rx: 28, rz: 18, phase: 0.1, speed: 0.20 },
      { kind: "matador", cx: 76, cz: -106, rx: 34, rz: 24, phase: 1.8, speed: 0.12 },
      { kind: "picador", cx: 88, cz: -24, rx: 26, rz: 22, phase: 3.6, speed: -0.19 },
      { kind: "matador", cx: -48, cz: 58, rx: 36, rz: 26, phase: 5.0, speed: -0.11 },
    ],
  }),
  ancestors: makeStage({
    id: "ancestors",
    num: 3,
    name: "Glowtide Night",
    subtitle: "Biolume Lagoon · 3 Skiffs, 2 Gunboats & Reef Stalker",
    tag: "Glowtide Night",
    seed: 313,
    waveAmp: 0.72,
    seabedDepth: -6.8,
    arenaRadius: 310,
    islandCount: 1,
    archCount: 0,
    coralCount: 125,
    fishCount: 26,
    fishTarget: 7,
    startX: 0,
    startZ: 12,
    startYaw: 0,
    hasAkula: true,
    hasTulkun: true,
    tulkunPos: { x: 115, z: -182 },
    boatSpecs: [
      { kind: "picador", cx: 26, cz: -58, rx: 28, rz: 18, phase: 0.4, speed: 0.21 },
      { kind: "matador", cx: 78, cz: -108, rx: 34, rz: 24, phase: 1.5, speed: 0.13 },
      { kind: "picador", cx: 84, cz: -28, rx: 28, rz: 22, phase: 2.9, speed: -0.18 },
      { kind: "matador", cx: -42, cz: 62, rx: 38, rz: 26, phase: 4.1, speed: -0.12 },
      { kind: "picador", cx: 44, cz: 78, rx: 28, rz: 22, phase: 5.2, speed: 0.20 },
    ],
  }),
  endless: makeStage({
    id: "endless",
    num: 4,
    name: "Endless Tide",
    subtitle: "Escalating Grayhook Waves & Infinite Reef Harvest",
    tag: "Endless",
    seed: 419,
    waveAmp: 0.76,
    seabedDepth: -6.0,
    arenaRadius: 300,
    islandCount: 1,
    archCount: 0,
    coralCount: 120,
    fishCount: 28,
    fishTarget: 5,
    startX: 0,
    startZ: 12,
    startYaw: 0,
    hasAkula: true,
    hasTulkun: true,
    tulkunPos: { x: 122, z: -172 },
    boatSpecs: [
      { kind: "picador", cx: 28, cz: -62, rx: 30, rz: 20, phase: 0.2, speed: 0.19 },
      { kind: "matador", cx: 76, cz: -108, rx: 34, rz: 24, phase: 2.0, speed: 0.13 },
      { kind: "picador", cx: 74, cz: 22, rx: 30, rz: 24, phase: 3.9, speed: -0.17 },
    ],
  }),
};

export const STAGE_SPECS = HUNT_STAGES;
