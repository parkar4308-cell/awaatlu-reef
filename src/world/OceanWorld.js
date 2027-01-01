/**
 * OceanWorld — Gerstner ocean surface, displaced coral-sand seabed, atmospheric
 * sky dome, colossal ringed gas giant Polyphemus (+ companion moon), and
 * underwater volumetric god-rays for AWA'ATLU: Reef of the Pandoran Tide.
 */

import * as THREE from "three";
import { sampleSeabedY } from "../sim/WaveField.js";
import { STAGE_ATMOSPHERE } from "./StageAtmosphere.js";
import { SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER } from "../shaders/sky.glsl.js";
import { OCEAN_VERTEX_SHADER, OCEAN_FRAGMENT_SHADER } from "../shaders/ocean.glsl.js";

const POLYPHEMUS_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalWorld;
void main() {
  vUv = uv;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const POLYPHEMUS_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uSunDir;
uniform vec3 uHorizonColor;
uniform vec3 uZenithColor;
uniform vec3 uSunGlowColor;
uniform float uTime;
uniform float uVeil;
uniform float uOpacity;
uniform float uNightMask;

varying vec2 vUv;
varying vec3 vNormalWorld;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.2);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 L = normalize(uSunDir);
  vec3 texCol = texture2D(uMap, vUv + vec2(uTime * 0.0007, 0.0)).rgb;

  // Soft solar crescent/gibbous phase terminator
  float ndl = dot(N, L);
  float lit = smoothstep(-0.22, 0.72, ndl);
  float scatter = smoothstep(-0.42, 0.12, ndl) * (1.0 - lit);
  vec3 skyWash = mix(uHorizonColor, uZenithColor, 0.58);
  vec3 planetCol = texCol * (0.04 + 0.96 * lit) + uSunGlowColor * scatter * 0.16;

  // Atmospheric veil blends Polyphemus softly behind foreground sky & drifting clouds
  float cloudWisp = noise2(vUv * vec2(6.5, 4.2) + vec2(uTime * 0.008, -uTime * 0.003));
  float veilAmt = clamp(uVeil + smoothstep(0.42, 0.85, cloudWisp) * (0.20 - 0.12 * uNightMask), 0.0, 0.88);
  planetCol = mix(planetCol, skyWash, veilAmt * 0.72);

  // Dark side melts gently into sky dome color so crescent gas giant feels truly colossal in daytime!
  float alpha = mix(0.28 + 0.72 * lit, 0.62 + 0.38 * lit, uNightMask) * uOpacity;
  gl_FragColor = vec4(planetCol, clamp(alpha, 0.0, 1.0));
}
`;

const RING_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldOffset;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec4 center = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vWorldOffset = wp.xyz - center.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const RING_FRAG = /* glsl */ `
uniform sampler2D uRingMap;
uniform vec3 uSunDir;
uniform vec3 uHorizonColor;
uniform vec3 uZenithColor;
uniform float uPlanetRadius;
uniform float uVeil;
uniform float uOpacity;
uniform float uNightMask;

varying vec2 vUv;
varying vec3 vWorldOffset;

void main() {
  vec4 tex = texture2D(uRingMap, vUv);
  if (tex.a < 0.01) discard;

  // Accurate cylindrical planetary shadow cast by Polyphemus onto far side of rings
  vec3 L = normalize(uSunDir);
  float along = dot(vWorldOffset, -L);
  float shadow = 1.0;
  if (along > 0.0) {
    vec3 perp = vWorldOffset - (-L) * along;
    float s = smoothstep(uPlanetRadius * 0.88, uPlanetRadius * 1.10, length(perp));
    shadow = mix(0.22 + 0.14 * uNightMask, 1.0, s);
  }

  vec3 skyWash = mix(uHorizonColor, uZenithColor, 0.55);
  vec3 col = mix(tex.rgb * shadow, skyWash, uVeil * 0.58);
  float alpha = tex.a * (0.36 + 0.44 * shadow) * uOpacity * mix(0.68, 0.94, uNightMask);
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
}
`;

const GODRAY_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mv.xyz;
  vNormalView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mv;
}
`;

const GODRAY_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uPhase;
uniform vec3 uRayColor;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;

