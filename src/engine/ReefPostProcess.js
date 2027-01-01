import * as THREE from "three";

const GRADE_IDS = {
  default: 0,
  dawn: 1,
  teal: 2,
  biolume: 3,
  film: 4,
};

const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
precision highp float;

uniform sampler2D tColor;
uniform vec2 uTexelSize;
uniform float uExposure;
uniform float uHighTier;
uniform float uGrade;
uniform float uUnderwater;
uniform float uDroplet;
uniform float uSurge;
uniform float uTime;

varying vec2 vUv;

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 rrtAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / max(b, vec3(0.0001));
}

vec3 acesFilmic(vec3 color) {
  const mat3 acesIn = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 acesOut = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602)
  );
  color *= max(uExposure, 0.25) / 0.6;
  color = acesIn * color;
  color = rrtAndODTFit(color);
  color = acesOut * color;
  return clamp(color, 0.0, 1.0);
}

vec3 applyGrade(vec3 c, float g) {
  if (g < 0.5) {
    // Default: crisp Pandoran balance — turquoise depth + sunlit gold lift
    c = (c - 0.5) * 1.06 + 0.5;
    float y = luma(c);
    c = mix(vec3(y), c, 1.08);
    c *= vec3(1.01, 1.02, 1.01);
  } else if (g < 1.5) {
    // Dawn: warm peach-amber highlights & soft rose-teal shadows
    c = pow(max(c, vec3(0.0001)), vec3(0.95, 0.99, 1.06));
    c = mix(c * vec3(0.96, 0.98, 1.05), c * vec3(1.12, 1.02, 0.90), smoothstep(0.2, 0.8, luma(c)));
    c = (c - 0.5) * 1.05 + 0.51;
  } else if (g < 2.5) {
    // Teal: cinema teal shadows & sunlit golden highlights
    float y = luma(c);
    vec3 shadowTint = vec3(0.84, 1.06, 1.10);
    vec3 highTint = vec3(1.12, 1.03, 0.88);
    c *= mix(shadowTint, highTint, smoothstep(0.18, 0.78, y));
    c = (c - 0.5) * 1.10 + 0.5;
    float y2 = luma(c);
    c = mix(vec3(y2), c, 1.12);
  } else if (g < 3.5) {
    // Biolume: deep indigo-teal twilight with radiant cyan/emerald glow pop
    float y = luma(c);
    c = pow(max(c, vec3(0.0001)), vec3(1.14, 1.02, 0.94));
    c *= mix(vec3(0.82, 0.96, 1.18), vec3(0.92, 1.12, 1.16), smoothstep(0.2, 0.85, y));
    float cyanBoost = smoothstep(0.45, 0.95, c.g + c.b - c.r * 0.9);
    c += vec3(0.0, 0.08, 0.12) * cyanBoost;
  } else {
    // Film: gentle S-curve, lifted matte blacks, warm highlight rolloff
    c = c * 0.94 + 0.032;
    c = smoothstep(0.0, 1.0, c) * 0.55 + c * 0.45;
    float y = luma(c);
    c = mix(vec3(y), c, 0.94);
    c *= vec3(1.03, 1.00, 0.96);
  }
  return clamp(c, 0.0, 1.0);
}

