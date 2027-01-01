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
    sunDir: norm3(0.45, 0.36, -0.82),
    sunColor: "#fff0d0",
    sunIntensity: 3.15,
    hemiSky: "#a8dcff",
    hemiGround: "#168e96",
    hemiIntensity: 1.55,
    fogColor: "#9ad4ea",
    fogDensity: 0.00145,
    horizonColor: "#9fdaf0",
    zenithColor: "#1464b8",
    sunGlowColor: "#ffcb74",
    cloudTint: "#fff6e8",
    cloudCover: 0.42,
    waterShallow: "#0ec6c2",
    waterDeep: "#042e52",
    waterScatter: "#1ce6d0",
    exposure: 1.12,
    showTwinMoons: false,
    starIntensity: 0.0,
    bioGlow: 0.05,
    underwaterFog: "#09768e",
    underwaterDensity: 0.032,
  },
  maelstrom: {
    hdriPath: "procedural:maelstrom",
    sunDir: norm3(0.30, 0.56, -0.77),
    sunColor: "#d6eaf8",
    sunIntensity: 2.45,
    hemiSky: "#7a9cb0",
    hemiGround: "#0e3b4a",
    hemiIntensity: 1.25,
    fogColor: "#58788c",
    fogDensity: 0.00255,
    horizonColor: "#5d7e92",
    zenithColor: "#162f44",
    sunGlowColor: "#b8d4e6",
    cloudTint: "#9ab4c4",
    cloudCover: 0.86,
    waterShallow: "#0b7888",
    waterDeep: "#032236",
    waterScatter: "#16aec0",
    exposure: 1.0,
    showTwinMoons: false,
    starIntensity: 0.0,
    bioGlow: 0.0,
    underwaterFog: "#064054",
    underwaterDensity: 0.040,
  },
  ancestors: {
    hdriPath: "procedural:ancestors",
    sunDir: norm3(-0.34, 0.42, -0.84),
    sunColor: "#a4e4ff",
    sunIntensity: 1.65,
    hemiSky: "#4c94d0",
    hemiGround: "#149ab0",
    hemiIntensity: 1.5,
    fogColor: "#0c2844",
    fogDensity: 0.00185,
    horizonColor: "#103252",
    zenithColor: "#040d1e",
    sunGlowColor: "#48e0f4",
    cloudTint: "#2a5e8c",
    cloudCover: 0.34,
    waterShallow: "#0886a0",
    waterDeep: "#031e34",
    waterScatter: "#24f6ec",
    exposure: 1.24,
    showTwinMoons: true,
    starIntensity: 1.0,
    bioGlow: 1.0,
    underwaterFog: "#053652",
    underwaterDensity: 0.028,
  },
  endless: {
    hdriPath: "procedural:endless",
    sunDir: norm3(0.45, 0.34, -0.82),
    sunColor: "#ffe8be",
    sunIntensity: 3.05,
    hemiSky: "#a8dcff",
    hemiGround: "#168e96",
    hemiIntensity: 1.52,
    fogColor: "#98d0e8",
    fogDensity: 0.00155,
    horizonColor: "#9ed6ec",
    zenithColor: "#165fae",
    sunGlowColor: "#ffc468",
    cloudTint: "#fff0d8",
    cloudCover: 0.46,
    waterShallow: "#0ec4c0",
    waterDeep: "#042e52",
    waterScatter: "#1ae2cc",
    exposure: 1.10,
    showTwinMoons: false,
    starIntensity: 0.06,
    bioGlow: 0.14,
    underwaterFog: "#096e84",
    underwaterDensity: 0.032,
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
