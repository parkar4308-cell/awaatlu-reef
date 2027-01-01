/**
 * Atmospheric Pandora sky dome shaders:
 * - Layered Rayleigh/Mie sunset, squall, and night gradient seamlessly fused to uFogColor
 * - Soft drifting multi-octave FBM cumulus + high cirrus clouds warmly lit around the sun
 * - Crisp atmospheric sun disc & halo
 * - Twinkling starfield & violet-teal Pandora nebula for Bay of Ancestors (uStarIntensity)
 */

export const SKY_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldDir;

void main() {
  vWorldDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const SKY_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uHorizonColor;
uniform vec3 uZenithColor;
uniform vec3 uFogColor;
uniform vec3 uSunGlowColor;
uniform vec3 uCloudTint;
uniform float uCloudCover;
uniform float uStarIntensity;

varying vec3 vWorldDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

const mat2 CLOUD_ROT = mat2(0.80, 0.60, -0.60, 0.80);

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    v += a * noise2(p);
    p = CLOUD_ROT * p * 2.03 + vec2(11.7, 7.3);
    a *= 0.48;
  }
  return v;
}

float fbm2(vec2 p) {
  float v = 0.58 * noise2(p);
  p = CLOUD_ROT * p * 2.05 + vec2(7.1, 3.9);
  v += 0.42 * noise2(p);
  return v;
}

float starLayer(vec3 dir, float scale, float threshold) {
  vec3 p = dir * scale;
  vec3 id = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash31(id);
  if (h < threshold) return 0.0;
  vec3 jitter = vec3(hash31(id + 13.7), hash31(id + 29.1), hash31(id + 53.3)) - 0.5;
  float d = length(f - jitter * 0.45);
  float twinkle = 0.72 + 0.28 * sin(uTime * (1.8 + h * 4.2) + h * 62.8318);
  float core = smoothstep(0.18, 0.015, d);
  return core * twinkle * ((h - threshold) / max(1.0 - threshold, 0.0001));
}

