/**
 * Pooled atmospheric water VFX & bioluminescence for AWA'ATLU: Reef of the Pandoran Tide.
 *
 * Visual design rules:
 * - Soft feathered noise-eroded radial CanvasTextures (zero harsh square points or solid white discs).
 * - Per-particle random rotation + soft camera-near fade so plumes look like sunlit mist curtains
 *   and fine airborne droplets slicing off the Skimwing's wingtips.
 * - Normal blending for translucent sunlit spray/mist/wake (never clips sky to flat white);
 *   additive blending strictly for shimmering gate/pearl sparkles and bioluminescent plankton.
 * - Exact Gerstner wave height sampling for the hull V-wake so foam hugs the ocean surface.
 */

import * as THREE from "three";
import { sampleWaveHeight } from "../sim/WaveField.js";

const STAGE_PALETTES = {
  metkayina: {
    mistTint: new THREE.Color("#fff0d8"),
    mistEdge: new THREE.Color("#ffd9a8"),
    dropTint: new THREE.Color("#fff9ee"),
    wakeTint: new THREE.Color("#eef8f7"),
    wakeEdge: new THREE.Color("#ffe5be"),
    sparkleA: new THREE.Color("#63f2ff"),
    sparkleB: new THREE.Color("#ffdc7d"),
    bubbleTint: new THREE.Color("#d8fbff"),
    planktonA: new THREE.Color("#45f2ff"),
    planktonB: new THREE.Color("#88ffe0"),
    mistAlpha: 0.44,
    dropAlpha: 0.78,
    surfacePlankton: 0.14,
  },
  maelstrom: {
    mistTint: new THREE.Color("#e8f4fc"),
    mistEdge: new THREE.Color("#a8cadb"),
    dropTint: new THREE.Color("#f5fbff"),
    wakeTint: new THREE.Color("#e2f1f8"),
    wakeEdge: new THREE.Color("#9ec2d4"),
    sparkleA: new THREE.Color("#7ceaff"),
    sparkleB: new THREE.Color("#fff0b5"),
    bubbleTint: new THREE.Color("#d2f4ff"),
    planktonA: new THREE.Color("#47e4f8"),
    planktonB: new THREE.Color("#a6f7ff"),
    mistAlpha: 0.50,
    dropAlpha: 0.84,
    surfacePlankton: 0.10,
  },
  ancestors: {
    mistTint: new THREE.Color("#a6f7ff"),
    mistEdge: new THREE.Color("#26c7e8"),
    dropTint: new THREE.Color("#d9ffff"),
    wakeTint: new THREE.Color("#82f0ff"),
    wakeEdge: new THREE.Color("#1bb8e0"),
    sparkleA: new THREE.Color("#3cfaff"),
    sparkleB: new THREE.Color("#c49eff"),
    bubbleTint: new THREE.Color("#9ef8ff"),
    planktonA: new THREE.Color("#34f7ff"),
    planktonB: new THREE.Color("#6dffd2"),
    mistAlpha: 0.46,
    dropAlpha: 0.82,
    surfacePlankton: 0.92,
  },
  endless: {
    mistTint: new THREE.Color("#fff0d8"),
    mistEdge: new THREE.Color("#ffd9a8"),
    dropTint: new THREE.Color("#fff9ee"),
    wakeTint: new THREE.Color("#eef8f7"),
    wakeEdge: new THREE.Color("#ffe5be"),
    sparkleA: new THREE.Color("#63f2ff"),
    sparkleB: new THREE.Color("#ffdc7d"),
    bubbleTint: new THREE.Color("#d8fbff"),
    planktonA: new THREE.Color("#45f2ff"),
    planktonB: new THREE.Color("#88ffe0"),
    mistAlpha: 0.44,
    dropAlpha: 0.78,
    surfacePlankton: 0.18,
  },
};

const SPRITE_VERTEX_SHADER = `
attribute float aSize;
attribute float aAlpha;
attribute float aRot;
attribute vec3 aColor;

uniform float uPixelRatio;
uniform float uMaxSize;
uniform float uNearFadeStart;
uniform float uNearFadeEnd;

varying float vAlpha;
varying float vRot;
varying vec3 vColor;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float dist = max(0.05, -mvPosition.z);

  float nearFade = smoothstep(uNearFadeStart, uNearFadeEnd, dist);
  vAlpha = aAlpha * nearFade;
  vRot = aRot;
  vColor = aColor;

  gl_PointSize = clamp(aSize * uPixelRatio * (320.0 / dist), 1.0, uMaxSize);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const SPRITE_FRAGMENT_SHADER = `
uniform sampler2D uMap;
uniform float uOpacity;
uniform float uSoftness;

varying float vAlpha;
varying float vRot;
varying vec3 vColor;

