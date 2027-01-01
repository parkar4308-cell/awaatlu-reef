import "./style.css";
import * as THREE from "three";
import { ReefSimulation } from "./sim/ReefSimulation.js";
import { STAGE_SPECS } from "./sim/StageSpecs.js";
import { AtmosphereManager } from "./world/StageAtmosphere.js";
import { OceanWorld } from "./world/OceanWorld.js";
import { ReefStageBuilder } from "./world/ReefStageBuilder.js";
import { WildlifeRig } from "./world/WildlifeRig.js";
import { ReefFX } from "./fx/ReefFX.js";
import { ReefAudio } from "./audio/ReefAudio.js";
import { ReefCamera } from "./camera/ReefCamera.js";
import { ReefPostProcess } from "./engine/ReefPostProcess.js";
import { ReefHUD } from "./ui/ReefHUD.js";

function detectGpuProfile() {
  const isNarrow = window.innerWidth <= 900;
  let isSoftwareGL = false;
  try {
    const testCanvas = document.createElement("canvas");
    const gl = testCanvas.getContext("webgl2") || testCanvas.getContext("webgl");
    if (gl) {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        const rendererStr = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "").toLowerCase();
        if (/swiftshader|llvmpipe|software|mesa offscreen|angle.*swiftshader/.test(rendererStr)) {
          isSoftwareGL = true;
        }
      }
    }
  } catch {
    return { tier: "balanced", isSoftwareGL: true };
  }
  return {
    tier: isSoftwareGL || isNarrow ? "balanced" : "high",
    isSoftwareGL,
  };
}

class AwaatluApp {
  constructor() {
    this.container = document.getElementById("app") || document.body;
    const profile = detectGpuProfile();
    this.tier = profile.tier;
    this.isSoftwareGL = profile.isSoftwareGL;
    this.appMode = "loading"; // "loading" | "title" | "playing" | "finished"
    this.photoMode = false;
    this.currentStageId = "metkayina";
    this.lastCamBeforePhoto = "fpv";
    this.lastCamBeforeLookback = "fpv";
    this.lookbackHeld = false;
    this.shadowCounter = 0;
    this.underwaterBlend = 0;
    this.prevBreaching = false;

    // Input state
    this.keys = new Set();
    this.uiActions = { left: false, right: false, jump: false, dive: false, surge: false };
    this.pointerSteer = 0;
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragLastX = 0;
    this.dragLastY = 0;

    // FPS tracking
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.fps = 60;
    this.lastTime = performance.now();
    this.simTime = 0;

    this._tmpTipL = new THREE.Vector3();
    this._tmpTipR = new THREE.Vector3();
    this._tmpSunDir = new THREE.Vector3();
    this._tmpFogColor = new THREE.Color();

    this._initRenderer();
    this._initHUD();
    this._bindEvents();
    this._boot();
  }

