/**
 * Gerstner ocean surface shader for AWA'ATLU: Reef of the Pandoran Tide.
 * Directly embeds GERSTNER_GLSL from WaveField.js so rendered wave heights
 * match DOM-free physics buoyancy & skimming identically.
 *
 * Renders:
 * - Above water: crystal-clear Beer-Lambert turquoise reef transmission,
 *   analytical Voronoi/wave caustics, silky Fresnel sky reflection, GGX sun
 *   shimmer path, lacy aerated whitecaps, subtle bioluminescent crests,
 *   player wake shimmer, and exact FogExp2 horizon match.
 * - Below water (uCameraBelow > 0.5): undulating total internal reflection
 *   mirror ceiling with luminous Snell's window & golden refracted sun disc.
 */

import { GERSTNER_GLSL } from "../sim/WaveField.js";

export const OCEAN_VERTEX_SHADER = /* glsl */ `
uniform float uTime;
uniform float uWaveAmp;

varying vec3 vWorldPos;
varying vec3 vWaveNormal;
varying float vWaveHeight;
varying float vDist;

${GERSTNER_GLSL}

void main() {
  vec4 worldBase = modelMatrix * vec4(position, 1.0);
  vec2 xz = worldBase.xz;
  float distCam = length(xz - cameraPosition.xz);

  // Smoothly dampen vertical amplitude near outer rim so ocean meets sky horizon cleanly
  float rimDamp = 1.0 - smoothstep(145.0, 295.0, distCam);
  float amp = uWaveAmp * rimDamp;

  float h = sampleWaveHeight(xz, uTime, amp);
  float eps = 0.42;
  float hx = sampleWaveHeight(xz + vec2(eps, 0.0), uTime, amp);
  float hz = sampleWaveHeight(xz + vec2(0.0, eps), uTime, amp);

  vec3 n = normalize(vec3(h - hx, eps, h - hz));
  vec3 displaced = vec3(worldBase.x, h, worldBase.z);

  vWorldPos = displaced;
  vWaveNormal = n;
  vWaveHeight = h;
  vDist = length(displaced - cameraPosition);

  gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);
}
`;

export const OCEAN_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform float uWaveAmp;
uniform float uSeabedDepth;
uniform float uCameraBelow;
uniform float uFogDensity;
uniform float uUnderwaterDensity;
uniform float uBioGlow;
uniform float uFoamBoost;
uniform float uStarIntensity;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSunGlowColor;
uniform vec3 uHorizonColor;
uniform vec3 uZenithColor;
uniform vec3 uFogColor;
uniform vec3 uWaterShallow;
uniform vec3 uWaterDeep;
uniform vec3 uWaterScatter;
uniform vec3 uUnderwaterFog;
uniform vec3 uPlayerPos;
uniform float uPlayerSpeed;
uniform float uPlayerContact;

varying vec3 vWorldPos;
varying vec3 vWaveNormal;
varying float vWaveHeight;
varying float vDist;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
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

const mat2 RIPPLE_ROT = mat2(0.80, -0.60, 0.60, 0.80);

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 2; i++) {
    v += a * noise2(p);
    p = RIPPLE_ROT * p * 2.04 + vec2(5.2, 1.3);
    a *= 0.45;
  }
  return v;
}

// Mirror of sampleSeabedY in src/sim/WaveField.js
float sampleSeabedDepth(vec2 xz) {
  float channel = abs(xz.x) * 0.025;
  float ridge =
    sin(xz.x * 0.065 + xz.y * 0.042) * 1.45 +
    cos(xz.x * 0.13 - xz.y * 0.085) * 0.72 +
    sin(xz.y * 0.024) * 1.1;
  float bedY = uSeabedDepth + ridge + min(3.2, channel * 2.4) * 0.35 - max(0.0, abs(xz.x) - 55.0) * 0.08;
  return max(0.6, vWaveHeight - bedY);
}

// Fast analytical dual wave-interference caustic web (zero nested loops!)
float evalCaustics(vec2 xz, float t) {
  vec2 p1 = xz * 0.52 + vec2(t * 0.38, -t * 0.24);
  vec2 p2 = RIPPLE_ROT * (xz * 0.71) + vec2(-t * 0.31, t * 0.43);
  float w1 = sin(p1.x + sin(p1.y * 1.2 + t * 0.65)) * cos(p1.y - cos(p1.x * 1.1 - t * 0.5));
  float w2 = sin(p2.x - cos(p2.y * 1.3 - t * 0.55)) * cos(p2.y + sin(p2.x * 1.15 + t * 0.7));
  float ridge = 1.0 - abs(w1 + w2) * 0.62;
  return pow(max(ridge, 0.0001), 4.0) * 1.15;
}

