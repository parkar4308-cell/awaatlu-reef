import "./style.css";
import * as THREE from "three";
import { HuntSimulation } from "./sim/HuntSimulation.js";
import { HUNT_STAGES } from "./sim/HuntStages.js";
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

class AwaatluHuntApp {
  constructor() {
    this.container = document.getElementById("app") || document.body;
    const profile = detectGpuProfile();
    this.tier = profile.tier;
    this.isSoftwareGL = profile.isSoftwareGL;
    this.appMode = "loading"; // "loading" | "title" | "playing" | "finished"
    this.photoMode = false;
    this.currentStageId = "metkayina";
    this.lastCamBeforePhoto = "action";
    this.shadowCounter = 0;
    this.underwaterBlend = 0;
    this.simTime = 0;
    this.lastTime = performance.now();

    // Input state
    this.keys = new Set();
    this.uiActions = { left: false, right: false, dive: false, jump: false, fire: false };
    this.pendingAimYaw = 0;
    this.pendingAimPitch = 0;
    this.pointerDown = false;
    this.pointerMoved = 0;
    this.pointerLastX = 0;
    this.pointerLastY = 0;
    this.rightMouseAim = false;
    this.fireQueued = false;
    this.diveToggleQueued = false;
    this.jumpCancelQueued = false;

    this._tmpTipL = new THREE.Vector3();
    this._tmpTipR = new THREE.Vector3();
    this._tmpTail = new THREE.Vector3();
    this._loopTimer = null;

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
      preserveDrawingBuffer: true,
    });
    this.renderer.setSize(w, h);
    const maxDpr = this.isSoftwareGL ? 1.0 : this.tier === "high" ? 1.65 : 1.15;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = this.isSoftwareGL ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2("#eccba4", 0.002);

    this.camera = new THREE.PerspectiveCamera(66, w / h, 0.2, 1600);
    this.camera.position.set(1.4, 3.0, 9.5);

    const shadowSize = this.isSoftwareGL ? 512 : this.tier === "high" ? 2048 : 1024;
    this.sunLight = new THREE.DirectionalLight("#ffd194", 2.8);
    this.sunLight.position.set(60, 32, -120);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 300;
    const d = 72;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0022;
    this.sunLight.shadow.normalBias = 0.14;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight("#d8ecf8", "#2e8b8c", 1.45);
    this.scene.add(this.hemiLight);

    this.sim = new HuntSimulation(this.currentStageId);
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
        if (stageId && HUNT_STAGES[stageId]) {
          this.currentStageId = stageId;
          this._loadStage(stageId, false);
        }
      },
      onStart: (stageId) => {
        this.audio.unlock();
        this.startStage(stageId && HUNT_STAGES[stageId] ? stageId : this.currentStageId);
      },
      onRestart: () => {
        this.audio.unlock();
        this.startStage(this.currentStageId);
      },
      onTitle: () => {
        this.photoMode = false;
        this.hud.setPhotoOpen(false);
        this.appMode = "title";
        this.camCtrl.setMode("action");
        this.wildlife.setFirstPerson(false);
        this._loadStage(this.currentStageId, false);
        this.hud.showTitle();
      },
      onCycleCamera: () => {
        this.audio.unlock();
        if (this.photoMode) this._setPhotoMode(false);
        const next = this.camCtrl.cycleMode();
        this.wildlife.setFirstPerson(next === "fpv");
        this.hud.showBanner(`CAMERA: ${next.toUpperCase()}`, 1200);
      },
      onTogglePhoto: () => {
        this.audio.unlock();
        this._setPhotoMode(!this.photoMode);
      },
      onSetGrade: (grade) => {
        this.post.setGrade(grade);
      },
      onSnapshot: () => {
        try {
          const url = this.renderer.domElement.toDataURL("image/png");
          const a = document.createElement("a");
          a.href = url;
          a.download = `awaatlu-${this.currentStageId}.png`;
          a.click();
        } catch {
          // Ignore snapshot restriction
        }
      },
      onToggleMute: () => {
        this.audio.unlock();
        const next = !this.audio.isMuted();
        this.audio.setMuted(next);
        return next;
      },
      onWeapon: (weap) => {
        this.audio.unlock();
        this.sim.player.weapon = weap === "bow" ? "bow" : "spear";
        this.hud.showBanner(weap === "bow" ? "HEAVY BOW EQUIPPED" : "WAR-SPEAR EQUIPPED", 900);
      },
      onAction: (key, down) => {
        this.audio.unlock();
        if (key in this.uiActions) this.uiActions[key] = Boolean(down);
        if (key === "fire" && down) this.fireQueued = true;
      },
      onSpearBoat: (boatId) => {
        this.audio.unlock();
        if (this.appMode === "playing" && !this.photoMode) {
          this.sim.fireAtBoat(boatId);
        }
      },
    });
  }

  _setPhotoMode(open) {
    this.photoMode = Boolean(open);
    if (this.photoMode) {
      this.lastCamBeforePhoto = this.camCtrl.getMode();
      this.camCtrl.setMode("photo");
      this.wildlife.setFirstPerson(false);
    } else {
      this.camCtrl.setMode(this.lastCamBeforePhoto || "action");
      this.wildlife.setFirstPerson(this.camCtrl.getMode() === "fpv");
    }
    this.hud.setPhotoOpen(this.photoMode);
  }

  async _boot() {
    this.hud.setLoading(0.15, "Loading skimwing, rider, fleet & coral atolls...");
    await Promise.all([
      this.wildlife.loadAssets((p) => this.hud.setLoading(0.15 + p * 0.35, "Preparing skimwing & Saltborn hunter...")),
      this.stageBuilder.loadAssets((p) => this.hud.setLoading(0.50 + p * 0.35, "Charting coastal cliffs & Grayhook fleet...")),
      this.audio.loadAll(),
    ]);

    this._loadStage(this.currentStageId, false);
    this.hud.setLoading(1.0, "Ready!");
    this.appMode = "title";
    this.hud.showTitle();
    this.lastTime = performance.now();
    this._scheduleLoop();
  }

  _loadStage(stageId, enterPlaying = true) {
    this.currentStageId = stageId;
    this.sim.reset(stageId);
    const atmo = this.atmosphere.applySync(stageId, this.scene, this.sunLight, this.hemiLight);
    this.ocean.setStage(this.sim.stage, atmo);
    this.stageBuilder.buildStage(this.sim);
    this.fx.setStage(stageId);
    this.camCtrl.setMode("action");
    this.wildlife.setFirstPerson(false);
    this.wildlife.update(0, 0.016, this.sim);
    this.stageBuilder.update(0, this.sim);
    this.renderer.shadowMap.needsUpdate = true;
    if (enterPlaying) {
      this.appMode = "playing";
      this.hud.showPlaying();
      this.hud.showBanner(`${this.sim.stage.name.toUpperCase()} · SPEAR ${this.sim.player.fishTarget} FISH & SINK ${this.sim.player.boatsTotal} WHALERS`, 2800);
    }
  }

  startStage(stageId) {
    this.photoMode = false;
    this.hud.setPhotoOpen(false);
    this._loadStage(stageId, true);
  }

  _bindEvents() {
    window.addEventListener("resize", () => this._onResize());
    window.addEventListener("keydown", (e) => {
      const code = e.code;
      const key = (e.key || "").toLowerCase();
      if (e.repeat && ["Space", "KeyC", "KeyP", "KeyM", "KeyE"].includes(code)) return;
      this.keys.add(code);
      if (this.appMode !== "playing") return;
      this.audio.unlock();
      if (code === "Digit1") {
        this.sim.player.weapon = "spear";
        this.hud.showBanner("WAR-SPEAR", 750);
      } else if (code === "Digit2") {
        this.sim.player.weapon = "bow";
        this.hud.showBanner("HEAVY SEA-BOW", 750);
      } else if (code === "KeyC" || key === "c") {
        if (this.photoMode) this._setPhotoMode(false);
        const next = this.camCtrl.cycleMode();
        this.wildlife.setFirstPerson(next === "fpv");
        const labels = { action: "ACTION CAM", fpv: "FIRST-PERSON", chase: "WIDE CHASE", lookback: "LOOKBACK" };
        this.hud.showBanner(`CAMERA: ${labels[next] || next.toUpperCase()}`, 1200);
      } else if (code === "KeyP" || key === "p") {
        e.preventDefault();
        this._setPhotoMode(!this.photoMode);
      } else if (code === "Escape" && this.photoMode) {
        this._setPhotoMode(false);
      } else if (code === "KeyE" || key === "e") {
        this.diveToggleQueued = true;
      } else if (code === "Space") {
        e.preventDefault();
        if (this.sim.player.mode === "breaching" && this.sim.player.breachSlowTimer > 0) {
          this.jumpCancelQueued = true;
        }
      } else if (code === "KeyM" || key === "m") {
        const m = !this.audio.isMuted();
        this.audio.setMuted(m);
      } else if (code === "KeyF" || code === "Enter") {
        this.fireQueued = true;
      }
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));

    const el = this.renderer.domElement;
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("pointerdown", (e) => {
      this.audio.unlock();
      if (e.button === 2) {
        this.rightMouseAim = true;
        return;
      }
      this.pointerDown = true;
      this.pointerMoved = 0;
      this.pointerLastX = e.clientX;
      this.pointerLastY = e.clientY;
    });
    window.addEventListener("pointermove", (e) => {
      if (!this.pointerDown && !this.rightMouseAim) return;
      const dx = e.clientX - this.pointerLastX;
      const dy = e.clientY - this.pointerLastY;
      this.pointerLastX = e.clientX;
      this.pointerLastY = e.clientY;
      this.pointerMoved += Math.abs(dx) + Math.abs(dy);
      if (this.photoMode) {
        this.camCtrl.orbitPhoto(dx, dy, 0);
      } else if (this.appMode === "playing") {
        this.pendingAimYaw -= dx * 0.0042;
        this.pendingAimPitch -= dy * 0.0036;
      }
    });
    window.addEventListener("pointerup", (e) => {
      if (e.button === 2) {
        this.rightMouseAim = false;
        return;
      }
      if (this.pointerDown && this.appMode === "playing" && !this.photoMode && this.pointerMoved < 14) {
        this.fireQueued = true;
      }
      this.pointerDown = false;
    });
    el.addEventListener("wheel", (e) => {
      if (this.photoMode) this.camCtrl.orbitPhoto(0, 0, e.deltaY);
    }, { passive: true });
  }

  _onResize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.post.resize(w, h);
  }

  _gatherInput() {
    const k = this.keys;
    const steer =
      (k.has("KeyD") || k.has("ArrowRight") || this.uiActions.right ? 1 : 0) -
      (k.has("KeyA") || k.has("ArrowLeft") || this.uiActions.left ? 1 : 0);
    const throttle =
      (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) -
      (k.has("KeyS") || k.has("ArrowDown") ? 0.8 : 0);
    const jump = k.has("Space") || this.uiActions.jump;
    const dive = k.has("KeyQ") || k.has("ShiftLeft") || k.has("ShiftRight") || this.uiActions.dive;
    const toggleDive = this.diveToggleQueued;
    const jumpCancel = this.jumpCancelQueued;
    const fire = this.fireQueued || this.uiActions.fire;
    this.fireQueued = false;
    this.diveToggleQueued = false;
    this.jumpCancelQueued = false;

    const aimYawDelta = this.pendingAimYaw;
    const aimPitchDelta = this.pendingAimPitch;
    this.pendingAimYaw = 0;
    this.pendingAimPitch = 0;

    return {
      steer,
      throttle,
      jump,
      dive,
      toggleDive,
      jumpCancel,
      fire,
      aim: this.rightMouseAim || k.has("KeyV"),
      aimYawDelta,
      aimPitchDelta,
    };
  }

  _handleEvents(events) {
    for (const evt of events) {
      this.audio.playEvent(evt);
      if (evt.type === "spear_hit") {
        this.hud.showHitPopup(evt.label || "HIT", Boolean(evt.crit));
        this.fx.emitImpactSparks(evt.x, evt.y, evt.z, Boolean(evt.crit));
        if (evt.crit) this.camCtrl.addShake(0.28);
      } else if (evt.type === "fish_caught") {
        this.hud.showHitPopup(`+${evt.pts} FISH`, true);
        this.fx.emitFishBurst(evt.x, evt.y, evt.z);
      } else if (evt.type === "boat_explode") {
        this.fx.emitExplosion(evt.x, evt.y, evt.z, evt.scale || 1.35);
        this.camCtrl.addShake(0.95);
      } else if (evt.type === "boat_smoke") {
        this.fx.emitSmoke(evt.x, evt.y, evt.z);
      } else if (evt.type === "boat_sunk") {
        this.hud.showBanner(`${evt.kind === "matador" ? "GAFF GUNBOAT" : "GRAYHOOK SKIFF"} DESTROYED!`, 1900);
      } else if (evt.type === "wave_clear") {
        this.hud.showBanner(`WAVE ${evt.wave} INCOMING!`, 2100);
      } else if (evt.type === "akula_hit") {
        this.camCtrl.addShake(0.55);
      } else if (evt.type === "finish" || evt.type === "defeat") {
        this.appMode = "finished";
        this.hud.showSummary(this.sim);
      }
    }
  }

  _scheduleLoop() {
    if (this.isSoftwareGL) {
      this._loopTimer = setTimeout(() => requestAnimationFrame(() => this._loop()), 40);
    } else {
      requestAnimationFrame(() => this._loop());
    }
  }

  _loop() {
    if (document.hidden) {
      this.lastTime = performance.now();
      this._scheduleLoop();
      return;
    }

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.simTime += dt;

    if (this.appMode === "playing" && !this.photoMode) {
      const input = this._gatherInput();
      this.sim.step(dt, input);
      this._handleEvents(this.sim.consumeEvents());
    } else if (this.appMode === "title") {
      this.sim.time += dt;
      for (const b of this.sim.boats) {
        b.telegraphTimer = 0;
        b.attackCooldown = 3.0;
      }
      this.sim._stepBoats(dt);
      this.sim._stepFish(dt);
      this.sim._stepAmbientWorld(dt);
      this.sim.consumeEvents();
      this.sim.player.swimCycle += dt * 9.0;
    }

    this.wildlife.update(this.sim.time, dt, this.sim);
    this.stageBuilder.update(this.sim.time, this.sim);
    this.camCtrl.update(dt, this.sim, this.wildlife.skimwingRoot, this.sim.time);

    const p = this.sim.player;
    const camUW = this.camera.position.y < -0.05 || p.inWater;

    this.wildlife.getWingTipWorldPositions(this._tmpTipL, this._tmpTipR);
    this.wildlife.getTailSplashWorldPos(this._tmpTail);
    this.fx.update(this.sim.time, dt, this.sim, this._tmpTipL, this._tmpTipR, this._tmpTail, camUW);

    this.sunLight.target.position.set(p.x, p.y, p.z);
    const atmo = this.atmosphere.getAtmo(this.currentStageId);
    const [sx, sy, sz] = atmo.sunDir;
    this.sunLight.position.set(p.x + sx * 120, p.y + sy * 120, p.z + sz * 120);

    this.underwaterBlend += ((camUW ? 1 : 0) - this.underwaterBlend) * Math.min(1, dt * 8);
    this.ocean.update(this.sim.time, this.camera, p, this.sim.stage.waveAmp, camUW);
    this.audio.update(dt, this.sim);

    if (this.appMode === "playing") {
      this.hud.update(this.sim, this.camera, dt);
    }

    this.shadowCounter = (this.shadowCounter + 1) % (this.isSoftwareGL ? 6 : 3);
    if (this.shadowCounter === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    this.post.setUnderwater(this.underwaterBlend);
    this.post.setDroplet(this.fx.getLensDropletAlpha());
    this.post.setSurge(this.sim.focusActive ? 0.55 : 0.0);
    this.post.render();

    this._scheduleLoop();
  }
}

new AwaatluHuntApp();