  _initRenderer() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true, // supports Photo Mode PNG snapshot
    });
    this.renderer.setSize(w, h);
    const maxDpr = this.isSoftwareGL ? 1.0 : this.tier === "high" ? 1.65 : 1.15;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // ReefPostProcess owns ACES filmic tone mapping cleanly (prevents double-tonemap)
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.isSoftwareGL ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
    // Throttled shadow refreshes keep SwiftShader & integrated laptops ultra-smooth
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2("#edd3b8", 0.0022);

    this.camera = new THREE.PerspectiveCamera(68, w / h, 0.2, 1600);
    this.camera.position.set(0, 2.5, 0.42);

    // Primary sunlight & hemisphere fill (tuned per stage by AtmosphereManager)
    const shadowSize = this.isSoftwareGL ? 512 : this.tier === "high" ? 2048 : 1024;
    this.sunLight = new THREE.DirectionalLight("#ffdcb4", 2.8);
    this.sunLight.position.set(60, 32, -120);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 300;
    const d = 68;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight("#cbe3f5", "#1c6e73", 0.9);
    this.scene.add(this.hemiLight);

    // Core systems
    this.sim = new ReefSimulation(this.currentStageId);
    this.atmosphere = new AtmosphereManager(this.renderer);
    this.ocean = new OceanWorld(this.scene, this.tier);
    this.stageBuilder = new ReefStageBuilder(this.scene);
    this.wildlife = new WildlifeRig(this.scene);
    this.fx = new ReefFX(this.scene);
    this.audio = new ReefAudio();
    this.camCtrl = new ReefCamera(this.camera);
    this.post = new ReefPostProcess(this.renderer, this.scene, this.camera, this.tier);
  }

  _initHUD() {
    this.hud = new ReefHUD(this.container, {
      onSelectStage: (stageId) => {
        this.audio.unlock();
        if (stageId && STAGE_SPECS[stageId]) {
          this.currentStageId = stageId;
          this._loadStage(stageId, false);
        }
      },
      onStart: (stageId) => {
        this.audio.unlock();
        const target = stageId && STAGE_SPECS[stageId] ? stageId : this.currentStageId;
        this.startStage(target);
      },
      onRestart: () => {
        this.audio.unlock();
        this.startStage(this.currentStageId);
      },
      onTitle: () => {
        this.photoMode = false;
        this.hud.setPhotoOpen(false);
        this.appMode = "title";
        this.camCtrl.setMode("fpv");
        this._loadStage(this.currentStageId, false);
        this.hud.showTitle();
      },
      onCycleCamera: () => {
        this.audio.unlock();
        if (this.photoMode) this._setPhotoMode(false);
        const next = this.camCtrl.cycleMode();
        this.hud.showBanner(`Camera: ${next.toUpperCase()}`, 1200);
      },
      onTogglePhoto: () => {
        this.audio.unlock();
        this._setPhotoMode(!this.photoMode);
      },
      onSetGrade: (grade) => {
        this.post.setGrade(grade);
      },
      onToggleMute: () => {
        this.audio.unlock();
        const next = !this.audio.isMuted();
        this.audio.setMuted(next);
        this.hud.setMuted(next);
      },
      onSetVolume: (v) => {
        this.audio.unlock();
        this.audio.setMasterVolume(v);
      },
      onSetQuality: (tier) => {
        this.tier = tier === "high" ? "high" : "balanced";
        this.post.setTier(this.tier);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.tier === "high" ? 1.65 : 1.15));
        this.renderer.shadowMap.needsUpdate = true;
        this.hud.showBanner(`Quality: ${this.tier.toUpperCase()}`, 1200);
      },
      onAction: (name, active) => {
        this.audio.unlock();
        if (name in this.uiActions) {
          this.uiActions[name] = Boolean(active);
        }
      },
    });
  }

  _bindEvents() {
    window.addEventListener("resize", () => this._onResize());
    window.addEventListener("keydown", (e) => this._onKeyDown(e));
    window.addEventListener("keyup", (e) => this._onKeyUp(e));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        this.lastTime = performance.now();
      }
    });

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointerdown", (e) => {
      this.audio.unlock();
      if (e.button !== 0 && e.pointerType === "mouse") return;
      this.isDragging = true;
      this.dragStartX = e.clientX;
      this.dragLastX = e.clientX;
      this.dragLastY = e.clientY;
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.isDragging) return;
      const dx = e.clientX - this.dragLastX;
      const dy = e.clientY - this.dragLastY;
      this.dragLastX = e.clientX;
      this.dragLastY = e.clientY;
      if (this.photoMode) {
        this.camCtrl.orbitPhoto(dx, dy, 0);
      } else if (this.appMode === "playing") {
        const span = Math.max(90, window.innerWidth * 0.22);
        this.pointerSteer = Math.max(-1, Math.min(1, (e.clientX - this.dragStartX) / span));
      }
    });
    window.addEventListener("pointerup", () => {
      this.isDragging = false;
      this.pointerSteer = 0;
    });
    canvas.addEventListener(
      "wheel",
      (e) => {
        if (this.photoMode) {
          this.camCtrl.orbitPhoto(0, 0, e.deltaY * 0.015);
        }
      },
      { passive: true }
    );
  }

  _onResize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.post.resize(w, h);
    // Immediate extra flush prevents transient black canvas on mobile viewport change
    this.renderer.shadowMap.needsUpdate = true;
    this.post.render();
  }

  _onKeyDown(e) {
    const code = e.code;
    if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(code)) {
      e.preventDefault();
    }
    this.audio.unlock();
    this.keys.add(code);

    if (code === "KeyC" && !e.repeat && this.appMode === "playing") {
      if (this.photoMode) this._setPhotoMode(false);
      const next = this.camCtrl.cycleMode();
      this.hud.showBanner(`Camera: ${next.toUpperCase()}`, 1200);
    } else if (code === "KeyQ" && !e.repeat && this.appMode === "playing") {
      if (!this.lookbackHeld) {
        this.lastCamBeforeLookback = this.camCtrl.getMode();
        this.camCtrl.setMode("lookback");
        this.lookbackHeld = true;
      }
    } else if (code === "KeyP" && !e.repeat && (this.appMode === "playing" || this.appMode === "finished")) {
      this._setPhotoMode(!this.photoMode);
    } else if (code === "KeyM" && !e.repeat) {
      const next = !this.audio.isMuted();
      this.audio.setMuted(next);
      this.hud.setMuted(next);
    } else if (code === "KeyR" && !e.repeat && this.appMode !== "loading") {
      this.startStage(this.currentStageId);
    } else if (code === "Enter" && this.appMode === "title") {
      this.startStage(this.currentStageId);
    } else if (code === "Escape") {
      if (this.photoMode) {
        this._setPhotoMode(false);
      } else {
        this.hud.setSettingsOpen(false);
      }
    }
  }

  _onKeyUp(e) {
    this.keys.delete(e.code);
    if (e.code === "KeyQ" && this.lookbackHeld) {
      this.lookbackHeld = false;
      this.camCtrl.setMode(this.lastCamBeforeLookback || "fpv");
    }
  }

  _setPhotoMode(open) {
    this.photoMode = open;
    this.hud.setPhotoOpen(open);
    if (open) {
      this.lastCamBeforePhoto = this.camCtrl.getMode();
      this.camCtrl.setMode("photo");
    } else {
      this.camCtrl.setMode(this.lastCamBeforePhoto || "fpv");
    }
  }

  async _boot() {
    this.hud.setLoadProgress(6, "Initializing Pandora reef ocean…");
    let stageProg = 0;
    let wildProg = 0;
    const syncProgress = () => {
      const pct = Math.min(72, 10 + Math.round((stageProg * 0.45 + wildProg * 0.25) * 62));
      this.hud.setLoadProgress(pct, "Loading Poly Haven scans & sculpted wildlife…");
    };

    try {
      await Promise.all([
        this.stageBuilder.loadAssets((p) => {
          stageProg = Number.isFinite(p) ? p : 0.5;
          syncProgress();
        }),
        this.wildlife.loadAssets((p) => {
          wildProg = Number.isFinite(p) ? p : 0.5;
          syncProgress();
        }),
        this.audio.loadAll(),
      ]);
    } catch (err) {
      console.warn("Asset preload warning:", err);
    }

    this.hud.setLoadProgress(78, "Building Metkayina Shallows & HDRI lighting…");
    await this._loadStage(this.currentStageId, false);

    // Parallel shader warmup behind loading bar so start click has zero hitch
    this.hud.setLoadProgress(92, "Compiling shaders & warming reef lights…");
    this.wildlife.update(0.25, 0.016, this.sim);
    this.ocean.update(0.25, this.camera, this.sim.player, this.sim.stage.waveAmp, false);
    this.camCtrl.update(0.016, this.sim, this.wildlife.getSkimwingRoot(), 0.25);
    this._syncSunTarget();
    try {
      this.renderer.compile(this.scene, this.camera);
    } catch (err) {
      console.warn("Shader compile warmup note:", err);
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.post.render();
    this.post.render();

    // Stage HDRIs load & cache on demand per stage

    this.hud.setLoadProgress(100, "Ready to skim the tide");
    this.appMode = "title";
    this.hud.setReady();
    this.hud.showTitle();

    this.lastTime = performance.now();
    this._loop();
  }

  async _loadStage(stageId, resetPlaying = false) {
    this.currentStageId = STAGE_SPECS[stageId] ? stageId : "metkayina";
    this.sim.reset(this.currentStageId);
    this.photoMode = false;
    this.hud.setPhotoOpen(false);
    this.prevBreaching = false;

    const atmo = this.atmosphere.applySync(this.currentStageId, this.scene, this.sunLight, this.hemiLight);
    this.ocean.setStage(this.sim.stage, atmo);
    this.stageBuilder.buildStage(this.sim.stage, atmo);
    this.wildlife.setStage(this.sim.stage);
    this.fx.setStage(this.currentStageId);
    this.post.setUnderwater(0);
    this.post.setSurge(0);
    this.post.setDroplet(0);
    this.camCtrl.setMode("fpv");

    // Step one gentle pose so the Skimwing & waves frame cleanly immediately
    this.wildlife.update(0.2, 0.016, this.sim);
    this.ocean.update(0.2, this.camera, this.sim.player, this.sim.stage.waveAmp, false);
    this.camCtrl.update(0.016, this.sim, this.wildlife.getSkimwingRoot(), 0.2);
    this._syncSunTarget();
    this.renderer.shadowMap.needsUpdate = true;
    this.post.render();

    // Swap in real Poly Haven PMREM HDRI asynchronously (never blocks frame!)
    this.atmosphere.apply(this.currentStageId, this.scene, this.sunLight, this.hemiLight).then((loadedAtmo) => {
      if (this.currentStageId === stageId && loadedAtmo) {
        this.ocean.setStage(this.sim.stage, loadedAtmo);
        this.renderer.shadowMap.needsUpdate = true;
      }
    });

    if (resetPlaying) {
      this.appMode = "playing";
      this.hud.showPlaying(this.sim.stage);
      this.hud.showBanner(`${this.sim.stage.name} · ${this.sim.stage.biomeLabel}`, 2400);
    }
  }

  startStage(stageId) {
    this._loadStage(stageId, true);
  }

  _readInput() {
    let steer = this.pointerSteer;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft") || this.uiActions.left) steer -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight") || this.uiActions.right) steer += 1;
    steer = Math.max(-1, Math.min(1, steer));

    let throttle = 0.25;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) throttle = 1.0;

    return {
      steer,
      throttle,
      jump: this.keys.has("Space") || this.uiActions.jump,
      dive: this.keys.has("KeyS") || this.keys.has("ArrowDown") || this.uiActions.dive,
      surge: this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") || this.uiActions.surge,
    };
  }

  _syncSunTarget() {
    const p = this.sim.player;
    const atmo = this.atmosphere.getAtmo(this.currentStageId);
    const sd = atmo?.sunDir || [0.42, 0.21, -0.88];
    this._tmpSunDir.set(sd[0], sd[1], sd[2]).normalize();
    this.sunLight.target.position.set(p.x, 0, p.z - 22);
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(this._tmpSunDir, 130);
    this.sunLight.target.updateMatrixWorld();
  }

  _handleEvents(events) {
    for (let i = 0; i < events.length; i++) {
      const evt = events[i];
      this.audio.playEvent(evt);
      const p = this.sim.player;
      if (evt.type === "gate") {
        const g = this.sim.stage.gates[evt.id];
        if (g) this.fx.emitGateBurst(g.x, Math.max(1.2, g.y + 2.8), g.z);
        this.hud.showBanner(evt.isDive ? "Abyss Gate +270!" : `Gate Cleared · ×${this.sim.combo}`, 950);
      } else if (evt.type === "pearl") {
        const pearl = this.sim.stage.pearls[evt.id];
        if (pearl) this.fx.emitPearlBurst(pearl.x, pearl.y, pearl.z);
        this.hud.showBanner("Spirit Pearl +Flow!", 1100);
      } else if (evt.type === "splash" || evt.type === "dive_enter" || evt.type === "dive_exit") {
        this.fx.emitSplash(p.x, 0.2, p.z, evt.type === "splash" ? 1.25 : 0.9);
      } else if (evt.type === "surge") {
        this.hud.showBanner("Tide Flow Surge!", 1000);
      } else if (evt.type === "akula_hit") {
        this.fx.emitSplash(p.x, 0.5, p.z, 1.4);
        this.hud.showBanner("Akula Glanced! Dive or Surge!", 1250);
      } else if (evt.type === "lap") {
        this.hud.showBanner(`Endless Lap ${evt.lap}`, 1500);
      } else if (evt.type === "finish") {
        this.appMode = "finished";
        this.camCtrl.setMode("reunion");
        this.hud.showFinish(this.sim);
      }
    }
  }

  _loop() {
    if (document.hidden) {
      setTimeout(() => requestAnimationFrame(() => this._loop()), 400);
      return;
    }
    const now = performance.now();
    const wallDt = Math.max(0.001, (now - this.lastTime) / 1000);
    const rawDt = Math.min(0.05, wallDt);
    this.lastTime = now;

    // Real FPS counter from unclamped wallDt
    this.fpsAccum += wallDt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.4) {
      this.fps = Math.max(1, Math.round(this.fpsFrames / this.fpsAccum));
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    const atmo = this.atmosphere.getAtmo(this.currentStageId);
    const dt = this.photoMode ? rawDt * 0.06 : rawDt;
    this.simTime += dt;

    if (this.appMode === "playing" && !this.photoMode) {
      const input = this._readInput();
      this.sim.step(dt, input);
      this._handleEvents(this.sim.popEvents());
    } else if (this.appMode === "finished") {
      this.sim.step(dt, {});
    } else if (this.appMode === "title") {
      // Gentle living wave sway & flapping idle pose on title screen
      this.sim.time += rawDt;
      this.sim.player.wingPhase += rawDt * 2.4;
      this.sim.player.surfContact = 0.85;
      // Subtle showcase breathing motion
      this.sim.player.y = 0.92 + Math.sin(this.sim.time * 1.6) * 0.14;
      this.sim.player.roll = Math.sin(this.sim.time * 0.7) * 0.04;
      this.sim.player.pitch = Math.cos(this.sim.time * 1.1) * 0.025;
      this.sim.tulkun.y = -11.0 + Math.max(0, Math.sin(this.sim.time * 0.55 - 0.6)) * 22.0;
    }

    // Trigger dramatic Tulkun breach splash plume when exiting water
    if (this.sim.tulkun.breaching && !this.prevBreaching) {
      this.fx.emitSplash(this.sim.tulkun.x, 0.5, this.sim.tulkun.z, 2.8);
    }
    this.prevBreaching = this.sim.tulkun.breaching;

    // Update rigs, world, camera, FX, audio
    this.wildlife.update(this.simTime, dt, this.sim);
    this.wildlife.getWingTipWorldPositions(this._tmpTipL, this._tmpTipR);
    this.camCtrl.update(rawDt, this.sim, this.wildlife.getSkimwingRoot(), this.simTime);

    const underwater = this.camera.position.y < -0.15 || this.sim.player.inWater;
    this.underwaterBlend += ((underwater ? 1 : 0) - this.underwaterBlend) * Math.min(1, rawDt * 8.0);

    // Match fog color seamlessly underwater vs surface (zero per-frame alloc)
    if (this.scene.fog && atmo) {
      const targetColor = underwater ? atmo.underwaterFog : atmo.fogColor;
      this._tmpFogColor.set(targetColor);
      this.scene.fog.color.lerp(this._tmpFogColor, Math.min(1, rawDt * 6.0));
      this.scene.fog.density =
        THREE.MathUtils.lerp(atmo.fogDensity, atmo.underwaterDensity || 0.042, this.underwaterBlend);
    }

    this.ocean.update(this.sim.time, this.camera, this.sim.player, this.sim.stage.waveAmp, underwater);
    this.stageBuilder.update(this.sim.time, dt, this.sim, atmo);
    this.fx.update(this.sim.time, dt, this.sim, this._tmpTipL, this._tmpTipR);
    this.audio.update(rawDt, this.sim);

    const droplet = this.fx.getLensDropletAlpha();
    this.post.setUnderwater(this.underwaterBlend);
    this.post.setDroplet(droplet);
    this.post.setSurge(this.sim.player.surgeTimer > 0 ? Math.min(1, this.sim.player.surgeTimer / 1.2) : 0);
    this.hud.setDropletAlpha(droplet);

    this._syncSunTarget();
    this.shadowCounter += 1;
    if (this.appMode === "playing") {
      const shadowEvery = this.isSoftwareGL ? 18 : this.tier === "high" ? 2 : 5;
      if (this.shadowCounter % shadowEvery === 0) {
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    this.post.render();
    if (this.appMode === "playing" || this.appMode === "finished") {
      this.hud.update(this.sim, this.camCtrl.getMode(), this.fps, this.tier);
    }

    // Schedule next frame AFTER work finishes so slow software frames never starve Chromium compositor
    if (this.isSoftwareGL) {
      setTimeout(() => requestAnimationFrame(() => this._loop()), 60);
    } else {
      requestAnimationFrame(() => this._loop());
    }
  }
}

window.addEventListener("DOMContentLoaded", () => {
  new AwaatluApp();
});
