# AWA'ATLU — Reef of the Pandoran Tide

An atmospheric 3D ocean Skimwing-riding browser game built with **Three.js (WebGL2)**, **headless Blender 4.0.2** sculpted GLB assets, **Poly Haven CC0 1.0** photogrammetry cliff PBR textures, mastered offline WAV audio, and a DOM-free simulation core verified across **300 automated headless bot runs**.

## Play Live
Deployed on GitHub Pages: `https://parkar4308-cell.github.io/awaatlu-reef/`

## Features
- **First-Person Skimwing Saddle View (Default)** — Ride low across sunlit turquoise coral reefs with rider forearms, curled hands gripping golden braided hemp reins, sculpted iridescent scale skin, forward-swept veined wingtips, and dynamic spray plumes. Toggle `Chase`, `Look-Back`, `Reunion`, and `Photo Mode`.
- **3 Contrasting Ocean Worlds + Endless Tide**
  - **Metkayina Shallows** — Golden-hour sunset lagoon framed by mossy volcanic sea stacks, lush tropical palms, colossal stone sea-arch, woven driftwood slalom gates, and ringed Polyphemus overhead.
  - **Arch Maelstrom** — Moody midday squall with higher swells, patrolling **RDA recon drone** searchlight, breaching Tulkun whale, and armored Akula shark.
  - **Bay of Ancestors** — Moonlit bioluminescent night reef with starry aurora sky, glowing cyan waves, drifting spirit motes, and Sanctuary Spirit Tree.
  - **Endless Tide** — Seamless cycling ocean course.
- **Core Gameplay**
  - Shared 6-train Gerstner `WaveField` matching rendered ocean vertices and physics buoyancy identically.
  - **Surface Skimming & Carving**, **Wave-Crest Jump**, **3-Segment Tide Flow Surge**, and **Seamless Underwater Dive** (`14s` breath gauge, underwater coral gardens, rising bubbles, god-rays, and Snell's window overhead).
  - **Baby Ilu Pup** spline companion guiding you to **Mother Ilu** at the Sanctuary islet for a contact-solved reunion.
  - **Mastered Audio Engine** — 10 offline-rendered WAV loops & SFX (`ocean_surf`, `underwater_amb`, `skim_rush`, `dive_plunge`, `breach_splash`, `gate_chime`, `pearl_pickup`, `pup_call`, `tulkun_song`, `flow_burst`) with underwater low-pass filter sweep (`14000 Hz → 480 Hz`).
  - **Photo Mode & Color Grades** — Pause time, orbit freely around your Skimwing, swap grades (`Default`, `Dawn`, `Teal`, `Biolume`, `Film`), and capture snapshots.
  - **Mobile Touch Controls** — Responsive portrait layout (`390×844`) with dedicated steer pads and `Jump` / `Dive` / `Surge` buttons.

## Controls
| Action | Desktop | Touch / UI |
| :--- | :--- | :--- |
| Steer / Carve | `A` / `D` or `←` / `→` (or drag) | `◀` / `▶` steer buttons |
| Throttle | `W` / `↑` | Automatic cruise |
| Dive Underwater | Hold `S` / `↓` | `Dive` button |
| Wave-Crest Jump | `Space` | `Jump` button |
| Tide Flow Surge | `Shift` | `Surge` button |
| Cycle Camera | `C` (`Q` hold Look-Back) | `Cam` button |
| Photo Mode | `P` (`Esc` exit) | `Photo` button |
| Mute Audio | `M` | `Audio` button |
| Restart Stage | `R` | `Menu` / `Ride Again` |

## Architecture
- `src/sim/` — DOM-free simulation core (`WaveField.js`, `StageSpecs.js`, `ReefSimulation.js`), verified by `npm run verify:sim` (`300/300` finishes, `0` NaNs, `0` stuck spots).
- `src/world/` — `StageAtmosphere.js` (synchronous procedural equirectangular PMREM IBL), `OceanWorld.js` (Gerstner ocean, coral seabed, sky dome, ringed Polyphemus, underwater god-rays), `ReefStageBuilder.js` (GLB loader + instanced coral gardens), `WildlifeRig.js` (articulated Skimwing, Pup & Mother Ilu, Akula shark, breaching Tulkun).
- `src/shaders/` — WebGL2 GLSL ocean (`ocean.glsl.js`) & atmospheric sky (`sky.glsl.js`).
- `src/fx/` & `src/audio/` — Pooled feathered water-spray particles & Web Audio WAV soundscape.
- `src/camera/`, `src/engine/`, `src/ui/` — Multi-mode camera rig, tier-aware single-pass ACES post-processing (`balanced` / `high`), and glassmorphic responsive HUD.
- `scripts/` — Asset fetch/bake pipeline (`fetch_polyhaven.py`, `bake_creature_pbr.py`, `generate_audio.py`, `blender_build_assets.py`, `blender_round2_upgrade.py`, `blender_round3_polish.py`, `verify_sim.mjs`).

## Local Development
```bash
npm install
npm run verify:sim
npm run dev
npm run build
```

## Asset Credits & Licenses
- **Poly Haven (CC0 1.0 Public Domain)** — https://polyhaven.com/
  - Photogrammetry rock/cliff PBR maps sourced from `coastal_cliff_04`, `coastal_cliff_02`, `rock_moss_set_01`
  - Reef & sand PBR maps: `coral_ground_02`, `coast_sand_02`
  - Reference sky lighting inspiration: `qwantani_late_afternoon_puresky`, `kloofendal_48d_partly_cloudy_puresky`, `qwantani_night_puresky`
- Hero creature, palm, sea-stack, sea-arch, driftwood gate, and reef-kit `.glb` meshes sculpted procedurally in **Blender 4.0.2** (`scripts/`).
- Audio soundscapes and SFX synthesized offline in pure Python stdlib (`scripts/generate_audio.py`).

*Fan-made tribute inspired by oceanic bioluminescent worlds; no copyrighted assets or trademarks are claimed or redistributed.*