// Lightweight multi-scale capillary ripple perturbation (distance-faded past 125m)
vec3 perturbNormal(vec2 xz, vec3 baseN, float dist, float t) {
  float fade = 1.0 - smoothstep(22.0, 125.0, dist);
  if (fade <= 0.01) return baseN;

  vec2 p1 = xz * 0.30 + vec2(t * 0.34, -t * 0.20);
  vec2 p2 = RIPPLE_ROT * xz * 0.68 + vec2(-t * 0.40, t * 0.28);

  float h0 = noise2(p1) * 0.66 + noise2(p2) * 0.34;
  float hx = noise2(p1 + vec2(0.08, 0.0)) * 0.66 + noise2(p2 + vec2(0.16, 0.0)) * 0.34;
  float hz = noise2(p1 + vec2(0.0, 0.08)) * 0.66 + noise2(p2 + vec2(0.0, 0.16)) * 0.34;

  float strength = (0.22 + 0.14 * uFoamBoost) * fade;
  vec3 rip = vec3((h0 - hx) * strength, 0.0, (h0 - hz) * strength);
  return normalize(baseN + rip);
}

// Compact matching sky reflection aligned to sky.glsl.js
vec3 evalSkyReflection(vec3 reflDir, vec3 sunDir) {
  float up = max(reflDir.y, 0.0);
  float sunDot = max(dot(reflDir, sunDir), 0.0);
  float nightMask = clamp(uStarIntensity, 0.0, 1.0);
  vec3 sky = mix(uHorizonColor, uZenithColor, pow(max(up, 0.0001), 0.56));
  float warmBelt = exp(-pow(max(up * 4.2, 0.0001), 1.65)) * (1.0 - 0.55 * nightMask);
  sky += uSunGlowColor * warmBelt * (0.28 + 0.55 * pow(max(sunDot, 0.0001), 2.5)) * 0.32;
  sky += uSunGlowColor * pow(max(sunDot, 0.0001), 10.0) * (0.30 - 0.16 * nightMask);

  // Subtle reflected cloud warmth so reflections feel silky and organic
  float cUv = noise2(reflDir.xz / (up + 0.24) * 0.8 + vec2(uTime * 0.015, 0.0));
  sky = mix(sky, mix(uSunGlowColor, uHorizonColor, 0.45), smoothstep(0.55, 0.86, cUv) * 0.20 * smoothstep(0.02, 0.22, up));

  // Soft horizon match
  float hLock = exp(-pow(max(up * 11.0, 0.0001), 1.3));
  return mix(sky, uFogColor, hLock * 0.80);
}

// Isotropic GGX specular lobe (energy-bounded, smooth shimmer path)
float ggxSpecular(vec3 N, vec3 V, vec3 L, float rough) {
  vec3 H = normalize(V + L);
  float NoH = max(dot(N, H), 0.0);
  float NoV = max(dot(N, V), 0.001);
  float NoL = max(dot(N, L), 0.0);
  float a = rough * rough;
  float a2 = a * a;
  float denom = NoH * NoH * (a2 - 1.0) + 1.0;
  float D = a2 / max(3.14159265 * denom * denom, 0.0001);
  float k = (rough + 1.0) * (rough + 1.0) * 0.125;
  float Gv = NoV / max(NoV * (1.0 - k) + k, 0.0001);
  float Gl = NoL / max(NoL * (1.0 - k) + k, 0.0001);
  return D * Gv * Gl * NoL * 0.25 / max(NoV, 0.01);
}

