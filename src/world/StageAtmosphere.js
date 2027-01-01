/**
 * Stage atmosphere presets and Poly Haven HDRI / PMREM lighting manager
 * for AWA'ATLU: Reef of the Pandoran Tide.
 */

import * as THREE from "three";

function norm3(x, y, z) {
  const inv = 1.0 / (Math.hypot(x, y, z) || 1.0);
  return [
    Number((x * inv).toFixed(5)),
    Number((y * inv).toFixed(5)),
    Number((z * inv).toFixed(5)),
  ];
}

export const STAGE_ATMOSPHERE = {
  metkayina: {
    hdriPath: "procedural:metkayina",
    sunDir: norm3(0.42, 0.21, -0.88),
    sunColor: "#ffd194",
    sunIntensity: 2.85,
    hemiSky: "#d8ecf8",
    hemiGround: "#2e8b8c",
    hemiIntensity: 1.48,
    fogColor: "#eccba4",
    fogDensity: 0.00195,
    horizonColor: "#efd0ab",
    zenithColor: "#487fa6",
    sunGlowColor: "#ffaa52",
    cloudTint: "#ffdfc0",
    cloudCover: 0.5,
    waterShallow: "#0d9ca6",
    waterDeep: "#043448",
    waterScatter: "#14c9bc",
    exposure: 1.08,
    showPolyphemus: true,
    polyphemusPos: [-255, 232, -640],
    starIntensity: 0.0,
    bioGlow: 0.08,
    underwaterFog: "#0c7484",
    underwaterDensity: 0.036,
  },
  maelstrom: {
    hdriPath: "procedural:maelstrom",
    sunDir: norm3(0.30, 0.56, -0.77),
    sunColor: "#dceaf4",
    sunIntensity: 2.35,
    hemiSky: "#7d99aa",
    hemiGround: "#103c48",
    hemiIntensity: 1.15,
    fogColor: "#658091",
    fogDensity: 0.00295,
    horizonColor: "#658091",
    zenithColor: "#1b3447",
    sunGlowColor: "#b8cedc",
    cloudTint: "#99b0be",
    cloudCover: 0.88,
    waterShallow: "#0d7484",
    waterDeep: "#042536",
    waterScatter: "#18a8b8",
    exposure: 0.96,
    showPolyphemus: true,
    polyphemusPos: [-320, 248, -640],
    starIntensity: 0.0,
    bioGlow: 0.0,
    underwaterFog: "#074252",
    underwaterDensity: 0.044,
  },
  ancestors: {
    hdriPath: "procedural:ancestors",
    sunDir: norm3(-0.34, 0.36, -0.87),
    sunColor: "#78c8f2",
    sunIntensity: 0.72,
    hemiSky: "#1a3860",
    hemiGround: "#063b4c",
    hemiIntensity: 0.68,
    fogColor: "#0e233b",
    fogDensity: 0.00215,
    horizonColor: "#0e233b",
    zenithColor: "#050e20",
    sunGlowColor: "#4adcf0",
    cloudTint: "#284c72",
    cloudCover: 0.38,
    waterShallow: "#0a6f88",
    waterDeep: "#031626",
    waterScatter: "#1cf0e4",
    exposure: 1.18,
    showPolyphemus: true,
    polyphemusPos: [-295, 218, -620],
    starIntensity: 1.0,
    bioGlow: 1.0,
    underwaterFog: "#052d44",
    underwaterDensity: 0.030,
  },
  endless: {
    hdriPath: "procedural:endless",
    sunDir: norm3(0.42, 0.21, -0.88),
    sunColor: "#ffd194",
    sunIntensity: 2.85,
    hemiSky: "#d8ecf8",
    hemiGround: "#2e8b8c",
    hemiIntensity: 1.48,
    fogColor: "#eccba4",
    fogDensity: 0.0020,
    horizonColor: "#efd0ab",
    zenithColor: "#3f729c",
    sunGlowColor: "#ffaa52",
    cloudTint: "#ffd5b2",
    cloudCover: 0.54,
    waterShallow: "#0d9ca6",
    waterDeep: "#043448",
    waterScatter: "#14c9bc",
    exposure: 1.08,
    showPolyphemus: true,
    polyphemusPos: [-255, 232, -640],
    starIntensity: 0.08,
    bioGlow: 0.16,
    underwaterFog: "#0a6b7d",
    underwaterDensity: 0.036,
  },
};

