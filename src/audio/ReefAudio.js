/**
 * Mastered Web Audio soundscape & event SFX engine for AWA'ATLU: Reef of the Pandoran Tide.
 *
 * Asset manifest (public/audio/*.wav -> ./audio/*.wav):
 * - Looping beds: ocean_surf.wav, underwater_amb.wav, skim_rush.wav
 * - One-shots: dive_plunge.wav, breach_splash.wav, gate_chime.wav, pearl_pickup.wav,
 *              pup_call.wav, tulkun_song.wav, flow_burst.wav
 *
 * Signal chain:
 *   [surf / underwater / skim loops + one-shots] -> master low-pass BiquadFilter (14 kHz <-> 480 Hz)
 *                                                -> masterGain (mute & volume) -> destination
 */

const AUDIO_FILES = [
  "ocean_surf",
  "underwater_amb",
  "skim_rush",
  "boat_engine",
  "dive_plunge",
  "breach_splash",
  "gate_chime",
  "pearl_pickup",
  "pup_call",
  "tulkun_song",
  "flow_burst",
  "spear_throw",
  "bow_shot",
  "spear_hit",
  "boat_explode",
];

const EVENT_COOLDOWNS_MS = {
  dive_enter: 300,
  dive_exit: 300,
  splash: 220,
  jump: 240,
  gate: 110,
  pearl: 100,
  surge: 420,
  tulkun_song: 2800,
  finish: 1500,
  scrape: 320,
  akula_hit: 420,
  lap: 900,
  spear_throw: 160,
  bow_shot: 120,
  spear_hit: 90,
  boat_explode: 240,
  harpoon_fire: 220,
  harpoon_lock: 1400,
};