void main() {
  // Soft top & bottom fade (never hard cut edges)
  float vert = smoothstep(0.0, 0.30, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
  // Soft edge grazing fade so cones/planes never show polygonal silhouettes
  float edge = pow(max(abs(dot(normalize(vNormalView), normalize(vViewPos))), 0.0001), 1.45);
  // Undulating water-ripple shafts along circumference
  float streaks = 0.55 + 0.45 * sin(vUv.x * 25.1327 + uTime * 0.9 + uPhase);
  float shimmer = 0.72 + 0.28 * sin(uTime * 1.45 + uPhase * 2.1);
  float alpha = vert * edge * streaks * shimmer * uOpacity;
  gl_FragColor = vec4(uRayColor * alpha, alpha);
}
`;

function createPolyphemusTexture() {
  const w = 512;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, "#7b8eb8");
  grad.addColorStop(0.14, "#b2a7c8");
  grad.addColorStop(0.28, "#e6c3ab");
  grad.addColorStop(0.42, "#f0dac6");
  grad.addColorStop(0.54, "#c89f96");
  grad.addColorStop(0.67, "#9bb2cc");
  grad.addColorStop(0.80, "#dcbba4");
  grad.addColorStop(0.92, "#9a95bc");
  grad.addColorStop(1.0, "#6d7fa8");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle flowing equatorial gas bands
  const bandPalette = [
    "rgba(244, 214, 190, 0.28)",
    "rgba(130, 152, 196, 0.24)",
    "rgba(218, 166, 150, 0.26)",
    "rgba(186, 168, 206, 0.22)",
    "rgba(255, 236, 214, 0.20)",
  ];
  for (let i = 0; i < 42; i++) {
    const y = (i / 42) * h;
    const bh = 3 + ((i * 19) % 11);
    ctx.fillStyle = bandPalette[i % bandPalette.length];
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= w; x += 16) {
      const wave = Math.sin((x / w) * Math.PI * 2 * (1 + (i % 3)) + i * 1.1) * (1.5 + (i % 4) * 0.6);
      ctx.lineTo(x, y + wave);
    }
    ctx.lineTo(w, y + bh);
    ctx.lineTo(0, y + bh);
    ctx.closePath();
    ctx.fill();
  }

  // Soft swirling storm ovals
  const storms = [
    { x: 165, y: 142, rx: 32, ry: 12, c: "rgba(232, 164, 140, 0.42)" },
    { x: 345, y: 98, rx: 22, ry: 9, c: "rgba(184, 204, 230, 0.34)" },
    { x: 255, y: 175, rx: 19, ry: 7, c: "rgba(242, 224, 210, 0.30)" },
  ];
  for (const s of storms) {
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.fillStyle = s.c;
    ctx.beginPath();
    ctx.ellipse(0, 0, s.rx, s.ry, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 244, 232, 0.25)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function createRingTexture() {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const cx = size * 0.5;
  const cy = size * 0.5;
  ctx.clearRect(0, 0, size, size);

  const rInner = size * 0.24;
  const rOuter = size * 0.49;

  for (let r = rInner; r < rOuter; r += 1) {
    const t = (r - rInner) / (rOuter - rInner);
    const fine = 0.55 + 0.45 * Math.sin(t * 78.0) * Math.cos(t * 29.0);
    const cassini = Math.abs(t - 0.58) < 0.035 ? 0.14 : 1.0;
    const encke = Math.abs(t - 0.84) < 0.015 ? 0.22 : 1.0;
    const edgeFade = Math.sin(Math.min(1, t / 0.12) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - t) / 0.15) * Math.PI * 0.5);
    const alpha = Math.max(0, Math.min(1, edgeFade * fine * cassini * encke * 0.72));

    const rr = Math.round(212 + 30 * Math.sin(t * 9.0));
    const gg = Math.round(196 + 24 * Math.sin(t * 7.0 + 0.8));
    const bb = Math.round(218 - 18 * Math.sin(t * 5.0));

    ctx.strokeStyle = `rgba(${rr}, ${gg}, ${bb}, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class OceanWorld {
  constructor(scene, tier = "balanced") {
    this.scene = scene;
    this.tier = tier;
    this.oceanSize = 960;
    this.oceanSegs = tier === "high" ? 148 : 96;
    this.gridStep = this.oceanSize / this.oceanSegs;
    this.currentAtmo = STAGE_ATMOSPHERE.metkayina;
    this.seabedDepth = -5.4;
    this.rayAlpha = 0.0;

    this._buildSkyDome();
    this._buildPolyphemus();
    this._buildSeabed();
    this._buildOcean();
    this._buildGodRays();

    this.setStage({ seabedDepth: -5.4, waveAmp: 0.72 }, STAGE_ATMOSPHERE.metkayina);
  }

  _buildSkyDome() {
    const geo = new THREE.SphereGeometry(960, 32, 20);
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.42, 0.21, -0.88).normalize() },
        uHorizonColor: { value: new THREE.Color("#edd3b8") },
        uZenithColor: { value: new THREE.Color("#487fa6") },
        uFogColor: { value: new THREE.Color("#edd3b8") },
        uSunGlowColor: { value: new THREE.Color("#ffbe76") },
        uCloudTint: { value: new THREE.Color("#ffdfc0") },
        uCloudCover: { value: 0.5 },
        uStarIntensity: { value: 0.0 },
      },
    });
    this.skyMesh = new THREE.Mesh(geo, this.skyMat);
    this.skyMesh.name = "SkyDome";
    this.skyMesh.renderOrder = -10;
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);
  }

  _buildPolyphemus() {
    this.celestialGroup = new THREE.Group();
    this.celestialGroup.name = "PolyphemusSystem";
    this.celestialGroup.frustumCulled = false;

    const planetRadius = 112;
    this.polyphemusOffset = new THREE.Vector3(-355, 228, -640);

    this.polyphemusPivot = new THREE.Group();
    this.polyphemusPivot.position.copy(this.polyphemusOffset);
    this.polyphemusPivot.rotation.set(0.32, -0.25, 0.44);

    this.polyphemusTex = createPolyphemusTexture();
    this.ringTex = createRingTexture();

    const planetGeo = new THREE.SphereGeometry(planetRadius, 40, 28);
    this.polyphemusMat = new THREE.ShaderMaterial({
      vertexShader: POLYPHEMUS_VERT,
      fragmentShader: POLYPHEMUS_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uMap: { value: this.polyphemusTex },
        uSunDir: { value: new THREE.Vector3(0.42, 0.21, -0.88).normalize() },
        uHorizonColor: { value: new THREE.Color("#edd3b8") },
        uZenithColor: { value: new THREE.Color("#487fa6") },
        uSunGlowColor: { value: new THREE.Color("#ffbe76") },
        uTime: { value: 0 },
        uVeil: { value: 0.42 },
        uOpacity: { value: 0.85 },
        uNightMask: { value: 0.0 },
      },
    });
    this.polyphemusMesh = new THREE.Mesh(planetGeo, this.polyphemusMat);
    this.polyphemusMesh.renderOrder = -9;
    this.polyphemusMesh.frustumCulled = false;
    this.polyphemusPivot.add(this.polyphemusMesh);

    // Concentric translucent ring plane tilted dramatically around Polyphemus
    const ringGeo = new THREE.PlaneGeometry(planetRadius * 4.45, planetRadius * 4.45, 1, 1);
    ringGeo.rotateX(-Math.PI * 0.5);
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: RING_VERT,
      fragmentShader: RING_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
      uniforms: {
        uRingMap: { value: this.ringTex },
        uSunDir: { value: new THREE.Vector3(0.42, 0.21, -0.88).normalize() },
        uHorizonColor: { value: new THREE.Color("#edd3b8") },
        uZenithColor: { value: new THREE.Color("#487fa6") },
        uPlanetRadius: { value: planetRadius },
        uVeil: { value: 0.42 },
        uOpacity: { value: 0.85 },
        uNightMask: { value: 0.0 },
      },
    });
    this.ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
    this.ringMesh.renderOrder = -9;
    this.ringMesh.frustumCulled = false;
    this.polyphemusPivot.add(this.ringMesh);

    // Small crescent companion moon beside Polyphemus
    const moonGeo = new THREE.SphereGeometry(20, 22, 16);
    this.moonMat = new THREE.ShaderMaterial({
      vertexShader: POLYPHEMUS_VERT,
      fragmentShader: POLYPHEMUS_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uMap: { value: this.polyphemusTex },
        uSunDir: { value: new THREE.Vector3(0.42, 0.21, -0.88).normalize() },
        uHorizonColor: { value: new THREE.Color("#edd3b8") },
        uZenithColor: { value: new THREE.Color("#487fa6") },
        uSunGlowColor: { value: new THREE.Color("#ffe5c8") },
        uTime: { value: 12.0 },
        uVeil: { value: 0.36 },
        uOpacity: { value: 0.78 },
        uNightMask: { value: 0.0 },
      },
    });
    this.moonMesh = new THREE.Mesh(moonGeo, this.moonMat);
    this.moonMesh.position.set(172, 68, -42);
    this.moonMesh.renderOrder = -9;
    this.moonMesh.frustumCulled = false;
    this.polyphemusPivot.add(this.moonMesh);

    this.celestialGroup.add(this.polyphemusPivot);
    this.scene.add(this.celestialGroup);
  }

  _buildSeabed() {
    const texLoader = new THREE.TextureLoader();
    const setupMap = (url, isColor) => {
      const tex = texLoader.load(url, undefined, undefined, () => {});
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(28, 86);
      tex.anisotropy = 4;
      tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return tex;
    };

    const albedo = setupMap("./textures/coral_ground_albedo.jpg", true);
    const normal = setupMap("./textures/coral_ground_normal.jpg", false);
    const rough = setupMap("./textures/coral_ground_rough.jpg", false);

    // Centered 1100x1100m seabed covering the full 360° open-ocean arena with zero edge seams
    albedo.repeat.set(48, 48);
    normal.repeat.set(48, 48);
    rough.repeat.set(48, 48);
    const bedSeg = this.tier === "high" ? 80 : 64;
    const geo = new THREE.PlaneGeometry(1100, 1100, bedSeg, bedSeg);
    geo.rotateX(-Math.PI * 0.5);
    this.seabedGeo = geo;

    this.seabedMat = new THREE.MeshStandardMaterial({
      map: albedo,
      normalMap: normal,
      roughnessMap: rough,
      roughness: 0.92,
      metalness: 0.02,
      vertexColors: true,
      color: new THREE.Color("#d8eee9"),
      emissive: new THREE.Color("#0e555e"),
      emissiveIntensity: 0.24,
      side: THREE.FrontSide,
    });

    this.seabedMesh = new THREE.Mesh(geo, this.seabedMat);
    this.seabedMesh.name = "CoralSeabed";
    this.seabedMesh.receiveShadow = true;
    this.seabedMesh.castShadow = false;
    this.seabedMesh.renderOrder = 0;
    this.scene.add(this.seabedMesh);
  }

  _updateSeabedGeometry(baseDepth, atmo) {
    const pos = this.seabedGeo.attributes.position;
    let colorAttr = this.seabedGeo.attributes.color;
    if (!colorAttr) {
      colorAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
      this.seabedGeo.setAttribute("color", colorAttr);
    }

    const nightBio = atmo ? atmo.bioGlow : 0;
    const tmp = new THREE.Color();
    const shallowSand = new THREE.Color(nightBio > 0.5 ? "#1c7b90" : "#c8d9bf");
    const coralPatch = new THREE.Color(nightBio > 0.5 ? "#26a8b8" : "#c4a382");
    const deepFloor = new THREE.Color(nightBio > 0.5 ? "#08293b" : "#1c606d");

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      const wy = sampleSeabedY(wx, wz, baseDepth);
      pos.setY(i, wy);

      const tDepth = THREE.MathUtils.clamp((-wy - 2.6) / 11.5, 0, 1);
      const patch = 0.5 + 0.5 * Math.sin(wx * 0.14 + wz * 0.08) * Math.cos(wx * 0.07 - wz * 0.11);
      tmp.copy(shallowSand).lerp(coralPatch, patch * 0.55).lerp(deepFloor, tDepth);
      colorAttr.setXYZ(i, tmp.r, tmp.g, tmp.b);
    }

    pos.needsUpdate = true;
    colorAttr.needsUpdate = true;
    this.seabedGeo.computeVertexNormals();
    this.seabedGeo.computeBoundingSphere();
  }

  _buildOcean() {
    const texLoader = new THREE.TextureLoader();
    this.waterNormalTex = texLoader.load("./textures/waternormals.jpg");
    this.waterNormalTex.wrapS = THREE.RepeatWrapping;
    this.waterNormalTex.wrapT = THREE.RepeatWrapping;
    this.waterNormalTex.anisotropy = 4;

    const islandSlots = [];
    for (let i = 0; i < 16; i++) islandSlots.push(new THREE.Vector4(9999, 9999, 1, 0));

    const geo = new THREE.PlaneGeometry(
      this.oceanSize,
      this.oceanSize,
      this.oceanSegs,
      this.oceanSegs
    );
    geo.rotateX(-Math.PI * 0.5);

    this.oceanMat = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: false,
      uniforms: {
        uTime: { value: 0 },
        uWaveAmp: { value: 0.72 },
        uSeabedDepth: { value: -5.4 },
        uCameraBelow: { value: 0.0 },
        uFogDensity: { value: 0.00145 },
        uUnderwaterDensity: { value: 0.032 },
        uBioGlow: { value: 0.05 },
        uFoamBoost: { value: 0.0 },
        uStarIntensity: { value: 0.0 },
        uSunDir: { value: new THREE.Vector3(0.45, 0.36, -0.82).normalize() },
        uSunColor: { value: new THREE.Color("#fff0d0") },
        uSunGlowColor: { value: new THREE.Color("#ffcb74") },
        uHorizonColor: { value: new THREE.Color("#9fdaf0") },
        uZenithColor: { value: new THREE.Color("#1464b8") },
        uFogColor: { value: new THREE.Color("#9ad4ea") },
        uWaterShallow: { value: new THREE.Color("#0ab8b8") },
        uWaterDeep: { value: new THREE.Color("#021d38") },
        uWaterScatter: { value: new THREE.Color("#16e4cc") },
        uUnderwaterFog: { value: new THREE.Color("#09768e") },
        uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
        uPlayerDir: { value: new THREE.Vector2(0, -1) },
        uPlayerSpeed: { value: 0.0 },
        uPlayerContact: { value: 0.0 },
        uNormalMap: { value: this.waterNormalTex },
        uIslandCount: { value: 0 },
        uIslands: { value: islandSlots },
      },
    });

    this.oceanMesh = new THREE.Mesh(geo, this.oceanMat);
    this.oceanMesh.name = "TidebreakerOcean";
    this.oceanMesh.renderOrder = -1;
    this.oceanMesh.frustumCulled = false;
    this.scene.add(this.oceanMesh);
  }

  _buildGodRays() {
    this.godRayGroup = new THREE.Group();
    this.godRayGroup.name = "UnderwaterGodRays";
    this.godRayGroup.visible = false;
    this.rayMaterials = [];

    const specs = [
      { x: -7, z: -12, top: 0.7, bot: 3.4, h: 12.5, phase: 0.0 },
      { x: 5, z: -15, top: 0.9, bot: 3.9, h: 13.0, phase: 1.4 },
      { x: -1, z: -22, top: 1.1, bot: 4.8, h: 14.0, phase: 2.8 },
      { x: 11, z: -24, top: 0.8, bot: 4.0, h: 13.2, phase: 4.1 },
      { x: -13, z: -21, top: 0.8, bot: 3.8, h: 12.8, phase: 5.2 },
      { x: 14, z: -5, top: 0.8, bot: 3.5, h: 12.0, phase: 0.7 },
      { x: -15, z: -2, top: 0.9, bot: 3.8, h: 12.4, phase: 3.5 },
      { x: 3, z: 14, top: 0.9, bot: 3.9, h: 12.8, phase: 2.1 },
    ];

    this.rayMeshes = [];
    for (const s of specs) {
      const geo = new THREE.CylinderGeometry(s.top, s.bot, s.h, 14, 1, true);
      // Shift geometry down so local origin sits at the top mouth below water surface
      geo.translate(0, -s.h * 0.5, 0);
      const mat = new THREE.ShaderMaterial({
        vertexShader: GODRAY_VERT,
        fragmentShader: GODRAY_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0.0 },
          uPhase: { value: s.phase },
          uRayColor: { value: new THREE.Color("#56f0ea") },
        },
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(s.x, -0.35, s.z);
      mesh.renderOrder = 1;
      mesh.frustumCulled = false;
      this.godRayGroup.add(mesh);
      this.rayMeshes.push(mesh);
      this.rayMaterials.push(mat);
    }

    this.scene.add(this.godRayGroup);
  }

  setStage(stageSpec, atmo) {
    const a = atmo || STAGE_ATMOSPHERE.metkayina;
    this.currentAtmo = a;
    this.seabedDepth = stageSpec && typeof stageSpec.seabedDepth === "number" ? stageSpec.seabedDepth : -5.4;

    const sunVec = new THREE.Vector3(a.sunDir[0], a.sunDir[1], a.sunDir[2]).normalize();
    const isSquall = stageSpec && stageSpec.id === "maelstrom";

    // Sky uniforms
    const su = this.skyMat.uniforms;
    su.uSunDir.value.copy(sunVec);
    su.uHorizonColor.value.set(a.horizonColor);
    su.uZenithColor.value.set(a.zenithColor);
    su.uFogColor.value.set(a.fogColor);
    su.uSunGlowColor.value.set(a.sunGlowColor);
    su.uCloudTint.value.set(a.cloudTint);
    su.uCloudCover.value = a.cloudCover;
    su.uStarIntensity.value = a.starIntensity;

    // Ocean uniforms
    const ou = this.oceanMat.uniforms;
    ou.uWaveAmp.value = stageSpec && typeof stageSpec.waveAmp === "number" ? stageSpec.waveAmp : 0.72;
    ou.uSeabedDepth.value = this.seabedDepth;
    ou.uFogDensity.value = a.fogDensity;
    ou.uUnderwaterDensity.value = a.underwaterDensity;
    ou.uBioGlow.value = a.bioGlow;
    ou.uFoamBoost.value = isSquall ? 0.65 : 0.0;
    ou.uStarIntensity.value = a.starIntensity;
    ou.uSunDir.value.copy(sunVec);
    ou.uSunColor.value.set(a.sunColor);
    ou.uSunGlowColor.value.set(a.sunGlowColor);
    ou.uHorizonColor.value.set(a.horizonColor);
    ou.uZenithColor.value.set(a.zenithColor);
    ou.uFogColor.value.set(a.fogColor);
    ou.uWaterShallow.value.set(a.waterShallow);
    ou.uWaterDeep.value.set(a.waterDeep);
    ou.uWaterScatter.value.set(a.waterScatter);
    ou.uUnderwaterFog.value.set(a.underwaterFog);

    // Populate island shoreline surf colliders for animated breaking coastal foam!
    const isls = (stageSpec && Array.isArray(stageSpec.islands)) ? stageSpec.islands : [];
    const count = Math.min(16, isls.length);
    ou.uIslandCount.value = count;
    const arr = ou.uIslands.value;
    for (let i = 0; i < 16; i++) {
      if (i < count) {
        arr[i].set(isls[i].x, isls[i].z, isls[i].radius, 0);
      } else {
        arr[i].set(9999, 9999, 1, 0);
      }
    }

    // Twin moons visible only on Glowtide Night (no ringed gas giant)
    const showMoons = !!a.showTwinMoons;
    this.celestialGroup.visible = showMoons;
    this.ringMesh.visible = false;
    if (showMoons) {
      this.polyphemusOffset.set(-290, 235, -620);
      this.polyphemusPivot.position.copy(this.polyphemusOffset);
      this.polyphemusMesh.scale.setScalar(0.42);
    }
    const veil = 0.14;
    const polyOpacity = 0.92;
    for (const m of [this.polyphemusMat, this.moonMat]) {
      m.uniforms.uSunDir.value.copy(sunVec);
      m.uniforms.uHorizonColor.value.set(a.horizonColor);
      m.uniforms.uZenithColor.value.set(a.zenithColor);
      m.uniforms.uSunGlowColor.value.set(a.sunGlowColor);
      m.uniforms.uVeil.value = veil;
      m.uniforms.uOpacity.value = polyOpacity;
      m.uniforms.uNightMask.value = a.starIntensity;
    }

    // Seabed reef brightness & emissive glow
    this._updateSeabedGeometry(this.seabedDepth, a);
    this.seabedMat.emissive.set(a.starIntensity > 0.5 ? "#0b4f66" : "#0e5a63");
    this.seabedMat.emissiveIntensity = a.starIntensity > 0.5 ? 0.40 : 0.24;

    // God-ray tint & individual shaft slant along sun direction
    const rayTint = a.starIntensity > 0.5 ? "#3ee6f5" : isSquall ? "#9ee0ea" : "#6df2e2";
    for (const rm of this.rayMaterials) {
      rm.uniforms.uRayColor.value.set(rayTint);
    }
    for (const mesh of this.rayMeshes) {
      mesh.rotation.set(sunVec.z * 0.24, 0, -sunVec.x * 0.28);
    }
  }

  update(time, camera, player, waveAmp, underwater) {
    this.skyMat.uniforms.uTime.value = time;
    this.oceanMat.uniforms.uTime.value = time;
    this.polyphemusMat.uniforms.uTime.value = time;
    this.moonMat.uniforms.uTime.value = time + 12.0;

    if (typeof waveAmp === "number") {
      this.oceanMat.uniforms.uWaveAmp.value = waveAmp;
    }

    const isBelow = !!underwater;
    this.oceanMat.uniforms.uCameraBelow.value = isBelow ? 1.0 : 0.0;
    this.celestialGroup.visible = !isBelow && Boolean(this.currentAtmo && this.currentAtmo.showTwinMoons);
    this.skyMesh.visible = !isBelow;

    // Seamless underwater fog transition (eliminates bright horizon strip underwater!)
    if (this.scene && this.scene.fog && this.scene.fog.isFogExp2 && this.currentAtmo) {
      if (isBelow) {
        this.scene.fog.color.set(this.currentAtmo.underwaterFog);
        this.scene.fog.density = this.currentAtmo.underwaterDensity * 0.88;
        if (this.scene.background && this.scene.background.isColor) {
          this.scene.background.set(this.currentAtmo.underwaterFog);
        }
      } else {
        this.scene.fog.color.set(this.currentAtmo.fogColor);
        this.scene.fog.density = this.currentAtmo.fogDensity;
        if (this.scene.background && this.scene.background.isColor) {
          this.scene.background.set(this.currentAtmo.fogColor);
        }
      }
    }

    if (player) {
      this.oceanMat.uniforms.uPlayerPos.value.set(player.x || 0, player.y || 0, player.z || 0);
      const yaw = player.yaw || 0;
      this.oceanMat.uniforms.uPlayerDir.value.set(-Math.sin(yaw), -Math.cos(yaw));
      this.oceanMat.uniforms.uPlayerSpeed.value = player.speed || 0;
      this.oceanMat.uniforms.uPlayerContact.value = isBelow ? 0.0 : (player.surfContact ?? 0.0);
    }

    if (camera) {
      const cx = camera.position.x;
      const cz = camera.position.z;

      // Anchor sky dome & Polyphemus to camera XZ so celestial background stays infinitely distant
      this.skyMesh.position.set(cx, 0, cz);
      this.celestialGroup.position.set(cx, 0, cz);

      // Snap ocean grid to exact vertex step so waves never shimmer/crawl under motion
      const snapX = Math.round(cx / this.gridStep) * this.gridStep;
      const snapZ = Math.round(cz / this.gridStep) * this.gridStep;
      this.oceanMesh.position.set(snapX, 0, snapZ);

      // Position god-ray cluster smoothly around underwater camera
      this.godRayGroup.position.set(cx, 0, cz);
    }

    // Smooth underwater volumetric sunbeam fade
    const targetRay = isBelow ? 0.22 : 0.0;
    this.rayAlpha += (targetRay - this.rayAlpha) * 0.14;
    if (this.rayAlpha > 0.005) {
      this.godRayGroup.visible = true;
      for (const rm of this.rayMaterials) {
        rm.uniforms.uTime.value = time;
        rm.uniforms.uOpacity.value = this.rayAlpha;
      }
    } else {
      this.godRayGroup.visible = false;
    }
  }

  getOceanMesh() {
    return this.oceanMesh;
  }

  dispose() {
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
    this.polyphemusMesh.geometry.dispose();
    this.polyphemusMat.dispose();
    this.ringMesh.geometry.dispose();
    this.ringMat.dispose();
    this.moonMesh.geometry.dispose();
    this.moonMat.dispose();
    this.polyphemusTex.dispose();
    this.ringTex.dispose();
    this.seabedGeo.dispose();
    this.seabedMat.map?.dispose();
    this.seabedMat.normalMap?.dispose();
    this.seabedMat.roughnessMap?.dispose();
    this.seabedMat.dispose();
    this.oceanMesh.geometry.dispose();
    this.oceanMat.dispose();
    for (const child of this.godRayGroup.children) {
      child.geometry?.dispose();
      child.material?.dispose();
    }
  }
}
