/**
 * ReefStageBuilder — GLB environment builder for AWA'ATLU: Reef of the Pandoran Tide.
 *
 * Loads Poly Haven photogrammetry rocks/cliffs/palms plus Blender-sculpted hero assets
 * (sea arch, woven slalom gates, spirit pearls, coral/anemone reef kit, SpiritTree,
 * and Stage 2 RDA patrol drones).
 *
 * Orientation: Blender exports +Y forward -> Three.js -Z forward, +Z up -> +Y up.
 * Performance: Alpha foliage cards use alphaTest cutout (no shadows), corals & anemones
 * are merged per material and rendered via InstancedMesh for fast SwiftShader/GPU draw calls.
 * Emissives are restrained so nothing blows out to harsh neon.
 */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { sampleWaveHeight, sampleSeabedY } from "../sim/WaveField.js";
import { createSeededRng } from "../sim/StageSpecs.js";

const MODEL_BASE = "./models/";
const ROCK_FILES = [
  "sea_stack_a.glb",
  "sea_stack_b.glb",
  "ph_moss_rocks.glb",
  "sea_stack_a.glb",
  "sea_stack_b.glb",
];
const TREE_FILES = ["palm_pandora_a.glb", "palm_pandora_b.glb"];
const SEA_ARCH_FILE = "sea_arch_pandora.glb";
const REEF_KIT_FILE = "reef_kit.glb";

const FOLIAGE_NAME_RE = /leaf|leaves|foliage|frond|palm|canopy|alpha/i;
const BRANCH_NAME_RE = /branch|twig/i;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Wraps an object in a normalized Group pivot whose horizontal center is (0, 0)
 * and whose bottom rests at y = 0 (or preserves raw Y offset when keepY is true).
 * Returns { group, metrics: { size, rawMinY, rawMaxY } }.
 */
function normalizeObject(obj, keepY = false) {
  const wrapper = new THREE.Group();
  wrapper.name = `${obj.name || "Asset"}_Norm`;
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) {
    wrapper.add(obj);
    return {
      group: wrapper,
      metrics: { size: new THREE.Vector3(1, 1, 1), rawMinY: 0, rawMaxY: 1 },
    };
  }
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  obj.position.x -= center.x;
  obj.position.z -= center.z;
  if (!keepY) {
    obj.position.y -= box.min.y;
  }
  wrapper.add(obj);
  return {
    group: wrapper,
    metrics: { size, rawMinY: box.min.y, rawMaxY: box.max.y },
  };
}

/**
 * Normalizes a geometry to non-indexed with strictly position/normal/uv attributes
 * so multiple sub-meshes sharing a material merge reliably without BufferGeometryUtils issues.
 */
function extractMergedGeometriesByMaterial(root) {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map(); // material -> { mat, pos[], norm[], uv[] }

  root.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    const src = node.geometry;
    const posAttr = src.getAttribute("position");
    if (!posAttr) return;

    const geom = src.index ? src.toNonIndexed() : src.clone();
    if (!geom.getAttribute("normal")) geom.computeVertexNormals();
    const nPos = geom.getAttribute("position");
    const nNorm = geom.getAttribute("normal");
    const nUv = geom.getAttribute("uv");

    const localMat = new THREE.Matrix4().multiplyMatrices(invRoot, node.matrixWorld);
    const normalMat = new THREE.Matrix3().getNormalMatrix(localMat);

    const mat = Array.isArray(node.material) ? node.material[0] : node.material;
    const key = mat ? mat.uuid : "default";
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { mat, pos: [], norm: [], uv: [] };
      buckets.set(key, bucket);
    }

    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < nPos.count; i++) {
      v.fromBufferAttribute(nPos, i).applyMatrix4(localMat);
      bucket.pos.push(v.x, v.y, v.z);

      n.fromBufferAttribute(nNorm, i).applyMatrix3(normalMat).normalize();
      bucket.norm.push(n.x, n.y, n.z);

      if (nUv) {
        bucket.uv.push(nUv.getX(i), nUv.getY(i));
      } else {
        bucket.uv.push(0, 0);
      }
    }
    geom.dispose();
  });

  const parts = [];
  for (const bucket of buckets.values()) {
    if (bucket.pos.length === 0) continue;
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.Float32BufferAttribute(bucket.pos, 3));
    merged.setAttribute("normal", new THREE.Float32BufferAttribute(bucket.norm, 3));
    merged.setAttribute("uv", new THREE.Float32BufferAttribute(bucket.uv, 2));
    merged.computeBoundingSphere();
    parts.push({ geometry: merged, material: bucket.mat });
  }
  return parts;
}

function clampEmissive(mat, maxIntensity) {
  if (!mat || !("emissiveIntensity" in mat)) return;
  if (mat.emissiveIntensity > maxIntensity) {
    mat.emissiveIntensity = maxIntensity;
  }
}

export class ReefStageBuilder {
  constructor(scene) {
    this.scene = scene;
    this.stageGroup = new THREE.Group();
    this.stageGroup.name = "ReefStageGroup";
    this.scene.add(this.stageGroup);

    this.loader = new GLTFLoader();
    this.assets = {
      rocks: [],
      trees: [],
      seaArch: null,
      gateArch: null,
      spiritPearl: null,
      coralFan: null,
      anemoneGlow: null,
      spiritTree: null,
      rdaDrone: null,
    };
    this.metrics = {
      rocks: [],
      trees: [],
      seaArch: null,
      gateArch: null,
      spiritPearl: null,
      coralFan: null,
      anemoneGlow: null,
      spiritTree: null,
      rdaDrone: null,
    };
    // Pre-merged instancing parts for underwater corals & anemones (keeps draw calls minimal!)
    this.instancedTemplates = {
      coralFan: null,
      anemoneGlow: null,
    };

    // Per-stage animated tracking lists
    this.gateItems = [];
    this.pearlItems = [];
    this.droneItems = [];
    this.coralGlowMats = [];
    this.spiritTendrilMats = [];
    this.sanctuarySpiritTree = null;
    this.disposables = { materials: [], geometries: [] };

    this.currentStageSpec = null;
    this.currentAtmo = null;
    this._isAncestors = false;

    // Reusable scratch objects (zero allocations per frame)
    this._raycaster = new THREE.Raycaster();
    this._rayOrigin = new THREE.Vector3();
    this._rayDown = new THREE.Vector3(0, -1, 0);
    this._tmpNormal = new THREE.Vector3();
    this._tmpNormalMat = new THREE.Matrix3();
    this._tmpMat4 = new THREE.Matrix4();
    this._tmpPos = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");
    this._tmpScale = new THREE.Vector3();
    this._tmpColor = new THREE.Color();
    this._colorCyan = new THREE.Color(0x28e4f5);
    this._colorDeepCyan = new THREE.Color(0x38f2ff);
    this._colorGold = new THREE.Color(0xffd27a);
    this._colorPassed = new THREE.Color(0x66e8d4);
    this._colorWhite = new THREE.Color(0xffffff);
  }