void main() {
  vec3 sunDir = normalize(uSunDir);
  vec3 N = perturbNormal(vWorldPos.xz, normalize(vWaveNormal), vDist, uTime);
  vec3 toCam = cameraPosition - vWorldPos;
  vec3 V = normalize(toCam);

  // ==========================================================
  // UNDERWATER MODE — Snell's Window + Total Internal Reflection
  // ==========================================================
  if (uCameraBelow > 0.5) {
    vec3 rayDir = -V; // points from camera upward toward surface
    float cosI = clamp(dot(rayDir, N), 0.0, 1.0);

    // Critical angle for water (1.333) -> air (1.0): cos(thetaC) ≈ 0.661
    float snellMask = smoothstep(0.56, 0.72, cosI);
    vec3 refractedDir = normalize(vec3(rayDir.x * 1.18 + N.x * 0.45, max(rayDir.y, 0.08), rayDir.z * 1.18 + N.z * 0.45));
    vec3 skyThrough = evalSkyReflection(refractedDir, sunDir);
    float sunDisc = pow(max(dot(refractedDir, sunDir), 0.0001), 42.0) * 1.15;
    float sunCore = pow(max(dot(refractedDir, sunDir), 0.0001), 180.0) * 1.5;
    vec3 windowCol = mix(uWaterScatter * 0.9, skyThrough * 1.18, 0.72) + uSunColor * (sunDisc * 0.55 + sunCore * 0.9);

    // Shimmering total-internal-reflection silver-turquoise ceiling outside Snell's window
    float caust = evalCaustics(vWorldPos.xz + N.xz * 2.2, uTime * 1.25);
    vec3 tirBase = mix(uWaterDeep * 0.95, uWaterShallow * 0.85, 0.35 + 0.35 * pow(max(cosI, 0.0001), 1.4));
    vec3 tirCol = tirBase + uWaterScatter * caust * 0.32 + uBioGlow * vec3(0.10, 0.85, 0.92) * caust * 0.25;

    // Chromatic rim along critical angle boundary
    float edgeGlow = exp(-pow(max((cosI - 0.64) * 11.0, 0.0001), 2.0));
    vec3 col = mix(tirCol, windowCol, snellMask);
    col += mix(uWaterScatter, uSunGlowColor, 0.45) * edgeGlow * 0.38;

    float uwFog = 1.0 - exp(-uUnderwaterDensity * uUnderwaterDensity * vDist * vDist);
    col = mix(col, uUnderwaterFog, clamp(uwFog, 0.0, 1.0));
    float uwAlpha = mix(0.86, 0.98, clamp(uwFog * 0.8 + (1.0 - snellMask) * 0.25, 0.0, 1.0));
    gl_FragColor = vec4(col, uwAlpha);
    return;
  }

  // ==========================================================
  // ABOVE-WATER — Beer-Lambert Reef, Caustics, Fresnel & Foam
  // ==========================================================
  float depth = sampleSeabedDepth(vWorldPos.xz);
  float opticalDepth = depth / max(V.y, 0.22);

  // Smooth procedural coral-sand & reef-patch tint (sunlit turquoise/amber shallows)
  vec2 refrUv = vWorldPos.xz - N.xz * clamp(depth * 0.42, 0.0, 2.2);
  float sandPatch = fbm2(refrUv * 0.09);
  float coralPatch = smoothstep(0.54, 0.82, noise2(refrUv * 0.21 + vec2(17.3, -8.4)));
  vec3 sandCol = vec3(0.56, 0.49, 0.35);
  vec3 coralCol = mix(vec3(0.62, 0.38, 0.28), vec3(0.18, 0.56, 0.50), noise2(refrUv * 0.35));
  vec3 reefBed = mix(sandCol * 0.70, sandCol, sandPatch);
  reefBed = mix(reefBed, coralCol, coralPatch * 0.68);

  // Animated analytical caustics over shallow seabed (skipped past 145m)
  if (vDist < 145.0) {
    float caust = evalCaustics(refrUv, uTime);
    float caustFade = exp(-depth * 0.17) * (1.0 - smoothstep(42.0, 145.0, vDist));
    reefBed += mix(vec3(0.14, 0.88, 0.84), uSunColor, 0.48) * caust * caustFade * 0.44;
  }

  // Beer-Lambert exponential absorption (red absorbs fast, turquoise/emerald persists)
  vec3 absorb = exp(-opticalDepth * vec3(0.42, 0.11, 0.085));
  float shallowFactor = exp(-depth * 0.145);
  vec3 volumeCol = mix(uWaterDeep, uWaterShallow, clamp(shallowFactor * 1.12, 0.0, 1.0));
  vec3 waterBody = mix(volumeCol, reefBed * absorb + uWaterShallow * (1.0 - absorb) * 0.52, clamp(shallowFactor * 0.84, 0.0, 0.90));

  // Subsurface scattering inside sunlit translucent wave crests (restrained, never milky!)
  float wavePeakNorm = clamp((vWaveHeight / max(uWaveAmp, 0.22)) * 0.55 + 0.34, 0.0, 1.0);
  vec3 sssDir = normalize(-sunDir + N * 0.52);
  float sssView = pow(max(dot(V, sssDir), 0.0001), 2.8);
  float sss = (0.36 + 0.64 * sssView) * wavePeakNorm * (0.65 + 0.35 * shallowFactor);
  waterBody += uWaterScatter * sss * (0.24 + 0.16 * uBioGlow);

  // Fresnel sky reflection (kept soft from overhead/rear so emerald-turquoise shines through)
  float NoV = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(max(1.0 - NoV, 0.0001), 4.8);
  fresnel = clamp(fresnel, 0.02, 0.82);

  vec3 reflDir = reflect(-V, N);
  reflDir.y = max(reflDir.y, 0.015);
  vec3 skyRefl = evalSkyReflection(normalize(reflDir), sunDir);

  // Dual-lobe smooth GGX sun shimmer path (rich golden sunset ribbon!)
  float specTight = ggxSpecular(N, V, sunDir, 0.055);
  float specBroad = ggxSpecular(N, V, sunDir, 0.22);
  float specFade = 1.0 - smoothstep(140.0, 290.0, vDist);
  vec3 specCol = mix(uSunColor, uSunGlowColor, 0.34) * (min(specTight, 2.8) * 1.25 + min(specBroad, 1.3) * 0.46) * specFade;
  specCol *= mix(1.0, 0.58, uStarIntensity * 0.65 + uFoamBoost * 0.22);

  vec3 col = mix(waterBody, skyRefl, fresnel) + specCol;

  // Crisp lacy aerated whitecap foam on wave crests, steep slopes, & shallow reefs (skipped past 165m)
  float laceMask = 0.5;
  float foam = 0.0;
  if (vDist < 165.0) {
    float crestTrigger = smoothstep(0.30, 0.78, vWaveHeight / max(uWaveAmp, 0.32) + (1.0 - N.y) * 1.55);
    float shallowFoam = (1.0 - smoothstep(0.6, 2.0, depth)) * 0.38;
    float foamNoiseA = fbm2(vWorldPos.xz * 0.36 + vec2(uTime * 0.14, -uTime * 0.09));
    float foamNoiseB = noise2(vWorldPos.xz * 0.95 - vec2(uTime * 0.22, uTime * 0.16));
    laceMask = smoothstep(0.32, 0.72, foamNoiseA * 0.65 + foamNoiseB * 0.45);
    foam = clamp((crestTrigger * (0.78 + 0.65 * uFoamBoost) + shallowFoam) * laceMask, 0.0, 1.0);
    foam *= (1.0 - smoothstep(110.0, 165.0, vDist));
  }

  // Subtle player skim wake disturbance right beneath / behind Skimwing
  vec2 toPlayer = vWorldPos.xz - uPlayerPos.xz;
  float playerDist = length(toPlayer);
  float wakeRing = exp(-pow(max((playerDist - 2.6) * 0.38, 0.0001), 2.0)) * uPlayerContact * clamp(uPlayerSpeed / 24.0, 0.0, 1.0);
  float wakeFoam = wakeRing * (0.45 + 0.55 * laceMask) * 0.55;
  foam = clamp(foam + wakeFoam, 0.0, 1.0);

  vec3 foamTint = mix(vec3(0.95, 0.98, 0.99), uSunColor * 1.05, 0.22 * (1.0 - uStarIntensity));
  foamTint = mix(foamTint, vec3(0.48, 0.96, 1.0), uBioGlow * 0.35);
  col = mix(col, foamTint, foam * 0.78);

  // Bioluminescent wave crests, plankton swirls, & wake ribbons (Bay of Ancestors)
  if (uBioGlow > 0.01) {
    float swirl = noise2(vWorldPos.xz * 0.16 + vec2(-uTime * 0.08, uTime * 0.06));
    float bioVein = smoothstep(0.58, 0.88, swirl) * smoothstep(0.18, 0.85, wavePeakNorm + foam * 0.9);
    float bioWake = exp(-playerDist * 0.14) * uPlayerContact * 0.85;
    vec3 bioColor = mix(vec3(0.05, 0.85, 0.92), vec3(0.28, 1.0, 0.86), swirl);
    col += bioColor * (bioVein * 0.88 + foam * 0.42 + bioWake) * uBioGlow * (1.0 - smoothstep(130.0, 270.0, vDist));
  }

  // Exact THREE.FogExp2 horizon dissolve matching sky dome & scene fog
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
  col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

  // Translucent crystal water straight down into shallow reefs so 3D fish schools read cleanly!
  float shallowClear = smoothstep(0.8, 7.5, depth);
  float alpha = mix(0.34, 0.72, clamp(shallowClear * 0.65 + fresnel * 0.42, 0.0, 1.0));
  alpha = mix(alpha, 0.90, clamp(smoothstep(7.5, 18.0, depth) * 0.5 + fresnel * 0.5, 0.0, 1.0));
  alpha = mix(alpha, 0.97, clamp(foam * 0.82 + fogFactor * 0.92, 0.0, 1.0));

  gl_FragColor = vec4(col, alpha);
}
`;
