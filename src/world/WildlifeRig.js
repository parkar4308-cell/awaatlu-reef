/**
 * WildlifeRig — Articulated GLB wildlife animation rig for AWA'ATLU: Reef of the Pandoran Tide.
 *
 * Manages:
 * - Hero Skimwing + rider arms/reins/saddle/spear (skimwing_hero.glb)
 * - Baby Ilu Pup (ilu_creature.glb, scale 0.62, brighter teal spots)
 * - Mother Ilu at Sanctuary (ilu_creature.glb, scale 2.15)
 * - Patrolling Akula reef shark (akula_shark.glb)
 * - Breaching Tulkun whale (tulkun_whale.glb)
 *
 * Orientation: Blender exports +Y forward -> Three.js -Z forward, +Z up -> +Y up.
 * Emissives on creature skins are clamped <= 0.35 so lighting stays naturalistic.
 */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const MODEL_BASE = "./models/";
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function shortestAngleDiff(from, to) {
  let d = (to - from + Math.PI) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d - Math.PI;
}

function clampCreatureMaterials(root, maxSkinEmissive = 0.35, doubleSideRegex = null) {
  root.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) {
      if (!m) continue;
      const matName = m.name || "";
      const meshName = child.name || "";
      if (doubleSideRegex && (doubleSideRegex.test(matName) || doubleSideRegex.test(meshName))) {
        m.side = THREE.DoubleSide;
      }
      if ("emissiveIntensity" in m && m.emissiveIntensity > maxSkinEmissive) {
        m.emissiveIntensity = maxSkinEmissive;
      }
    }
  });
}

/**
 * Finds the outermost wingtip vertex in `wingNode` local space (min X for left, max X for right)
 * so ReefFX water spray plumes originate accurately at the Skimwing's wingtips.
 */
function findWingTipLocal(wingNode, side, fallback) {
  if (!wingNode) return fallback.clone();
  wingNode.updateMatrixWorld(true);
  const invWing = new THREE.Matrix4().copy(wingNode.matrixWorld).invert();
  const v = new THREE.Vector3();
  const localMat = new THREE.Matrix4();

  let bestX = side < 0 ? Infinity : -Infinity;
  const best = fallback.clone();
  let found = false;

  wingNode.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const pos = child.geometry.getAttribute("position");
    if (!pos) return;
    localMat.multiplyMatrices(invWing, child.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(localMat);
      if ((side < 0 && v.x < bestX) || (side > 0 && v.x > bestX)) {
        bestX = v.x;
        best.copy(v);
        found = true;
      }
    }
  });

  if (found) {
    // Nudge slightly back toward trailing edge so spray trails naturally
    best.z += 0.14;
  }
  return best;
}

function captureRest(node) {
  if (!node) return null;
  return {
    rx: node.rotation.x,
    ry: node.rotation.y,
    rz: node.rotation.z,
    px: node.position.x,
    py: node.position.y,
    pz: node.position.z,
  };
}