void main() {
  vec2 centered = gl_PointCoord - 0.5;
  float s = sin(vRot);
  float c = cos(vRot);
  vec2 ruv = mat2(c, -s, s, c) * centered + 0.5;

  // Guard edges after rotation so wrapped texels never bleed corners
  float edgeMask = 1.0 - smoothstep(0.42, 0.50, length(centered));
  vec4 tex = texture2D(uMap, ruv);
  float alpha = tex.a * edgeMask * vAlpha * uOpacity;
  if (alpha < 0.004) discard;

  vec3 col = vColor * mix(vec3(1.0), tex.rgb, uSoftness);
  gl_FragColor = vec4(col, alpha);
}
`;

function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x, y) {
  let v = 0.0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < 4; i++) {
    v += amp * valueNoise2(x * freq, y * freq);
    freq *= 2.04;
    amp *= 0.5;
  }
  return v;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

/**
 * Generates a soft feathered, FBM noise-eroded mist/spray puff CanvasTexture.
 */
function createMistTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / (size - 1)) * 2.0 - 1.0;
      const v = (y / (size - 1)) * 2.0 - 1.0;
      const r = Math.hypot(u, v);

      // Multi-octave wisp erosion breaks any hint of circular disc silhouette
      const n1 = fbm2(u * 2.4 + 4.3, v * 2.4 - 1.9);
      const n2 = fbm2(u * 5.2 - 2.1, v * 5.2 + 6.7);
      const warpR = r + (n1 - 0.5) * 0.42 + (n2 - 0.5) * 0.16;

      const radial = 1.0 - smoothstep(0.06, 0.90, warpR);
      const core = Math.pow(Math.max(radial, 0.0), 1.45);
      const wisp = smoothstep(0.20, 0.86, n1 * 0.68 + n2 * 0.32 + (1.0 - r) * 0.25);
      const a = Math.max(0.0, Math.min(1.0, core * (0.45 + 0.72 * wisp) * (1.0 - smoothstep(0.76, 1.0, r))));

      // Subtle brighter core shading so overlapping puffs retain airy volume
      const shade = 0.82 + 0.18 * (1.0 - smoothstep(0.0, 0.75, r));
      const idx = (y * size + x) * 4;
      d[idx] = Math.round(shade * 255);
      d[idx + 1] = Math.round(shade * 255);
      d[idx + 2] = Math.round(Math.min(1.0, shade * 1.02) * 255);
      d[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a delicate cluster of scattered sunlit airborne droplets.
 * Gives fast wingtip spray fans natural speckled crispness instead of cotton puffs.
 */
function createDropletClusterTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);

  // Subtle airy mist veil linking the scattered micro-droplets
  const veil = ctx.createRadialGradient(64, 64, 2, 64, 64, 54);
  veil.addColorStop(0.0, "rgba(255,255,255,0.22)");
  veil.addColorStop(0.45, "rgba(255,255,255,0.08)");
  veil.addColorStop(1.0, "rgba(255,255,255,0.0)");
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, size, size);

  // Deterministic pseudo-random scatter of feathery fine droplets
  let seed = 9187;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 42; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.72) * 44;
    const cx = 64 + Math.cos(ang) * rad;
    const cy = 64 + Math.sin(ang) * rad;
    const r = (1.6 + rand() * 4.4) * (1.0 - (rad / 64) * 0.45);
    const alpha = 0.28 + rand() * 0.62;
    const stretch = 1.0 + rand() * 0.85;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang + (rand() - 0.5) * 0.6);
    ctx.scale(stretch, 1.0);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0.0, `rgba(255,255,255,${alpha.toFixed(3)})`);
    g.addColorStop(0.48, `rgba(255,255,255,${(alpha * 0.42).toFixed(3)})`);
    g.addColorStop(1.0, "rgba(255,255,255,0.0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a luminous feathered orb with airy 4-point glint for sparkles & bioluminescence.
 */
function createSparkleTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);

  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 58);
  glow.addColorStop(0.0, "rgba(255,255,255,1.0)");
  glow.addColorStop(0.14, "rgba(255,255,255,0.78)");
  glow.addColorStop(0.38, "rgba(255,255,255,0.22)");
  glow.addColorStop(0.72, "rgba(255,255,255,0.04)");
  glow.addColorStop(1.0, "rgba(255,255,255,0.0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // Very delicate diffraction rays
  for (let i = 0; i < 2; i++) {
    ctx.save();
    ctx.translate(64, 64);
    ctx.rotate((i * Math.PI) / 2);
    ctx.scale(1.0, 0.14);
    const ray = ctx.createRadialGradient(0, 0, 0, 0, 0, 52);
    ray.addColorStop(0.0, "rgba(255,255,255,0.55)");
    ray.addColorStop(0.45, "rgba(255,255,255,0.14)");
    ray.addColorStop(1.0, "rgba(255,255,255,0.0)");
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.arc(0, 0, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a delicate glassy underwater bubble ring with a soft curved specular glint.
 */
function createBubbleTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);

  const ring = ctx.createRadialGradient(32, 32, 10, 32, 32, 26);
  ring.addColorStop(0.0, "rgba(255,255,255,0.04)");
  ring.addColorStop(0.56, "rgba(255,255,255,0.14)");
  ring.addColorStop(0.76, "rgba(255,255,255,0.55)");
  ring.addColorStop(0.88, "rgba(255,255,255,0.22)");
  ring.addColorStop(1.0, "rgba(255,255,255,0.0)");
  ctx.fillStyle = ring;
  ctx.fillRect(0, 0, size, size);

  // Specular highlight dot on upper-left rim
  const spec = ctx.createRadialGradient(23, 21, 0, 23, 21, 7.5);
  spec.addColorStop(0.0, "rgba(255,255,255,0.92)");
  spec.addColorStop(0.5, "rgba(255,255,255,0.32)");
  spec.addColorStop(1.0, "rgba(255,255,255,0.0)");
  ctx.fillStyle = spec;
  ctx.fillRect(14, 12, 18, 18);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lightweight pre-allocated particle pool backed by a single THREE.Points draw call.
 */
class ParticlePool {
  constructor(count, texture, opts) {
    this.count = count;
    this.cursor = 0;

    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3);
    this.size = new Float32Array(count);
    this.baseSize = new Float32Array(count);
    this.growRate = new Float32Array(count);
    this.alpha = new Float32Array(count);
    this.peakAlpha = new Float32Array(count);
    this.rot = new Float32Array(count);
    this.rotSpeed = new Float32Array(count);
    this.age = new Float32Array(count);
    this.life = new Float32Array(count);
    this.gravity = new Float32Array(count);
    this.drag = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      this.age[i] = 999.0;
      this.life[i] = 0.0;
      this.alpha[i] = 0.0;
      this.pos[i * 3 + 1] = -9999.0;
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.colAttr = new THREE.BufferAttribute(this.col, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.size, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alpha, 1);
    this.rotAttr = new THREE.BufferAttribute(this.rot, 1);

    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.rotAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute("position", this.posAttr);
    this.geometry.setAttribute("aColor", this.colAttr);
    this.geometry.setAttribute("aSize", this.sizeAttr);
    this.geometry.setAttribute("aAlpha", this.alphaAttr);
    this.geometry.setAttribute("aRot", this.rotAttr);

    const pixelRatio = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: texture },
        uOpacity: { value: opts.opacity ?? 1.0 },
        uSoftness: { value: opts.softness ?? 0.6 },
        uPixelRatio: { value: pixelRatio },
        uMaxSize: { value: opts.maxSize ?? 110.0 },
        uNearFadeStart: { value: opts.nearFadeStart ?? 0.65 },
        uNearFadeEnd: { value: opts.nearFadeEnd ?? 2.3 },
      },
      vertexShader: SPRITE_VERTEX_SHADER,
      fragmentShader: SPRITE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: opts.blending ?? THREE.NormalBlending,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = opts.renderOrder ?? 12;
  }

  spawn(x, y, z, vx, vy, vz, size, grow, life, peakAlpha, r, g, b, gravity, drag, rotSpeed) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.count;

    const i3 = i * 3;
    this.pos[i3] = x;
    this.pos[i3 + 1] = y;
    this.pos[i3 + 2] = z;

    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;

    this.col[i3] = r;
    this.col[i3 + 1] = g;
    this.col[i3 + 2] = b;

    this.baseSize[i] = size;
    this.size[i] = size;
    this.growRate[i] = grow;
    this.peakAlpha[i] = peakAlpha;
    this.alpha[i] = 0.0;
    this.rot[i] = Math.random() * Math.PI * 2;
    this.rotSpeed[i] = rotSpeed;
    this.age[i] = 0.0;
    this.life[i] = life;
    this.gravity[i] = gravity;
    this.drag[i] = drag;
  }

  step(dt, fadeInFrac = 0.14) {
    const dampBase = Math.max(0.0, dt);
    for (let i = 0; i < this.count; i++) {
      const life = this.life[i];
      if (life <= 0.0) continue;

      const age = this.age[i] + dampBase;
      if (age >= life) {
        this.life[i] = 0.0;
        this.alpha[i] = 0.0;
        this.pos[i * 3 + 1] = -9999.0;
        continue;
      }

      this.age[i] = age;
      const t = age / life;
      const i3 = i * 3;

      const dFactor = Math.max(0.0, 1.0 - this.drag[i] * dampBase);
      this.vel[i3] *= dFactor;
      this.vel[i3 + 1] = this.vel[i3 + 1] * dFactor - this.gravity[i] * dampBase;
      this.vel[i3 + 2] *= dFactor;

      this.pos[i3] += this.vel[i3] * dampBase;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dampBase;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dampBase;

      this.rot[i] += this.rotSpeed[i] * dampBase;
      this.size[i] = this.baseSize[i] + this.growRate[i] * age;

      const fadeIn = smoothstep(0.0, fadeInFrac, t);
      const fadeOut = 1.0 - smoothstep(fadeInFrac + 0.08, 1.0, t);
      this.alpha[i] = this.peakAlpha[i] * fadeIn * Math.pow(Math.max(fadeOut, 0.0), 1.35);
    }
    this.markDirty();
  }

  markDirty() {
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.rotAttr.needsUpdate = true;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

export class ReefFX {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = "ReefFX";
    this.scene.add(this.group);

    this.stageId = "metkayina";
    this.palette = STAGE_PALETTES.metkayina;

    // Textures
    this.mistTex = createMistTexture();
    this.dropTex = createDropletClusterTexture();
    this.sparkleTex = createSparkleTexture();
    this.bubbleTex = createBubbleTexture();

    // 1. Wingtip Spray Curtains (crisp airborne droplets + light sunlit mist)
    this.wingMist = new ParticlePool(160, this.mistTex, {
      opacity: 0.58,
      softness: 0.72,
      maxSize: 46.0,
      nearFadeStart: 0.85,
      nearFadeEnd: 3.1,
      blending: THREE.NormalBlending,
      renderOrder: 14,
    });
    this.wingDrops = new ParticlePool(280, this.dropTex, {
      opacity: 1.0,
      softness: 0.45,
      maxSize: 56.0,
      nearFadeStart: 0.65,
      nearFadeEnd: 2.2,
      blending: THREE.NormalBlending,
      renderOrder: 15,
    });

    // 2. Hull V-Wake Mist (hugs wave surface behind Skimwing)
    this.wakeMist = new ParticlePool(120, this.mistTex, {
      opacity: 0.62,
      softness: 0.75,
      maxSize: 44.0,
      nearFadeStart: 0.9,
      nearFadeEnd: 2.8,
      blending: THREE.NormalBlending,
      renderOrder: 11,
    });

    // 3. Burst Splash Pool (jumps, landings, dive entry/exit, Tulkun massive breach plumes)
    this.splashMist = new ParticlePool(120, this.mistTex, {
      opacity: 0.68,
      softness: 0.7,
      maxSize: 68.0,
      nearFadeStart: 1.0,
      nearFadeEnd: 3.6,
      blending: THREE.NormalBlending,
      renderOrder: 13,
    });
    this.splashDrops = new ParticlePool(200, this.dropTex, {
      opacity: 1.0,
      softness: 0.4,
      maxSize: 62.0,
      nearFadeStart: 0.7,
      nearFadeEnd: 2.5,
      blending: THREE.NormalBlending,
      renderOrder: 16,
    });

    // 4. Gate / Pearl Sparkle Bursts (cyan/gold shimmering flecks)
    this.sparkles = new ParticlePool(120, this.sparkleTex, {
      opacity: 0.95,
      softness: 0.25,
      maxSize: 44.0,
      nearFadeStart: 0.4,
      nearFadeEnd: 1.6,
      blending: THREE.AdditiveBlending,
      renderOrder: 18,
    });

    // 5a. Underwater Rising Micro-Bubbles
    this.bubbles = new ParticlePool(120, this.bubbleTex, {
      opacity: 0.88,
      softness: 0.35,
      maxSize: 30.0,
      nearFadeStart: 0.35,
      nearFadeEnd: 1.4,
      blending: THREE.NormalBlending,
      renderOrder: 17,
    });

    // 5b. Ambient Bioluminescent Plankton (wraps smoothly around player!)
    this.planktonCount = 180;
    this._initPlankton();

    this.group.add(
      this.wakeMist.points,
      this.splashMist.points,
      this.wingMist.points,
      this.wingDrops.points,
      this.splashDrops.points,
      this.bubbles.points,
      this.sparkles.points,
      this.planktonPoints
    );

    // 6. Real Boat Explosion 3D Effects: Fireballs, Water Shockwave Rings, & Flying Debris Chunks!
    this.explosionGroup = new THREE.Group();
    this.group.add(this.explosionGroup);
    this._fireballs = [];
    this._shockRings = [];
    this._debris = [];
    this._debrisGeo = new THREE.BoxGeometry(0.55, 0.22, 1.15);
    this._debrisMat = new THREE.MeshStandardMaterial({
      color: 0x2b2420,
      emissive: 0xff5a12,
      emissiveIntensity: 0.75,
      roughness: 0.7,
      metalness: 0.4,
    });
    this._fireGeo = new THREE.SphereGeometry(1.0, 14, 10);
    this._ringGeo = new THREE.RingGeometry(0.72, 1.0, 32);
    this._ringGeo.rotateX(-Math.PI * 0.5);

    // Accumulators & transition state (zero per-frame heap churn)
    this._wingAcc = 0;
    this._wakeAcc = 0;
    this._bubbleAcc = 0;
    this._tulkunPlumeCooldown = 0;
    this._prevTulkunY = -14.0;
    this._prevInWater = false;
    this._prevAirborne = false;
    this._lensDropletAlpha = 0.0;
    this._dropletImpulse = 0.0;
    this._playerX = 0;
    this._playerY = 0;
    this._playerZ = 0;

    // Pre-allocated scratch vectors & colors
    this._tipL = new THREE.Vector3();
    this._tipR = new THREE.Vector3();
    this._tmpCol = new THREE.Color();

    this.setStage("metkayina");
  }

  _initPlankton() {
    const n = this.planktonCount;
    this.planktonOffsets = new Float32Array(n * 3);
    this.planktonPhase = new Float32Array(n);
    this.planktonSpeed = new Float32Array(n);
    this.planktonMix = new Float32Array(n);

    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const alpha = new Float32Array(n);
    const rot = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      this.planktonOffsets[i * 3] = (Math.random() - 0.5) * 44.0;
      this.planktonOffsets[i * 3 + 1] = -9.0 + Math.random() * 19.0;
      this.planktonOffsets[i * 3 + 2] = -28.0 + Math.random() * 44.0;
      this.planktonPhase[i] = Math.random() * Math.PI * 2.0;
      this.planktonSpeed[i] = 0.7 + Math.random() * 1.9;
      this.planktonMix[i] = Math.random();
      size[i] = 0.16 + Math.random() * 0.42;
      alpha[i] = 0.0;
      rot[i] = Math.random() * Math.PI * 2.0;
    }

    const geo = new THREE.BufferGeometry();
    this.planktonPosAttr = new THREE.BufferAttribute(pos, 3);
    this.planktonColAttr = new THREE.BufferAttribute(col, 3);
    this.planktonSizeAttr = new THREE.BufferAttribute(size, 1);
    this.planktonAlphaAttr = new THREE.BufferAttribute(alpha, 1);
    this.planktonRotAttr = new THREE.BufferAttribute(rot, 1);

    this.planktonPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.planktonColAttr.setUsage(THREE.DynamicDrawUsage);
    this.planktonAlphaAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute("position", this.planktonPosAttr);
    geo.setAttribute("aColor", this.planktonColAttr);
    geo.setAttribute("aSize", this.planktonSizeAttr);
    geo.setAttribute("aAlpha", this.planktonAlphaAttr);
    geo.setAttribute("aRot", this.planktonRotAttr);

    const pixelRatio = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.planktonMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.sparkleTex },
        uOpacity: { value: 0.92 },
        uSoftness: { value: 0.15 },
        uPixelRatio: { value: pixelRatio },
        uMaxSize: { value: 26.0 },
        uNearFadeStart: { value: 0.5 },
        uNearFadeEnd: { value: 2.0 },
      },
      vertexShader: SPRITE_VERTEX_SHADER,
      fragmentShader: SPRITE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });

    this.planktonGeo = geo;
    this.planktonPoints = new THREE.Points(geo, this.planktonMat);
    this.planktonPoints.frustumCulled = false;
    this.planktonPoints.renderOrder = 19;
  }

  setStage(stageId) {
    this.stageId = STAGE_PALETTES[stageId] ? stageId : "metkayina";
    this.palette = STAGE_PALETTES[this.stageId];
    this._prevTulkunY = -14.0;
    this._tulkunPlumeCooldown = 0.0;

    // Refresh ambient plankton colors to match the stage palette
    const colArr = this.planktonColAttr.array;
    const cA = this.palette.planktonA;
    const cB = this.palette.planktonB;
    for (let i = 0; i < this.planktonCount; i++) {
      const m = this.planktonMix[i];
      colArr[i * 3] = cA.r + (cB.r - cA.r) * m;
      colArr[i * 3 + 1] = cA.g + (cB.g - cA.g) * m;
      colArr[i * 3 + 2] = cA.b + (cB.b - cA.b) * m;
    }
    this.planktonColAttr.needsUpdate = true;
  }

  emitSplash(x, y, z, scale = 1.0) {
    const s = Math.max(0.35, Math.min(4.5, scale));
    const pal = this.palette;

    const mistCount = Math.round(14 * Math.min(s, 2.8));
    const dropCount = Math.round(24 * Math.min(s, 3.0));

    // Crown of feathered expanding mist plumes
    for (let i = 0; i < mistCount; i++) {
      const ang = (i / mistCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spd = (1.8 + Math.random() * 4.4) * s;
      const vy = (2.8 + Math.random() * 5.6) * Math.sqrt(s);
      const t = Math.random();
      const r = pal.mistTint.r + (pal.mistEdge.r - pal.mistTint.r) * t;
      const g = pal.mistTint.g + (pal.mistEdge.g - pal.mistTint.g) * t;
      const b = pal.mistTint.b + (pal.mistEdge.b - pal.mistTint.b) * t;

      this.splashMist.spawn(
        x + Math.cos(ang) * 0.65 * s,
        y + 0.15 + Math.random() * 0.35 * s,
        z + Math.sin(ang) * 0.65 * s,
        Math.cos(ang) * spd,
        vy,
        Math.sin(ang) * spd,
        (1.0 + Math.random() * 1.15) * s,
        (1.9 + Math.random() * 1.6) * s,
        0.58 + Math.random() * 0.48,
        pal.mistAlpha * (0.72 + Math.random() * 0.34),
        r,
        g,
        b,
        6.2,
        2.1,
        (Math.random() - 0.5) * 1.6
      );
    }

    // Crisp arcing fan of fine airborne water droplets
    for (let i = 0; i < dropCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (2.4 + Math.random() * 6.8) * s;
      const vy = (4.2 + Math.random() * 8.4) * Math.sqrt(s);
      const cMix = Math.random() * 0.35;
      const r = pal.dropTint.r * (1.0 - cMix) + pal.mistTint.r * cMix;
      const g = pal.dropTint.g * (1.0 - cMix) + pal.mistTint.g * cMix;
      const b = pal.dropTint.b * (1.0 - cMix) + pal.mistTint.b * cMix;

      this.splashDrops.spawn(
        x + Math.cos(ang) * 0.45 * s,
        y + 0.18 + Math.random() * 0.3 * s,
        z + Math.sin(ang) * 0.45 * s,
        Math.cos(ang) * spd,
        vy,
        Math.sin(ang) * spd,
        (0.55 + Math.random() * 0.85) * Math.min(s, 2.2),
        (0.75 + Math.random() * 0.6) * Math.min(s, 2.0),
        0.65 + Math.random() * 0.55,
        pal.dropAlpha * (0.68 + Math.random() * 0.32),
        r,
        g,
        b,
        14.8,
        0.85,
        (Math.random() - 0.5) * 3.8
      );
    }

    // Kick subtle lens droplet intensity if the splash occurred near the rider
    const dist = Math.hypot(x - this._playerX, y - this._playerY, z - this._playerZ);
    if (dist < 16.0) {
      const proximity = 1.0 - dist / 16.0;
      this._dropletImpulse = Math.max(this._dropletImpulse, Math.min(0.85, proximity * 0.48 * Math.min(s, 2.0)));
    }
  }

  emitGateBurst(x, y, z) {
    const cA = this.palette.sparkleA;
    const cB = this.palette.sparkleB;

    // Shimmering halo ring burst + floating flecks
    const count = 42;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.18;
      const radialSpd = 3.2 + Math.random() * 6.5;
      const isRing = i < 26;
      const m = Math.random();
      const r = cA.r + (cB.r - cA.r) * (isRing ? m * 0.45 : 0.4 + m * 0.6);
      const g = cA.g + (cB.g - cA.g) * (isRing ? m * 0.45 : 0.4 + m * 0.6);
      const b = cA.b + (cB.b - cA.b) * (isRing ? m * 0.45 : 0.4 + m * 0.6);

      this.sparkles.spawn(
        x + Math.cos(ang) * (isRing ? 2.4 : 0.8),
        y + Math.sin(ang) * (isRing ? 2.1 : 0.8),
        z + (Math.random() - 0.5) * 1.4,
        Math.cos(ang) * radialSpd,
        Math.sin(ang) * radialSpd + 1.2,
        (Math.random() - 0.5) * 5.0,
        0.55 + Math.random() * 0.95,
        0.35 + Math.random() * 0.45,
        0.65 + Math.random() * 0.62,
        0.78 + Math.random() * 0.22,
        r,
        g,
        b,
        -0.8,
        1.8,
        (Math.random() - 0.5) * 2.2
      );
    }
  }

  emitPearlBurst(x, y, z) {
    const cA = this.palette.sparkleB;
    const cB = this.palette.sparkleA;

    const count = 34;
    for (let i = 0; i < count; i++) {
      const phi = Math.acos(1.0 - 2.0 * Math.random());
      const theta = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 6.8;
      const vx = Math.sin(phi) * Math.cos(theta) * spd;
      const vy = Math.cos(phi) * spd + 1.8;
      const vz = Math.sin(phi) * Math.sin(theta) * spd;
      const m = Math.random();

      this.sparkles.spawn(
        x + vx * 0.08,
        y + vy * 0.08,
        z + vz * 0.08,
        vx,
        vy,
        vz,
        0.48 + Math.random() * 0.82,
        0.2 + Math.random() * 0.35,
        0.72 + Math.random() * 0.58,
        0.85 + Math.random() * 0.15,
        cA.r + (cB.r - cA.r) * m,
        cA.g + (cB.g - cA.g) * m,
        cA.b + (cB.b - cA.b) * m,
        -1.2,
        2.1,
        (Math.random() - 0.5) * 3.0
      );
    }
  }

  _emitWingSpraySide(tip, outX, outZ, backX, backZ, fwdSpeed, bankBoost, waveAmp, waveTime) {
    const pal = this.palette;
    const waveY = sampleWaveHeight(tip.x, tip.z, waveTime, waveAmp);
    const contactY = Math.max(waveY + 0.08, Math.min(tip.y, waveY + 1.35));

    const speedRatio = Math.max(0.35, Math.min(1.65, fwdSpeed / 24.0));
    const intensity = speedRatio * bankBoost;

    // Translucent sunlit mist ribbon peeling off the wingtip
    const mistSpd = (3.4 + Math.random() * 4.8) * intensity;
    const backSpd = (2.8 + Math.random() * 3.6) * speedRatio;
    const t = Math.random();
    this.wingMist.spawn(
      tip.x + (Math.random() - 0.5) * 0.55 + outX * 0.15,
      contactY + Math.random() * 0.25,
      tip.z + (Math.random() - 0.5) * 0.55 + outZ * 0.15,
      outX * mistSpd + backX * backSpd + (Math.random() - 0.5) * 1.1,
      (2.4 + Math.random() * 3.4) * intensity,
      outZ * mistSpd + backZ * backSpd + (Math.random() - 0.5) * 1.1,
      (0.85 + Math.random() * 0.8) * (0.85 + 0.35 * bankBoost),
      1.85 + Math.random() * 1.4,
      0.46 + Math.random() * 0.36,
      Math.min(0.62, pal.mistAlpha * (0.65 + 0.38 * intensity)),
      pal.mistTint.r + (pal.mistEdge.r - pal.mistTint.r) * t,
      pal.mistTint.g + (pal.mistEdge.g - pal.mistTint.g) * t,
      pal.mistTint.b + (pal.mistEdge.b - pal.mistTint.b) * t,
      4.4,
      2.3,
      (Math.random() - 0.5) * 1.9
    );

    // Fine scattered airborne droplets exploding outward & upward
    const dropCount = intensity > 1.05 ? 2 : 1;
    for (let k = 0; k < dropCount; k++) {
      const sideSpd = (4.6 + Math.random() * 6.8) * intensity;
      const rearSpd = (1.8 + Math.random() * 4.2) * speedRatio;
      const cMix = Math.random() * 0.32;
      this.wingDrops.spawn(
        tip.x + (Math.random() - 0.5) * 0.72 + outX * (0.1 + Math.random() * 0.45),
        contactY + 0.08 + Math.random() * 0.45,
        tip.z + (Math.random() - 0.5) * 0.72 + outZ * (0.1 + Math.random() * 0.45),
        outX * sideSpd + backX * rearSpd + (Math.random() - 0.5) * 1.5,
        (3.8 + Math.random() * 5.2) * intensity,
        outZ * sideSpd + backZ * rearSpd + (Math.random() - 0.5) * 1.5,
        (0.55 + Math.random() * 0.85) * (0.8 + 0.25 * bankBoost),
        0.9 + Math.random() * 0.85,
        0.52 + Math.random() * 0.44,
        Math.min(0.92, pal.dropAlpha * (0.68 + 0.34 * intensity)),
        pal.dropTint.r * (1.0 - cMix) + pal.mistTint.r * cMix,
        pal.dropTint.g * (1.0 - cMix) + pal.mistTint.g * cMix,
        pal.dropTint.b * (1.0 - cMix) + pal.mistTint.b * cMix,
        13.2,
        1.1,
        (Math.random() - 0.5) * 4.2
      );
    }
  }

  _updatePlankton(time, p) {
    const posArr = this.planktonPosAttr.array;
    const alphaArr = this.planktonAlphaAttr.array;
    const baseSurface = this.palette.surfacePlankton;
    const underwaterBoost = p.inWater ? 1.0 : baseSurface;

    const spanX = 44.0;
    const spanY = 19.0;
    const spanZ = 44.0;

    for (let i = 0; i < this.planktonCount; i++) {
      const i3 = i * 3;
      const ph = this.planktonPhase[i];
      const sp = this.planktonSpeed[i];

      // Wrap offsets seamlessly around the moving Skimwing
      const wx = p.x + (((this.planktonOffsets[i3] - p.x * 0.85) % spanX) + spanX * 1.5) % spanX - spanX * 0.5;
      const wyRaw = p.y - 2.0 + (((this.planktonOffsets[i3 + 1] + Math.sin(time * sp * 0.5 + ph) * 1.1) % spanY) + spanY * 1.5) % spanY - spanY * 0.5;
      const wz = p.z - 6.0 + (((this.planktonOffsets[i3 + 2] - p.z * 0.85) % spanZ) + spanZ * 1.5) % spanZ - spanZ * 0.5;

      posArr[i3] = wx + Math.cos(time * sp * 0.6 + ph) * 0.65;
      posArr[i3 + 1] = p.inWater ? Math.min(-0.25, wyRaw) : wyRaw;
      posArr[i3 + 2] = wz + Math.sin(time * sp * 0.45 + ph * 1.3) * 0.65;

      const twinkle = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(time * sp * 2.2 + ph * 3.1), 2.0);
      // Underwater plankton shines vividly beneath the water surface even during daytime
      const subFade = posArr[i3 + 1] < 0.0 ? Math.max(underwaterBoost, p.inWater ? 1.0 : 0.32) : baseSurface;
      alphaArr[i] = twinkle * subFade * 0.78;
    }

    this.planktonPosAttr.needsUpdate = true;
    this.planktonAlphaAttr.needsUpdate = true;
  }

  emitTailSpray(pos, sim) {
    if (!pos || !sim || !sim.player) return;
    const p = sim.player;
    const backX = Math.sin(p.yaw);
    const backZ = Math.cos(p.yaw);
    const rightX = Math.cos(p.yaw);
    const rightZ = -Math.sin(p.yaw);
    const sway = Math.sin(p.swimCycle || 0) * 1.8;
    const waveAmp = sim.stage ? sim.stage.waveAmp : 0.7;
    const wy = sampleWaveHeight(pos.x, pos.z, this._lastTime || 0, waveAmp) + 0.14;
    const pal = this.palette;

    // Vigorous rooster-tail water plume right off the submerged caudal fluke!
    this.splashMist.spawn(
      pos.x, wy, pos.z,
      backX * 2.8 + rightX * sway, 2.2 + Math.random() * 1.8, backZ * 2.8 + rightZ * sway,
      0.95 + Math.random() * 0.75, 2.1 + Math.random() * 1.2, 0.55 + Math.random() * 0.35,
      pal.mistAlpha * 0.92,
      pal.wakeTint.r, pal.wakeTint.g, pal.wakeTint.b, 0.8, 1.4, (Math.random() - 0.5) * 1.5
    );
    for (let i = 0; i < 2; i++) {
      this.splashDrops.spawn(
        pos.x + (Math.random() - 0.5) * 0.4, wy + 0.05, pos.z + (Math.random() - 0.5) * 0.4,
        backX * (2.5 + Math.random() * 2.5) + rightX * (sway + (Math.random() - 0.5) * 1.8),
        3.2 + Math.random() * 2.8,
        backZ * (2.5 + Math.random() * 2.5) + rightZ * (sway + (Math.random() - 0.5) * 1.8),
        0.24 + Math.random() * 0.24, 0.08, 0.48 + Math.random() * 0.35,
        pal.dropAlpha, pal.dropTint.r, pal.dropTint.g, pal.dropTint.b, 9.8, 0.4, Math.random() * 6.28
      );
    }
  }

  emitExplosion(x, y, z, scale = 1.0) {
    // 1. Expanding fiery core spheres (2-stage inner white-gold + outer orange fireball)
    for (let k = 0; k < 2; k++) {
      const mat = new THREE.MeshBasicMaterial({
        color: k === 0 ? 0xfff2b2 : 0xff5e14,
        transparent: true,
        opacity: k === 0 ? 0.95 : 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this._fireGeo, mat);
      mesh.position.set(x, y + (k === 0 ? 0.5 : 1.0), z);
      mesh.scale.setScalar((0.8 + k * 0.4) * scale);
      this.explosionGroup.add(mesh);
      this._fireballs.push({ mesh, age: 0, maxAge: k === 0 ? 0.48 : 0.85, maxScale: (k === 0 ? 5.2 : 8.4) * scale });
    }

    // 2. Expanding water shockwave ring at surface
    const rMat = new THREE.MeshBasicMaterial({
      color: 0xffd6a0,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rMesh = new THREE.Mesh(this._ringGeo, rMat);
    rMesh.position.set(x, 0.25, z);
    rMesh.scale.setScalar(1.2 * scale);
    this.explosionGroup.add(rMesh);
    this._shockRings.push({ mesh: rMesh, age: 0, maxAge: 0.95, maxScale: 16.5 * scale });

    // 3. Flying burning 3D debris chunks with ballistic arcs!
    const debrisN = Math.round(12 * scale);
    for (let i = 0; i < debrisN; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (5.0 + Math.random() * 14.0) * scale;
      const mesh = new THREE.Mesh(this._debrisGeo, this._debrisMat);
      mesh.position.set(x + (Math.random() - 0.5) * 2.0, y + 0.6 + Math.random() * 1.4, z + (Math.random() - 0.5) * 2.0);
      mesh.scale.set(0.6 + Math.random() * 1.0, 0.5 + Math.random() * 0.8, 0.6 + Math.random() * 1.2);
      this.explosionGroup.add(mesh);
      this._debris.push({
        mesh,
        vx: Math.cos(a) * spd,
        vy: (8.0 + Math.random() * 13.0) * scale,
        vz: Math.sin(a) * spd,
        rx: (Math.random() - 0.5) * 12,
        ry: (Math.random() - 0.5) * 12,
        age: 0,
        maxAge: 2.2 + Math.random() * 1.0,
      });
    }

    // 4. Intense fiery spark burst
    const fireN = Math.round(28 * scale);
    for (let i = 0; i < fireN; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (3.5 + Math.random() * 14.5) * scale;
      const hot = Math.random();
      this.sparkles.spawn(
        x + (Math.random() - 0.5) * 1.8 * scale,
        y + Math.random() * 1.6 * scale,
        z + (Math.random() - 0.5) * 1.8 * scale,
        Math.cos(a) * spd, (5.5 + Math.random() * 12.5) * scale, Math.sin(a) * spd,
        (2.8 + Math.random() * 2.6) * scale, 1.4 * scale, 0.75 + Math.random() * 0.55,
        0.98, 1.0, 0.42 + hot * 0.52, 0.08 + hot * 0.16, 4.2, 0.7, Math.random() * 6.28
      );
    }

    // 5. Thick rising dark smoke column
    const smokeN = Math.round(16 * scale);
    for (let i = 0; i < smokeN; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (1.5 + Math.random() * 5.2) * scale;
      this.splashMist.spawn(
        x + (Math.random() - 0.5) * 2.2 * scale,
        y + 0.8 + Math.random() * 2.0 * scale,
        z + (Math.random() - 0.5) * 2.2 * scale,
        Math.cos(a) * spd, (3.8 + Math.random() * 5.2) * scale, Math.sin(a) * spd,
        (3.8 + Math.random() * 2.8) * scale, (7.4 + Math.random() * 3.5) * scale, 2.0 + Math.random() * 1.3,
        0.78, 0.14, 0.12, 0.12, -0.9, 0.55, Math.random() * 6.28
      );
    }
    this.emitSplash(x, Math.max(0.15, y - 1.0), z, 2.1 * scale);
  }

  emitImpactSparks(x, y, z, crit = false) {
    const count = crit ? 18 : 10;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (3.0 + Math.random() * (crit ? 9.5 : 6.0));
      this.sparkles.spawn(
        x, y, z,
        Math.cos(a) * spd, 2.5 + Math.random() * 6.5, Math.sin(a) * spd,
        crit ? 1.8 + Math.random() * 1.2 : 1.1 + Math.random() * 0.7,
        0.2, 0.42 + Math.random() * 0.35,
        0.98, 1.0, crit ? 0.55 : 0.85, crit ? 0.15 : 0.45, 7.5, 0.6, Math.random() * 6.28
      );
    }
  }

  emitSmoke(x, y, z) {
    this.splashMist.spawn(
      x + (Math.random() - 0.5) * 1.2, y, z + (Math.random() - 0.5) * 1.2,
      (Math.random() - 0.5) * 1.4, 2.8 + Math.random() * 2.2, (Math.random() - 0.5) * 1.4,
      1.8 + Math.random() * 1.0, 4.2 + Math.random() * 1.8, 1.5 + Math.random() * 0.9,
      0.56, 0.18, 0.17, 0.17, -0.6, 0.35, Math.random() * 6.28
    );
  }

  emitFishBurst(x, y, z) {
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 4.8;
      this.sparkles.spawn(
        x, y + 0.2, z,
        Math.cos(a) * spd, 2.0 + Math.random() * 4.0, Math.sin(a) * spd,
        0.95 + Math.random() * 0.65, 0.2, 0.65 + Math.random() * 0.4,
        0.92, 0.22, 0.96, 0.92, 3.0, 0.8, Math.random() * 6.28
      );
    }
  }

  update(time, dtRaw, sim, wingTipL, wingTipR, tailSplashPos, camUnderwater = false) {
    const dt = Math.min(0.05, Math.max(0.001, dtRaw || 0.016));
    this._lastTime = time;
    if (!sim || !sim.player) return;

    // Hide surface splash/wake sprite pools while camera is underwater so puffballs never float mid-air!
    const showSurface = !camUnderwater;
    this.wingMist.points.visible = showSurface;
    this.wingDrops.points.visible = showSurface;
    this.wakeMist.points.visible = showSurface;
    this.splashMist.points.visible = showSurface;
    this.splashDrops.points.visible = showSurface;

    const p = sim.player;
    const waveAmp = sim.stage ? sim.stage.waveAmp : 0.85;
    this._playerX = p.x;
    this._playerY = p.y;
    this._playerZ = p.z;

    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;
    const backX = -fwdX;
    const backZ = -fwdZ;

    if (wingTipL) this._tipL.copy(wingTipL);
    else this._tipL.set(p.x - rightX * 5.0, p.y + 0.2, p.z - rightZ * 5.0);
    if (wingTipR) this._tipR.copy(wingTipR);
    else this._tipR.set(p.x + rightX * 5.0, p.y + 0.2, p.z + rightZ * 5.0);

    const skimming = p.surfContact > 0.25 && !p.inWater && p.speed > 5.0;
    if (skimming) {
      this._wingAcc += 22.0 * dt;
      while (this._wingAcc >= 1.0) {
        this._wingAcc -= 1.0;
        if (tailSplashPos) this.emitTailSpray(tailSplashPos, sim);
        this._emitWingSpraySide(this._tipL, -rightX, -rightZ, backX, backZ, p.speed, 0.72, waveAmp, time);
        this._emitWingSpraySide(this._tipR, rightX, rightZ, backX, backZ, p.speed, 0.72, waveAmp, time);
      }
    } else {
      this._wingAcc = 0;
    }

    if (p.surfContact > 0.18 && !p.inWater && p.speed > 3.5) {
      this._wakeAcc += (22.0 + p.speed * 0.7) * dt;
      const pal = this.palette;
      let safety = 0;
      while (this._wakeAcc >= 1.0 && safety < 4) {
        this._wakeAcc -= 1.0;
        safety++;
        const side = Math.random() > 0.5 ? 1.0 : -1.0;
        const wx = p.x + backX * (2.6 + Math.random() * 1.4) + rightX * side * (0.45 + Math.random() * 0.8);
        const wz = p.z + backZ * (2.6 + Math.random() * 1.4) + rightZ * side * (0.45 + Math.random() * 0.8);
        const wy = sampleWaveHeight(wx, wz, time, waveAmp) + 0.14;
        const outSpd = (1.6 + Math.random() * 2.0) * side;
        this.wakeMist.spawn(
          wx, wy, wz,
          rightX * outSpd + backX * 1.5, 0.4 + Math.random() * 0.5, rightZ * outSpd + backZ * 1.5,
          1.2 + Math.random() * 0.9, 2.8 + Math.random() * 1.6, 0.85 + Math.random() * 0.6,
          pal.mistAlpha * 0.62, pal.wakeTint.r, pal.wakeTint.g, pal.wakeTint.b, 0.45, 1.5, (Math.random() - 0.5)
        );
      }
    }

    if (p.inWater) {
      this._bubbleAcc += (44.0 + p.speed) * dt;
      const bt = this.palette.bubbleTint;
      let safety = 0;
      while (this._bubbleAcc >= 1.0 && safety < 5) {
        this._bubbleAcc -= 1.0;
        safety++;
        const ox = (Math.random() - 0.5) * 4.5;
        const oy = (Math.random() - 0.5) * 1.6;
        const oz = -1.2 - Math.random() * 5.0;
        this.bubbles.spawn(
          p.x + rightX * ox + fwdX * (-oz), Math.min(-0.22, p.y + oy), p.z + rightZ * ox + fwdZ * (-oz),
          (Math.random() - 0.5) * 1.2, 1.4 + Math.random() * 2.0, (Math.random() - 0.5) * 1.2,
          0.18 + Math.random() * 0.25, 0.08 + Math.random() * 0.12, 1.0 + Math.random() * 1.1,
          0.62, bt.r, bt.g, bt.b, -0.65, 0.9, (Math.random() - 0.5)
        );
      }
    }

    // Step 3D explosion fireballs, shockwave rings & flying debris
    for (let i = this._fireballs.length - 1; i >= 0; i--) {
      const fb = this._fireballs[i];
      fb.age += dt;
      const t = fb.age / fb.maxAge;
      if (t >= 1) {
        this.explosionGroup.remove(fb.mesh);
        fb.mesh.material.dispose();
        this._fireballs.splice(i, 1);
      } else {
        const s = 0.8 + fb.maxScale * Math.pow(t, 0.45);
        fb.mesh.scale.setScalar(s);
        fb.mesh.position.y += dt * 3.2;
        fb.mesh.material.opacity = (1 - t) * (1 - t) * 0.92;
      }
    }
    for (let i = this._shockRings.length - 1; i >= 0; i--) {
      const sr = this._shockRings[i];
      sr.age += dt;
      const t = sr.age / sr.maxAge;
      if (t >= 1) {
        this.explosionGroup.remove(sr.mesh);
        sr.mesh.material.dispose();
        this._shockRings.splice(i, 1);
      } else {
        sr.mesh.scale.setScalar(1.0 + sr.maxScale * Math.pow(t, 0.55));
        sr.mesh.material.opacity = (1 - t) * 0.82;
      }
    }
    for (let i = this._debris.length - 1; i >= 0; i--) {
      const d = this._debris[i];
      d.age += dt;
      if (d.age >= d.maxAge || d.mesh.position.y < -3.0) {
        this.explosionGroup.remove(d.mesh);
        this._debris.splice(i, 1);
      } else {
        d.vy -= 22.0 * dt;
        d.mesh.position.x += d.vx * dt;
        d.mesh.position.y += d.vy * dt;
        d.mesh.position.z += d.vz * dt;
        d.mesh.rotation.x += d.rx * dt;
        d.mesh.rotation.y += d.ry * dt;
      }
    }

    const isAirborne = p.mode === "breaching";
    if (!p.inWater && this._prevInWater) {
      this._dropletImpulse = 1.0;
      this.emitSplash(p.x, sampleWaveHeight(p.x, p.z, time, waveAmp) + 0.1, p.z, 1.55);
    } else if (p.inWater && !this._prevInWater) {
      this.emitSplash(p.x, sampleWaveHeight(p.x, p.z, time, waveAmp) + 0.1, p.z, 1.3);
    }
    if (!isAirborne && this._prevAirborne && !p.inWater) {
      this._dropletImpulse = Math.max(this._dropletImpulse, 0.72);
    }
    this._prevInWater = p.inWater;
    this._prevAirborne = isAirborne;

    this._dropletImpulse = Math.max(0.0, this._dropletImpulse - dt * 0.65);
    const speedSpray = p.inWater || isAirborne ? 0.0 : Math.max(0.0, (p.speed - 12.0) / 26.0) * p.surfContact * 0.16;
    const targetDroplet = p.inWater ? 0.0 : Math.min(1.0, Math.max(this._dropletImpulse, speedSpray));
    this._lensDropletAlpha += (targetDroplet - this._lensDropletAlpha) * Math.min(1.0, dt * 4.5);

    this.wingMist.step(dt, 0.12);
    this.wingDrops.step(dt, 0.08);
    this.wakeMist.step(dt, 0.18);
    this.splashMist.step(dt, 0.12);
    this.splashDrops.step(dt, 0.08);
    this.sparkles.step(dt, 0.10);
    this.bubbles.step(dt, 0.18);
    this._updatePlankton(time, p);
  }

  getLensDropletAlpha() {
    return Math.max(0.0, Math.min(1.0, this._lensDropletAlpha));
  }

  dispose() {
    this.wingMist.dispose();
    this.wingDrops.dispose();
    this.wakeMist.dispose();
    this.splashMist.dispose();
    this.splashDrops.dispose();
    this.sparkles.dispose();
    this.bubbles.dispose();
    this.planktonGeo.dispose();
    this.planktonMat.dispose();
    this.mistTex.dispose();
    this.dropTex.dispose();
    this.sparkleTex.dispose();
    this.bubbleTex.dispose();
    this._debrisGeo.dispose();
    this._debrisMat.dispose();
    this._fireGeo.dispose();
    this._ringGeo.dispose();
    this.scene.remove(this.group);
  }
}
