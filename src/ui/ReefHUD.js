/**
 * ReefHUD (v2) — Avatar: The Way of Water Tsurak Hunting & Whaler Ambush UI.
 * Clean diegetic diamond lock-on reticle, floating damage/catch popups,
 * 88x88 Reef Radar compass (red whaling boats + cyan fish schools),
 * weapon toggle ([1] War-Spear / [2] Heavy Bow), Hunter Focus & Breath bars,
 * responsive mobile thumb controls (zero overlap!), Photo Mode, and Summary screen.
 */

import * as THREE from "three";
import { HUNT_STAGES, STAGE_ORDER } from "../sim/HuntStages.js";

export class ReefHUD {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.cb = callbacks;
    this.selectedStage = "metkayina";
    this._projVec = new THREE.Vector3();
    this._hitTimer = 0;
    this._popups = [];
    this._bannerTimer = null;
    this._buildDOM();
  }

  _buildDOM() {
    this.root = document.createElement("div");
    this.root.className = "hud-root";
    this.root.innerHTML = `
      <!-- Loading Overlay -->
      <div class="loading-overlay" id="hud-loading">
        <div class="loading-emblem">TIDEBREAKER</div>
        <div class="loading-sub">Saddling your skimwing & scanning the reef...</div>
        <div class="loading-track"><div class="loading-fill" id="hud-loading-fill"></div></div>
        <div class="loading-note" id="hud-loading-note">Preparing ocean currents...</div>
      </div>

      <!-- Title Overlay -->
      <div class="title-overlay is-hidden" id="hud-title">
        <div class="title-card">
          <div class="title-kicker">MARUVAI TIDE-CLAN · SKIMWING REEF HUNT</div>
          <h1 class="title-main">TIDEBREAKER</h1>
          <p class="title-sub">Carve across turquoise shallows, dive to spear reef fish, and breach out of the waves in slow-mo to sink Grayhook whaling boats.</p>
          <div class="stage-grid" id="hud-stage-grid"></div>
          <button class="btn-play" id="hud-btn-play" type="button">PLAY HUNT</button>
          <div class="title-keys">
            <span><kbd>A/D</kbd> Carve</span>
            <span><kbd>SPACE</kbd> Breach Jump</span>
            <span><kbd>E</kbd> Dive / Surface</span>
            <span><kbd>LMB / F</kbd> Spear / Bow</span>
            <span><kbd>1 / 2</kbd> Swap</span>
            <span><kbd>P</kbd> Photo</span>
          </div>
        </div>
      </div>

      <!-- Gameplay HUD -->
      <div class="play-hud is-hidden" id="hud-play">
        <div class="damage-vignette" id="hud-dmg-vig"></div>
        <div class="focus-vignette" id="hud-focus-vig"></div>

        <!-- Top Bar -->
        <div class="hud-top">
          <div class="hud-stats">
            <div class="stat-pill"><span class="stat-lbl">WHALERS</span><strong id="hud-boats">0/2</strong></div>
            <div class="stat-pill stat-fish"><span class="stat-lbl">FISH</span><strong id="hud-fish">0/5</strong></div>
            <div class="stat-pill"><span class="stat-lbl">SCORE</span><strong id="hud-score">0</strong></div>
            <div class="stat-pill"><span class="stat-lbl">HP</span><strong id="hud-hp-num">100</strong></div>
            <div class="hp-bar-wrap"><div class="hp-bar-fill" id="hud-hp-fill"></div></div>
          </div>

          <div class="hud-right-tools">
            <canvas class="reef-radar" id="hud-radar" width="88" height="88"></canvas>
            <div class="icon-row">
              <button class="hud-icon" id="hud-btn-cam" type="button" title="Camera [C]">CAM</button>
              <button class="hud-icon" id="hud-btn-photo" type="button" title="Photo [P]"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 7h3l2-2h6l2 2h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg></button>
              <button class="hud-icon" id="hud-btn-mute" type="button" title="Sound [M]">SFX</button>
              <button class="hud-icon" id="hud-btn-home" type="button" title="Chapters"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 11l9-8 9 8v9H15v-5H9v5H3z"/></svg></button>
            </div>
          </div>
        </div>

        <!-- Center Reticle & Lock-On Diamond -->
        <div class="center-crosshair" id="hud-crosshair">
          <span class="ch-dot"></span>
          <span class="hit-x" id="hud-hit-x"></span>
        </div>
        <div class="lock-diamond is-hidden" id="hud-lock">
          <div class="lock-box"></div>
          <div class="lock-tag" id="hud-lock-tag">FUEL DRUM</div>
        </div>
        <div class="boat-targets-layer" id="hud-boat-targets"></div>
        <div class="popup-layer" id="hud-popups"></div>
        <div class="hud-banner is-hidden" id="hud-banner"></div>

        <!-- Bottom Area: Gauges + Weapons + Mobile Controls -->
        <div class="hud-bottom-area">
          <div class="gauges-strip">
            <div class="mode-badge" id="hud-mode">SKIMMING</div>
            <div class="gauge-row">
              <span class="g-lbl">FOCUS</span>
              <div class="g-track"><div class="g-fill g-focus" id="hud-focus-fill"></div></div>
            </div>
            <div class="gauge-row is-hidden" id="hud-breath-row">
              <span class="g-lbl">BREATH</span>
              <div class="g-track"><div class="g-fill g-breath" id="hud-breath-fill"></div></div>
            </div>
          </div>

          <div class="weapon-rack">
            <button class="weap-btn is-active" id="hud-weap-spear" type="button"><kbd>1</kbd> WAR-SPEAR</button>
            <button class="weap-btn" id="hud-weap-bow" type="button"><kbd>2</kbd> SEA-BOW</button>
          </div>

          <!-- Touch / Mobile Controls -->
          <div class="touch-pad-left">
            <button class="touch-btn" id="touch-left" type="button">◀</button>
            <button class="touch-btn" id="touch-right" type="button">▶</button>
          </div>
          <div class="touch-pad-right">
            <button class="touch-btn touch-dive" id="touch-dive" type="button">DIVE</button>
            <button class="touch-btn touch-jump" id="touch-jump" type="button">JUMP</button>
            <button class="touch-btn touch-fire" id="touch-fire" type="button">FIRE</button>
          </div>
        </div>
      </div>

      <!-- Photo Mode Bar -->
      <div class="photo-bar is-hidden" id="hud-photo">
        <span>Drag to orbit · Scroll to zoom</span>
        <div class="photo-grades">
          <button data-grade="default" type="button">Reef</button>
          <button data-grade="dawn" type="button">Dawn</button>
          <button data-grade="teal" type="button">Cinema</button>
          <button data-grade="biolume" type="button">Biolume</button>
        </div>
        <button class="btn-small" id="hud-photo-snap" type="button">SAVE PNG</button>
        <button class="btn-small" id="hud-photo-close" type="button">CLOSE</button>
      </div>

      <!-- Victory / Defeat Card -->
      <div class="summary-overlay is-hidden" id="hud-summary">
        <div class="summary-card">
          <div class="summary-kicker" id="hud-sum-kicker">HUNT COMPLETE</div>
          <h2 id="hud-sum-title">Reef Cleared!</h2>
          <div class="sum-stats" id="hud-sum-stats"></div>
          <div class="sum-actions">
            <button class="btn-play" id="hud-sum-replay" type="button">HUNT AGAIN</button>
            <button class="btn-secondary" id="hud-sum-home" type="button">CHAPTERS</button>
          </div>
        </div>
      </div>
    `;
    this.container.appendChild(this.root);

    // Build stage selector cards
    const grid = this.root.querySelector("#hud-stage-grid");
    STAGE_ORDER.forEach((id) => {
      const s = HUNT_STAGES[id];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "stage-card" + (id === this.selectedStage ? " is-selected" : "");
      btn.dataset.stage = id;
      btn.innerHTML = `
        <span class="sc-tag">${s.tag}</span>
        <strong>${s.name}</strong>
        <span class="sc-sub">${s.subtitle}</span>
      `;
      btn.addEventListener("click", () => {
        this.selectedStage = id;
        grid.querySelectorAll(".stage-card").forEach((el) => el.classList.toggle("is-selected", el.dataset.stage === id));
        if (this.cb.onSelectStage) this.cb.onSelectStage(id);
      });
      grid.appendChild(btn);
    });

    // Wire buttons
    this.root.querySelector("#hud-btn-play").addEventListener("click", () => this.cb.onStart && this.cb.onStart(this.selectedStage));
    this.root.querySelector("#hud-btn-cam").addEventListener("click", () => this.cb.onCycleCamera && this.cb.onCycleCamera());
    this.root.querySelector("#hud-btn-photo").addEventListener("click", () => this.cb.onTogglePhoto && this.cb.onTogglePhoto());
    this.root.querySelector("#hud-btn-mute").addEventListener("click", () => {
      const muted = this.cb.onToggleMute ? this.cb.onToggleMute() : false;
      this.root.querySelector("#hud-btn-mute").textContent = muted ? "MUTE" : "SFX";
    });
    this.root.querySelector("#hud-btn-home").addEventListener("click", () => this.cb.onTitle && this.cb.onTitle());
    this.root.querySelector("#hud-weap-spear").addEventListener("click", () => this.cb.onWeapon && this.cb.onWeapon("spear"));
    this.root.querySelector("#hud-weap-bow").addEventListener("click", () => this.cb.onWeapon && this.cb.onWeapon("bow"));

    this.root.querySelector("#hud-photo-snap").addEventListener("click", () => this.cb.onSnapshot && this.cb.onSnapshot());
    this.root.querySelector("#hud-photo-close").addEventListener("click", () => this.cb.onTogglePhoto && this.cb.onTogglePhoto());
    this.root.querySelectorAll(".photo-grades button").forEach((btn) => {
      btn.addEventListener("click", () => this.cb.onSetGrade && this.cb.onSetGrade(btn.dataset.grade));
    });

    this.root.querySelector("#hud-sum-replay").addEventListener("click", () => this.cb.onRestart && this.cb.onRestart());
    this.root.querySelector("#hud-sum-home").addEventListener("click", () => this.cb.onTitle && this.cb.onTitle());

    // Bind touch hold buttons
    const bindHold = (sel, key) => {
      const el = this.root.querySelector(sel);
      if (!el) return;
      const down = (e) => { e.preventDefault(); el.classList.add("is-pressed"); if (this.cb.onAction) this.cb.onAction(key, true); };
      const up = (e) => { e.preventDefault(); el.classList.remove("is-pressed"); if (this.cb.onAction) this.cb.onAction(key, false); };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
      el.addEventListener("pointerleave", up);
    };
    bindHold("#touch-left", "left");
    bindHold("#touch-right", "right");
    bindHold("#touch-dive", "dive");
    bindHold("#touch-jump", "jump");
    bindHold("#touch-fire", "fire");

    this.$loading = this.root.querySelector("#hud-loading");
    this.$loadingFill = this.root.querySelector("#hud-loading-fill");
    this.$loadingNote = this.root.querySelector("#hud-loading-note");
    this.$title = this.root.querySelector("#hud-title");
    this.$play = this.root.querySelector("#hud-play");
    this.$photo = this.root.querySelector("#hud-photo");
    this.$summary = this.root.querySelector("#hud-summary");
    this.$boats = this.root.querySelector("#hud-boats");
    this.$fish = this.root.querySelector("#hud-fish");
    this.$score = this.root.querySelector("#hud-score");
    this.$hpNum = this.root.querySelector("#hud-hp-num");
    this.$hpFill = this.root.querySelector("#hud-hp-fill");
    this.$focusFill = this.root.querySelector("#hud-focus-fill");
    this.$breathRow = this.root.querySelector("#hud-breath-row");
    this.$breathFill = this.root.querySelector("#hud-breath-fill");
    this.$mode = this.root.querySelector("#hud-mode");
    this.$dmgVig = this.root.querySelector("#hud-dmg-vig");
    this.$focusVig = this.root.querySelector("#hud-focus-vig");
    this.$lock = this.root.querySelector("#hud-lock");
    this.$lockTag = this.root.querySelector("#hud-lock-tag");
    this.$hitX = this.root.querySelector("#hud-hit-x");
    this.$popups = this.root.querySelector("#hud-popups");
    this.$banner = this.root.querySelector("#hud-banner");
    this.$weapSpear = this.root.querySelector("#hud-weap-spear");
    this.$weapBow = this.root.querySelector("#hud-weap-bow");
    this.$radar = this.root.querySelector("#hud-radar");
    this.radarCtx = this.$radar ? this.$radar.getContext("2d") : null;
  }

  setLoading(pct, note = "") {
    if (this.$loadingFill) this.$loadingFill.style.width = `${Math.round(Math.max(0, Math.min(1, pct)) * 100)}%`;
    if (note && this.$loadingNote) this.$loadingNote.textContent = note;
  }

  showTitle() {
    this.$loading.classList.add("is-hidden");
    this.$play.classList.add("is-hidden");
    this.$summary.classList.add("is-hidden");
    this.$photo.classList.add("is-hidden");
    this.$title.classList.remove("is-hidden");
  }

  showPlaying() {
    this.$loading.classList.add("is-hidden");
    this.$title.classList.add("is-hidden");
    this.$summary.classList.add("is-hidden");
    this.$play.classList.remove("is-hidden");
  }

  setPhotoOpen(open) {
    this.$photo.classList.toggle("is-hidden", !open);
    this.$play.classList.toggle("is-photo", Boolean(open));
  }

  showBanner(text, ms = 1400) {
    if (!this.$banner) return;
    this.$banner.textContent = text;
    this.$banner.classList.remove("is-hidden");
    if (this._bannerTimer) clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.$banner.classList.add("is-hidden"), ms);
  }

  showHitPopup(text, crit = false) {
    this._hitTimer = 0.22;
    if (!this.$popups) return;
    const el = document.createElement("div");
    el.className = "hit-popup" + (crit ? " is-crit" : "");
    el.textContent = text;
    el.style.left = `${50 + (Math.random() - 0.5) * 14}%`;
    el.style.top = `${42 + (Math.random() - 0.5) * 8}%`;
    this.$popups.appendChild(el);
    setTimeout(() => el.remove(), 950);
  }

  showSummary(sim) {
    this.$play.classList.add("is-hidden");
    this.$summary.classList.remove("is-hidden");
    const won = sim.status === "victory";
    this.root.querySelector("#hud-sum-kicker").textContent = won ? "METKAYINA VICTORY" : "TSURAK WOUNDED";
    this.root.querySelector("#hud-sum-title").textContent = won ? "Whalers Defeated!" : "Return to the Reef";
    this.root.querySelector("#hud-sum-stats").innerHTML = `
      <div><span>WHALERS SUNK</span><strong>${sim.player.boatsSunk} / ${sim.player.boatsTotal}</strong></div>
      <div><span>FISH CAUGHT</span><strong>${sim.player.fishCaught} / ${sim.player.fishTarget}</strong></div>
      <div><span>TIME</span><strong>${sim.realTime.toFixed(1)}s</strong></div>
      <div><span>SCORE</span><strong>${sim.player.score}</strong></div>
    `;
  }

  update(sim, camera, dt = 0.016) {
    if (!sim || !sim.player) return;
    const p = sim.player;
    this.$boats.textContent = `${p.boatsSunk}/${p.boatsTotal}`;
    this.$fish.textContent = `${p.fishCaught}/${p.fishTarget}`;
    this.$score.textContent = String(p.score);
    if (this.$hpNum) this.$hpNum.textContent = String(Math.max(0, Math.round(p.hp)));
    this.$hpFill.style.width = `${Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100))}%`;
    this.$focusFill.style.width = `${Math.max(0, Math.min(100, (p.focus / p.maxFocus) * 100))}%`;
    this.$breathRow.classList.toggle("is-hidden", !p.inWater && p.breath >= p.maxBreath - 0.5);
    this.$breathFill.style.width = `${Math.max(0, Math.min(100, (p.breath / p.maxBreath) * 100))}%`;

    this.$weapSpear.classList.toggle("is-active", p.weapon === "spear");
    this.$weapBow.classList.toggle("is-active", p.weapon === "bow");

    if (sim.focusActive) {
      this.$mode.textContent = "BREACH SLOW-MO";
      this.$mode.classList.add("is-focus");
    } else if (p.mode === "breaching") {
      this.$mode.textContent = "AIRBORNE!";
      this.$mode.classList.add("is-focus");
    } else if (p.mode === "underwater") {
      this.$mode.textContent = "HUNTING BELOW";
      this.$mode.classList.remove("is-focus");
    } else {
      this.$mode.textContent = "SKIMMING";
      this.$mode.classList.remove("is-focus");
    }

    this.$dmgVig.style.opacity = String(Math.min(1, p.hitFlash * 0.72));
    this.$focusVig.style.opacity = sim.focusActive ? "0.65" : "0";

    if (this._hitTimer > 0) {
      this._hitTimer -= dt;
      this.$hitX.classList.add("is-on");
    } else {
      this.$hitX.classList.remove("is-on");
    }

    // 3D Projected Lock-On Diamond Reticle
    const lock = p.targetLock;
    if (lock && camera && this.$lock) {
      this._projVec.set(lock.worldPos.x, lock.worldPos.y, lock.worldPos.z).project(camera);
      if (this._projVec.z < 1 && Math.abs(this._projVec.x) < 1.05 && Math.abs(this._projVec.y) < 1.05) {
        const sx = (this._projVec.x * 0.5 + 0.5) * 100;
        const sy = (-this._projVec.y * 0.5 + 0.5) * 100;
        this.$lock.style.left = `${sx}%`;
        this.$lock.style.top = `${sy}%`;
        this.$lock.classList.remove("is-hidden");
        this.$lock.classList.toggle("is-fish", lock.type === "fish");
        this.$lockTag.textContent = `${lock.label} · ${Math.round(lock.dist)}m`;
      } else {
        this.$lock.classList.add("is-hidden");
      }
    } else if (this.$lock) {
      this.$lock.classList.add("is-hidden");
    }

    // Clickable Target Squares over every visible whaling boat!
    this._updateBoatTargetSquares(sim, camera);

    this._drawRadar(sim);
  }

  _updateBoatTargetSquares(sim, camera) {
    if (!camera) return;
    if (!this.$boatTargets) {
      this.$boatTargets = this.root.querySelector("#hud-boat-targets");
      this._boatBtns = new Map();
    }
    if (!this.$boatTargets) return;

    const liveIds = new Set();
    for (const b of sim.boats) {
      if (b.state === "sinking" || b.state === "sunk") continue;
      liveIds.add(b.id);
      let btn = this._boatBtns.get(b.id);
      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = "boat-target-btn";
        btn.innerHTML = `<span class="bt-sq"></span><span class="bt-lbl">SPEAR</span>`;
        btn.addEventListener("pointerdown", (e) => {
          e.stopPropagation();
          e.preventDefault();
          if (this.cb.onSpearBoat) this.cb.onSpearBoat(b.id);
        });
        this.$boatTargets.appendChild(btn);
        this._boatBtns.set(b.id, btn);
      }
      const dist = Math.hypot(b.x - sim.player.x, b.z - sim.player.z);
      this._projVec.set(b.x, b.y + (b.kind === "matador" ? 2.6 : 1.5), b.z).project(camera);
      const onScreen = this._projVec.z < 1 && Math.abs(this._projVec.x) < 0.96 && Math.abs(this._projVec.y) < 0.92 && dist < 175;
      if (onScreen) {
        btn.style.left = `${(this._projVec.x * 0.5 + 0.5) * 100}%`;
        btn.style.top = `${(-this._projVec.y * 0.5 + 0.5) * 100}%`;
        btn.classList.remove("is-hidden");
        const lbl = btn.querySelector(".bt-lbl");
        if (lbl) lbl.textContent = `SPEAR · ${Math.round(dist)}m`;
      } else {
        btn.classList.add("is-hidden");
      }
    }
    for (const [id, btn] of this._boatBtns.entries()) {
      if (!liveIds.has(id)) {
        btn.remove();
        this._boatBtns.delete(id);
      }
    }
  }

  _drawRadar(sim) {
    const ctx = this.radarCtx;
    if (!ctx) return;
    const W = 88;
    const C = 44;
    const R = 40;
    const p = sim.player;
    const range = 165;
    ctx.clearRect(0, 0, W, W);

    // Translucent ocean disc
    ctx.save();
    ctx.beginPath();
    ctx.arc(C, C, R, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(4, 24, 34, 0.72)";
    ctx.fill();
    ctx.strokeStyle = "rgba(88, 224, 232, 0.45)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Inner range ring
    ctx.beginPath();
    ctx.arc(C, C, R * 0.5, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(88, 224, 232, 0.16)";
    ctx.stroke();

    const cosY = Math.cos(-p.yaw);
    const sinY = Math.sin(-p.yaw);
    const toRadar = (wx, wz) => {
      const dx = wx - p.x;
      const dz = wz - p.z;
      const rx = (dx * cosY - dz * sinY) / range * R;
      const ry = (dx * sinY + dz * cosY) / range * R;
      const len = Math.hypot(rx, ry);
      if (len > R - 4) return { x: C + (rx / len) * (R - 4), y: C + (ry / len) * (R - 4) };
      return { x: C + rx, y: C + ry };
    };

    // Cyan fish school dots
    ctx.fillStyle = "#2cf0e6";
    for (const f of sim.fish) {
      if (!f.alive) continue;
      const pt = toRadar(f.x, f.z);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // Red whaling boat blips
    ctx.fillStyle = "#ff4e2a";
    for (const b of sim.boats) {
      if (b.state === "sinking" || b.state === "sunk") continue;
      const pt = toRadar(b.x, b.z);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, b.kind === "matador" ? 4.4 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff2d6";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Player forward arrow at center
    ctx.fillStyle = "#ffe082";
    ctx.beginPath();
    ctx.moveTo(C, C - 5);
    ctx.lineTo(C + 4, C + 4);
    ctx.lineTo(C, C + 1.5);
    ctx.lineTo(C - 4, C + 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