export class WildlifeRig {
  constructor(scene) {
    this.scene = scene;
    this.loader = new GLTFLoader();

    this.root = new THREE.Group();
    this.root.name = "WildlifeRoot";
    this.scene.add(this.root);

    this.skimwingRoot = new THREE.Group();
    this.skimwingRoot.name = "SkimwingRigRoot";
    this.skimwingRoot.rotation.order = "YXZ";

    this.pupRoot = new THREE.Group();
    this.pupRoot.name = "BabyIluPupRoot";
    this.pupRoot.rotation.order = "YXZ";

    this.motherRoot = new THREE.Group();
    this.motherRoot.name = "MotherIluRoot";
    this.motherRoot.rotation.order = "YXZ";

    this.akulaRoot = new THREE.Group();
    this.akulaRoot.name = "AkulaSharkRoot";
    this.akulaRoot.rotation.order = "YXZ";

    this.tulkunRoot = new THREE.Group();
    this.tulkunRoot.name = "TulkunWhaleRoot";
    this.tulkunRoot.rotation.order = "YXZ";

    this.root.add(
      this.skimwingRoot,
      this.pupRoot,
      this.motherRoot,
      this.akulaRoot,
      this.tulkunRoot
    );

    this.skim = {
      model: null,
      nodes: {},
      rest: {},
      wingTipL: new THREE.Object3D(),
      wingTipR: new THREE.Object3D(),
    };
    this.pup = { model: null, body: null, tail: null, flippersF: [], flippersB: [], rest: {} };
    this.mother = { model: null, body: null, tail: null, flippersF: [], flippersB: [], rest: {} };
    this.akula = { model: null, body: null, tail: null, rest: {} };
    this.tulkun = { model: null, body: null, tail: null, rest: {} };

    this._smoothedSteer = 0;
    this._tulkunSide = 1;
    this._tmpBox = new THREE.Box3();
    this._tmpCenter = new THREE.Vector3();
    this._tmpFallbackTipL = new THREE.Vector3(-4.95, 1.38, -0.68);
    this._tmpFallbackTipR = new THREE.Vector3(4.95, 1.38, -0.68);
  }

  /**
   * Load skimwing_hero.glb, ilu_creature.glb, akula_shark.glb, and tulkun_whale.glb.
   * Falls back gracefully to minimal articulated placeholders if any load fails.
   */
  async loadAssets(onProgress) {
    const files = [
      "skimwing_hero.glb",
      "ilu_creature.glb",
      "akula_shark.glb",
      "tulkun_whale.glb",
    ];
    let done = 0;
    const loadOne = (filename) =>
      new Promise((resolve) => {
        this.loader.load(
          `${MODEL_BASE}${filename}`,
          (gltf) => {
            done += 1;
            if (typeof onProgress === "function") onProgress(done / files.length, filename);
            resolve({ ok: true, gltf });
          },
          undefined,
          (err) => {
            console.warn(`[WildlifeRig] Failed to load ${filename}, using fallback:`, err?.message || err);
            done += 1;
            if (typeof onProgress === "function") onProgress(done / files.length, filename);
            resolve({ ok: false, gltf: null });
          }
        );
      });

    const [skimRes, iluRes, akulaRes, tulkunRes] = await Promise.all(files.map(loadOne));

    this._setupSkimwing(skimRes.ok && skimRes.gltf?.scene ? skimRes.gltf.scene : this._createFallbackSkimwing());
    this._setupIluPair(iluRes.ok && iluRes.gltf?.scene ? iluRes.gltf.scene : this._createFallbackIlu());
    this._setupAkula(akulaRes.ok && akulaRes.gltf?.scene ? akulaRes.gltf.scene : this._createFallbackAkula());
    this._setupTulkun(tulkunRes.ok && tulkunRes.gltf?.scene ? tulkunRes.gltf.scene : this._createFallbackTulkun());
  }