void main() {
  vec2 centered = vUv - 0.5;
  float dist = length(centered);
  vec2 uv = vUv;

  // Delicate underwater optical warp when submerged
  if (uUnderwater > 0.01) {
    float ripple = uUnderwater * 0.0042;
    uv.x += sin(uv.y * 22.0 + uTime * 2.4) * ripple;
    uv.y += cos(uv.x * 18.0 + uTime * 1.9) * ripple * 0.7;
  }

  // Screen-edge droplet micro-refraction sheen
  if (uDroplet > 0.01) {
    float edgeMask = smoothstep(0.32, 0.72, dist);
    float bead = sin(uv.x * 38.0 + sin(uv.y * 29.0) * 1.8) * cos(uv.y * 34.0 - uTime * 0.4);
    vec2 dir = centered / max(dist, 0.001);
    uv -= dir * (bead * 0.0045 * edgeMask * uDroplet);
  }

  uv = clamp(uv, vec2(0.001), vec2(0.999));

  vec3 col = texture2D(tColor, uv).rgb;

  // Subtle radial chromatic edge split during Tide Surge
  if (uSurge > 0.01) {
    vec2 shift = centered * (0.0042 * uSurge * smoothstep(0.18, 0.72, dist));
    float r = texture2D(tColor, clamp(uv + shift, vec2(0.001), vec2(0.999))).r;
    float b = texture2D(tColor, clamp(uv - shift, vec2(0.001), vec2(0.999))).b;
    col.r = mix(col.r, r, 0.65);
    col.b = mix(col.b, b, 0.65);
  }

  // Fast single-pass warm threshold soft-glow halo on high tier (no multi-pass blur!)
  if (uHighTier > 0.5) {
    vec3 glow = vec3(0.0);
    vec2 r1 = uTexelSize * 2.2;
    vec2 r2 = uTexelSize * 5.2;

    vec3 s0 = texture2D(tColor, clamp(uv + vec2(r1.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 s1 = texture2D(tColor, clamp(uv - vec2(r1.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 s2 = texture2D(tColor, clamp(uv + vec2(0.0, r1.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 s3 = texture2D(tColor, clamp(uv - vec2(0.0, r1.y), vec2(0.001), vec2(0.999))).rgb;

    vec3 s4 = texture2D(tColor, clamp(uv + vec2(r2.x, r2.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 s5 = texture2D(tColor, clamp(uv + vec2(-r2.x, r2.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 s6 = texture2D(tColor, clamp(uv + vec2(r2.x, -r2.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 s7 = texture2D(tColor, clamp(uv + vec2(-r2.x, -r2.y), vec2(0.001), vec2(0.999))).rgb;

    vec3 avgNear = (s0 + s1 + s2 + s3) * 0.25;
    vec3 avgFar = (s4 + s5 + s6 + s7) * 0.25;
    float lumNear = luma(avgNear);
    float lumFar = luma(avgFar);

    glow += avgNear * smoothstep(0.76, 1.55, lumNear) * 0.24;
    glow += avgFar * smoothstep(0.84, 1.75, lumFar) * 0.20;
    glow *= vec3(1.06, 0.99, 0.92);
    col += glow;
  }

  // ACES Filmic Tone Mapping
  col = acesFilmic(col);

  // Photo grade LUT curve
  col = applyGrade(col, uGrade);

  // Underwater turquoise optical absorption tint
  if (uUnderwater > 0.01) {
    float depthVig = smoothstep(0.18, 0.85, dist);
    vec3 waterTint = mix(vec3(0.46, 0.94, 0.95), vec3(0.10, 0.50, 0.58), depthVig);
    col = mix(col, col * waterTint + vec3(0.01, 0.06, 0.08), clamp(uUnderwater * 0.62, 0.0, 0.62));
  }

  // Radial speed lines on Tide Surge
  if (uSurge > 0.01) {
    float angle = atan(centered.y, centered.x);
    float streaks = pow(max(abs(sin(angle * 22.0 + sin(angle * 7.0) * 1.4)), 0.0001), 16.0);
    float anim = smoothstep(0.25, 0.92, sin(angle * 11.0 + uTime * 22.0) * 0.5 + 0.5);
    float radialMask = smoothstep(0.28, 0.68, dist);
    float lineAmt = streaks * mix(0.45, 1.0, anim) * radialMask * uSurge * 0.34;
    col = mix(col, vec3(0.78, 0.99, 1.0), clamp(lineAmt, 0.0, 0.42));
  }

  // Subtle screen-edge droplet glint specular highlight
  if (uDroplet > 0.01) {
    float rim = smoothstep(0.46, 0.78, dist) * uDroplet;
    col += vec3(0.08, 0.14, 0.15) * rim;
  }

  // Refined soft vignette (keeps bright lagoon water open & vivid)
  float vignette = smoothstep(0.92, 0.36, dist);
  col *= mix(0.84, 1.0, vignette);

  // Linear -> sRGB display encoding
  col = pow(max(col, vec3(0.0001)), vec3(1.0 / 2.2));
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/**
 * Single-pass / High-tier post-processing pipeline.
 * - "balanced": UnsignedByteType @ 0.78x, single-pass fullscreen composite.
 * - "high": HalfFloatType @ 1.0x (falls back to UnsignedByteType if unsupported)
 *   with fast single-pass 8-tap neighborhood soft-glow halo.
 * Always restores renderer.setRenderTarget(null) after rendering.
 */
export class ReefPostProcess {
  constructor(renderer, scene, camera, tier = "balanced") {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.tier = tier === "high" ? "high" : "balanced";
    this.width = 1280;
    this.height = 720;
    this._hasRendered = false;
    this._clockStart = performance.now() * 0.001;

    this._canHalfFloat = this._checkHalfFloatSupport();
    this._target = null;

    this._quadScene = new THREE.Scene();
    this._quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this._uniforms = {
      tColor: { value: null },
      uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
      uExposure: { value: 1.0 },
      uHighTier: { value: this.tier === "high" ? 1.0 : 0.0 },
      uGrade: { value: 0.0 },
      uUnderwater: { value: 0.0 },
      uDroplet: { value: 0.0 },
      uSurge: { value: 0.0 },
      uTime: { value: 0.0 },
    };

    this._quadMaterial = new THREE.ShaderMaterial({
      uniforms: this._uniforms,
      vertexShader: QUAD_VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this._quadMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._quadMaterial);
    this._quadMesh.frustumCulled = false;
    this._quadScene.add(this._quadMesh);

    // Measure initial renderer size safely
    const size = new THREE.Vector2();
    renderer.getSize(size);
    this.resize(Math.max(2, size.x || 1280), Math.max(2, size.y || 720));
  }

  _checkHalfFloatSupport() {
    try {
      const gl = this.renderer.getContext();
      if (!gl) return false;
      if (this.renderer.capabilities && this.renderer.capabilities.isWebGL2) {
        return Boolean(
          gl.getExtension("EXT_color_buffer_float") ||
            gl.getExtension("EXT_color_buffer_half_float")
        );
      }
      return Boolean(gl.getExtension("OES_texture_half_float"));
    } catch {
      return false;
    }
  }

  _createTarget(rtW, rtH) {
    const useHalf = this.tier === "high" && this._canHalfFloat;
    const rt = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: useHalf ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    return rt;
  }

  _computeTargetDims(width, height) {
    const dpr = Math.min(this.renderer.getPixelRatio ? this.renderer.getPixelRatio() : 1, 2);
    const scale = this.tier === "high" ? 1.0 : 0.68;
    const rtW = Math.max(2, Math.round(width * dpr * scale));
    const rtH = Math.max(2, Math.round(height * dpr * scale));
    return { rtW, rtH };
  }

  setTier(tier) {
    const next = tier === "high" ? "high" : "balanced";
    if (next === this.tier && this._target) return;
    this.tier = next;
    this._uniforms.uHighTier.value = next === "high" ? 1.0 : 0.0;
    this._rebuildTarget();
  }

  setGrade(gradeName) {
    this._uniforms.uGrade.value = GRADE_IDS[gradeName] ?? 0;
  }

  setUnderwater(amount) {
    this._uniforms.uUnderwater.value = Math.max(0, Math.min(1, Number(amount) || 0));
  }

  setDroplet(alpha) {
    this._uniforms.uDroplet.value = Math.max(0, Math.min(1, Number(alpha) || 0));
  }

  setSurge(amount) {
    this._uniforms.uSurge.value = Math.max(0, Math.min(1, Number(amount) || 0));
  }

  _rebuildTarget() {
    const { rtW, rtH } = this._computeTargetDims(this.width, this.height);
    if (this._target) {
      this._target.dispose();
    }
    this._target = this._createTarget(rtW, rtH);
    this._uniforms.tColor.value = this._target.texture;
    this._uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
  }

  resize(width, height) {
    const w = Math.max(2, Math.round(width || this.width));
    const h = Math.max(2, Math.round(height || this.height));
    this.width = w;
    this.height = h;

    const { rtW, rtH } = this._computeTargetDims(w, h);
    if (!this._target) {
      this._target = this._createTarget(rtW, rtH);
    } else if (this._target.width !== rtW || this._target.height !== rtH) {
      this._target.setSize(rtW, rtH);
    }
    this._uniforms.tColor.value = this._target.texture;
    this._uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);

    // Immediately redraw after resize so mobile orientation changes never flash black
    if (this._hasRendered) {
      this.render();
    }
  }

  render() {
    if (!this._target) {
      this._rebuildTarget();
    }

    const r = this.renderer;
    const prevToneMapping = r.toneMapping;
    const prevAutoClear = r.autoClear;

    this._uniforms.uExposure.value = r.toneMappingExposure || 1.0;
    this._uniforms.uTime.value = performance.now() * 0.001 - this._clockStart;

    try {
      // Scene pass into offscreen RT (linear output, tone mapping done in composite)
      r.toneMapping = THREE.NoToneMapping;
      r.autoClear = true;
      r.setRenderTarget(this._target);
      r.clear();
      r.render(this.scene, this.camera);

      // Composite pass straight to default framebuffer
      r.setRenderTarget(null);
      r.autoClear = true;
      r.clear();
      r.render(this._quadScene, this._quadCamera);
      this._hasRendered = true;
    } finally {
      r.toneMapping = prevToneMapping;
      r.autoClear = prevAutoClear;
      r.setRenderTarget(null);
    }
  }

  dispose() {
    if (this._target) {
      this._target.dispose();
      this._target = null;
    }
    this._quadMesh.geometry.dispose();
    this._quadMaterial.dispose();
  }
}