function buildProceduralEnvCanvas(atmo) {
  const w = 256;
  const h = 128;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, atmo.zenithColor);
  grad.addColorStop(0.42, atmo.horizonColor);
  grad.addColorStop(0.52, atmo.fogColor);
  grad.addColorStop(0.62, atmo.waterShallow);
  grad.addColorStop(1.0, atmo.hemiGround);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle solar/lunar hotspot aligned roughly to sunDir for crisp specular IBL
  const [sx, sy, sz] = atmo.sunDir;
  const az = Math.atan2(sx, -sz);
  const el = Math.asin(Math.max(-1, Math.min(1, sy)));
  const px = ((az / (Math.PI * 2)) + 0.5) * w;
  const py = (0.5 - el / Math.PI) * h;
  const r = atmo.starIntensity > 0.5 ? 28 : 42;
  const glow = ctx.createRadialGradient(px, py, 2, px, py, r);
  glow.addColorStop(0.0, atmo.sunColor);
  glow.addColorStop(0.35, atmo.sunGlowColor);
  glow.addColorStop(1.0, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  return canvas;
}

/**
 * Applies fog, directional sunlight, hemisphere fill, exposure, and optional
 * prefiltered PMREM environment map for the selected stage.
 */
export function applyStageAtmosphere(
  stageId,
  scene,
  renderer,
  sunLight,
  hemiLight,
  envTex = null
) {
  const atmo = STAGE_ATMOSPHERE[stageId] || STAGE_ATMOSPHERE.metkayina;

  if (scene) {
    if (scene.fog && scene.fog.isFogExp2) {
      scene.fog.color.set(atmo.fogColor);
      scene.fog.density = atmo.fogDensity;
    } else {
      scene.fog = new THREE.FogExp2(atmo.fogColor, atmo.fogDensity);
    }
    if (!scene.background || !scene.background.isColor) {
      scene.background = new THREE.Color(atmo.fogColor);
    } else {
      scene.background.set(atmo.fogColor);
    }
    if (envTex) {
      scene.environment = envTex;
    }
  }

  if (sunLight) {
    const [sx, sy, sz] = atmo.sunDir;
    sunLight.position.set(sx * 140, sy * 140, sz * 140);
    sunLight.color.set(atmo.sunColor);
    sunLight.intensity = atmo.sunIntensity;
  }

  if (hemiLight) {
    hemiLight.color.set(atmo.hemiSky);
    hemiLight.groundColor.set(atmo.hemiGround);
    hemiLight.intensity = atmo.hemiIntensity;
  }

  if (renderer) {
    renderer.toneMappingExposure = atmo.exposure;
  }

  return atmo;
}

/**
 * Generates and caches crisp procedural equirectangular PMREM environments
 * directly from each stage's sky palette — zero external fetches, zero 403s,
 * and instant synchronous IBL switching between sunset, storm, and night.
 */
export class AtmosphereManager {
  constructor(renderer) {
    this.renderer = renderer || null;
    this.pmremGen = null;
    if (this.renderer) {
      this.pmremGen = new THREE.PMREMGenerator(this.renderer);
      this.pmremGen.compileEquirectangularShader();
    }
    this.cache = new Map();
    this.renderTargets = new Map();
    this.currentStage = null;
  }

  getAtmo(stageId) {
    return STAGE_ATMOSPHERE[stageId] || STAGE_ATMOSPHERE.metkayina;
  }

  _getOrBakeEnv(stageId) {
    const key = STAGE_ATMOSPHERE[stageId] ? stageId : "metkayina";
    if (this.cache.has(key)) return this.cache.get(key);
    const atmo = STAGE_ATMOSPHERE[key];
    if (typeof document === "undefined") return null;

    const canvas = buildProceduralEnvCanvas(atmo);
    const srcTex = new THREE.CanvasTexture(canvas);
    srcTex.mapping = THREE.EquirectangularReflectionMapping;
    srcTex.colorSpace = THREE.SRGBColorSpace;
    srcTex.needsUpdate = true;

    if (!this.renderer || !this.pmremGen) {
      this.cache.set(key, srcTex);
      return srcTex;
    }

    const prev = this.renderer.getRenderTarget();
    let envRT = null;
    try {
      envRT = this.pmremGen.fromEquirectangular(srcTex);
    } finally {
      this.renderer.setRenderTarget(prev);
    }
    srcTex.dispose();
    if (!envRT || !envRT.texture) return null;

    this.renderTargets.set(key, envRT);
    this.cache.set(key, envRT.texture);
    return envRT.texture;
  }

  applySync(stageId, scene, sunLight, hemiLight) {
    this.currentStage = stageId;
    const envTex = this._getOrBakeEnv(stageId);
    return applyStageAtmosphere(stageId, scene, this.renderer, sunLight, hemiLight, envTex);
  }

  async loadEnv(stageId) {
    return this._getOrBakeEnv(stageId);
  }

  async apply(stageId, scene, sunLight, hemiLight) {
    return this.applySync(stageId, scene, sunLight, hemiLight);
  }

  preloadAll() {
    return Promise.resolve();
  }

  dispose() {
    for (const rt of this.renderTargets.values()) {
      rt.dispose();
    }
    this.renderTargets.clear();
    this.cache.clear();
    if (this.pmremGen) {
      this.pmremGen.dispose();
      this.pmremGen = null;
    }
  }
}