const SURFACE_CUTOFF_HZ = 14000;
const UNDERWATER_CUTOFF_HZ = 480;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class ReefAudio {
  constructor() {
    this.ctx = null;
    this.masterFilter = null;
    this.masterGain = null;
    this.sfxGain = null;

    this.buffers = new Map();
    this.loops = {
      ocean_surf: { src: null, gain: null },
      underwater_amb: { src: null, gain: null },
      skim_rush: { src: null, gain: null },
      boat_engine: { src: null, gain: null },
    };

    this._muted = false;
    this._volume = 0.78;
    this._underwaterMix = 0.0;
    this._loopsStarted = false;
    this._lastPlayed = new Map();
    this._loaded = false;

    this._initContext();
  }

  _initContext() {
    if (this.ctx) return true;
    try {
      const AudioCtx =
        typeof window !== "undefined" ? window.AudioContext || window.webkitAudioContext : null;
      if (!AudioCtx) return false;

      const ctx = new AudioCtx();
      const masterFilter = ctx.createBiquadFilter();
      masterFilter.type = "lowpass";
      masterFilter.frequency.value = SURFACE_CUTOFF_HZ;
      masterFilter.Q.value = 0.85;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this._muted ? 0.0 : this._volume;

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = 1.0;

      sfxGain.connect(masterFilter);
      masterFilter.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.masterFilter = masterFilter;
      this.masterGain = masterGain;
      this.sfxGain = sfxGain;
      return true;
    } catch {
      this.ctx = null;
      return false;
    }
  }

  async loadAll() {
    if (this._loaded) return;
    if (!this._initContext()) {
      this._loaded = true;
      return;
    }

    const tasks = AUDIO_FILES.map(async (name) => {
      try {
        const res = await fetch(`./audio/${name}.wav`);
        if (!res.ok) return;
        const arr = await res.arrayBuffer();
        if (!this.ctx) return;
        const buf = await this.ctx.decodeAudioData(arr.slice(0));
        this.buffers.set(name, buf);
      } catch {
        // Gracefully ignore missing/corrupt WAV or headless decode failures
      }
    });

    await Promise.allSettled(tasks);
    this._loaded = true;
    this._ensureLoopsStarted();
  }

  unlock() {
    if (!this._initContext()) return;
    try {
      if (this.ctx.state === "suspended") {
        const p = this.ctx.resume();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } catch {
      // Ignore autoplay/headless errors
    }
    this._ensureLoopsStarted();
  }

  _ensureLoopsStarted() {
    if (this._loopsStarted || !this.ctx || !this.masterFilter) return;

    const specs = [
      { key: "ocean_surf", initGain: 0.28 },
      { key: "underwater_amb", initGain: 0.04 },
      { key: "skim_rush", initGain: 0.0 },
      { key: "boat_engine", initGain: 0.0 },
    ];

    let startedAny = false;
    for (let i = 0; i < specs.length; i++) {
      const { key, initGain } = specs[i];
      const buf = this.buffers.get(key);
      if (!buf || this.loops[key].src) continue;
      try {
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;

        const gainNode = this.ctx.createGain();
        gainNode.gain.value = initGain;

        src.connect(gainNode);
        gainNode.connect(this.masterFilter);
        src.start(0);

        this.loops[key].src = src;
        this.loops[key].gain = gainNode;
        startedAny = true;
      } catch {
        // Ignore individual loop start failure
      }
    }

    if (startedAny) {
      this._loopsStarted = true;
    }
  }

  setMuted(m) {
    this._muted = Boolean(m);
    if (!this.ctx || !this.masterGain) return;
    try {
      const t = this.ctx.currentTime;
      const target = this._muted ? 0.0 : this._volume;
      this.masterGain.gain.setTargetAtTime(target, t, 0.04);
    } catch {
      // No-op
    }
  }

  isMuted() {
    return this._muted;
  }

  setMasterVolume(v) {
    const val = Number.isFinite(v) ? clamp(v, 0.0, 1.0) : this._volume;
    this._volume = val;
    if (!this.ctx || !this.masterGain || this._muted) return;
    try {
      this.masterGain.gain.setTargetAtTime(this._volume, this.ctx.currentTime, 0.04);
    } catch {
      // No-op
    }
  }

  update(dtRaw, sim) {
    if (!this.ctx || !this.masterFilter || this.ctx.state === "closed") return;
    const dt = clamp(dtRaw || 0.016, 0.001, 0.1);
    const t = this.ctx.currentTime;

    const p = sim && sim.player ? sim.player : null;
    const inWater = Boolean(p && p.inWater);
    const targetUnder = inWater ? 1.0 : 0.0;
    const mixRate = inWater ? 5.6 : 4.2;
    this._underwaterMix += (targetUnder - this._underwaterMix) * Math.min(1.0, dt * mixRate);

    // Logarithmic low-pass sweep: 14,000 Hz above water -> 480 Hz underwater (also muffles in slow-mo!)
    const slowMoDip = sim && sim.timeScale ? clamp(0.45 + 0.55 * sim.timeScale, 0.45, 1.0) : 1.0;
    const cutoff = SURFACE_CUTOFF_HZ * Math.pow(UNDERWATER_CUTOFF_HZ / SURFACE_CUTOFF_HZ, this._underwaterMix) * slowMoDip;
    try {
      this.masterFilter.frequency.setTargetAtTime(cutoff, t, 0.045);

      const isMaelstrom = Boolean(sim && sim.stage && sim.stage.id === "maelstrom");
      const surfBase = isMaelstrom ? 0.44 : 0.30;
      const surfGain = (1.0 - this._underwaterMix * 0.9) * surfBase;
      const underGain = 0.05 + this._underwaterMix * 0.52;

      const speed = p ? p.speed : 0.0;
      const contact = p ? p.surfContact : 0.0;
      const skimNorm = clamp((speed * contact) / 30.0, 0.0, 1.25);
      const skimGain = (1.0 - this._underwaterMix) * clamp(skimNorm, 0.0, 1.0) * 0.38;
      const skimRate = (0.78 + clamp(speed / 36.0, 0.0, 1.15) * 0.46) * (0.68 + 0.32 * slowMoDip);

      let boatGain = 0.0;
      if (p && sim.boats && sim.boats.length > 0) {
        let minDist = Infinity;
        for (const b of sim.boats) {
          if (b.state === "sinking" || b.state === "sunk") continue;
          const d = Math.hypot(b.x - p.x, b.z - p.z);
          if (d < minDist) minDist = d;
        }
        if (minDist < 130) {
          boatGain = Math.pow(1.0 - minDist / 130, 1.6) * 0.34 * (1.0 - this._underwaterMix * 0.55);
        }
      }

      if (this.loops.ocean_surf.gain) this.loops.ocean_surf.gain.gain.setTargetAtTime(surfGain, t, 0.08);
      if (this.loops.underwater_amb.gain) this.loops.underwater_amb.gain.gain.setTargetAtTime(underGain, t, 0.08);
      if (this.loops.skim_rush.gain && this.loops.skim_rush.src) {
        this.loops.skim_rush.gain.gain.setTargetAtTime(skimGain, t, 0.06);
        this.loops.skim_rush.src.playbackRate.setTargetAtTime(skimRate, t, 0.08);
      }
      if (this.loops.boat_engine.gain && this.loops.boat_engine.src) {
        this.loops.boat_engine.gain.gain.setTargetAtTime(boatGain, t, 0.09);
      }
    } catch {
      // Ignore transient Web Audio scheduling errors
    }
  }

  _playBuffer(name, gain = 0.7, rate = 1.0, delaySec = 0.0) {
    if (!this.ctx || !this.sfxGain || this._muted) return;
    const buf = this.buffers.get(name);
    if (!buf) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = clamp(rate, 0.45, 2.0);

      const g = this.ctx.createGain();
      g.gain.value = clamp(gain, 0.0, 1.5);

      src.connect(g);
      g.connect(this.sfxGain);
      const when = Math.max(this.ctx.currentTime, this.ctx.currentTime + delaySec);
      src.start(when);
      src.onended = () => {
        try {
          src.disconnect();
          g.disconnect();
        } catch {
          // Already disconnected
        }
      };
    } catch {
      // Gracefully skip if audio device unavailable
    }
  }

  playEvent(evt) {
    if (!evt || !this.ctx || this._muted) return;
    const type = typeof evt === "string" ? evt : evt.type;
    if (!type) return;

    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const cooldown = EVENT_COOLDOWNS_MS[type] ?? 160;
    const last = this._lastPlayed.get(type) ?? -Infinity;
    if (nowMs - last < cooldown) return;
    this._lastPlayed.set(type, nowMs);

    const jitter = () => 0.96 + Math.random() * 0.08;

    switch (type) {
      case "dive_enter":
        this._playBuffer("dive_plunge", 0.78, jitter());
        break;
      case "dive_exit":
        this._playBuffer("breach_splash", 0.76, 1.04 * jitter());
        break;
      case "splash":
        this._playBuffer("breach_splash", 0.72, 0.94 * jitter());
        break;
      case "jump":
        this._playBuffer("breach_splash", 0.62, 1.18 * jitter());
        break;
      case "spear_throw":
        this._playBuffer("spear_throw", 0.85, jitter());
        break;
      case "bow_shot":
        this._playBuffer("bow_shot", 0.82, jitter());
        break;
      case "spear_hit":
        this._playBuffer("spear_hit", evt.crit ? 0.95 : 0.72, (evt.crit ? 1.06 : 0.94) * jitter());
        break;
      case "boat_explode":
        this._playBuffer("boat_explode", 1.0, 0.92 + Math.random() * 0.14);
        break;
      case "harpoon_fire":
        this._playBuffer("spear_throw", 0.68, 0.62 * jitter());
        break;
      case "harpoon_lock":
        this._playBuffer("gate_chime", 0.42, 1.55);
        break;
      case "pearl":
      case "fish_caught":
        this._playBuffer("pearl_pickup", 0.80, 0.98 + Math.random() * 0.08);
        break;
      case "finish":
        this._playBuffer("pup_call", 0.84, 1.0, 0.0);
        this._playBuffer("tulkun_song", 0.74, 1.0, 0.38);
        break;
      case "akula_hit":
        this._playBuffer("spear_hit", 0.85, 0.62 * jitter());
        break;
      default:
        break;
    }
  }

  dispose() {
    for (const key of Object.keys(this.loops)) {
      const slot = this.loops[key];
      if (slot.src) {
        try {
          slot.src.stop();
          slot.src.disconnect();
        } catch {
          // Ignore stop errors
        }
      }
      if (slot.gain) {
        try {
          slot.gain.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
      slot.src = null;
      slot.gain = null;
    }
    this._loopsStarted = false;
    if (this.ctx) {
      try {
        const p = this.ctx.close();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch {
        // Ignore close errors
      }
      this.ctx = null;
    }
  }
}