  _setupSkimwing(model) {
    clampCreatureMaterials(model, 0.35, /membrane|wing|vein|rudder/i);
    this.skimwingRoot.clear();
    this.skimwingRoot.add(model);
    this.skim.model = model;

    const pivotNames = [
      "Body",
      "NeckHead",
      "WingL",
      "WingR",
      "TailFin",
      "Saddle",
      "ReinL",
      "ReinR",
      "ArmL",
      "ArmR",
      "Spear",
    ];
    for (const name of pivotNames) {
      const node = model.getObjectByName(name) || null;
      this.skim.nodes[name] = node;
      this.skim.rest[name] = captureRest(node);
    }

    // Ensure wing membranes & tail rudder render cleanly from both sides
    for (const wName of ["WingL", "WingR", "TailFin"]) {
      const wNode = this.skim.nodes[wName];
      if (!wNode) continue;
      wNode.traverse((c) => {
        if (!c.isMesh || !c.material) return;
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        for (const m of mats) {
          if (/membrane|vein|rudder/i.test(m.name || "") || /membrane|rudder/i.test(c.name || "")) {
            m.side = THREE.DoubleSide;
          }
          if ("emissiveIntensity" in m && m.emissiveIntensity > 0.35) {
            m.emissiveIntensity = 0.35;
          }
        }
      });
    }

    // Attach wingtip spray emitters inside WingL / WingR so world positions follow flapping/banking!
    const wingL = this.skim.nodes.WingL;
    const wingR = this.skim.nodes.WingR;
    this.skim.wingTipL = new THREE.Object3D();
    this.skim.wingTipL.name = "WingTipL_Emitter";
    this.skim.wingTipR = new THREE.Object3D();
    this.skim.wingTipR.name = "WingTipR_Emitter";

    if (wingL) {
      this.skim.wingTipL.position.copy(findWingTipLocal(wingL, -1, this._tmpFallbackTipL));
      wingL.add(this.skim.wingTipL);
    } else {
      this.skim.wingTipL.position.copy(this._tmpFallbackTipL);
      this.skimwingRoot.add(this.skim.wingTipL);
    }
    if (wingR) {
      this.skim.wingTipR.position.copy(findWingTipLocal(wingR, 1, this._tmpFallbackTipR));
      wingR.add(this.skim.wingTipR);
    } else {
      this.skim.wingTipR.position.copy(this._tmpFallbackTipR);
      this.skimwingRoot.add(this.skim.wingTipR);
    }

    this.skimwingRoot.updateMatrixWorld(true);
  }

  _setupIluPair(baseModel) {
    // Clone twice for Baby Ilu Pup (scale 0.62, brighter teal spots) & Mother Ilu (scale 2.15)
    const pupModel = baseModel.clone(true);
    const motherModel = baseModel.clone(true);

    this._configureIluInstance(pupModel, this.pup, this.pupRoot, 0.62, true);
    this._configureIluInstance(motherModel, this.mother, this.motherRoot, 2.15, false);
  }

