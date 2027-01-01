/**
 * Photorealistic WebGL2 Gerstner + 3-Octave Normal-Mapped Ocean Shader for TIDEBREAKER.
 * Matches WaveField.js heights identically while delivering:
 * - True 3-octave scrolling normal-map wavelets (waternormals.jpg) for crisp liquid detail
 * - Physically-based Schlick Fresnel (F0 = 0.02) sky & sunlit cloud reflections
 * - Rich Beer-Lambert optical absorption (crystal emerald shallows -> deep sapphire)
 * - Backlit translucent emerald subsurface scattering (SSS) through wave crests
 * - Dual-lobe GGX micro-facet sun glitter dancing across every wavelet
 * - Real island shoreline surf & animated breaking foam via uIslands[16]
 * - Procedural Kelvin V-wake & rippled foam trail behind the Skimwing
 * - Underwater Snell's Window + shimmering Total Internal Reflection ceiling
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
  float rimDamp = 1.0 - smoothstep(180.0, 460.0, distCam);
  float amp = uWaveAmp * rimDamp;

  float h = sampleWaveHeight(xz, uTime, amp);
  float eps = 0.38;
  float hx = sampleWaveHeight(xz + vec2(eps, 0.0), uTime, amp);
  float hz = sampleWaveHeight(xz + vec2(0.0, eps), uTime, amp);

  vec3 n = normalize(vec3(h - hx, eps, h - hz));

  // Subtle horizontal Gerstner crest pinching (keeps Y height identical to physics!)
  vec2 pinch = -n.xz * (0.28 * amp);
  vec3 displaced = vec3(worldBase.x + pinch.x, h, worldBase.z + pinch.y);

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
uniform vec2 uPlayerDir;
uniform float uPlayerSpeed;
uniform float uPlayerContact;
uniform sampler2D uNormalMap;
uniform int uIslandCount;
uniform vec4 uIslands[16]; // (x, z, radius, 0)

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

const mat2 ROT_A = mat2(0.80, -0.60, 0.60, 0.80);
const mat2 ROT_B = mat2(0.62, 0.78, -0.78, 0.62);

float fbm2(vec2 p) {
  float v = 0.0;
  float a = 0.55;
  for (int i = 0; i < 2; i++) {
    v += a * noise2(p);
    p = ROT_A * p * 2.04 + vec2(5.2, 1.3);
    a *= 0.45;
  }
  return v;
}

// Signed distance to nearest island shoreline (negative = inside island)
float sampleIslandShoreDist(vec2 xz) {
  float minD = 999.0;
  for (int i = 0; i < 16; i++) {
    if (i >= uIslandCount) break;
    vec4 isl = uIslands[i];
    float d = length(xz - isl.xy) - (isl.z * 0.82);
    minD = min(minD, d);
  }
  return minD;
}

// Smooth radial seabed depth: crystal turquoise shallow lagoon around island -> deep sapphire sea beyond reef!
float sampleSeabedDepth(vec2 xz, float shoreDist) {
  float r = length(xz);
  float ridge =
    sin(xz.x * 0.048 + xz.y * 0.036) * 1.15 +
    cos(xz.x * 0.095 - xz.y * 0.072) * 0.55 +
    sin(xz.y * 0.024) * 0.85;
  float outerDrop = max(0.0, r - 115.0) * 0.16;
  float bedY = uSeabedDepth + ridge - outerDrop;
  float baseDepth = max(0.45, vWaveHeight - bedY);
  // Shallow sandbar shelf slopes smoothly up toward the sandy island shore
  float islandShelf = smoothstep(-1.0, 24.0, shoreDist);
  return mix(0.32, baseDepth, 0.12 + 0.88 * islandShelf);
}

// Dual wave-interference caustic web
float evalCaustics(vec2 xz, float t) {
  vec2 p1 = xz * 0.56 + vec2(t * 0.40, -t * 0.26);
  vec2 p2 = ROT_A * (xz * 0.78) + vec2(-t * 0.34, t * 0.45);
  float w1 = sin(p1.x + sin(p1.y * 1.25 + t * 0.65)) * cos(p1.y - cos(p1.x * 1.15 - t * 0.5));
  float w2 = sin(p2.x - cos(p2.y * 1.30 - t * 0.55)) * cos(p2.y + sin(p2.x * 1.18 + t * 0.7));
  float ridge = 1.0 - abs(w1 + w2) * 0.64;
  return pow(max(ridge, 0.0001), 4.5) * 1.35;
}

// 3-octave scrolling real normal map (waternormals.jpg) for razor-sharp wet wavelets!
vec3 sampleDetailedNormal(vec2 xz, vec3 baseN, float dist, float t) {
  float fadeFar = 1.0 - smoothstep(45.0, 320.0, dist);
  float fadeMicro = 1.0 - smoothstep(18.0, 115.0, dist);

  vec2 uv0 = xz * 0.026 + vec2(t * 0.022, t * 0.016);
  vec2 uv1 = (ROT_A * xz) * 0.068 + vec2(-t * 0.036, t * 0.028);
  vec2 uv2 = (ROT_B * xz) * 0.185 + vec2(t * 0.054, -t * 0.042);

  vec3 n0 = texture2D(uNormalMap, uv0).xyz * 2.0 - 1.0;
  vec3 n1 = texture2D(uNormalMap, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(uNormalMap, uv2).xyz * 2.0 - 1.0;

  // Map tangent-space normal (xy, z=up) into world-space XZ perturbation
  vec2 detail =
    n0.xy * (0.48 * fadeFar) +
    n1.xy * (0.36 * fadeFar) +
    n2.xy * (0.24 * fadeMicro);

  float chopBoost = 1.0 + 0.45 * uFoamBoost;
  return normalize(vec3(
    baseN.x + detail.x * 0.58 * chopBoost,
    baseN.y,
    baseN.z + detail.y * 0.58 * chopBoost
  ));
}

// Physically-inspired sky & cloud reflection matching sky.glsl.js
vec3 evalSkyReflection(vec3 reflDir, vec3 sunDir) {
  float up = max(reflDir.y, 0.0);
  float sunDot = max(dot(reflDir, sunDir), 0.0);
  float nightMask = clamp(uStarIntensity, 0.0, 1.0);

  vec3 sky = mix(uHorizonColor, uZenithColor, pow(max(up, 0.0001), 0.52));
  float warmBelt = exp(-pow(max(up * 4.0, 0.0001), 1.6)) * (1.0 - 0.55 * nightMask);
  sky += uSunGlowColor * warmBelt * (0.26 + 0.58 * pow(max(sunDot, 0.0001), 2.5)) * 0.36;
  sky += uSunGlowColor * pow(max(sunDot, 0.0001), 12.0) * (0.34 - 0.16 * nightMask);

  // Crisp reflected sunlit cumulus clouds
  vec2 cUv = reflDir.xz / (up + 0.22) * 0.65 + vec2(uTime * 0.014, uTime * 0.006);
  float cN = fbm2(cUv);
  float cloudMask = smoothstep(0.46, 0.78, cN) * smoothstep(0.02, 0.24, up);
  vec3 cloudCol = mix(uHorizonColor * 1.08, vec3(1.0, 0.98, 0.94), 0.55 * (1.0 - nightMask));
  sky = mix(sky, cloudCol, cloudMask * 0.42);

  float hLock = exp(-pow(max(up * 12.0, 0.0001), 1.3));
  return mix(sky, uFogColor, hLock * 0.82);
}

// Energy-conserving GGX specular for crisp sparkling sun glitter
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
  vec3 N = sampleDetailedNormal(vWorldPos.xz, normalize(vWaveNormal), vDist, uTime);
  vec3 toCam = cameraPosition - vWorldPos;
  vec3 V = normalize(toCam);

  // ==========================================================
  // UNDERWATER MODE — Snell's Window + Shimmering TIR Ceiling
  // ==========================================================
  if (uCameraBelow > 0.5) {
    vec3 rayDir = -V;
    float cosI = clamp(dot(rayDir, N), 0.0, 1.0);

    float snellMask = smoothstep(0.55, 0.72, cosI);
    vec3 refractedDir = normalize(vec3(rayDir.x * 1.18 + N.x * 0.52, max(rayDir.y, 0.08), rayDir.z * 1.18 + N.z * 0.52));
    vec3 skyThrough = evalSkyReflection(refractedDir, sunDir);
    float sunDisc = pow(max(dot(refractedDir, sunDir), 0.0001), 48.0) * 1.25;
    float sunCore = pow(max(dot(refractedDir, sunDir), 0.0001), 220.0) * 1.8;
    vec3 windowCol = mix(uWaterScatter * 0.75, skyThrough * 1.18, 0.76) + uSunColor * (sunDisc * 0.6 + sunCore * 1.0);

    float caust = evalCaustics(vWorldPos.xz + N.xz * 2.4, uTime * 1.25);
    vec3 tirBase = mix(uWaterDeep * 0.9, uWaterShallow * 0.75, 0.30 + 0.35 * pow(max(cosI, 0.0001), 1.4));
    vec3 tirCol = tirBase + uWaterScatter * caust * 0.34 + uBioGlow * vec3(0.10, 0.85, 0.92) * caust * 0.28;

    float edgeGlow = exp(-pow(max((cosI - 0.64) * 11.0, 0.0001), 2.0));
    vec3 col = mix(tirCol, windowCol, snellMask);
    col += mix(uWaterScatter, uSunGlowColor, 0.45) * edgeGlow * 0.40;

    float uwFog = 1.0 - exp(-uUnderwaterDensity * uUnderwaterDensity * vDist * vDist);
    col = mix(col, uUnderwaterFog, clamp(uwFog, 0.0, 1.0));
    float uwAlpha = mix(0.84, 0.98, clamp(uwFog * 0.8 + (1.0 - snellMask) * 0.25, 0.0, 1.0));
    gl_FragColor = vec4(col, uwAlpha);
    return;
  }

  // ==========================================================
  // ABOVE-WATER — Photorealistic Beer-Lambert, Fresnel, SSS, Surf & Kelvin Wake
  // ==========================================================
  float shoreDist = sampleIslandShoreDist(vWorldPos.xz);
  float depth = sampleSeabedDepth(vWorldPos.xz, shoreDist);
  float opticalDepth = depth / max(V.y, 0.18);

  // Refracted coral-sand seabed tint + animated sunlit caustics
  vec2 refrUv = vWorldPos.xz - N.xz * clamp(depth * 0.48, 0.0, 2.4);
  float sandPatch = fbm2(refrUv * 0.085);
  float coralPatch = smoothstep(0.52, 0.82, noise2(refrUv * 0.19 + vec2(17.3, -8.4)));
  vec3 sandCol = vec3(0.68, 0.60, 0.44);
  vec3 coralCol = mix(vec3(0.52, 0.34, 0.26), vec3(0.14, 0.48, 0.44), noise2(refrUv * 0.32));
  vec3 reefBed = mix(sandCol * 0.72, sandCol, sandPatch);
  reefBed = mix(reefBed, coralCol, coralPatch * 0.58);

  if (vDist < 155.0) {
    float caust = evalCaustics(refrUv, uTime);
    float caustFade = exp(-depth * 0.22) * (1.0 - smoothstep(45.0, 155.0, vDist));
    reefBed += mix(vec3(0.18, 0.94, 0.90), uSunColor, 0.55) * caust * caustFade * 0.62;
  }

  // True Beer-Lambert depth absorption: rich emerald shallows -> deep oceanic sapphire!
  vec3 absorb = exp(-opticalDepth * vec3(0.54, 0.145, 0.105));
  float shallowFactor = exp(-depth * 0.19);
  vec3 volumeCol = mix(uWaterDeep * 0.82, uWaterShallow * 0.86, clamp(shallowFactor * 1.05, 0.0, 1.0));
  vec3 waterBody = mix(volumeCol, reefBed * absorb + uWaterShallow * (1.0 - absorb) * 0.34, clamp(shallowFactor * 0.88, 0.0, 0.92));

  // Translucent emerald subsurface scattering (SSS) inside sunlit thin wave crests
  float wavePeakNorm = clamp((vWaveHeight / max(uWaveAmp, 0.20)) * 0.55 + 0.32, 0.0, 1.0);
  vec3 sssDir = normalize(-sunDir + N * 0.58);
  float sssView = pow(max(dot(V, sssDir), 0.0001), 3.2);
  float sss = (0.28 + 0.72 * sssView) * wavePeakNorm * (0.55 + 0.45 * shallowFactor);
  waterBody += uWaterScatter * sss * (0.34 + 0.18 * uBioGlow);

  // Physical Schlick Fresnel (F0 = 0.02): deep rich water looking down, crisp mirror reflection at grazing angles!
  float NoV = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.02 + 0.98 * pow(max(1.0 - NoV, 0.0001), 5.0);
  fresnel = clamp(fresnel, 0.02, 0.94);

  vec3 reflDir = reflect(-V, N);
  reflDir.y = max(reflDir.y, 0.012);
  vec3 skyRefl = evalSkyReflection(normalize(reflDir), sunDir);

  // Crisp dual-lobe GGX sun glitter (tight wet sparkle + warm broad shimmer)
  float specSparkle = ggxSpecular(N, V, sunDir, 0.028);
  float specSheen = ggxSpecular(N, V, sunDir, 0.15);
  float specFade = 1.0 - smoothstep(180.0, 420.0, vDist);
  vec3 specCol = mix(uSunColor, uSunGlowColor, 0.28) * (min(specSparkle, 4.5) * 1.45 + min(specSheen, 1.5) * 0.48) * specFade;
  specCol *= mix(1.0, 0.55, uStarIntensity * 0.65 + uFoamBoost * 0.20);

  vec3 col = mix(waterBody, skyRefl, fresnel) + specCol;

  // ==========================================================
  // FOAM: Wave Crests + Island Shoreline Breaking Surf + Procedural Kelvin V-Wake!
  // ==========================================================
  float foam = 0.0;
  float laceMask = 0.5;
  if (vDist < 220.0) {
    float foamNoiseA = fbm2(vWorldPos.xz * 0.38 + vec2(uTime * 0.12, -uTime * 0.08));
    float foamNoiseB = noise2(vWorldPos.xz * 1.15 - vec2(uTime * 0.20, uTime * 0.15));
    laceMask = smoothstep(0.30, 0.72, foamNoiseA * 0.62 + foamNoiseB * 0.48);

    // 1. Open-ocean wave whitecaps
    float crestTrigger = smoothstep(0.36, 0.82, vWaveHeight / max(uWaveAmp, 0.32) + (1.0 - N.y) * 1.85);
    foam += crestTrigger * (0.68 + 0.75 * uFoamBoost) * laceMask;

    // 2. Real animated island shoreline surf waves!
    if (shoreDist < 9.5) {
      float shoreBand = 1.0 - smoothstep(-0.6, 5.2, shoreDist);
      float surfWave = pow(max(0.0, sin(shoreDist * 1.65 - uTime * 2.4 + foamNoiseA * 3.2)), 3.0);
      float surfRing = surfWave * (1.0 - smoothstep(0.5, 8.8, shoreDist)) * (0.45 + 0.55 * laceMask);
      float contactFoam = (1.0 - smoothstep(-0.8, 2.2, shoreDist)) * (0.65 + 0.35 * laceMask);
      foam = max(foam, clamp(contactFoam * 0.95 + surfRing * 0.75 + shoreBand * laceMask * 0.38, 0.0, 1.0));
    }

    foam *= (1.0 - smoothstep(145.0, 220.0, vDist));
  }

  // 3. Procedural Kelvin V-Wake directly on the ocean surface behind the Skimwing!
  vec2 relP = vWorldPos.xz - uPlayerPos.xz;
  float along = dot(relP, -uPlayerDir); // positive behind player
  vec2 rightDir = vec2(-uPlayerDir.y, uPlayerDir.x);
  float across = abs(dot(relP, rightDir));
  if (along > -2.5 && along < 42.0 && across < 18.0 && uPlayerContact > 0.05) {
    float spdNorm = clamp(uPlayerSpeed / 24.0, 0.0, 1.2);
    float fadeBack = exp(-max(0.0, along) * 0.075) * smoothstep(-2.2, 1.2, along);
    // Kelvin 19.5-deg V-arms + turbulent center prop wash
    float armHalfW = 1.1 + max(0.0, along) * 0.34;
    float armDist = abs(across - armHalfW);
    float vArm = exp(-armDist * armDist * 0.65) * (0.55 + 0.45 * sin(along * 2.6 - uTime * 11.0));
    float centerWash = exp(-across * across * 0.52) * exp(-max(0.0, along) * 0.11);
    float wakeLace = smoothstep(0.24, 0.74, noise2(vWorldPos.xz * 0.85 - uPlayerDir * uTime * 3.5));
    float kelvinFoam = (vArm * 0.78 + centerWash * 0.62) * fadeBack * (0.45 + 0.55 * wakeLace) * uPlayerContact * spdNorm;
    foam = clamp(foam + kelvinFoam, 0.0, 1.0);
  }

  vec3 foamTint = mix(vec3(0.95, 0.98, 1.0), uSunColor * 1.04, 0.18 * (1.0 - uStarIntensity));
  foamTint = mix(foamTint, vec3(0.45, 0.96, 1.0), uBioGlow * 0.38);
  col = mix(col, foamTint, foam * 0.86);

  // Bioluminescent crests & wake glow (Glowtide Night)
  if (uBioGlow > 0.01) {
    float swirl = noise2(vWorldPos.xz * 0.16 + vec2(-uTime * 0.08, uTime * 0.06));
    float bioVein = smoothstep(0.56, 0.86, swirl) * smoothstep(0.18, 0.85, wavePeakNorm + foam * 0.9);
    float playerDist = length(relP);
    float bioWake = exp(-playerDist * 0.14) * uPlayerContact * 0.85;
    vec3 bioColor = mix(vec3(0.05, 0.85, 0.92), vec3(0.28, 1.0, 0.86), swirl);
    col += bioColor * (bioVein * 0.88 + foam * 0.45 + bioWake) * uBioGlow * (1.0 - smoothstep(130.0, 270.0, vDist));
  }

  // Exact THREE.FogExp2 horizon dissolve matching sky dome & scene fog
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
  col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

  // Rich glass-clear shallow transparency -> solid deep ocean & reflective grazing angles
  float shallowClear = smoothstep(0.6, 8.5, depth);
  float alpha = mix(0.42, 0.84, clamp(shallowClear * 0.65 + fresnel * 0.55, 0.0, 1.0));
  alpha = mix(alpha, 0.95, clamp(smoothstep(8.5, 18.0, depth) * 0.55 + fresnel * 0.55, 0.0, 1.0));
  alpha = mix(alpha, 0.99, clamp(foam * 0.88 + fogFactor * 0.94, 0.0, 1.0));

  gl_FragColor = vec4(col, alpha);
}
`;