void main() {
  vec3 dir = normalize(vWorldDir);
  vec3 sunDir = normalize(uSunDir);
  float up = max(dir.y, 0.0);
  float sunDot = max(dot(dir, sunDir), 0.0);
  float nightMask = clamp(uStarIntensity, 0.0, 1.0);

  // 1. Rayleigh zenith-to-horizon scattering gradient
  float elevCurve = pow(max(up, 0.0001), 0.56);
  vec3 skyCol = mix(uHorizonColor, uZenithColor, elevCurve);

  // Soft warm mid-sky band typical of golden hour & dusk
  float warmBelt = exp(-pow(max(up * 4.2, 0.0001), 1.65)) * (1.0 - 0.58 * nightMask);
  float azimuthBias = 0.32 + 0.68 * pow(max(sunDot, 0.0001), 2.2);
  skyCol += uSunGlowColor * warmBelt * azimuthBias * 0.28;

  // 2. Broad Mie forward-scatter halo around sun / moonlight key
  float mieWide = pow(max(sunDot, 0.0001), 6.0) * (1.0 - 0.55 * nightMask);
  float mieTight = pow(max(sunDot, 0.0001), 42.0) * (1.0 - 0.35 * nightMask);
  skyCol += uSunGlowColor * (mieWide * 0.26 + mieTight * 0.42);

  // 3. Night stars & Pandora violet-teal nebula (Bay of Ancestors)
  if (nightMask > 0.01 && dir.y > -0.02) {
    float horizonHide = smoothstep(0.02, 0.24, up);
    vec2 nebUv = dir.xz / (up + 0.38) * 1.45;
    float nebA = fbm(nebUv + vec2(1.2, -0.7));
    float nebB = fbm2(nebUv * 1.8 - vec2(2.4, 1.1) + nebA * 0.9);
    vec3 nebulaTeal = vec3(0.04, 0.30, 0.42);
    vec3 nebulaViolet = vec3(0.24, 0.12, 0.42);
    vec3 nebulaCol = mix(nebulaViolet, nebulaTeal, nebA) * smoothstep(0.32, 0.85, nebB);
    skyCol += nebulaCol * horizonHide * nightMask * 0.42;

    float starsFine = starLayer(dir, 108.0, 0.90);
    float starsHero = starLayer(dir, 52.0, 0.955);
    vec3 starTint = mix(vec3(0.76, 0.90, 1.0), vec3(1.0, 0.90, 0.78), hash21(dir.xz * 27.0));
    skyCol += starTint * (starsFine * 0.65 + starsHero * 1.35) * horizonHide * nightMask;
  }

  // 4. Atmospheric sun / moon disc
  float discRadius = mix(0.9982, 0.9972, nightMask);
  float sunDisc = smoothstep(discRadius, discRadius + 0.0014, dot(dir, sunDir));
  float sunHalo = pow(max(sunDot, 0.0001), 220.0) * 0.85;
  vec3 sunCoreColor = mix(vec3(1.0, 0.95, 0.84) * 1.85, vec3(0.72, 0.93, 1.0) * 1.35, nightMask);
  skyCol += sunCoreColor * sunDisc * smoothstep(-0.02, 0.06, dir.y);
  skyCol += uSunGlowColor * sunHalo * smoothstep(-0.04, 0.10, dir.y);

  // 5. Layered drifting FBM cumulus & high cirrus clouds
  if (dir.y > 0.005) {
    float proj = 1.0 / (up + 0.155);
    vec2 wind = vec2(uTime * 0.011, uTime * 0.0055);
    vec2 cloudUv = dir.xz * proj * 0.48 + wind;

    // Cumulus deck
    float baseN = fbm(cloudUv);
    float detailN = fbm2(cloudUv * 2.15 - wind * 1.4);
    float cumulusRaw = baseN * 0.72 + detailN * 0.28;
    float coverThresh = mix(0.68, 0.34, clamp(uCloudCover, 0.0, 1.0));
    float cumulus = smoothstep(coverThresh, coverThresh + 0.24, cumulusRaw);

    // Directional solar scattering (silver lining near sun, darker shaded bellies)
    vec2 towardSun = normalize(sunDir.xz + vec2(0.0001, 0.0)) * 0.24;
    float sunSample = fbm2(cloudUv + towardSun);
    float litFactor = clamp(0.55 + (baseN - sunSample) * 2.6, 0.0, 1.0);
    float forwardGlow = pow(max(sunDot, 0.0001), 4.0) * (1.0 - 0.55 * cumulus);

    vec3 cloudShadow = mix(uZenithColor * 0.72, uFogColor * 0.68, 0.42);
    vec3 cloudLit = mix(uCloudTint, uSunGlowColor, 0.35 + 0.35 * pow(max(sunDot, 0.0001), 3.0));
    vec3 cloudCol = mix(cloudShadow, cloudLit, litFactor);
    cloudCol += uSunGlowColor * forwardGlow * (0.48 - 0.26 * nightMask);

    // High feathery cirrus streaks
    vec2 cirrusUv = dir.xz * (1.0 / (up + 0.22)) * vec2(0.85, 0.30) + wind * 0.65;
    float cirrus = smoothstep(0.54, 0.88, fbm2(cirrusUv * 1.35)) * 0.34;
    vec3 cirrusCol = mix(uCloudTint, uSunGlowColor, 0.48 * azimuthBias);

    float horizonFade = smoothstep(0.015, 0.20, up);
    float distFade = smoothstep(0.0, 0.08, up);
    skyCol = mix(skyCol, cirrusCol, cirrus * horizonFade * (0.55 + 0.45 * uCloudCover));
    skyCol = mix(skyCol, cloudCol, cumulus * horizonFade * (0.78 - 0.22 * nightMask));
    // Re-tint very low clouds toward haze so horizon feels deep & atmospheric
    skyCol = mix(uFogColor, skyCol, mix(0.25, 1.0, distFade));
  }

  // 6. Seamless horizon lock matching scene.fog / OceanWorld fog identically
  float horizonLock = exp(-pow(max(abs(dir.y) * 14.5, 0.0001), 1.35));
  skyCol = mix(skyCol, uFogColor, horizonLock * 0.94);

  // Smooth fade below horizon to match deep ocean haze
  if (dir.y < 0.0) {
    float downT = smoothstep(0.0, -0.35, dir.y);
    skyCol = mix(uFogColor, uFogColor * 0.58 + uZenithColor * 0.22, downT);
  }

  gl_FragColor = vec4(skyCol, 1.0);
}
`;