  /**
   * Load all world GLBs from ./models/ in parallel, normalizing bases to y=0,
   * setting alphaTest cutouts on palm foliage, restraining emissives, and falling back
   * gracefully to minimal placeholders if any single GLB fails.
   */
  async loadAssets(onProgress) {
    const total = ROCK_FILES.length + TREE_FILES.length + 2; // + sea_arch + reef_kit
    let done = 0;
    const report = (label) => {
      done += 1;
      if (typeof onProgress === "function") {
        onProgress(Math.min(1, done / total), label);
      }
    };

    const loadOne = (filename) =>
      new Promise((resolve) => {
        this.loader.load(
          `${MODEL_BASE}${filename}`,
          (gltf) => {
            report(filename);
            resolve({ ok: true, gltf, filename });
          },
          undefined,
          (err) => {
            console.warn(`[ReefStageBuilder] Failed to load ${filename}, using fallback:`, err?.message || err);
            report(filename);
            resolve({ ok: false, gltf: null, filename });
          }
        );
      });

    const [rockResults, treeResults, archResult, kitResult] = await Promise.all([
      Promise.all(ROCK_FILES.map(loadOne)),
      Promise.all(TREE_FILES.map(loadOne)),
      loadOne(SEA_ARCH_FILE),
      loadOne(REEF_KIT_FILE),
    ]);

    // 1. Volcanic sea-stack cliffs & coastal rocks
    for (let i = 0; i < rockResults.length; i++) {
      const res = rockResults[i];
      let raw;
      if (res.ok && res.gltf?.scene) {
        raw = res.gltf.scene;
      } else {
        raw = this._createFallbackRock(i);
      }
      raw.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const m of mats) {
            if (!m) continue;
            if ("roughness" in m) m.roughness = Math.max(m.roughness ?? 0.85, 0.72);
            clampEmissive(m, 0.12);
          }
        }
      });
      const norm = normalizeObject(raw, false);
      this.assets.rocks[i] = norm.group;
      this.metrics.rocks[i] = norm.metrics;
    }

    // 2. Tropical island palm trees (alphaTest cutout leaves, no shadows on cards!)
    for (let i = 0; i < treeResults.length; i++) {
      const res = treeResults[i];
      let raw;
      if (res.ok && res.gltf?.scene) {
        raw = res.gltf.scene;
      } else {
        raw = this._createFallbackTree(i);
      }
      raw.traverse((child) => {
        if (!child.isMesh) return;
        const meshName = child.name || "";
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        let isFoliageCard = FOLIAGE_NAME_RE.test(meshName);

        for (const m of mats) {
          if (!m) continue;
          const matName = m.name || "";
          const leafMatch =
            FOLIAGE_NAME_RE.test(matName) ||
            m.transparent === true ||
            m.alphaTest > 0 ||
            Boolean(m.alphaMap);
          if (leafMatch) {
            isFoliageCard = true;
            m.alphaTest = 0.42;
            m.side = THREE.DoubleSide;
            m.transparent = false;
            m.depthWrite = true;
            if ("roughness" in m) m.roughness = Math.min(m.roughness ?? 0.58, 0.65);
            m.needsUpdate = true;
          } else if (BRANCH_NAME_RE.test(matName) || BRANCH_NAME_RE.test(meshName)) {
            m.side = THREE.DoubleSide;
            m.transparent = false;
            m.depthWrite = true;
            m.needsUpdate = true;
          }
          clampEmissive(m, 0.08);
        }

        // Disable shadow casting/receiving on foliage alpha cards for crisp SwiftShader perf
        child.castShadow = !isFoliageCard && !BRANCH_NAME_RE.test(meshName);
        child.receiveShadow = !isFoliageCard;
      });
      const norm = normalizeObject(raw, false);
      this.assets.trees[i] = norm.group;
      this.metrics.trees[i] = norm.metrics;
    }

    // 3. Colossal mossy volcanic stone sea-arch
    {
      let raw;
      if (archResult.ok && archResult.gltf?.scene) {
        raw = archResult.gltf.scene;
      } else {
        raw = this._createFallbackSeaArch();
      }
      raw.traverse((child) => {
        if (!child.isMesh) return;
        const isVine = /vine/i.test(child.name || "");
        child.castShadow = !isVine;
        child.receiveShadow = !isVine;
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (!m) continue;
          if (isVine || /vine/i.test(m.name || "")) {
            m.side = THREE.DoubleSide;
          }
          clampEmissive(m, 0.12);
        }
      });
      const norm = normalizeObject(raw, false);
      this.assets.seaArch = norm.group;
      this.metrics.seaArch = norm.metrics;
    }

    // 4. Reef Kit sub-objects
    const kitScene = kitResult.ok && kitResult.gltf?.scene ? kitResult.gltf.scene : null;
    const grab = (name, fallbackFn, keepY = false) => {
      const found = kitScene ? kitScene.getObjectByName(name) : null;
      const obj = found ? found.clone(true) : fallbackFn();
      if (found) {
        // Ensure extracted sub-object sits cleanly at origin before normalization
        obj.position.set(0, 0, 0);
        obj.rotation.set(0, 0, 0);
        obj.scale.set(1, 1, 1);
      }
      return normalizeObject(obj, keepY);
    };

    const gateNorm = grab("GateArch", () => this._createFallbackGate(), true);
    gateNorm.group.traverse((c) => {
      if (!c.isMesh) return;
      const isGlyph = /glyph/i.test(c.name || "") || /glyph/i.test(c.material?.name || "");
      c.castShadow = !isGlyph;
      c.receiveShadow = !isGlyph;
      if (isGlyph) clampEmissive(c.material, 0.95);
    });
    this.assets.gateArch = gateNorm.group;
    this.metrics.gateArch = gateNorm.metrics;

    const pearlNorm = grab("SpiritPearl", () => this._createFallbackPearl(), true);
    pearlNorm.group.traverse((c) => {
      if (!c.isMesh) return;
      c.castShadow = false;
      c.receiveShadow = false;
      if (/core|pearl/i.test(c.name || "") || /pearl/i.test(c.material?.name || "")) {
        clampEmissive(c.material, 0.95);
      }
    });
    this.assets.spiritPearl = pearlNorm.group;
    this.metrics.spiritPearl = pearlNorm.metrics;

    const coralNorm = grab("CoralFan", () => this._createFallbackCoral(), false);
    coralNorm.group.traverse((c) => {
      if (!c.isMesh) return;
      c.castShadow = false;
      c.receiveShadow = false;
      clampEmissive(c.material, 0.22);
    });
    this.assets.coralFan = coralNorm.group;
    this.metrics.coralFan = coralNorm.metrics;
    this.instancedTemplates.coralFan = extractMergedGeometriesByMaterial(coralNorm.group);

    const anemoneNorm = grab("AnemoneGlow", () => this._createFallbackAnemone(), false);
    anemoneNorm.group.traverse((c) => {
      if (!c.isMesh) return;
      c.castShadow = false;
      c.receiveShadow = false;
      const isBulb = /bulb|anemone/i.test(c.name || "") || /anemone/i.test(c.material?.name || "");
      clampEmissive(c.material, isBulb ? 0.42 : 0.22);
    });
    this.assets.anemoneGlow = anemoneNorm.group;
    this.metrics.anemoneGlow = anemoneNorm.metrics;
    this.instancedTemplates.anemoneGlow = extractMergedGeometriesByMaterial(anemoneNorm.group);

    const spiritNorm = grab("SpiritTree", () => this._createFallbackSpiritTree(), false);
    spiritNorm.group.traverse((c) => {
      if (!c.isMesh) return;
      const isTendril = /tendril/i.test(c.name || "") || /tendril/i.test(c.material?.name || "");
      c.castShadow = !isTendril;
      c.receiveShadow = !isTendril;
      if (isTendril) {
        c.material.side = THREE.DoubleSide;
        clampEmissive(c.material, 0.65);
      }
    });
    this.assets.spiritTree = spiritNorm.group;
    this.metrics.spiritTree = spiritNorm.metrics;

    const droneNorm = grab("RdaDrone", () => this._createFallbackDrone(), true);
    droneNorm.group.traverse((c) => {
      if (!c.isMesh) return;
      const isBeacon = /beacon/i.test(c.name || "") || /beacon/i.test(c.material?.name || "");
      c.castShadow = !isBeacon;
      c.receiveShadow = !isBeacon;
      if (isBeacon) clampEmissive(c.material, 1.05);
    });
    this.assets.rdaDrone = droneNorm.group;
    this.metrics.rdaDrone = droneNorm.metrics;

    return this.assets;
  }

  /**
   * Clear previous stage group contents and build the complete reef course for stageSpec.
   */
  buildStage(stageSpec, atmo) {
    this._clearStage();
    if (!stageSpec) return;

    this.currentStageSpec = stageSpec;
    this.currentAtmo = atmo || null;
    this._isAncestors = stageSpec.id === "ancestors";
    const rng = createSeededRng((stageSpec.seed || 101) * 7919 + 31);

    this._buildRocksAndPalms(stageSpec, rng);
    this._buildSeaArches(stageSpec);
    this._buildGates(stageSpec);
    this._buildPearls(stageSpec);
    this._buildCoralGardens(stageSpec, rng);
    this._buildSanctuaryIslet(stageSpec, rng);
    this._buildDrones(stageSpec);
  }

  _clearStage() {
    while (this.stageGroup.children.length > 0) {
      this.stageGroup.remove(this.stageGroup.children[0]);
    }
    for (const m of this.disposables.materials) {
      if (m && typeof m.dispose === "function") m.dispose();
    }
    for (const g of this.disposables.geometries) {
      if (g && typeof g.dispose === "function") g.dispose();
    }
    this.disposables.materials.length = 0;
    this.disposables.geometries.length = 0;

    this.gateItems.length = 0;
    this.pearlItems.length = 0;
    this.droneItems.length = 0;
    this.coralGlowMats.length = 0;
    this.spiritTendrilMats.length = 0;
    this.sanctuarySpiritTree = null;
  }

  _trackMaterial(mat) {
    if (mat) this.disposables.materials.push(mat);
    return mat;
  }

  _trackGeometry(geom) {
    if (geom) this.disposables.geometries.push(geom);
    return geom;
  }

  _buildRocksAndPalms(stageSpec, rng) {
    const rocks = stageSpec.rocks || [];
    const seabedBase = stageSpec.seabedDepth ?? -6.2;

    for (let i = 0; i < rocks.length; i++) {
      const r = rocks[i];
      const vIdx = ((r.variant || 0) % this.assets.rocks.length + this.assets.rocks.length) % this.assets.rocks.length;
      const template = this.assets.rocks[vIdx];
      const m = this.metrics.rocks[vIdx];
      if (!template || !m) continue;

      const rockObj = template.clone(true);
      rockObj.name = `SeaStack_${r.id ?? i}`;

      const isMossOutcrop = (r.variant || 0) === 2;
      const effHeight = isMossOutcrop ? Math.min(r.height, 14) : r.height;
      const seabedY = sampleSeabedY(r.x, r.z, seabedBase);
      const baseY = Math.min(-4.5, seabedY - 1.5);
      const targetTotalH = effHeight + Math.abs(baseY);
      const sy = targetTotalH / Math.max(0.5, m.size.y);

      const naturalR = Math.max(0.5, Math.max(m.size.x, m.size.z) * 0.5);
      const targetHoriz = Math.min(r.radius / naturalR, 2.2);
      const sx = targetHoriz * (0.92 + rng() * 0.16);
      const sz = targetHoriz * (0.92 + rng() * 0.16);

      const isHero = (r.id ?? 0) >= 900;
      const castRockShadow = isHero;
      const receiveRockShadow = isHero || Math.abs(r.x) < 62;
      rockObj.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = castRockShadow;
          child.receiveShadow = receiveRockShadow;
        }
      });

      rockObj.position.set(r.x, baseY, r.z);
      rockObj.rotation.set((rng() - 0.5) * 0.05, r.yaw || 0, (rng() - 0.5) * 0.05);
      rockObj.scale.set(sx, sy, sz);
      this.stageGroup.add(rockObj);

      if (r.hasTrees && !isMossOutcrop && this.assets.trees.length > 0) {
        if (isHero) {
          rockObj.updateMatrixWorld(true);
          this._perchPalmsOnRock(rockObj, { ...r, height: effHeight }, baseY, targetTotalH, 2, rng);
        } else {
          const tIdx = Math.floor(rng() * this.assets.trees.length);
          const treeTemplate = this.assets.trees[tIdx];
          const tm = this.metrics.trees[tIdx];
          if (treeTemplate && tm) {
            const tree = treeTemplate.clone(true);
            const desiredH = clamp(6.5 + rng() * 5.0 + effHeight * 0.06, 6.0, 13.0);
            const sc = desiredH / Math.max(0.5, tm.size.y);
            tree.position.set(r.x + (rng() - 0.5) * 1.4, Math.max(4.5, effHeight * 0.88) - 0.65, r.z + (rng() - 0.5) * 1.4);
            tree.rotation.order = "YXZ";
            tree.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
            tree.scale.setScalar(sc);
            this.stageGroup.add(tree);
          }
        }
      }
    }
  }

  _perchPalmsOnRock(rockObj, rockSpec, baseY, targetTotalH, count, rng) {
    const rayTop = baseY + targetTotalH + 22;
    const minLedgeY = Math.max(3.5, rockSpec.height * 0.42);
    const maxSpread = Math.max(2.0, rockSpec.radius * 0.52);

    const placedPts = [];
    for (let t = 0; t < count; t++) {
      let chosenPoint = null;
      // Try up to 4 candidate offsets per tree to locate an actual rock ledge via raycast
      for (let attempt = 0; attempt < 4; attempt++) {
        const spread = attempt === 0 && t === 0 ? maxSpread * 0.28 : maxSpread * (1.0 - attempt * 0.22);
        const ang = rng() * Math.PI * 2;
        const rad = rng() * spread;
        const rx = rockSpec.x + Math.cos(ang) * rad;
        const rz = rockSpec.z + Math.sin(ang) * rad;

        this._rayOrigin.set(rx, rayTop, rz);
        this._raycaster.set(this._rayOrigin, this._rayDown);
        const hits = this._raycaster.intersectObject(rockObj, true);
        if (!hits.length) continue;

        const hit = hits[0];
        if (hit.point.y < minLedgeY) continue;

        // Verify upward-facing ledge normal (avoid vertical sheer walls)
        if (hit.face) {
          this._tmpNormalMat.getNormalMatrix(hit.object.matrixWorld);
          this._tmpNormal.copy(hit.face.normal).applyMatrix3(this._tmpNormalMat).normalize();
          if (this._tmpNormal.y < 0.36) continue;
        }

        // Keep trees slightly spaced apart on the same ledge
        let tooClose = false;
        for (let p = 0; p < placedPts.length; p++) {
          if (placedPts[p].distanceToSquared(hit.point) < 4.5) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        chosenPoint = hit.point.clone();
        break;
      }

      if (!chosenPoint) {
        if (t > 0) continue; // Prefer skipping secondary trees over floating them
        chosenPoint = new THREE.Vector3(
          rockSpec.x + (rng() - 0.5) * 1.4,
          Math.max(4.5, rockSpec.height * 0.78),
          rockSpec.z + (rng() - 0.5) * 1.4
        );
      }
      placedPts.push(chosenPoint);

      const tIdx = Math.floor(rng() * this.assets.trees.length);
      const treeTemplate = this.assets.trees[tIdx];
      const tm = this.metrics.trees[tIdx];
      if (!treeTemplate || !tm) continue;

      const tree = treeTemplate.clone(true);
      const desiredH = clamp(6.5 + rng() * 6.5 + rockSpec.height * 0.08, 6.0, 14.5);
      const sc = desiredH / Math.max(0.5, tm.size.y);

      // Lean slightly outward from the rock crest like coastal wind-swept palms
      const ox = chosenPoint.x - rockSpec.x;
      const oz = chosenPoint.z - rockSpec.z;
      const oLen = Math.hypot(ox, oz) || 1;
      const tilt = 0.05 + rng() * 0.14;

      // Sink trunk base 0.55m into the rock ledge so it never floats on sloped crests
      tree.position.set(chosenPoint.x, chosenPoint.y - 0.55, chosenPoint.z);
      tree.rotation.order = "YXZ";
      tree.rotation.set((oz / oLen) * tilt, rng() * Math.PI * 2, -(ox / oLen) * tilt);
      tree.scale.setScalar(sc);
      this.stageGroup.add(tree);
    }
  }

  _buildSeaArches(stageSpec) {
    const arches = stageSpec.arches || [];
    const template = this.assets.seaArch;
    const m = this.metrics.seaArch;
    if (!template || !m) return;

    const seabedBase = stageSpec.seabedDepth ?? -6.2;
    for (let i = 0; i < arches.length; i++) {
      const a = arches[i];
      const arch = template.clone(true);
      arch.name = `SeaArch_${a.id ?? i}`;
      const sc = (a.scale || 1.0) * 0.95;

      // Preserve Blender sculpted feet offset (approx -10.5m) while guaranteeing feet plunge into seabed
      const seabedY = sampleSeabedY(a.x, a.z, seabedBase);
      const naturalBaseOffset = m.rawMinY < -0.5 ? m.rawMinY * sc : -4.8 * sc;
      const archY = Math.min(a.y + naturalBaseOffset, seabedY - 2.0);

      arch.position.set(a.x, archY, a.z);
      arch.rotation.y = a.yaw || 0;
      arch.scale.setScalar(sc);
      this.stageGroup.add(arch);
    }
  }

  _buildGates(stageSpec) {
    const gates = stageSpec.gates || [];
    const template = this.assets.gateArch;
    if (!template) return;

    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      const gateObj = template.clone(true);
      gateObj.name = `Gate_${g.id ?? i}`;

      // Fit arch proportions smoothly to spec radius/height
      const sx = (g.radius || 7.4) / 7.2;
      const sy = (g.height || 10.6) / 10.6;
      gateObj.scale.set(sx, sy, Math.max(0.85, (sx + sy) * 0.5));
      gateObj.position.set(g.x, g.y || 0, g.z);

      const glyphMats = [];
      gateObj.traverse((child) => {
        if (!child.isMesh || !child.material) return;
        const isGlyph = /glyph/i.test(child.name || "") || /glyph/i.test(child.material.name || "");
        if (isGlyph) {
          const cloned = this._trackMaterial(child.material.clone());
          cloned.color.copy(g.isDive ? this._colorDeepCyan : this._colorCyan);
          if ("emissive" in cloned) cloned.emissive.copy(g.isDive ? this._colorDeepCyan : this._colorCyan);
          cloned.emissiveIntensity = g.isDive ? 0.90 : 0.68;
          child.material = cloned;
          glyphMats.push(cloned);
        } else if (g.isDive) {
          // Subtle aqua tint on submerged dive-gate driftwood so it reads clearly underwater
          const cloned = this._trackMaterial(child.material.clone());
          cloned.color.multiply(new THREE.Color(0x6ad6df));
          if ("emissive" in cloned) {
            cloned.emissive.setHex(0x0a3c48);
            cloned.emissiveIntensity = 0.25;
          }
          child.material = cloned;
        }
      });

      this.stageGroup.add(gateObj);
      this.gateItems.push({
        obj: gateObj,
        spec: g,
        glyphMats,
        wasPassed: Boolean(g.passed),
        pulseTimer: 0,
        baseScaleY: sy,
        phase: i * 0.85,
      });
    }
  }

  _buildPearls(stageSpec) {
    const pearls = stageSpec.pearls || [];
    const template = this.assets.spiritPearl;
    if (!template) return;

    for (let i = 0; i < pearls.length; i++) {
      const p = pearls[i];
      const pearlObj = template.clone(true);
      pearlObj.name = `SpiritPearl_${p.id ?? i}`;
      pearlObj.position.set(p.x, p.y || 2.5, p.z);
      pearlObj.scale.setScalar(p.isDeep ? 1.15 : 1.05);

      let core = null;
      let halo = null;
      let coreMat = null;
      pearlObj.traverse((child) => {
        if (!child.isMesh) return;
        const n = child.name || "";
        if (/core/i.test(n) || /pearl/i.test(child.material?.name || "")) {
          core = child;
          coreMat = this._trackMaterial(child.material.clone());
          if (p.isDeep) {
            coreMat.color.setHex(0x88fbff);
            if ("emissive" in coreMat) coreMat.emissive.setHex(0x28ebff);
          } else {
            coreMat.color.setHex(0xd6fcff);
            if ("emissive" in coreMat) coreMat.emissive.setHex(0x52dcff);
          }
          coreMat.emissiveIntensity = 0.92;
          child.material = coreMat;
        } else if (/halo/i.test(n)) {
          halo = child;
        }
      });

      pearlObj.visible = !p.collected;
      this.stageGroup.add(pearlObj);
      this.pearlItems.push({
        obj: pearlObj,
        core,
        halo,
        coreMat,
        spec: p,
        phase: i * 1.17,
      });
    }
  }

  _buildCoralGardens(stageSpec, rng) {
    const clusters = stageSpec.coralClusters || [];
    if (clusters.length === 0) return;

    const seabedBase = stageSpec.seabedDepth ?? -6.2;
    const coralList = [];
    const anemoneList = [];

    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      const y = sampleSeabedY(c.x, c.z, seabedBase) - 0.18;
      const entry = {
        x: c.x,
        y,
        z: c.z,
        scale: c.scale || 1.0,
        yaw: c.yaw || 0,
        glow: Boolean(c.glow),
      };
      if (c.glow) {
        anemoneList.push(entry);
        // Add a smaller companion CoralFan offset beside glowing anemones for lush reef beds
        if (rng() > 0.35) {
          const ang = rng() * Math.PI * 2;
          const ox = c.x + Math.cos(ang) * (1.8 + rng() * 1.4);
          const oz = c.z + Math.sin(ang) * (1.8 + rng() * 1.4);
          coralList.push({
            x: ox,
            y: sampleSeabedY(ox, oz, seabedBase) - 0.18,
            z: oz,
            scale: entry.scale * (0.7 + rng() * 0.45),
            yaw: rng() * Math.PI * 2,
            glow: false,
          });
        }
      } else {
        coralList.push(entry);
      }
    }

    const coralPalette = [0x6be8dc, 0xffb38e, 0x7fd8ff, 0xf2d194, 0x9ef0d2, 0xc7a8ff];
    const anemonePalette = [0x5cf2ff, 0x72ffd9, 0x91e5ff, 0x62d9f8, 0xb6a8ff];

    this._emitInstancedKit(
      "CoralFanInstanced",
      this.instancedTemplates.coralFan,
      this.assets.coralFan,
      coralList,
      coralPalette,
      false,
      rng
    );
    this._emitInstancedKit(
      "AnemoneGlowInstanced",
      this.instancedTemplates.anemoneGlow,
      this.assets.anemoneGlow,
      anemoneList,
      anemonePalette,
      true,
      rng
    );
  }

  _emitInstancedKit(name, parts, fallbackTemplate, entries, palette, isAnemone, rng) {
    if (entries.length === 0) return;

    if (parts && parts.length > 0) {
      for (let p = 0; p < parts.length; p++) {
        const part = parts[p];
        const baseMat = part.material ? part.material.clone() : new THREE.MeshStandardMaterial({ roughness: 0.55 });
        this._trackMaterial(baseMat);
        // Set white albedo multiplier so per-instance colors stay vibrant without muddying
        baseMat.color.copy(this._colorWhite);
        const isGlowPart = isAnemone && /anemone|glow|bulb/i.test(baseMat.name || "");
        if ("emissiveIntensity" in baseMat) {
          const baseInt = isGlowPart ? 0.36 : 0.16;
          baseMat.emissiveIntensity = baseInt;
          this.coralGlowMats.push({
            mat: baseMat,
            baseIntensity: baseInt,
            nightIntensity: isGlowPart ? 0.90 : 0.42,
            isAnemone: isGlowPart,
          });
        }

        const im = new THREE.InstancedMesh(part.geometry, baseMat, entries.length);
        im.name = `${name}_${p}`;
        im.castShadow = false;
        im.receiveShadow = false;

        for (let i = 0; i < entries.length; i++) {
          const e = entries[i];
          this._tmpPos.set(e.x, e.y, e.z);
          this._tmpEuler.set((rng() - 0.5) * 0.10, e.yaw, (rng() - 0.5) * 0.10);
          this._tmpQuat.setFromEuler(this._tmpEuler);
          const sy = e.scale * (0.85 + rng() * 0.32);
          this._tmpScale.set(e.scale, sy, e.scale);
          this._tmpMat4.compose(this._tmpPos, this._tmpQuat, this._tmpScale);
          im.setMatrixAt(i, this._tmpMat4);

          const hex = palette[Math.floor(rng() * palette.length)];
          this._tmpColor.setHex(hex);
          im.setColorAt(i, this._tmpColor);
        }
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        this.stageGroup.add(im);
      }
      return;
    }

    // Fallback: clone template directly (capped for safety)
    if (!fallbackTemplate) return;
    const cap = Math.min(entries.length, 48);
    for (let i = 0; i < cap; i++) {
      const e = entries[i];
      const clone = fallbackTemplate.clone(true);
      clone.position.set(e.x, e.y, e.z);
      clone.rotation.y = e.yaw;
      clone.scale.setScalar(e.scale);
      this.stageGroup.add(clone);
    }
  }

  _buildSanctuaryIslet(stageSpec, rng) {
    const s = stageSpec.sanctuary;
    if (!s) return;

    const isletGroup = new THREE.Group();
    isletGroup.name = "SanctuaryIslet";
    const seabedBase = stageSpec.seabedDepth ?? -6.2;

    // Build a horseshoe mossy rock ring BEHIND and flanking (s.x, s.z) so the +Z approach
    // lagoon stays completely wide open for Mother Ilu, Baby Pup, and player reunion!
    const ringCount = 9;
    const baseRadius = Math.max(19, (s.radius || 26) * 0.78);
    const mossTemplate = this.assets.rocks[4] || this.assets.rocks[2] || this.assets.rocks[0];
    const mossMetrics = this.metrics.rocks[4] || this.metrics.rocks[2] || this.metrics.rocks[0];

    for (let i = 0; i < ringCount; i++) {
      if (!mossTemplate || !mossMetrics) break;
      const frac = i / Math.max(1, ringCount - 1);
      // Arc spans -135° to +135° centered around -Z (directly behind sanctuary pool!)
      const ang = -Math.PI * 0.5 + (frac - 0.5) * Math.PI * 1.42;
      const rad = baseRadius + (i === 4 ? -3.0 : rng() * 5.0);
      const rx = s.x + Math.cos(ang) * rad;
      const rz = s.z + Math.sin(ang) * rad;
      const isAltar = i === 4; // Central rear mossy altar holding the SpiritTree!

      const rock = mossTemplate.clone(true);
      const seabedY = sampleSeabedY(rx, rz, seabedBase);
      const rockBaseY = Math.min(-4.5, seabedY - 1.5);
      const visibleH = isAltar ? 6.5 : 3.2 + rng() * 4.8;
      const totalH = visibleH + Math.abs(rockBaseY);
      const sy = totalH / Math.max(0.5, mossMetrics.size.y);
      const sx = ((isAltar ? 13.0 : 5.5 + rng() * 4.0) * 2.0) / Math.max(0.5, Math.max(mossMetrics.size.x, mossMetrics.size.z));

      rock.position.set(rx, rockBaseY, rz);
      rock.rotation.y = rng() * Math.PI * 2;
      rock.scale.set(Math.max(sx, sy * 0.8), sy, Math.max(sx * 0.9, sy * 0.8));
      isletGroup.add(rock);

      // Add a couple of framing coastal palms on outer wing stones
      if ((i === 1 || i === 7) && this.assets.trees.length > 0) {
        const treeTemplate = this.assets.trees[i % this.assets.trees.length];
        const tm = this.metrics.trees[i % this.assets.trees.length];
        if (treeTemplate && tm) {
          const palm = treeTemplate.clone(true);
          palm.position.set(rx, visibleH - 0.8, rz);
          palm.rotation.y = rng() * Math.PI * 2;
          palm.scale.setScalar((8.5 + rng() * 3.0) / Math.max(0.5, tm.size.y));
          isletGroup.add(palm);
        }
      }
    }

    // Towering luminous coastal SpiritTree (Utraya Mokri) perched atop the rear sanctuary altar
    if (this.assets.spiritTree) {
      const altarZ = s.z - (baseRadius - 3.0);
      const stree = this.assets.spiritTree.clone(true);
      stree.name = "SanctuarySpiritTree";
      stree.position.set(s.x, 5.2, altarZ);
      stree.scale.setScalar(2.05);
      stree.traverse((c) => {
        if (!c.isMesh || !c.material) return;
        const isTendril = /tendril/i.test(c.name || "") || /tendril/i.test(c.material.name || "");
        if (isTendril) {
          const cloned = this._trackMaterial(c.material.clone());
          cloned.side = THREE.DoubleSide;
          cloned.emissiveIntensity = this._isAncestors ? 0.95 : 0.56;
          c.material = cloned;
          this.spiritTendrilMats.push({
            mat: cloned,
            baseIntensity: 0.56,
            nightIntensity: 0.96,
          });
        }
      });
      isletGroup.add(stree);
      this.sanctuarySpiritTree = stree;
    }

    // Soft glowing anemone ring beneath the calm sanctuary lagoon pool
    if (this.instancedTemplates.anemoneGlow && this.instancedTemplates.anemoneGlow.length > 0) {
      const poolAnemones = [];
      for (let k = 0; k < 14; k++) {
        const ang = (k / 14) * Math.PI * 2;
        const rad = 10.5 + (k % 2) * 3.2;
        const px = s.x + Math.cos(ang) * rad;
        const pz = s.z + Math.sin(ang) * rad;
        poolAnemones.push({
          x: px,
          y: sampleSeabedY(px, pz, seabedBase) - 0.16,
          z: pz,
          scale: 1.35 + (k % 3) * 0.35,
          yaw: rng() * Math.PI * 2,
          glow: true,
        });
      }
      this._emitInstancedKit(
        "SanctuaryAnemones",
        this.instancedTemplates.anemoneGlow,
        null,
        poolAnemones,
        [0x54f0ff, 0x80ffec, 0x86d8ff],
        true,
        rng
      );
    }

    this.stageGroup.add(isletGroup);
  }

  _buildDrones(stageSpec) {
    const drones = stageSpec.drones || [];
    const template = this.assets.rdaDrone;
    if (!template || drones.length === 0) return;

    const scanGeo = this._trackGeometry(new THREE.ConeGeometry(4.2, 13.0, 14, 1, true));
    scanGeo.translate(0, -6.5, 0);

    for (let i = 0; i < drones.length; i++) {
      const d = drones[i];
      const droneObj = template.clone(true);
      droneObj.name = `RdaDrone_${i}`;
      droneObj.position.set(d.x, d.y, d.z);
      droneObj.scale.setScalar(1.38);

      let beaconMat = null;
      droneObj.traverse((child) => {
        if (!child.isMesh || !child.material) return;
        const isBeacon = /beacon/i.test(child.name || "") || /beacon/i.test(child.material.name || "");
        if (isBeacon) {
          beaconMat = this._trackMaterial(child.material.clone());
          beaconMat.emissiveIntensity = 1.02;
          child.material = beaconMat;
        }
      });

      // Faint amber recon scan cone beneath the drone for crisp visibility in Stage 2 squall
      const scanMat = this._trackMaterial(
        new THREE.MeshBasicMaterial({
          color: 0xff9b38,
          transparent: true,
          opacity: 0.085,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      const scanCone = new THREE.Mesh(scanGeo, scanMat);
      scanCone.position.set(0, -0.25, -0.6);
      scanCone.rotation.x = 0.25;
      droneObj.add(scanCone);

      this.stageGroup.add(droneObj);
      this.droneItems.push({
        obj: droneObj,
        spec: d,
        baseX: d.x,
        baseY: d.y,
        baseZ: d.z,
        phase: d.phase || i * 1.9,
        beaconMat,
        scanMat,
      });
    }
  }

  /**
   * Animate gates, pearls, RDA drones, SpiritTree sway, and Stage 3 bioluminescence.
   */
  update(time, dt, sim, atmo) {
    const safeDt = clamp(dt || 0.016, 0.001, 0.05);
    const waveAmp = sim?.stage?.waveAmp ?? this.currentStageSpec?.waveAmp ?? 1.0;
    const isAncestors = (sim?.stage?.id ?? this.currentStageSpec?.id) === "ancestors";
    this._isAncestors = isAncestors;

    const liveGates = sim?.stage?.gates;
    for (let i = 0; i < this.gateItems.length; i++) {
      const item = this.gateItems[i];
      const liveG = liveGates && liveGates[i] ? liveGates[i] : item.spec;
      const wy = sampleWaveHeight(item.spec.x, item.spec.z, time, waveAmp);
      item.obj.position.y = wy + (item.spec.y || 0);
      item.obj.rotation.z = Math.sin(time * 1.15 + item.phase) * 0.025;
      item.obj.rotation.x = Math.cos(time * 0.92 + item.phase) * 0.018;

      if (liveG.passed && !item.wasPassed) {
        item.wasPassed = true;
        item.pulseTimer = 1.0;
      } else if (!liveG.passed && item.wasPassed) {
        // Endless lap reset
        item.wasPassed = false;
        item.pulseTimer = 0;
      }

      if (item.pulseTimer > 0) {
        item.pulseTimer = Math.max(0, item.pulseTimer - safeDt * 1.15);
      }

      for (let m = 0; m < item.glyphMats.length; m++) {
        const gm = item.glyphMats[m];
        if (item.wasPassed) {
          const burst = item.pulseTimer;
          this._tmpColor.copy(this._colorPassed).lerp(this._colorGold, burst);
          gm.color.copy(this._tmpColor);
          if ("emissive" in gm) gm.emissive.copy(this._tmpColor);
          gm.emissiveIntensity = 0.42 + burst * 0.66; // capped <= 1.08
        } else {
          const base = item.spec.isDive ? 0.86 : 0.62;
          const nightBoost = isAncestors ? 0.16 : 0.0;
          const targetCol = item.spec.isDive ? this._colorDeepCyan : this._colorCyan;
          gm.color.copy(targetCol);
          if ("emissive" in gm) gm.emissive.copy(targetCol);
          gm.emissiveIntensity = clamp(base + nightBoost + Math.sin(time * 2.8 + item.phase) * 0.12, 0.2, 1.06);
        }
      }
    }

    const livePearls = sim?.stage?.pearls;
    for (let i = 0; i < this.pearlItems.length; i++) {
      const item = this.pearlItems[i];
      const liveP = livePearls && livePearls[i] ? livePearls[i] : item.spec;
      if (liveP.collected) {
        item.obj.visible = false;
        continue;
      }
      item.obj.visible = true;
      const ph = item.phase;
      if (item.spec.isDeep) {
        item.obj.position.y = (item.spec.y ?? -3.4) + Math.sin(time * 2.1 + ph) * 0.42;
      } else {
        const wy = sampleWaveHeight(item.spec.x, item.spec.z, time, waveAmp);
        item.obj.position.y = wy + (item.spec.y ?? 2.5) - 0.6 + Math.sin(time * 2.6 + ph) * 0.28;
      }
      item.obj.rotation.y = time * 1.15 + ph;
      if (item.halo) {
        item.halo.rotation.z = time * 1.65 + ph;
        item.halo.rotation.x = Math.sin(time * 1.2 + ph) * 0.35;
      }
      if (item.coreMat) {
        item.coreMat.emissiveIntensity = 0.80 + (0.5 + 0.5 * Math.sin(time * 3.4 + ph)) * 0.26; // max 1.06
      }
    }

    for (let i = 0; i < this.droneItems.length; i++) {
      const d = this.droneItems[i];
      const s = time * 0.68 + d.phase;
      const x = d.baseX + Math.sin(s) * 16.5;
      const z = d.baseZ + Math.cos(s * 0.55) * 9.0;
      const y = d.baseY + Math.sin(time * 1.8 + d.phase) * 1.1;
      const vx = Math.cos(s) * 16.5 * 0.68;
      const vz = -Math.sin(s * 0.55) * 9.0 * 0.68 * 0.55;

      d.obj.position.set(x, y, z);
      d.obj.rotation.order = "YXZ";
      d.obj.rotation.y = Math.atan2(-vx, -vz);
      d.obj.rotation.z = clamp(-vx * 0.022, -0.32, 0.32);
      d.obj.rotation.x = 0.08 + Math.sin(time * 2.2 + d.phase) * 0.05;

      const pulse = 0.5 + 0.5 * Math.sin(time * 4.5 + d.phase);
      if (d.beaconMat) d.beaconMat.emissiveIntensity = 0.65 + pulse * 0.42; // <= 1.07
      if (d.scanMat) d.scanMat.opacity = 0.065 + pulse * 0.035;
    }

    // Gentle living bioluminescence shift (dramatic in Stage 3 'ancestors', calm daytime glow)
    const bioTarget = isAncestors ? 1.0 : clamp((atmo?.bioGlow ?? 0.22) * 0.85, 0.0, 0.5);
    const tidePulse = 0.88 + 0.12 * Math.sin(time * 1.6);
    for (let i = 0; i < this.coralGlowMats.length; i++) {
      const cg = this.coralGlowMats[i];
      const inten = THREE.MathUtils.lerp(cg.baseIntensity, cg.nightIntensity, bioTarget) * tidePulse;
      cg.mat.emissiveIntensity = clamp(inten, 0.05, cg.isAnemone ? 0.96 : 0.48);
    }
    for (let i = 0; i < this.spiritTendrilMats.length; i++) {
      const st = this.spiritTendrilMats[i];
      const inten = THREE.MathUtils.lerp(st.baseIntensity, st.nightIntensity, bioTarget) * tidePulse;
      st.mat.emissiveIntensity = clamp(inten, 0.3, 1.02);
    }
    if (this.sanctuarySpiritTree) {
      this.sanctuarySpiritTree.rotation.z = Math.sin(time * 0.62) * 0.014;
      this.sanctuarySpiritTree.rotation.x = Math.cos(time * 0.48) * 0.010;
    }
  }

  getStageGroup() {
    return this.stageGroup;
  }

  // --- Minimal graceful placeholder builders if any single GLB fails to load ---

  _createFallbackRock(variant) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: variant === 4 ? 0x3f4c3f : 0x45494b,
      roughness: 0.9,
      metalness: 0.02,
    });
    const h = 14 + (variant % 3) * 4;
    const r = 6 + (variant % 2) * 2;
    const mesh = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8), mat);
    mesh.position.y = h * 0.5;
    mesh.scale.set(1.0, 1.0, 0.82);
    g.add(mesh);
    return g;
  }

  _createFallbackTree() {
    const g = new THREE.Group();
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.88 });
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0x2c6e3b,
      roughness: 0.65,
      side: THREE.DoubleSide,
    });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.36, 7.2, 7), trunkMat);
    trunk.position.y = 3.6;
    g.add(trunk);
    for (let i = 0; i < 6; i++) {
      const frond = new THREE.Mesh(new THREE.ConeGeometry(1.1, 3.8, 5), leafMat);
      frond.position.set(0, 7.1, 0);
      frond.rotation.order = "YXZ";
      frond.rotation.y = (i / 6) * Math.PI * 2;
      frond.rotation.x = 1.08;
      frond.translateY(1.6);
      g.add(frond);
    }
    return g;
  }

  _createFallbackSeaArch() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x454d42, roughness: 0.92 });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(32, 4.8, 10, 28, Math.PI), mat);
    arch.position.y = -4.0;
    g.add(arch);
    return g;
  }

  _createFallbackGate() {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x59422b, roughness: 0.88 });
    const glyph = new THREE.MeshStandardMaterial({
      color: 0x36e6f5,
      emissive: 0x20d6ef,
      emissiveIntensity: 0.85,
      roughness: 0.28,
    });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.42, 8, 24, Math.PI), wood);
    arch.position.y = -0.5;
    arch.name = "GateWoodMain";
    g.add(arch);
    for (const side of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.08, 8, 14), glyph);
      ring.position.set(side * 6.5, 3.2, 0);
      ring.name = `GateGlyph_${side}`;
      g.add(ring);
    }
    return g;
  }

  _createFallbackPearl() {
    const g = new THREE.Group();
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x9cf7ff,
      emissive: 0x38dbff,
      emissiveIntensity: 0.92,
      roughness: 0.08,
    });
    const haloMat = new THREE.MeshStandardMaterial({ color: 0x8f6b42, roughness: 0.82 });
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.92, 2), coreMat);
    core.position.y = 1.2;
    core.name = "PearlCore";
    g.add(core);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.09, 8, 24), haloMat);
    halo.position.y = 1.2;
    halo.name = "PearlHalo";
    g.add(halo);
    return g;
  }

  _createFallbackCoral() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x4db5ad,
      emissive: 0x165a5e,
      emissiveIntensity: 0.18,
      roughness: 0.58,
    });
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 0.5, 1.3, 9), mat);
    plate.position.y = 0.65;
    g.add(plate);
    return g;
  }

  _createFallbackAnemone() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x4ce2f2,
      emissive: 0x20a8cc,
      emissiveIntensity: 0.42,
      roughness: 0.35,
    });
    mat.name = "AnemoneGlow";
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), mat);
      bulb.position.set(Math.cos(ang) * 0.55, 0.9, Math.sin(ang) * 0.55);
      bulb.name = `AnemBulb_${i}`;
      g.add(bulb);
    }
    return g;
  }

  _createFallbackSpiritTree() {
    const g = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x514034, roughness: 0.85 });
    const leaf = new THREE.MeshStandardMaterial({
      color: 0x76d6ff,
      emissive: 0x3eb8ff,
      emissiveIntensity: 0.58,
      roughness: 0.35,
      side: THREE.DoubleSide,
    });
    leaf.name = "SpiritTendrils";
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 1.0, 9.5, 8), wood);
    trunk.position.y = 4.75;
    g.add(trunk);
    const canopy = new THREE.Mesh(new THREE.IcosahedronGeometry(4.6, 1), leaf);
    canopy.position.y = 9.0;
    canopy.scale.set(1.25, 0.55, 1.25);
    canopy.name = "SpiritTendrilCanopy";
    g.add(canopy);
    return g;
  }

  _createFallbackDrone() {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x3a4246, roughness: 0.35, metalness: 0.8 });
    const eye = new THREE.MeshStandardMaterial({
      color: 0xff9420,
      emissive: 0xff7710,
      emissiveIntensity: 1.02,
      roughness: 0.12,
    });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.7, 2.2), metal);
    g.add(hull);
    for (const s of [-1, 1]) {
      const duct = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.14, 8, 16), metal);
      duct.rotation.x = Math.PI * 0.5;
      duct.position.x = s * 1.45;
      g.add(duct);
    }
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), eye);
    beacon.position.set(0, -0.1, -1.2);
    beacon.name = "DroneBeacon";
    g.add(beacon);
    return g;
  }
}
