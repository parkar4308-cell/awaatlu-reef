import { STAGE_IDS, STAGE_SPECS } from "../sim/StageSpecs.js";

const GRADES = [
  { id: "default", label: "Default" },
  { id: "dawn", label: "Dawn" },
  { id: "teal", label: "Teal" },
  { id: "biolume", label: "Biolume" },
  { id: "film", label: "Film" },
];

const ICONS = {
  cam: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>`,
  stage: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12c2-3 4-3 6 0s4 3 6 0 4-3 6 0"/><path d="M2 17c2-3 4-3 6 0s4 3 6 0 4-3 6 0"/><path d="M2 7c2-3 4-3 6 0s4 3 6 0 4-3 6 0"/></svg>`,
  photo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
  audioOn: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`,
  audioOff: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`,
  gear: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h18M3 6h18M3 18h18"/></svg>`,
};

function formatTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem.toFixed(1)}`;
}

function capitalize(str) {
  if (!str) return "";
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * Glassmorphic responsive UI shell for AWA'ATLU: Reef of the Pandoran Tide.
 * Mounts cleanly into container without covering the open water horizon.
 */
export class ReefHUD {
  constructor(container, callbacks = {}) {
    this.container = container || document.body;
    this.cb = callbacks;

    this.selectedStageId = "metkayina";
    this.currentStageId = "metkayina";
    this.isReady = false;
    this.isMuted = false;
    this.volume = 0.72;
    this.qualityTier = "balanced";
    this.photoOpen = false;
    this.settingsOpen = false;
    this.stageMenuOpen = false;
    this.activeGrade = "default";
    this._bannerTimer = null;
    this._pulseTimers = new Map();
    this._lastActionTime = new Map();
    this._cache = {};

    this._buildDOM();
    this.showTitle();
  }

  _el(tag, className = "", attrs = {}) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === "text") el.textContent = v;
      else if (k === "html") el.innerHTML = v;
      else el.setAttribute(k, String(v));
    }
    return el;
  }

  _buildDOM() {
    this.dropletOverlay = this._el("div", "", { id: "droplet-overlay" });
    this.container.appendChild(this.dropletOverlay);

    this.root = this._el("div", "reef-hud-root");
    this.container.appendChild(this.root);

    this._buildTitleScreen();
    this._buildPlayingHUD();
    this._buildPhotoBar();
    this._buildStagePopover();
    this._buildSettingsPanel();
    this._buildFinishScreen();

    this.bannerEl = this._el("div", "hud-banner", { id: "hud-banner", "aria-live": "polite" });
    this.root.appendChild(this.bannerEl);
  }

  _buildTitleScreen() {
    this.titleScreen = this._el("section", "title-screen", { "data-testid": "title-screen" });

    const hero = this._el("div", "title-hero");
    hero.appendChild(this._el("div", "title-kicker", { text: "Pandoran Ocean Crossing" }));
    hero.appendChild(this._el("h1", "title-wordmark", { text: "AWA'ATLU" }));
    hero.appendChild(this._el("div", "title-divider"));
    hero.appendChild(this._el("p", "title-subtitle", { text: "Reef of the Pandoran Tide" }));

    const bottom = this._el("div", "title-bottom");

    // 4 Stage Cards
    this.stageGrid = this._el("div", "stage-grid");
    this.stageCards = new Map();
    STAGE_IDS.forEach((id, idx) => {
      const spec = STAGE_SPECS[id];
      const card = this._el("button", "stage-card", {
        type: "button",
        "data-testid": `stage-${id}`,
        "aria-label": spec.name,
      });
      card.appendChild(
        this._el("span", "stage-card-idx", {
          text: spec.isEndless ? "Endless" : `Stage 0${idx + 1}`,
        })
      );
      card.appendChild(this._el("span", "stage-card-name", { text: spec.name }));
      card.appendChild(this._el("span", "stage-card-sub", { text: spec.subtitle }));
      card.addEventListener("click", () => {
        this._setSelectedStage(id);
        this.cb.onSelectStage?.(id);
      });
      this.stageCards.set(id, card);
      this.stageGrid.appendChild(card);
    });
    this._syncStageCardSelection();

    const ctaRow = this._el("div", "title-cta-row");
    this.startBtn = this._el("button", "btn-ride-reef", {
      type: "button",
      "data-testid": "start-btn",
      text: "RIDE THE REEF",
    });
    this.startBtn.disabled = true;
    this.startBtn.addEventListener("click", () => {
      if (!this.isReady) return;
      this.cb.onStart?.(this.selectedStageId);
    });

    this.loadWrap = this._el("div", "load-progress-wrap");
    const track = this._el("div", "load-progress-track");
    this.loadFill = this._el("div", "load-progress-fill");
    track.appendChild(this.loadFill);
    this.loadLabel = this._el("div", "load-progress-label", { text: "Summoning the tide…" });
    this.loadWrap.append(track, this.loadLabel);

    ctaRow.append(this.startBtn, this.loadWrap);

    const legend = this._el("div", "title-controls-legend");
    const items = [
      ["A / D", "Carve"],
      ["Space", "Jump"],
      ["S", "Dive"],
      ["Shift", "Tide Surge"],
      ["C", "Camera"],
      ["P", "Photo"],
    ];
    for (const [k, desc] of items) {
      const span = this._el("span", "legend-item");
      span.appendChild(this._el("span", "kbd", { text: k }));
      span.appendChild(document.createTextNode(desc));
      legend.appendChild(span);
    }

    bottom.append(this.stageGrid, ctaRow, legend);
    this.titleScreen.append(hero, bottom);
    this.root.appendChild(this.titleScreen);
  }

  _buildPlayingHUD() {
    this.playingHud = this._el("section", "playing-hud is-hidden", { "data-testid": "playing-hud" });

    // Top row
    const topRow = this._el("div", "hud-top-row");

    // Top-left stats
    const stats = this._el("div", "hud-stats-cluster");
    const stagePill = this._el("div", "glass-pill stat-pill stat-pill-stage");
    this.hudStageName = this._el("span", "stat-stage-name", { text: "Metkayina Shallows" });
    const progTrack = this._el("div", "stat-progress-track");
    this.hudProgressFill = this._el("div", "stat-progress-fill");
    progTrack.appendChild(this.hudProgressFill);
    stagePill.append(this.hudStageName, progTrack);

    const gatePill = this._el("div", "glass-pill stat-pill");
    gatePill.appendChild(this._el("span", "stat-label", { text: "Gate" }));
    this.hudGates = this._el("span", "stat-value", { text: "0/10" });
    gatePill.appendChild(this.hudGates);

    const pearlPill = this._el("div", "glass-pill stat-pill");
    pearlPill.appendChild(this._el("span", "stat-label", { text: "Pearl" }));
    this.hudPearls = this._el("span", "stat-value", { text: "0/6" });
    pearlPill.appendChild(this.hudPearls);

    const scorePill = this._el("div", "glass-pill stat-pill");
    scorePill.appendChild(this._el("span", "stat-label", { text: "Score" }));
    this.hudScore = this._el("span", "stat-value", { text: "0" });
    scorePill.appendChild(this.hudScore);

    this.hudCombo = this._el("div", "glass-pill stat-pill stat-pill-combo is-hidden", { text: "x2" });

    stats.append(stagePill, gatePill, pearlPill, scorePill, this.hudCombo);

    // Top-right action buttons
    const actions = this._el("div", "hud-actions-cluster");
    this.hudFpsChip = this._el("span", "hud-fps-chip", { text: "-- FPS · BAL" });

    this.camBtn = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "btn-cam",
      html: `${ICONS.cam}<span>Cam</span>`,
    });
    this.camBtnLabel = this.camBtn.querySelector("span");
    this.camBtn.addEventListener("click", () => this.cb.onCycleCamera?.());

    this.stageBtn = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "btn-stage",
      html: `${ICONS.stage}<span>Stage</span>`,
    });
    this.stageBtn.addEventListener("click", () => {
      this._setStageMenuOpen(!this.stageMenuOpen);
    });

    this.photoBtn = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "btn-photo",
      html: `${ICONS.photo}<span>Photo</span>`,
    });
    this.photoBtn.addEventListener("click", () => this.cb.onTogglePhoto?.());

    this.audioBtn = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "btn-audio",
      html: `${ICONS.audioOn}<span>Audio</span>`,
    });
    this.audioBtn.addEventListener("click", () => this.cb.onToggleMute?.());

    this.gearBtn = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "btn-gear",
      html: `${ICONS.gear}<span>Gear</span>`,
    });
    this.gearBtn.addEventListener("click", () => {
      this.setSettingsOpen(!this.settingsOpen);
    });

    this.menuBtn = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "btn-menu",
      html: `${ICONS.menu}<span>Menu</span>`,
    });
    this.menuBtn.addEventListener("click", () => {
      this._closePopovers();
      this.cb.onTitle?.();
    });

    actions.append(
      this.hudFpsChip,
      this.camBtn,
      this.stageBtn,
      this.photoBtn,
      this.audioBtn,
      this.gearBtn,
      this.menuBtn
    );

    topRow.append(stats, actions);

    // Bottom area: gauges + action buttons + mobile steer pad
    const bottomArea = this._el("div", "hud-bottom-area");

    // Mobile left/right steering pad
    const steerPad = this._el("div", "mobile-steer-pad");
    this.leftBtn = this._el("button", "steer-btn", {
      type: "button",
      "data-testid": "btn-left",
      "aria-label": "Steer Left",
      text: "◀",
    });
    this.rightBtn = this._el("button", "steer-btn", {
      type: "button",
      "data-testid": "btn-right",
      "aria-label": "Steer Right",
      text: "▶",
    });
    this._bindActionControl(this.leftBtn, "left", { hold: true });
    this._bindActionControl(this.rightBtn, "right", { hold: true });
    steerPad.append(this.leftBtn, this.rightBtn);

    const centerDock = this._el("div", "hud-center-dock");

    const gauges = this._el("div", "gauges-strip");
    const breathGroup = this._el("div", "gauge-group");
    breathGroup.appendChild(this._el("span", "gauge-label", { text: "Breath" }));
    const breathTrack = this._el("div", "breath-track");
    this.breathFill = this._el("div", "breath-fill");
    breathTrack.appendChild(this.breathFill);
    breathGroup.appendChild(breathTrack);

    const flowGroup = this._el("div", "gauge-group");
    flowGroup.appendChild(this._el("span", "gauge-label", { text: "Tide Flow" }));
    const flowSegsWrap = this._el("div", "flow-segments");
    this.flowSegEls = [];
    this.flowSegFills = [];
    for (let i = 0; i < 3; i++) {
      const seg = this._el("div", "flow-seg");
      const fill = this._el("div", "flow-seg-fill");
      seg.appendChild(fill);
      flowSegsWrap.appendChild(seg);
      this.flowSegEls.push(seg);
      this.flowSegFills.push(fill);
    }
    flowGroup.appendChild(flowSegsWrap);
    gauges.append(breathGroup, flowGroup);

    const actionRow = this._el("div", "action-hint-row");
    this.jumpBtn = this._el("button", "action-btn", {
      type: "button",
      "data-testid": "btn-jump",
      html: `<span class="action-key">Space</span><span>Jump</span>`,
    });
    this.diveBtn = this._el("button", "action-btn", {
      type: "button",
      "data-testid": "btn-dive",
      html: `<span class="action-key">S</span><span>Dive</span>`,
    });
    this.surgeBtn = this._el("button", "action-btn action-btn-surge", {
      type: "button",
      "data-testid": "btn-surge",
      html: `<span class="action-key">Shift</span><span>Surge</span>`,
    });

    this._bindActionControl(this.jumpBtn, "jump", { tapPulseMs: 240 });
    this._bindActionControl(this.diveBtn, "dive", { hold: true, minTapPulseMs: 900 });
    this._bindActionControl(this.surgeBtn, "surge", { tapPulseMs: 260 });

    actionRow.append(this.jumpBtn, this.diveBtn, this.surgeBtn);
    centerDock.append(gauges, actionRow);

    bottomArea.append(steerPad, centerDock);
    this.playingHud.append(topRow, bottomArea);
    this.root.appendChild(this.playingHud);
  }

  _bindActionControl(btn, name, { hold = false, tapPulseMs = 0, minTapPulseMs = 0 } = {}) {
    let downAt = 0;
    let isDown = false;

    const triggerPulse = (ms) => {
      const prev = this._pulseTimers.get(name);
      if (prev) clearTimeout(prev);
      btn.classList.add("is-pressed");
      this.cb.onAction?.(name, true);
      const t = setTimeout(() => {
        this._pulseTimers.delete(name);
        btn.classList.remove("is-pressed");
        this.cb.onAction?.(name, false);
      }, ms);
      this._pulseTimers.set(name, t);
    };

    const release = () => {
      if (!isDown) return;
      isDown = false;
      const heldMs = performance.now() - downAt;
      if (minTapPulseMs > 0 && heldMs < 180) {
        triggerPulse(minTapPulseMs);
        return;
      }
      if (tapPulseMs > 0 && heldMs < tapPulseMs) {
        triggerPulse(Math.max(80, tapPulseMs - heldMs));
        return;
      }
      btn.classList.remove("is-pressed");
      this.cb.onAction?.(name, false);
    };

    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const prev = this._pulseTimers.get(name);
      if (prev) {
        clearTimeout(prev);
        this._pulseTimers.delete(name);
      }
      isDown = true;
      downAt = performance.now();
      this._lastActionTime.set(name, downAt);
      btn.classList.add("is-pressed");
      this.cb.onAction?.(name, true);
    });

    btn.addEventListener("pointerup", (e) => {
      e.preventDefault();
      e.stopPropagation();
      release();
    });
    btn.addEventListener("pointercancel", release);
    if (hold) {
      btn.addEventListener("pointerleave", () => {
        if (isDown && performance.now() - downAt > 180) release();
      });
    }

    // Fallback for keyboard-activated or synthetic click events without pointerdown
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const lastPtr = this._lastActionTime.get(name) || 0;
      if (performance.now() - lastPtr < 350) return;
      triggerPulse(minTapPulseMs || tapPulseMs || 260);
    });
  }

  _buildPhotoBar() {
    this.photoBar = this._el("div", "photo-bar is-hidden", { "data-testid": "photo-bar" });
    this.photoBar.appendChild(
      this._el("div", "photo-hint", { text: "Drag to orbit · Scroll to zoom" })
    );

    this.gradeButtons = new Map();
    for (const g of GRADES) {
      const btn = this._el("button", "grade-chip", {
        type: "button",
        "data-testid": `grade-${g.id}`,
        text: g.label,
      });
      if (g.id === this.activeGrade) btn.classList.add("is-active");
      btn.addEventListener("click", () => {
        this.activeGrade = g.id;
        this.gradeButtons.forEach((b, id) => b.classList.toggle("is-active", id === g.id));
        this.cb.onSetGrade?.(g.id);
      });
      this.gradeButtons.set(g.id, btn);
      this.photoBar.appendChild(btn);
    }

    const saveBtn = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "photo-save",
      text: "Save",
    });
    saveBtn.addEventListener("click", () => {
      const canvas = this.container.querySelector("canvas") || document.querySelector("canvas");
      if (!canvas) return;
      try {
        const link = document.createElement("a");
        link.download = `awaatlu-${this.currentStageId}.png`;
        link.href = canvas.toDataURL("image/png");
        link.click();
        this.showBanner("Snapshot Saved", 1600);
      } catch {
        this.showBanner("Capture Unavailable", 1600);
      }
    });

    const exitBtn = this._el("button", "hud-btn is-active", {
      type: "button",
      "data-testid": "photo-exit",
      text: "Exit Photo",
    });
    exitBtn.addEventListener("click", () => this.cb.onTogglePhoto?.());

    this.photoBar.append(saveBtn, exitBtn);
    this.root.appendChild(this.photoBar);
  }

  _buildStagePopover() {
    this.stagePopover = this._el("div", "stage-popover is-hidden", { "data-testid": "stage-popover" });
    this.stagePopover.appendChild(this._el("div", "popover-title", { text: "Switch Reef Stage" }));
    this.popoverStageBtns = new Map();

    for (const id of STAGE_IDS) {
      const spec = STAGE_SPECS[id];
      const btn = this._el("button", "popover-stage-btn", {
        type: "button",
        "data-testid": `switch-stage-${id}`,
      });
      btn.appendChild(this._el("span", "popover-stage-name", { text: spec.name }));
      btn.appendChild(this._el("span", "popover-stage-sub", { text: spec.subtitle }));
      btn.addEventListener("click", () => {
        this._setStageMenuOpen(false);
        this._setSelectedStage(id);
        this.cb.onStart?.(id);
      });
      this.popoverStageBtns.set(id, btn);
      this.stagePopover.appendChild(btn);
    }

    this.root.appendChild(this.stagePopover);
  }

  _buildSettingsPanel() {
    this.settingsPanel = this._el("div", "settings-panel is-hidden", {
      "data-testid": "settings-panel",
    });

    const header = this._el("div", "settings-header");
    header.appendChild(this._el("span", "settings-title", { text: "Reef Settings" }));
    const closeBtn = this._el("button", "settings-close-btn", {
      type: "button",
      "data-testid": "settings-close",
      "aria-label": "Close Settings",
      text: "×",
    });
    closeBtn.addEventListener("click", () => this.setSettingsOpen(false));
    header.appendChild(closeBtn);

    // Quality tier
    const qualRow = this._el("div", "settings-row");
    qualRow.appendChild(this._el("div", "settings-label-row", { text: "Render Quality" }));
    const seg = this._el("div", "segmented-row");
    this.qualBalancedBtn = this._el("button", "seg-btn is-active", {
      type: "button",
      "data-testid": "quality-balanced",
      text: "Balanced",
    });
    this.qualHighBtn = this._el("button", "seg-btn", {
      type: "button",
      "data-testid": "quality-high",
      text: "High",
    });
    this.qualBalancedBtn.addEventListener("click", () => {
      this._syncQualityButtons("balanced");
      this.cb.onSetQuality?.("balanced");
    });
    this.qualHighBtn.addEventListener("click", () => {
      this._syncQualityButtons("high");
      this.cb.onSetQuality?.("high");
    });
    seg.append(this.qualBalancedBtn, this.qualHighBtn);
    qualRow.appendChild(seg);

    // Audio Mute + Volume
    const audioRow = this._el("div", "settings-row");
    const audioLbl = this._el("div", "settings-label-row");
    audioLbl.appendChild(this._el("span", "", { text: "Ocean Audio" }));
    this.settingsMuteBtn = this._el("button", "seg-btn", {
      type: "button",
      "data-testid": "settings-mute",
      text: "On",
    });
    this.settingsMuteBtn.addEventListener("click", () => this.cb.onToggleMute?.());
    audioLbl.appendChild(this.settingsMuteBtn);

    this.volumeSlider = this._el("input", "settings-slider", {
      type: "range",
      min: "0",
      max: "1",
      step: "0.01",
      value: String(this.volume),
      "data-testid": "settings-volume",
      "aria-label": "Master Volume",
    });
    this.volumeSlider.addEventListener("input", () => {
      const v = Number(this.volumeSlider.value);
      this.volume = v;
      this.cb.onSetVolume?.(v);
    });
    audioRow.append(audioLbl, this.volumeSlider);

    // Camera quick button
    const camRow = this._el("div", "settings-row");
    const camLbl = this._el("div", "settings-label-row");
    camLbl.appendChild(this._el("span", "", { text: "Camera" }));
    const cycleBtn = this._el("button", "seg-btn", {
      type: "button",
      text: "Cycle View",
    });
    cycleBtn.addEventListener("click", () => this.cb.onCycleCamera?.());
    camLbl.appendChild(cycleBtn);
    camRow.appendChild(camLbl);

    // Diagnostics footer
    this.settingsDiag = this._el("div", "settings-diag");
    this.diagFps = this._el("span", "", { text: "FPS: --" });
    this.diagCam = this._el("span", "", { text: "CAM: FPV" });
    this.settingsDiag.append(this.diagFps, this.diagCam);

    this.settingsPanel.append(header, qualRow, audioRow, camRow, this.settingsDiag);
    this.root.appendChild(this.settingsPanel);
  }

  _buildFinishScreen() {
    this.finishScreen = this._el("section", "finish-screen is-hidden", {
      "data-testid": "finish-screen",
    });
    const card = this._el("div", "finish-card");

    const head = this._el("div");
    head.appendChild(this._el("div", "finish-kicker", { text: "Sanctuary Reached" }));
    head.appendChild(this._el("h2", "finish-title", { text: "Sanctuary Reunion" }));
    this.finishStageLabel = this._el("div", "finish-stage-label", { text: "Metkayina Shallows" });
    head.appendChild(this.finishStageLabel);

    const grid = this._el("div", "finish-stats-grid");
    const makeStat = (label) => {
      const cell = this._el("div", "finish-stat-cell");
      cell.appendChild(this._el("span", "finish-stat-label", { text: label }));
      const val = this._el("span", "finish-stat-value", { text: "—" });
      cell.appendChild(val);
      grid.appendChild(cell);
      return val;
    };

    this.finGates = makeStat("Gates");
    this.finPearls = makeStat("Pearls");
    this.finScore = makeStat("Score");
    this.finTime = makeStat("Time");
    this.finGap = makeStat("Contact Gap");

    const acts = this._el("div", "finish-actions");
    const rideAgain = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "btn-ride-again",
      text: "Ride Again",
    });
    rideAgain.addEventListener("click", () => this.cb.onRestart?.());

    this.nextStageBtn = this._el("button", "hud-btn finish-btn-primary", {
      type: "button",
      "data-testid": "btn-next-stage",
      text: "Next Stage",
    });
    this.nextStageBtn.addEventListener("click", () => {
      const idx = STAGE_IDS.indexOf(this.currentStageId);
      const nextId = STAGE_IDS[(idx + 1) % STAGE_IDS.length];
      this._setSelectedStage(nextId);
      this.cb.onStart?.(nextId);
    });

    const titleBtn = this._el("button", "hud-btn", {
      type: "button",
      "data-testid": "btn-finish-title",
      text: "Title",
    });
    titleBtn.addEventListener("click", () => this.cb.onTitle?.());

    acts.append(rideAgain, this.nextStageBtn, titleBtn);
    card.append(head, grid, acts);
    this.finishScreen.appendChild(card);
    this.root.appendChild(this.finishScreen);
  }

  _setSelectedStage(id) {
    if (!STAGE_SPECS[id]) return;
    this.selectedStageId = id;
    this._syncStageCardSelection();
  }

  _syncStageCardSelection() {
    this.stageCards?.forEach((card, id) => {
      card.classList.toggle("is-selected", id === this.selectedStageId);
    });
    this.popoverStageBtns?.forEach((btn, id) => {
      btn.classList.toggle("is-current", id === this.currentStageId);
    });
  }

  _syncQualityButtons(tier) {
    this.qualityTier = tier === "high" ? "high" : "balanced";
    this.qualBalancedBtn?.classList.toggle("is-active", this.qualityTier === "balanced");
    this.qualHighBtn?.classList.toggle("is-active", this.qualityTier === "high");
  }

  _setStageMenuOpen(open) {
    this.stageMenuOpen = Boolean(open);
    if (this.stageMenuOpen) {
      this.setSettingsOpen(false);
    }
    this.stagePopover.classList.toggle("is-hidden", !this.stageMenuOpen);
    this.stageBtn.classList.toggle("is-active", this.stageMenuOpen);
  }

  _closePopovers() {
    this._setStageMenuOpen(false);
    this.setSettingsOpen(false);
  }

  /* ---------- Public API ---------- */

  setLoadProgress(pct, label = "Preparing reef…") {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    this.loadFill.style.width = `${clamped.toFixed(0)}%`;
    this.loadLabel.textContent = label || `Preparing reef… ${Math.round(clamped)}%`;
    if (!this.isReady) {
      this.startBtn.disabled = true;
      this.loadWrap.classList.remove("is-ready");
    }
  }

  setReady() {
    this.isReady = true;
    this.loadFill.style.width = "100%";
    this.loadWrap.classList.add("is-ready");
    this.startBtn.disabled = false;
    this.startBtn.textContent = "RIDE THE REEF";
  }

  showTitle() {
    this._closePopovers();
    this.setPhotoOpen(false);
    this.titleScreen.classList.remove("is-hidden");
    this.playingHud.classList.add("is-hidden");
    this.finishScreen.classList.add("is-hidden");
    this.setDropletAlpha(0);
    this._syncStageCardSelection();
  }

  showPlaying(stageSpec) {
    this._closePopovers();
    this.setPhotoOpen(false);
    if (stageSpec?.id) {
      this.currentStageId = stageSpec.id;
      this.selectedStageId = stageSpec.id;
    }
    const name = stageSpec?.name || STAGE_SPECS[this.currentStageId]?.name || "Metkayina Shallows";
    this.hudStageName.textContent = name;
    this._syncStageCardSelection();
    this._cache = {};

    this.titleScreen.classList.add("is-hidden");
    this.finishScreen.classList.add("is-hidden");
    this.playingHud.classList.remove("is-hidden");
  }

  showFinish(sim) {
    this._closePopovers();
    this.setPhotoOpen(false);
    this.titleScreen.classList.add("is-hidden");
    this.playingHud.classList.add("is-hidden");
    this.finishScreen.classList.remove("is-hidden");

    if (sim) {
      const stage = sim.stage || STAGE_SPECS[this.currentStageId];
      this.finishStageLabel.textContent = stage?.name || "Metkayina Shallows";
      const totalGates = stage?.gates?.length || 10;
      const totalPearls = stage?.pearls?.length || 6;
      this.finGates.textContent = `${sim.gatesPassed}/${totalGates}`;
      this.finPearls.textContent = `${sim.pearlsCollected}/${totalPearls}`;
      this.finScore.textContent = Math.round(sim.score || 0).toLocaleString();
      this.finTime.textContent = formatTime(sim.elapsed || 0);
      this.finGap.textContent = `${Math.max(0, Number(sim.reunionGap) || 0).toFixed(2)} m`;
    }
  }

  update(sim, camMode = "fpv", fps = 60, qualityTier = this.qualityTier) {
    if (!sim || !sim.player) return;
    const p = sim.player;
    const stage = sim.stage;

    const totalGates = stage?.gates?.length || 10;
    const totalPearls = stage?.pearls?.length || 6;
    const gateStr = `${sim.gatesPassed}/${totalGates}`;
    if (this._cache.gateStr !== gateStr) {
      this._cache.gateStr = gateStr;
      this.hudGates.textContent = gateStr;
    }

    const pearlStr = `${sim.pearlsCollected}/${totalPearls}`;
    if (this._cache.pearlStr !== pearlStr) {
      this._cache.pearlStr = pearlStr;
      this.hudPearls.textContent = pearlStr;
    }

    const scoreStr = Math.round(sim.score || 0).toLocaleString();
    if (this._cache.scoreStr !== scoreStr) {
      this._cache.scoreStr = scoreStr;
      this.hudScore.textContent = scoreStr;
    }

    const comboVal = sim.combo || 1;
    if (this._cache.comboVal !== comboVal) {
      this._cache.comboVal = comboVal;
      if (comboVal > 1) {
        this.hudCombo.textContent = `x${comboVal}`;
        this.hudCombo.classList.remove("is-hidden");
      } else {
        this.hudCombo.classList.add("is-hidden");
      }
    }

    const progress = typeof sim.getProgress === "function" ? sim.getProgress() : 0;
    const progPct = `${Math.max(0, Math.min(100, progress * 100)).toFixed(1)}%`;
    if (this._cache.progPct !== progPct) {
      this._cache.progPct = progPct;
      this.hudProgressFill.style.width = progPct;
    }

    // Breath gauge
    const breathFrac = Math.max(0, Math.min(1, p.breath / Math.max(0.01, p.maxBreath || 14)));
    const breathPct = `${(breathFrac * 100).toFixed(1)}%`;
    if (this._cache.breathPct !== breathPct) {
      this._cache.breathPct = breathPct;
      this.breathFill.style.width = breathPct;
      this.breathFill.classList.toggle("is-low", breathFrac < 0.28);
    }

    // 3-segment Tide Flow bar
    const flow = Math.max(0, Math.min(3, p.flow || 0));
    for (let i = 0; i < 3; i++) {
      const segFrac = Math.max(0, Math.min(1, flow - i));
      const key = `flow${i}`;
      const segPct = `${(segFrac * 100).toFixed(1)}%`;
      if (this._cache[key] !== segPct) {
        this._cache[key] = segPct;
        this.flowSegFills[i].style.width = segPct;
        this.flowSegEls[i].classList.toggle("is-full", segFrac >= 0.999);
      }
    }

    const surgeReady = flow >= 1.0 || p.surgeTimer > 0;
    if (this._cache.surgeReady !== surgeReady) {
      this._cache.surgeReady = surgeReady;
      this.surgeBtn.classList.toggle("is-ready", surgeReady);
    }

    // Camera label
    if (this._cache.camMode !== camMode) {
      this._cache.camMode = camMode;
      const pretty = camMode === "fpv" ? "FPV" : capitalize(camMode);
      this.camBtnLabel.textContent = camMode === "fpv" ? "Cam" : `Cam: ${pretty}`;
      this.diagCam.textContent = `CAM: ${pretty.toUpperCase()}`;
    }

    // FPS & Tier chip
    const fpsInt = Math.round(fps || 0);
    const tierShort = qualityTier === "high" ? "HIGH" : "BAL";
    const fpsKey = `${fpsInt}|${tierShort}`;
    if (this._cache.fpsKey !== fpsKey) {
      this._cache.fpsKey = fpsKey;
      this.hudFpsChip.textContent = `${fpsInt} FPS · ${tierShort}`;
      this.diagFps.textContent = `FPS: ${fpsInt} (${tierShort})`;
    }

    if (qualityTier && qualityTier !== this.qualityTier) {
      this._syncQualityButtons(qualityTier);
    }

    // Finish reunion contact gap stays live while floating at sanctuary
    if (sim.phase === "finished" && !this.finishScreen.classList.contains("is-hidden")) {
      const gapStr = `${Math.max(0, Number(sim.reunionGap) || 0).toFixed(2)} m`;
      if (this._cache.gapStr !== gapStr) {
        this._cache.gapStr = gapStr;
        this.finGap.textContent = gapStr;
      }
    }
  }

  setPhotoOpen(open) {
    this.photoOpen = Boolean(open);
    if (this.photoOpen) {
      this._closePopovers();
      this.playingHud.classList.add("is-hidden");
      this.photoBar.classList.remove("is-hidden");
    } else {
      this.photoBar.classList.add("is-hidden");
      if (
        this.titleScreen.classList.contains("is-hidden") &&
        this.finishScreen.classList.contains("is-hidden")
      ) {
        this.playingHud.classList.remove("is-hidden");
      }
    }
    this.photoBtn.classList.toggle("is-active", this.photoOpen);
  }

  setSettingsOpen(open) {
    this.settingsOpen = Boolean(open);
    if (this.settingsOpen) {
      this.stageMenuOpen = false;
      this.stagePopover.classList.add("is-hidden");
      this.stageBtn.classList.remove("is-active");
    }
    this.settingsPanel.classList.toggle("is-hidden", !this.settingsOpen);
    this.gearBtn.classList.toggle("is-active", this.settingsOpen);
  }

  setMuted(m) {
    this.isMuted = Boolean(m);
    this.audioBtn.classList.toggle("is-muted", this.isMuted);
    this.audioBtn.innerHTML = `${this.isMuted ? ICONS.audioOff : ICONS.audioOn}<span>${
      this.isMuted ? "Muted" : "Audio"
    }</span>`;
    this.settingsMuteBtn.textContent = this.isMuted ? "Muted" : "On";
    this.settingsMuteBtn.classList.toggle("is-active", !this.isMuted);
  }

  showBanner(text, durMs = 2200) {
    if (!text) return;
    if (this._bannerTimer) clearTimeout(this._bannerTimer);
    this.bannerEl.textContent = text;
    this.bannerEl.classList.add("is-visible");
    this._bannerTimer = setTimeout(() => {
      this.bannerEl.classList.remove("is-visible");
      this._bannerTimer = null;
    }, Math.max(400, Number(durMs) || 2200));
  }

  setDropletAlpha(a) {
    const val = Math.max(0, Math.min(1, Number(a) || 0));
    this.dropletOverlay.style.opacity = val.toFixed(3);
  }
}
