/**
 * WildlifeRig — Articulated GLB rig for AWA'ATLU v2: Tsurak Reef Hunt & Whaler Ambush.
 *
 * Manages:
 * - Hero Tsurak/Skimwing + full articulated 3m Na'vi warrior rider (skimwing_hero.glb):
 *   * "underwater": wings tucked sleekly back, rapid 8.5 Hz lateral S-wave tail swim
 *   * "skimming":   wings locked taut in horizontal ground-effect glide (NO flapping!),
 *                   lower caudal lobe submerged whipping at 9.5 Hz for flying-fish propulsion!
 *   * "breaching":  wings flared wide, LowerJaw wide open war-cry, rider rises upright
 *                   aiming HeldSpear overhead (w/ snap throw follow-through!) or HeldBow
 * - Patrolling Apex Akula shark (akula_shark.glb)
 * - Breaching ambient Tulkun whale (tulkun_whale.glb)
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

  if (found) best.z += 0.14;
  return best;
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

    this.akulaRoot = new THREE.Group();
    this.akulaRoot.name = "AkulaSharkRoot";
    this.akulaRoot.rotation.order = "YXZ";

    this.tulkunRoot = new THREE.Group();
    this.tulkunRoot.name = "TulkunWhaleRoot";
    this.tulkunRoot.rotation.order = "YXZ";

    this.root.add(this.skimwingRoot, this.akulaRoot, this.tulkunRoot);

    this.skim = {
      model: null,
      nodes: {},
      rest: {},
      wingTipL: new THREE.Object3D(),
      wingTipR: new THREE.Object3D(),
      tailSplashMarker: new THREE.Object3D(),
      muzzleMarker: new THREE.Object3D(),
    };
    this.akula = { model: null, body: null, tail: null, rest: {} };
    this.tulkun = { model: null, body: null, tail: null, rest: {} };

    this._wingBlendUW = 0;
    this._wingBlendBreach = 0;
    this._riderRise = 0;
    this._isFpv = false;
    this._tmpFallbackTipL = new THREE.Vector3(-5.1, 0.25, -0.6);
    this._tmpFallbackTipR = new THREE.Vector3(5.1, 0.25, -0.6);
    this._initializedPose = false;
  }

  async loadAssets(onProgress) {
    const files = ["skimwing_hero.glb", "akula_shark.glb", "tulkun_whale.glb"];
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
            console.warn(`[WildlifeRig] Failed to load ${filename}:`, err?.message || err);
            done += 1;
            if (typeof onProgress === "function") onProgress(done / files.length, filename);
            resolve({ ok: false, gltf: null });
          }
        );
      });

    const [skimRes, akulaRes, tulkunRes] = await Promise.all(files.map(loadOne));
    if (skimRes.ok && skimRes.gltf?.scene) this._setupSkimwing(skimRes.gltf.scene);
    if (akulaRes.ok && akulaRes.gltf?.scene) this._setupAkula(akulaRes.gltf.scene);
    if (tulkunRes.ok && tulkunRes.gltf?.scene) this._setupTulkun(tulkunRes.gltf.scene);
  }

  _setupSkimwing(model) {
    model.traverse((child) => {
      if (!child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m) continue;
        const mn = m.name || "";
        const cn = child.name || "";
        if (/wing|membrane|crest|fluke|fin|feather|cloth/i.test(mn) || /wing|membrane|crest|fluke/i.test(cn)) {
          m.side = THREE.DoubleSide;
        }
        // Enable translucent iridescent butterfly wing membranes cleanly in Three.js!
        if (/TsurakWing/i.test(mn)) {
          m.transparent = true;
          m.alphaTest = 0.08;
          m.depthWrite = false;
          m.side = THREE.DoubleSide;
        }
        if ("emissiveIntensity" in m && m.emissiveIntensity > 0.35) {
          m.emissiveIntensity = 0.35;
        }
      }
    });

    this.skimwingRoot.clear();
    this.skimwingRoot.add(model);
    this.skim.model = model;

    const pivotNames = [
      "Body",
      "NeckHead",
      "LowerJaw",
      "WingL",
      "WingR",
      "PelvicL",
      "PelvicR",
      "TailSeg1",
      "TailSeg2",
      "TailFluke",
      "QueueL",
      "QueueR",
      "RiderRoot",
      "RiderTorso",
      "RiderHead",
      "RiderArmL",
      "RiderArmR",
      "HeldSpear",
      "HeldBow",
      "Quiver",
    ];
    for (const name of pivotNames) {
      const node = model.getObjectByName(name) || null;
      this.skim.nodes[name] = node;
      this.skim.rest[name] = captureRest(node);
    }

    // Wingtip splash emitters
    const wingL = this.skim.nodes.WingL;
    const wingR = this.skim.nodes.WingR;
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

    // Tail lower-lobe propulsion spray emitter!
    const fluke = this.skim.nodes.TailFluke;
    if (fluke) {
      this.skim.tailSplashMarker.position.set(0, -1.05, 0.72);
      fluke.add(this.skim.tailSplashMarker);
    } else {
      this.skim.tailSplashMarker.position.set(0, -0.5, 6.2);
      this.skimwingRoot.add(this.skim.tailSplashMarker);
    }

    // Ensure Tsurak crest & tail fluke stay luminous under moonlit night skies (no black triangles!)
    model.traverse((c) => {
      if (!c.isMesh || !c.material) return;
      const mats = Array.isArray(c.material) ? c.material : [c.material];
      for (const m of mats) {
        if (/TsurakCrest/i.test(m.name || "") && m.emissiveIntensity !== undefined) {
          m.emissiveIntensity = Math.max(m.emissiveIntensity, 0.28);
        }
      }
    });

    // Collect rider body meshes hidden in FPV (keeps RiderArmL/R & HeldBow/HeldSpear visible!)
    this.skim.fpvHideNodes = [];
    const hideNames = new Set([
      "RiderHead",
      "RiderTorsoMesh",
      "Quiver",
      "Bandolier",
      "LoinBelt",
      "LoinFlapF",
      "LoinFlapB",
      "RiderTail",
      "RiderLegL",
      "RiderLegR",
      "RiderLegLWrap",
      "RiderLegRWrap",
    ]);
    model.traverse((obj) => {
      if (hideNames.has(obj.name)) this.skim.fpvHideNodes.push(obj);
    });

    // Weapon muzzle emitter
    const armR = this.skim.nodes.RiderArmR;
    if (armR) {
      this.skim.muzzleMarker.position.set(0.12, 0.35, -1.25);
      armR.add(this.skim.muzzleMarker);
    } else {
      this.skim.muzzleMarker.position.set(0.45, 2.0, -1.5);
      this.skimwingRoot.add(this.skim.muzzleMarker);
    }
  }

  _setupAkula(model) {
    model.traverse((c) => {
      if (!c.isMesh) return;
      c.castShadow = true;
      const m = c.material;
      if (m && "emissiveIntensity" in m && m.emissiveIntensity > 0.32) m.emissiveIntensity = 0.32;
    });
    this.akulaRoot.clear();
    this.akulaRoot.add(model);
    this.akula.model = model;
    this.akula.tail = model.getObjectByName("Tail") || null;
    this.akula.rest.tail = captureRest(this.akula.tail);
  }

  _setupTulkun(model) {
    model.traverse((c) => {
      if (!c.isMesh) return;
      const m = c.material;
      if (m && "emissiveIntensity" in m && m.emissiveIntensity > 0.35) m.emissiveIntensity = 0.35;
    });
    this.tulkunRoot.clear();
    this.tulkunRoot.add(model);
    this.tulkun.model = model;
    this.tulkun.tail = model.getObjectByName("Tail") || null;
    this.tulkun.rest.tail = captureRest(this.tulkun.tail);
    model.scale.setScalar(1.35);
  }

  setFirstPerson(isFpv) {
    this._isFpv = Boolean(isFpv);
    if (this.skim.fpvHideNodes) {
      for (const obj of this.skim.fpvHideNodes) {
        obj.visible = !this._isFpv;
      }
    }
    const head = this.skim.nodes.RiderHead;
    if (head) head.visible = !this._isFpv;
  }

  getWingTipWorldPositions(outL, outR) {
    this.skimwingRoot.updateMatrixWorld(true);
    if (outL) this.skim.wingTipL.getWorldPosition(outL);
    if (outR) this.skim.wingTipR.getWorldPosition(outR);
  }

  getTailSplashWorldPos(out) {
    this.skimwingRoot.updateMatrixWorld(true);
    return this.skim.tailSplashMarker.getWorldPosition(out);
  }

  getWeaponMuzzleWorldPos(out) {
    this.skimwingRoot.updateMatrixWorld(true);
    return this.skim.muzzleMarker.getWorldPosition(out);
  }

  update(time, dtRaw, sim) {
    if (!sim || !sim.player) return;
    const dt = clamp(dtRaw || 0.016, 0.001, 0.05);
    const p = sim.player;

    // Position Skimwing root directly in the ocean simulation coordinates
    this.skimwingRoot.position.set(p.x, p.y, p.z);
    if (!this._initializedPose) {
      this.skimwingRoot.rotation.set(p.pitch, p.yaw, p.roll, "YXZ");
      this._initializedPose = true;
    } else {
      const k = 1 - Math.exp(-18 * dt);
      this.skimwingRoot.rotation.y += shortestAngleDiff(this.skimwingRoot.rotation.y, p.yaw) * k;
      this.skimwingRoot.rotation.x += (p.pitch - this.skimwingRoot.rotation.x) * k;
      this.skimwingRoot.rotation.z += (p.roll - this.skimwingRoot.rotation.z) * k;
    }

    // Smooth locomotion blend states
    const targetUW = p.mode === "underwater" ? 1 : 0;
    const targetBR = p.mode === "breaching" ? 1 : 0;
    this._wingBlendUW += (targetUW - this._wingBlendUW) * Math.min(1, dt * 8.5);
    this._wingBlendBreach += (targetBR - this._wingBlendBreach) * Math.min(1, dt * 9.0);
    const targetRise = p.mode === "breaching" || p.aiming || p.throwAnimTimer > 0 ? 1 : 0;
    this._riderRise += (targetRise - this._riderRise) * Math.min(1, dt * 10.0);

    const n = this.skim.nodes;
    const r = this.skim.rest;
    const phase = p.swimCycle || time * 8.5;

    // 1. Pectoral & Pelvic Wings — living manta/flying-fish biomechanics:
    //    - Skimming: taut ground-effect hydrofoil with subtle rhythmic ripple + asymmetric turn banking flex
    //    - Underwater: wings swept sleekly back & tucked downward with undulating stroke
    //    - Breaching: powerful wide wing-flare & downstroke flap!
    const skimFoldY = 0.04;
    const uwFoldY = 0.76;
    const brSpreadY = -0.18;
    const wingY =
      skimFoldY +
      (uwFoldY - skimFoldY) * this._wingBlendUW +
      (brSpreadY - skimFoldY) * this._wingBlendBreach;

    const breachFlap = Math.sin(time * 7.8) * 0.34 * this._wingBlendBreach;
    const uwStroke = Math.sin(phase * 0.65) * 0.14 * this._wingBlendUW;
    const skimRipple = Math.sin(time * 4.5) * 0.05 * (1 - this._wingBlendUW) * (1 - this._wingBlendBreach);
    const bankFlex = clamp(p.roll || 0, -0.5, 0.5) * 0.32;

    const baseDihedral =
      0.05 * (1 - this._wingBlendUW) +
      (-0.24) * this._wingBlendUW +
      0.18 * this._wingBlendBreach +
      breachFlap +
      uwStroke +
      skimRipple;

    const pitchWaveL = Math.cos(time * 7.8) * 0.14 * this._wingBlendBreach + Math.cos(phase * 0.65) * 0.08 * this._wingBlendUW;
    const pitchWaveR = pitchWaveL;

    if (n.WingL && r.WingL) {
      n.WingL.rotation.set(r.WingL.rx + pitchWaveL, r.WingL.ry + wingY, r.WingL.rz - (baseDihedral - bankFlex));
    }
    if (n.WingR && r.WingR) {
      n.WingR.rotation.set(r.WingR.rx + pitchWaveR, r.WingR.ry - wingY, r.WingR.rz + (baseDihedral + bankFlex));
    }
    if (n.PelvicL && r.PelvicL) {
      n.PelvicL.rotation.set(r.PelvicL.rx, r.PelvicL.ry + wingY * 0.65, r.PelvicL.rz - (baseDihedral * 0.48 - bankFlex * 0.4));
    }
    if (n.PelvicR && r.PelvicR) {
      n.PelvicR.rotation.set(r.PelvicR.rx, r.PelvicR.ry - wingY * 0.65, r.PelvicR.rz + (baseDihedral * 0.48 + bankFlex * 0.4));
    }

    // 2. Authentic 3-Joint Lateral Swimming Tail S-Wave (PROPULSION IN WATER!)
    //    Vigorous while skimming & underwater; slow gliding sway while airborne breaching.
    const tailAmp = p.mode === "breaching" ? 0.10 : p.mode === "underwater" ? 0.34 : 0.38;
    const bodyCounter = Math.sin(phase) * tailAmp * 0.12;
    if (n.Body && r.Body) {
      n.Body.rotation.y = r.Body.ry + bodyCounter;
    }
    if (n.TailSeg1 && r.TailSeg1) {
      n.TailSeg1.rotation.y = r.TailSeg1.ry + Math.sin(phase) * tailAmp * 0.55;
    }
    if (n.TailSeg2 && r.TailSeg2) {
      n.TailSeg2.rotation.y = r.TailSeg2.ry + Math.sin(phase - 0.95) * tailAmp * 0.85;
    }
    if (n.TailFluke && r.TailFluke) {
      n.TailFluke.rotation.y = r.TailFluke.ry + Math.sin(phase - 1.85) * tailAmp * 1.15;
    }

    // 3. Neck, Head & Articulated LowerJaw (war-cry open during breach!)
    if (n.NeckHead && r.NeckHead) {
      const aimYawLocal = clamp(shortestAngleDiff(p.yaw, p.aimYaw) * 0.28, -0.32, 0.32);
      n.NeckHead.rotation.y = r.NeckHead.ry + aimYawLocal - bodyCounter * 0.6;
      n.NeckHead.rotation.x = r.NeckHead.rx + this._wingBlendBreach * 0.14;
    }
    if (n.LowerJaw && r.LowerJaw) {
      const jawOpen = this._wingBlendBreach * 0.42 + (p.throwAnimTimer > 0 ? 0.18 : 0.04 + Math.sin(time * 2.2) * 0.02);
      n.LowerJaw.rotation.x = r.LowerJaw.rx - jawOpen;
    }
    if (n.QueueL && r.QueueL) n.QueueL.rotation.y = r.QueueL.ry + Math.sin(time * 5.2) * 0.08;
    if (n.QueueR && r.QueueR) n.QueueR.rotation.y = r.QueueR.ry + Math.sin(time * 5.2 + 0.8) * 0.08;

    // 4. Full Articulated Na'vi Warrior Rider & Weapon Animation!
    const useBow = p.weapon === "bow";
    if (n.HeldSpear) n.HeldSpear.visible = !useBow;
    if (n.HeldBow) n.HeldBow.visible = useBow;

    const aimPitchLocal = clamp(p.aimPitch, -0.58, 0.58);
    const aimYawRel = clamp(shortestAngleDiff(p.yaw, p.aimYaw), -0.85, 0.85);
    const throwPulse = p.throwAnimTimer > 0 ? Math.sin(clamp(p.throwAnimTimer / 0.34, 0, 1) * Math.PI) : 0;

    if (n.RiderTorso && r.RiderTorso) {
      // Crouch low skimming/diving; rise upright & twist into shoulder aiming while breaching!
      const crouchX = 0.28 * (1 - this._riderRise) - 0.10 * this._riderRise;
      n.RiderTorso.rotation.x = r.RiderTorso.rx + crouchX;
      n.RiderTorso.rotation.y = r.RiderTorso.ry + aimYawRel * 0.62;
    }
    if (n.RiderHead && r.RiderHead) {
      n.RiderHead.rotation.y = r.RiderHead.ry + aimYawRel * 0.38;
      n.RiderHead.rotation.x = r.RiderHead.rx + aimPitchLocal * 0.55;
    }
    if (n.RiderArmL && r.RiderArmL) {
      if (useBow) {
        n.RiderArmL.rotation.x = r.RiderArmL.rx + 0.48 + aimPitchLocal * 0.7;
        n.RiderArmL.rotation.y = r.RiderArmL.ry - 0.18;
      } else {
        // Gripping braided hemp reins firmly
        n.RiderArmL.rotation.x = r.RiderArmL.rx + 0.05;
        n.RiderArmL.rotation.y = r.RiderArmL.ry;
      }
    }
    if (n.RiderArmR && r.RiderArmR) {
      if (useBow) {
        // Pull bowstring back!
        n.RiderArmR.rotation.x = r.RiderArmR.rx + 0.35 + aimPitchLocal * 0.7 - throwPulse * 0.22;
        n.RiderArmR.rotation.z = r.RiderArmR.rz - 0.36;
      } else {
        // Raise War-Spear high overhand while aiming, snap forward on throw!
        const raise = this._riderRise * 0.72;
        n.RiderArmR.rotation.x = r.RiderArmR.rx + raise * 0.85 - throwPulse * 1.45 + aimPitchLocal * 0.65;
        n.RiderArmR.rotation.z = r.RiderArmR.rz + raise * 0.18;
      }
    }

    // 5. Update Akula shark & ambient Tulkun whale
    if (sim.akula && sim.akula.active && this.akula.model) {
      this.akulaRoot.visible = true;
      this.akulaRoot.position.set(sim.akula.x, sim.akula.y, sim.akula.z);
      this.akulaRoot.rotation.set(0, sim.akula.yaw, 0, "YXZ");
      if (this.akula.tail && this.akula.rest.tail) {
        this.akula.tail.rotation.y = this.akula.rest.tail.ry + Math.sin(time * 7.2) * 0.32;
      }
    } else {
      this.akulaRoot.visible = false;
    }

    if (sim.tulkun && sim.tulkun.active && this.tulkun.model) {
      this.tulkunRoot.visible = true;
      this.tulkunRoot.position.set(sim.tulkun.x, sim.tulkun.y, sim.tulkun.z);
      this.tulkunRoot.rotation.set(Math.cos(sim.tulkun.phase) * 0.18, sim.tulkun.yaw, 0, "YXZ");
      if (this.tulkun.tail && this.tulkun.rest.tail) {
        this.tulkun.tail.rotation.x = this.tulkun.rest.tail.rx + Math.sin(time * 1.9) * 0.18;
      }
    } else {
      this.tulkunRoot.visible = false;
    }
  }
}