  _configureIluInstance(model, target, rootGroup, scale, isPup) {
    rootGroup.clear();
    model.scale.setScalar(scale);
    rootGroup.add(model);
    target.model = model;
    target.flippersF = [];
    target.flippersB = [];

    model.traverse((child) => {
      if (!child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;
      if (child.material) {
        const cloned = child.material.clone();
        const isSpot = /spot/i.test(child.name || "") || /spot/i.test(cloned.name || "");
        if (isSpot) {
          cloned.color.setHex(isPup ? 0x7ef6ff : 0x4cdff2);
          if ("emissive" in cloned) {
            cloned.emissive.setHex(isPup ? 0x3ce8ff : 0x20b8d8);
          }
          cloned.emissiveIntensity = isPup ? 0.35 : 0.28;
        } else if (/skin|ilu/i.test(cloned.name || "")) {
          if (isPup) {
            cloned.color.multiply(new THREE.Color(1.08, 1.15, 1.18));
          }
          cloned.emissiveIntensity = isPup ? 0.20 : 0.12;
        } else {
          if ("emissiveIntensity" in cloned && cloned.emissiveIntensity > 0.35) {
            cloned.emissiveIntensity = 0.35;
          }
        }
        child.material = cloned;
      }

      const name = child.name || "";
      if (/^FlipperF/i.test(name) || /^FlipperB/i.test(name)) {
        if (child.geometry) {
          if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
          child.geometry.boundingBox.getCenter(this._tmpCenter);
        } else {
          this._tmpCenter.copy(child.position);
        }
        const side = this._tmpCenter.x < 0 ? -1 : 1;
        const entry = { node: child, side, rest: captureRest(child) };
        if (/^FlipperF/i.test(name)) {
          target.flippersF.push(entry);
        } else {
          target.flippersB.push(entry);
        }
      }
    });

    target.body = model.getObjectByName("Body") || null;
    target.tail = model.getObjectByName("Tail") || null;
    target.rest.body = captureRest(target.body);
    target.rest.tail = captureRest(target.tail);
  }

  _setupAkula(model) {
    clampCreatureMaterials(model, 0.35);
    this.akulaRoot.clear();
    this.akulaRoot.add(model);
    this.akula.model = model;
    this.akula.body = model.getObjectByName("Body") || null;
    this.akula.tail = model.getObjectByName("Tail") || null;
    this.akula.rest.body = captureRest(this.akula.body);
    this.akula.rest.tail = captureRest(this.akula.tail);
  }

  _setupTulkun(model) {
    clampCreatureMaterials(model, 0.35);
    this.tulkunRoot.clear();
    this.tulkunRoot.add(model);
    this.tulkun.model = model;
    this.tulkun.body = model.getObjectByName("Body") || null;
    this.tulkun.tail = model.getObjectByName("Tail") || null;
    this.tulkun.rest.body = captureRest(this.tulkun.body);
    this.tulkun.rest.tail = captureRest(this.tulkun.tail);
  }

  /**
   * Reset creature visibility and place Mother Ilu at the stage Sanctuary.
   */
  setStage(stageSpec) {
    if (!stageSpec) return;
    this._smoothedSteer = 0;

    // Akula shark visibility
    this.akulaRoot.visible = Boolean(stageSpec.akula);
    if (stageSpec.akula) {
      this.akulaRoot.position.set(
        stageSpec.akula.baseX + (stageSpec.akula.patrolRadius || 20),
        -0.5,
        stageSpec.akula.baseZ
      );
    }

    // Mother Ilu at Sanctuary lagoon
    if (stageSpec.sanctuary) {
      this.motherRoot.visible = true;
      this.motherRoot.position.set(stageSpec.sanctuary.x, 0.25, stageSpec.sanctuary.z);
      // Wait gracefully angled toward incoming +Z approach
      this.motherRoot.rotation.set(0, Math.PI * 0.72, 0);
    }

    // Tulkun breach side (angles hero 3/4 crest & flank silhouette toward rider)
    if (stageSpec.tulkun) {
      const centerX = typeof stageSpec.centerlineAt === "function"
        ? stageSpec.centerlineAt(stageSpec.tulkun.z)
        : 0;
      this._tulkunSide = stageSpec.tulkun.x >= centerX ? 1 : -1;
      this.tulkunRoot.position.set(stageSpec.tulkun.x, -14.0, stageSpec.tulkun.z);
      this.tulkunRoot.visible = false;
    } else {
      this.tulkunRoot.visible = false;
    }
  }

  /**
   * Drive all creature transforms, articulated flaps, reins, tail sweeps, and reunion poses.
   */
  update(time, dt, sim) {
    if (!sim || !sim.player) return;
    const safeDt = clamp(dt || 0.016, 0.001, 0.05);

    this._updateSkimwing(time, safeDt, sim.player);
    this._updateIluPair(time, safeDt, sim);
    this._updateAkula(time, sim.akula);
    this._updateTulkun(time, sim.tulkun);
  }

  _updateSkimwing(time, dt, p) {
    this.skimwingRoot.position.set(p.x, p.y, p.z);
    this.skimwingRoot.rotation.order = "YXZ";
    this.skimwingRoot.rotation.set(p.pitch || 0, p.yaw || 0, p.roll || 0);

    // Infer smooth steering input from yawVel (-steer * turnRate)
    const steerApprox = clamp(-(p.yawVel || 0) / 1.55, -1, 1);
    this._smoothedSteer += (steerApprox - this._smoothedSteer) * Math.min(1, dt * 10.0);
    const steer = this._smoothedSteer;

    const wp = p.wingPhase ?? time * 4.2;
    const surge = p.surgeTimer > 0;
    const nodes = this.skim.nodes;
    const rest = this.skim.rest;

    // 1. WingL / WingR sweeping flap, bank dip near water spray, & high-speed sweep back
    let flapAmp = 0.14;
    let dihedral = 0.08;
    let sweep = 0.04;
    if (p.airborne) {
      flapAmp = 0.46;
      dihedral = 0.06;
      sweep = 0.06;
    } else if (p.inWater) {
      flapAmp = 0.34;
      dihedral = -0.04;
      sweep = 0.16;
    } else if (surge) {
      flapAmp = 0.22;
      dihedral = 0.05;
      sweep = 0.18;
    }
    const flap = Math.sin(wp) * flapAmp + dihedral;
    const bankDip = clamp((p.roll || 0) * 0.14, -0.10, 0.10);
    const twist = Math.cos(wp) * flapAmp * 0.18 + (p.inWater ? -0.08 : 0.02);

    if (nodes.WingL && rest.WingL) {
      // +rotZ drops left wing (-X), -rotZ lifts left wing; -rotY sweeps back (+Z)
      nodes.WingL.rotation.z = clamp(rest.WingL.rz - flap + bankDip, -0.58, 0.48);
      nodes.WingL.rotation.y = rest.WingL.ry - sweep + steer * 0.04;
      nodes.WingL.rotation.x = rest.WingL.rx + twist;
    }
    if (nodes.WingR && rest.WingR) {
      // +rotZ lifts right wing (+X), -rotZ drops right wing; +rotY sweeps back (+Z)
      nodes.WingR.rotation.z = clamp(rest.WingR.rz + flap + bankDip, -0.48, 0.58);
      nodes.WingR.rotation.y = rest.WingR.ry + sweep + steer * 0.04;
      nodes.WingR.rotation.x = rest.WingR.rx + twist;
    }

    // 2. NeckHead subtle turn anticipation & glide nod
    if (nodes.NeckHead && rest.NeckHead) {
      nodes.NeckHead.rotation.y = rest.NeckHead.ry - steer * 0.22;
      nodes.NeckHead.rotation.x = rest.NeckHead.rx + (p.pitch || 0) * 0.22 + Math.sin(wp - 0.55) * 0.04;
      nodes.NeckHead.rotation.z = rest.NeckHead.rz - steer * 0.08;
    }

    // 3. TailFin sinuous rudder wag
    if (nodes.TailFin && rest.TailFin) {
      const wagAmp = p.inWater ? 0.26 : p.airborne ? 0.12 : 0.14;
      nodes.TailFin.rotation.y = rest.TailFin.ry + Math.sin(wp * 0.92 - 0.9) * wagAmp + steer * 0.20;
      nodes.TailFin.rotation.x = rest.TailFin.rx + (p.inWater ? -0.06 : 0.0) + Math.cos(wp * 0.5) * 0.04;
    }

    // 4. Rider ArmL / ArmR gentle pull on braided reins matching steering input
    const pullL = Math.max(0, -steer);
    const pullR = Math.max(0, steer);
    const brace = surge ? 0.06 : p.airborne ? -0.04 : 0;
    const breath = Math.sin(wp) * 0.02;

    if (nodes.ArmL && rest.ArmL) {
      nodes.ArmL.position.z = rest.ArmL.pz + pullL * 0.09 + brace * 0.5;
      nodes.ArmL.position.y = rest.ArmL.py - pullL * 0.025 + breath;
      nodes.ArmL.rotation.x = rest.ArmL.rx + pullL * 0.12 - breath;
      nodes.ArmL.rotation.y = rest.ArmL.ry + steer * 0.08;
    }
    if (nodes.ArmR && rest.ArmR) {
      nodes.ArmR.position.z = rest.ArmR.pz + pullR * 0.09 + brace * 0.5;
      nodes.ArmR.position.y = rest.ArmR.py - pullR * 0.025 + breath;
      nodes.ArmR.rotation.x = rest.ArmR.rx + pullR * 0.12 - breath;
      nodes.ArmR.rotation.y = rest.ArmR.ry + steer * 0.08;
    }

    // Subtle rein sway keeping straps anchored to collar and rider hands
    if (nodes.ReinL && rest.ReinL) {
      nodes.ReinL.rotation.y = rest.ReinL.ry - steer * 0.032;
      nodes.ReinL.rotation.x = rest.ReinL.rx + pullL * 0.025;
    }
    if (nodes.ReinR && rest.ReinR) {
      nodes.ReinR.rotation.y = rest.ReinR.ry - steer * 0.032;
      nodes.ReinR.rotation.x = rest.ReinR.rx + pullR * 0.025;
    }

    // Update world matrices immediately so wingtip emitters return fresh exact coordinates
    this.skimwingRoot.updateMatrixWorld(true);
  }

  _updateIluPair(time, dt, sim) {
    const pup = sim.pup;
    const mother = sim.mother;
    const isReunion = sim.phase === "finished";

    // Mother Ilu at Sanctuary
    if (mother) {
      this.motherRoot.position.set(mother.x, mother.y, mother.z);
      let desiredYaw = Math.PI * 0.72 + Math.sin(time * 0.36) * 0.16;
      if (isReunion && pup) {
        desiredYaw = Math.atan2(-(pup.x - mother.x), -(pup.z - mother.z));
      }
      const dYaw = shortestAngleDiff(this.motherRoot.rotation.y, desiredYaw);
      this.motherRoot.rotation.y += dYaw * Math.min(1, dt * (isReunion ? 2.8 : 1.5));
      this.motherRoot.rotation.x = Math.sin(time * 1.35) * 0.05;
      this.motherRoot.rotation.z = Math.cos(time * 0.9) * 0.04;

      if (this.mother.tail && this.mother.rest.tail) {
        // Horizontal fluke undulation around X
        this.mother.tail.rotation.x = this.mother.rest.tail.rx + Math.sin(time * 2.2) * 0.20;
        this.mother.tail.rotation.y = this.mother.rest.tail.ry + Math.cos(time * 1.1) * 0.05;
      }
      this._animateIluFlippers(this.mother, time, 1.9, 0.16);
    }

    // Baby Ilu Pup following sim.pup
    if (pup) {
      this.pupRoot.position.set(pup.x, pup.y, pup.z);
      let targetYaw = pup.yaw || 0;
      if (isReunion && mother) {
        targetYaw = Math.atan2(-(mother.x - pup.x), -(mother.z - pup.z));
      }
      const dYaw = shortestAngleDiff(this.pupRoot.rotation.y, targetYaw);
      this.pupRoot.rotation.y += dYaw * Math.min(1, dt * 6.5);
      this.pupRoot.rotation.x = isReunion ? Math.sin(time * 2.5) * 0.06 : (pup.pitch || 0);
      this.pupRoot.rotation.z = Math.sin(time * 2.1) * (isReunion ? 0.08 : 0.14);

      if (this.pup.tail && this.pup.rest.tail) {
        const freq = isReunion ? 4.5 : 7.4;
        const amp = isReunion ? 0.22 : 0.34;
        this.pup.tail.rotation.x = this.pup.rest.tail.rx + Math.sin(time * freq) * amp;
        this.pup.tail.rotation.y = this.pup.rest.tail.ry + Math.cos(time * freq * 0.5) * 0.07;
      }
      this._animateIluFlippers(this.pup, time, isReunion ? 3.2 : 5.2, isReunion ? 0.16 : 0.24);
    }
  }

  _animateIluFlippers(rig, time, freq, amp) {
    for (let i = 0; i < rig.flippersF.length; i++) {
      const f = rig.flippersF[i];
      f.node.rotation.z = f.rest.rz + f.side * Math.sin(time * freq) * amp;
      f.node.rotation.x = f.rest.rx + Math.cos(time * freq) * amp * 0.35;
    }
    for (let i = 0; i < rig.flippersB.length; i++) {
      const f = rig.flippersB[i];
      f.node.rotation.z = f.rest.rz + f.side * Math.sin(time * freq - 1.1) * amp * 0.72;
    }
  }

  _updateAkula(time, akula) {
    if (!akula) {
      this.akulaRoot.visible = false;
      return;
    }
    this.akulaRoot.visible = true;
    this.akulaRoot.position.set(akula.x, akula.y, akula.z);
    this.akulaRoot.rotation.y = akula.yaw || 0;
    this.akulaRoot.rotation.x = akula.alert ? Math.sin(time * 3.0) * 0.06 - 0.05 : Math.sin(time * 1.4) * 0.03;
    this.akulaRoot.rotation.z = Math.sin(time * 2.2) * (akula.alert ? 0.12 : 0.05);

    const freq = akula.alert ? 11.8 : 6.4;
    const amp = akula.alert ? 0.44 : 0.28;
    const sweep = Math.sin(time * freq) * amp;

    if (this.akula.tail && this.akula.rest.tail) {
      // Vertical caudal fin sweeps side-to-side around Y
      this.akula.tail.rotation.y = this.akula.rest.tail.ry + sweep;
    }
    if (this.akula.body && this.akula.rest.body) {
      this.akula.body.rotation.y = this.akula.rest.body.ry - sweep * 0.15;
    }
  }

  _updateTulkun(time, tulkun) {
    if (!tulkun) {
      this.tulkunRoot.visible = false;
      return;
    }
    this.tulkunRoot.position.set(tulkun.x, tulkun.y, tulkun.z);
    this.tulkunRoot.visible = tulkun.y > -13.6;
    if (!this.tulkunRoot.visible) return;

    // Angle hero 3/4 view toward course centerline so horn crest & pectoral wings silhouette dramatically
    this.tulkunRoot.rotation.y = this._tulkunSide * 0.58;
    this.tulkunRoot.rotation.x = tulkun.pitch || 0;
    this.tulkunRoot.rotation.z = Math.sin(time * 0.95) * 0.09 * this._tulkunSide;

    if (this.tulkun.tail && this.tulkun.rest.tail) {
      // Horizontal whale fluke sweeps gracefully up/down around X
      this.tulkun.tail.rotation.x = this.tulkun.rest.tail.rx + Math.sin(time * 3.1) * 0.30;
    }
  }

  getSkimwingRoot() {
    return this.skimwingRoot;
  }

  getWingTipWorldPositions(outL, outR) {
    if (outL) {
      this.skim.wingTipL.getWorldPosition(outL);
    }
    if (outR) {
      this.skim.wingTipR.getWorldPosition(outR);
    }
  }

  getPupWorldPos(out) {
    if (out) {
      this.pupRoot.getWorldPosition(out);
    }
    return out;
  }

  // --- Graceful minimal articulated placeholder builders ---

  _createFallbackSkimwing() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0x2d7f86, roughness: 0.34 });
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0xc29368,
      roughness: 0.38,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const navi = new THREE.MeshStandardMaterial({ color: 0x357489, roughness: 0.45 });
    const rope = new THREE.MeshStandardMaterial({ color: 0x7b5632, roughness: 0.85 });

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.45, 2.4, 6, 12), skin);
    body.rotation.x = Math.PI * 0.5;
    body.position.y = 0.4;
    body.name = "Body";
    g.add(body);

    const neckHead = new THREE.Group();
    neckHead.name = "NeckHead";
    neckHead.position.set(0, 0.48, -1.05);
    const snout = new THREE.Mesh(new THREE.ConeGeometry(0.22, 3.0, 8), skin);
    snout.rotation.x = -Math.PI * 0.5;
    snout.position.set(0, 0.25, -1.5);
    neckHead.add(snout);
    g.add(neckHead);

    for (const [side, name] of [[-1, "WingL"], [1, "WingR"]]) {
      const wp = new THREE.Group();
      wp.name = name;
      wp.position.set(side * 0.46, 0.52, -0.55);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.08, 1.4), wingMat);
      blade.position.set(side * 2.45, 0.55, -0.15);
      blade.rotation.z = side * 0.22;
      wp.add(blade);
      g.add(wp);
    }

    const tail = new THREE.Group();
    tail.name = "TailFin";
    tail.position.set(0, 0.08, 1.75);
    const tMesh = new THREE.Mesh(new THREE.ConeGeometry(0.16, 4.0, 7), skin);
    tMesh.rotation.x = Math.PI * 0.5;
    tMesh.position.z = 2.0;
    tail.add(tMesh);
    g.add(tail);

    const saddle = new THREE.Group();
    saddle.name = "Saddle";
    saddle.position.set(0, 0.9, -0.28);
    g.add(saddle);

    for (const [side, aName, rName] of [[-1, "ArmL", "ReinL"], [1, "ArmR", "ReinR"]]) {
      const arm = new THREE.Group();
      arm.name = aName;
      arm.position.set(side * 0.62, 0.88, -0.18);
      const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.72, 7), navi);
      fore.rotation.x = Math.PI * 0.42;
      fore.position.set(-side * 0.09, 0.11, -0.36);
      arm.add(fore);
      g.add(arm);

      const rein = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.2, 6), rope);
      rein.name = rName;
      rein.rotation.x = Math.PI * 0.5;
      rein.position.set(side * 0.36, 1.0, -1.3);
      g.add(rein);
    }

    const spear = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 3.0, 6), rope);
    spear.name = "Spear";
    spear.rotation.x = Math.PI * 0.5;
    spear.position.set(0.68, 0.74, -0.6);
    g.add(spear);

    return g;
  }

  _createFallbackIlu() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({
      color: 0x2a8899,
      emissive: 0x0c4452,
      emissiveIntensity: 0.14,
      roughness: 0.28,
    });
    skin.name = "IluSkin";
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 2.8, 6, 10), skin);
    body.rotation.x = Math.PI * 0.5;
    body.name = "Body";
    g.add(body);

    for (const side of [-1, 1]) {
      const f = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.08, 0.48), skin);
      f.position.set(side * 0.9, -0.05, -0.1);
      f.name = `FlipperF_${side}`;
      g.add(f);
    }

    const tail = new THREE.Group();
    tail.name = "Tail";
    tail.position.set(0, 0, 1.85);
    const fluke = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 1.2), skin);
    fluke.position.z = 0.65;
    tail.add(fluke);
    g.add(tail);
    return g;
  }

  _createFallbackAkula() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0x3f4852, roughness: 0.36 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.85, 5.2, 6, 12), skin);
    body.rotation.x = Math.PI * 0.5;
    body.name = "Body";
    g.add(body);
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.9, 6), skin);
    fin.position.set(0, 1.35, -0.2);
    body.add(fin);

    const tail = new THREE.Group();
    tail.name = "Tail";
    tail.position.set(0, 0, 3.25);
    const tFluke = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.6, 1.8), skin);
    tFluke.position.z = 1.1;
    tail.add(tFluke);
    g.add(tail);
    return g;
  }

  _createFallbackTulkun() {
    const g = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0x3c5268, roughness: 0.32 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(2.8, 16.0, 8, 14), skin);
    body.rotation.x = Math.PI * 0.5;
    body.name = "Body";
    g.add(body);
    for (const side of [-1, 1]) {
      const flip = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.5, 2.6), skin);
      flip.position.set(side * 5.2, -1.2, -2.0);
      body.add(flip);
    }
    const tail = new THREE.Group();
    tail.name = "Tail";
    tail.position.set(0, 0, 10.8);
    const fluke = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.55, 3.2), skin);
    fluke.position.z = 1.6;
    tail.add(fluke);
    g.add(tail);
    return g;
  }
}
