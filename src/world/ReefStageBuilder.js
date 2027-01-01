/**
 * ReefStageBuilder (v2) — Open-ocean Pandoran coral atoll islands, sea arches,
 * coral beds, RDA whaling boats (PicadorSkiff / MatadorGunboat) with rotating
 * turrets, glowing orange harpoon lock-lasers, overboard ragdoll gunners,
 * live swimming fish schools, in-flight & hull-stuck spears/arrows!
 */

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { sampleSeabedY } from "../sim/WaveField.js";
import { boatLocalToWorld } from "../sim/HuntSimulation.js";

const MODEL_BASE = "./models/";

function normalizePivot(obj, zeroY = false) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const c = new THREE.Vector3();
  box.getCenter(c);
  obj.position.x -= c.x;
  obj.position.z -= c.z;
  if (zeroY) obj.position.y -= box.min.y;
}

export class ReefStageBuilder {
  constructor(scene) {
    this.scene = scene;
    this.loader = new GLTFLoader();
    this.root = new THREE.Group();
    this.root.name = "HuntStageRoot";
    this.scene.add(this.root);

    this.staticGroup = new THREE.Group();
    this.boatGroup = new THREE.Group();
    this.fishGroup = new THREE.Group();
    this.projGroup = new THREE.Group();
    this.root.add(this.staticGroup, this.boatGroup, this.fishGroup, this.projGroup);

    this.assets = {
      islandA: null,
      islandB: null,
      arch: null,
      reefCorals: [],
      picador: null,
      matador: null,
      gunner: null,
      thrownSpear: null,
      shotArrow: null,
      dartFish: null,
      mantleRay: null,
      razorGar: null,
    };

    this.boatViews = new Map();
    this.fishViews = new Map();
    this.projViews = new Map();
    this.harpoonViews = new Map();
    this.gunnerRagdolls = [];
    this.stuckRenderedCount = 0;
    this.stuckGroup = new THREE.Group();
    this.root.add(this.stuckGroup);

    this._laserMat = new THREE.LineBasicMaterial({
      color: 0xff6a1a,
      transparent: true,
      opacity: 0.92,
      linewidth: 2,
    });
    this._harpoonBoltGeo = new THREE.CylinderGeometry(0.06, 0.08, 2.8, 6);
    this._harpoonBoltGeo.rotateX(Math.PI * 0.5);
    this._harpoonBoltMat = new THREE.MeshBasicMaterial({ color: 0xff7b29 });
    this._tmpVec = new THREE.Vector3();
    this._tmpDir = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 0, -1);
  }

  async loadAssets(onProgress) {
    const files = [
      "coral_island_a.glb",
      "coral_island_b.glb",
      "sea_arch_pandora.glb",
      "reef_kit.glb",
      "whaling_boats.glb",
      "reef_fish_kit.glb",
    ];
    let done = 0;
    const loadOne = (fn) =>
      new Promise((resolve) => {
        this.loader.load(
          `${MODEL_BASE}${fn}`,
          (gltf) => {
            done += 1;
            if (typeof onProgress === "function") onProgress(done / files.length, fn);
            resolve(gltf?.scene || null);
          },
          undefined,
          (err) => {
            console.warn(`[ReefStageBuilder] Failed ${fn}:`, err?.message || err);
            done += 1;
            if (typeof onProgress === "function") onProgress(done / files.length, fn);
            resolve(null);
          }
        );
      });

    const [islA, islB, arch, reef, boats, fish] = await Promise.all(files.map(loadOne));

    const tuneMats = (root) => {
      if (!root) return;
      root.traverse((c) => {
        if (!c.isMesh) return;
        c.castShadow = !/BeachApron/i.test(c.name || "");
        c.receiveShadow = true;
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        for (const m of mats) {
          if (!m) continue;
          if (/frond|vine|moss|feather|fin|wing/i.test(m.name || "") || /frond|vine/i.test(c.name || "")) {
            m.side = THREE.DoubleSide;
          }
          if ("emissiveIntensity" in m && m.emissiveIntensity > 1.0 && !/lamp|flood/i.test(m.name || "")) {
            m.emissiveIntensity = 0.85;
          }
        }
      });
    };

    if (islA) { tuneMats(islA); this.assets.islandA = islA; }
    if (islB) { tuneMats(islB); this.assets.islandB = islB; }
    if (arch) { tuneMats(arch); this.assets.arch = arch; }

    if (reef) {
      tuneMats(reef);
      reef.traverse((c) => {
        if (/^Coral(Cluster|Fan|Table|Spire|Branch)/i.test(c.name || "")) {
          this.assets.reefCorals.push(c);
        }
      });
      if (this.assets.reefCorals.length === 0) {
        for (const ch of reef.children) {
          if (!/gate|pearl/i.test(ch.name || "")) this.assets.reefCorals.push(ch);
        }
      }
    }

    if (boats) {
      tuneMats(boats);
      const extract = (name, zeroY = false) => {
        const node = boats.getObjectByName(name);
        if (!node) return null;
        const wrap = new THREE.Group();
        const cl = node.clone(true);
        cl.position.set(0, 0, 0);
        if (zeroY) normalizePivot(cl, true);
        wrap.add(cl);
        return wrap;
      };
      this.assets.picador = extract("PicadorSkiff", false);
      this.assets.matador = extract("MatadorGunboat", false);
      this.assets.gunner = extract("RdaGunner", true);
      this.assets.thrownSpear = extract("ThrownSpear", false);
      this.assets.shotArrow = extract("ShotArrow", false);
    }

    if (fish) {
      tuneMats(fish);
      const extractFish = (name) => {
        const node = fish.getObjectByName(name);
        if (!node) return null;
        const cl = node.clone(true);
        cl.position.set(0, 0, 0);
        return cl;
      };
      this.assets.dartFish = extractFish("DartFish");
      this.assets.mantleRay = extractFish("MantleRay");
      this.assets.razorGar = extractFish("RazorGar");
    }
  }

  buildStage(sim) {
    this.staticGroup.clear();
    this.boatGroup.clear();
    this.fishGroup.clear();
    this.projGroup.clear();
    this.stuckGroup.clear();
    this.boatViews.clear();
    this.fishViews.clear();
    this.projViews.clear();
    this.harpoonViews.clear();
    this.gunnerRagdolls = [];
    this.stuckRenderedCount = 0;

    const stage = sim.stage;

    // 1. Lush sandy Pandoran coral atoll islands (beach aprons slope smoothly into shallow water!)
    for (const isl of stage.islands) {
      const tpl = isl.variant === 0 ? this.assets.islandA : this.assets.islandB;
      if (!tpl) continue;
      const m = tpl.clone(true);
      m.position.set(isl.x, 0.0, isl.z);
      m.rotation.y = isl.rotY;
      m.scale.setScalar(isl.scale);
      this.staticGroup.add(m);
    }

    // 2. Dramatic Pandoran sea arches framing vistas
    for (const a of stage.arches) {
      if (!this.assets.arch) continue;
      const m = this.assets.arch.clone(true);
      m.position.set(a.x, -1.2, a.z);
      m.rotation.y = a.rotY;
      m.scale.setScalar(a.scale);
      this.staticGroup.add(m);
    }

    // 3. Reef coral clusters seated cleanly on the sandy seabed
    if (this.assets.reefCorals.length > 0) {
      for (const c of stage.corals) {
        const tpl = this.assets.reefCorals[c.kind % this.assets.reefCorals.length];
        const m = tpl.clone(true);
        const by = sampleSeabedY(c.x, c.z, stage.seabedDepth);
        m.position.set(c.x, by - 0.15, c.z);
        m.rotation.y = c.rotY;
        m.scale.setScalar(c.scale);
        this.staticGroup.add(m);
      }
    }

    // 4. Spawn live RDA Whaling Boats
    for (const b of sim.boats) {
      this._ensureBoatView(b);
    }

    // 5. Spawn live swimming Fish Schools (visible beneath crystal turquoise surface!)
    for (const f of sim.fish) {
      this._ensureFishView(f);
    }
  }

  _ensureBoatView(b) {
    if (this.boatViews.has(b.id)) return this.boatViews.get(b.id);
    const group = new THREE.Group();
    group.rotation.order = "YXZ";
    const tpl = b.kind === "matador" ? this.assets.matador : this.assets.picador;
    const mesh = tpl ? tpl.clone(true) : new THREE.Mesh(
      new THREE.BoxGeometry(b.kind === "matador" ? 6 : 3, 2, b.kind === "matador" ? 18 : 9),
      new THREE.MeshStandardMaterial({ color: 0x45505a, metalness: 0.4, roughness: 0.5 })
    );
    group.add(mesh);

    // Find turret/harpoon gun, fuel drums, engine meshes inside boat clone
    let turret = null;
    let radar = null;
    const fuelMeshes = [];
    mesh.traverse((c) => {
      if (/^Harpoon(Turret|Gun)/i.test(c.name || "")) turret = c;
      if (/Radar/i.test(c.name || "")) radar = c;
      if (/^FuelDrum/i.test(c.name || "")) fuelMeshes.push(c);
    });

    // Place standing RdaGunner marine right behind the weapon!
    let gunner = null;
    if (this.assets.gunner) {
      gunner = this.assets.gunner.clone(true);
      gunner.position.set(b.kind === "matador" ? 0.0 : -0.18, b.kind === "matador" ? 2.1 : 0.65, b.kind === "matador" ? -4.2 : 0.45);
      gunner.rotation.y = Math.PI;
      group.add(gunner);
    }

    // Orange telegraph laser line when turret locks onto player!
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -10)]);
    const laser = new THREE.Line(lineGeo, this._laserMat);
    laser.visible = false;
    this.boatGroup.add(laser);

    // Floating world-space HP bar above each whaling boat!
    const hpBgGeo = new THREE.PlaneGeometry(b.kind === "matador" ? 6.4 : 4.2, 0.42);
    const hpBgMat = new THREE.MeshBasicMaterial({ color: 0x0b1620, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthTest: false });
    const hpBg = new THREE.Mesh(hpBgGeo, hpBgMat);
    hpBg.position.set(0, b.kind === "matador" ? 7.2 : 4.4, 0);
    hpBg.renderOrder = 20;
    const hpFillGeo = new THREE.PlaneGeometry(b.kind === "matador" ? 6.1 : 3.9, 0.26);
    const hpFillMat = new THREE.MeshBasicMaterial({ color: 0xff5a2c, side: THREE.DoubleSide, depthTest: false });
    const hpFill = new THREE.Mesh(hpFillGeo, hpFillMat);
    hpFill.position.set(0, 0, 0.02);
    hpFill.renderOrder = 21;
    hpBg.add(hpFill);
    group.add(hpBg);

    const stuckHolder = new THREE.Group();
    group.add(stuckHolder);

    this.boatGroup.add(group);
    const view = { group, mesh, turret, radar, fuelMeshes, gunner, laser, stuckHolder, hpBg, hpFill };
    this.boatViews.set(b.id, view);
    return view;
  }

  _ensureFishView(f) {
    if (this.fishViews.has(f.id)) return this.fishViews.get(f.id);
    const tpl = f.species === "ray" ? this.assets.mantleRay : f.species === "gar" ? this.assets.razorGar : this.assets.dartFish;
    const mesh = tpl ? tpl.clone(true) : new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 1.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x22d5ee, emissive: 0x0a4a5e, emissiveIntensity: 0.3 })
    );
    mesh.scale.setScalar(f.species === "ray" ? 1.35 : f.species === "gar" ? 1.45 : 1.75);
    let tail = null;
    let wingL = null;
    let wingR = null;
    mesh.traverse((c) => {
      if (/^Tail/i.test(c.name || "") && c.children.length > 0 && !tail) tail = c;
      if (/^WingL$/i.test(c.name || "")) wingL = c;
      if (/^WingR$/i.test(c.name || "")) wingR = c;
    });
    this.fishGroup.add(mesh);
    const view = { mesh, tail, wingL, wingR };
    this.fishViews.set(f.id, view);
    return view;
  }

  update(time, sim) {
    if (!sim) return;

    // 1. Update Boats (wave bobbing, rotating turret, telegraph laser, HP bar, sinking roll!)
    const activeBoatIds = new Set();
    for (const b of sim.boats) {
      activeBoatIds.add(b.id);
      const view = this._ensureBoatView(b);
      view.group.visible = b.state !== "sunk";
      view.group.position.set(b.x, b.y, b.z);
      view.group.rotation.set(b.pitch, b.yaw, b.roll, "YXZ");

      if (view.turret) view.turret.rotation.y = b.turretYaw;
      if (view.radar) view.radar.rotation.y = time * 2.2;
      if (view.gunner) view.gunner.visible = Boolean(b.parts.gunner && b.parts.gunner.alive && b.state !== "sunk");

      if (view.hpBg && view.hpFill) {
        const alive = b.state !== "sinking" && b.state !== "sunk" && b.hp > 0;
        view.hpBg.visible = alive;
        if (alive) {
          const frac = Math.max(0.01, Math.min(1, b.hp / Math.max(1, b.maxHp)));
          view.hpFill.scale.x = frac;
          const fullW = b.kind === "matador" ? 6.1 : 3.9;
          view.hpFill.position.x = -(1 - frac) * fullW * 0.5;
          view.hpFill.material.color.setHex(frac > 0.5 ? 0xff7b29 : 0xff2b2b);
          // Billboard HP bar toward player
          view.hpBg.rotation.y = Math.atan2(sim.player.x - b.x, sim.player.z - b.z) - b.yaw;
        }
      }

      // Hide detonated fuel drums individually!
      view.fuelMeshes.forEach((fm, idx) => {
        if (b.kind === "picador") {
          fm.visible = Boolean(b.parts.fuel && b.parts.fuel.alive);
        } else {
          const k = `fuel${idx}`;
          fm.visible = Boolean(b.parts[k] && b.parts[k].alive);
        }
      });

      // Telegraph laser beam from turret directly toward player!
      if (b.telegraphTimer > 0 && b.state !== "sinking" && b.state !== "sunk") {
        view.laser.visible = true;
        const muzzle = boatLocalToWorld(b, 0, b.kind === "matador" ? 3.45 : 1.75, b.kind === "matador" ? -5.8 : -3.4);
        const posArr = view.laser.geometry.attributes.position.array;
        posArr[0] = muzzle.x; posArr[1] = muzzle.y; posArr[2] = muzzle.z;
        posArr[3] = sim.player.x; posArr[4] = sim.player.y + 1.0; posArr[5] = sim.player.z;
        view.laser.geometry.attributes.position.needsUpdate = true;
      } else {
        view.laser.visible = false;
      }
    }

    // 2. Attach newly stuck spears & arrows onto boat hulls!
    while (this.stuckRenderedCount < sim.stuckProjectiles.length) {
      const sp = sim.stuckProjectiles[this.stuckRenderedCount++];
      const bv = this.boatViews.get(sp.boatId);
      if (!bv) continue;
      const tpl = sp.kind === "bow" ? this.assets.shotArrow : this.assets.thrownSpear;
      if (!tpl) continue;
      const cl = tpl.clone(true);
      cl.position.set(sp.lx, sp.ly, sp.lz);
      this._tmpDir.set(sp.dirX, sp.dirY, sp.dirZ).normalize();
      cl.quaternion.setFromUnitVectors(this._up, this._tmpDir);
      bv.stuckHolder.add(cl);
    }

    // 3. Update live swimming fish schools
    for (const f of sim.fish) {
      const view = this._ensureFishView(f);
      view.mesh.visible = f.alive;
      if (!f.alive) continue;
      view.mesh.position.set(f.x, f.y, f.z);
      view.mesh.rotation.set(0, f.yaw, 0, "YXZ");
      if (f.species === "ray") {
        const flap = Math.sin(f.swimPhase) * 0.36;
        if (view.wingL) view.wingL.rotation.z = flap;
        if (view.wingR) view.wingR.rotation.z = -flap;
        if (view.tail) view.tail.rotation.y = Math.sin(f.swimPhase - 0.8) * 0.25;
      } else if (view.tail) {
        view.tail.rotation.y = Math.sin(f.swimPhase) * 0.48;
      }
    }

    // 4. Update airborne spears & arrows with crisp glowing motion streaks!
    const liveProjIds = new Set();
    for (const pr of sim.projectiles) {
      liveProjIds.add(pr.id);
      let m = this.projViews.get(pr.id);
      if (!m) {
        m = new THREE.Group();
        const tpl = pr.kind === "bow" ? this.assets.shotArrow : this.assets.thrownSpear;
        const body = tpl ? tpl.clone(true) : new THREE.Mesh(this._harpoonBoltGeo, this._harpoonBoltMat);
        body.scale.setScalar(pr.kind === "bow" ? 1.55 : 1.45);
        m.add(body);
        // Bright glowing aerodynamic trail behind spear/arrow so shots are unmistakably visible!
        const trailLen = pr.kind === "bow" ? 5.5 : 4.2;
        const trailGeo = new THREE.ConeGeometry(pr.kind === "bow" ? 0.14 : 0.18, trailLen, 6);
        trailGeo.rotateX(Math.PI * 0.5);
        trailGeo.translate(0, 0, trailLen * 0.5 + 0.6);
        const trailMat = new THREE.MeshBasicMaterial({
          color: pr.kind === "bow" ? 0x62f6ff : 0xffc668,
          transparent: true,
          opacity: 0.78,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        m.add(new THREE.Mesh(trailGeo, trailMat));
        this.projGroup.add(m);
        this.projViews.set(pr.id, m);
      }
      m.position.set(pr.x, pr.y, pr.z);
      this._tmpDir.set(pr.vx, pr.vy, pr.vz).normalize();
      m.quaternion.setFromUnitVectors(this._up, this._tmpDir);
    }
    for (const [id, m] of this.projViews.entries()) {
      if (!liveProjIds.has(id)) {
        this.projGroup.remove(m);
        this.projViews.delete(id);
      }
    }

    // 5. Enemy harpoon bolts
    const liveHIds = new Set();
    for (const h of sim.harpoons) {
      liveHIds.add(h.id);
      let m = this.harpoonViews.get(h.id);
      if (!m) {
        m = new THREE.Mesh(this._harpoonBoltGeo, this._harpoonBoltMat);
        this.projGroup.add(m);
        this.harpoonViews.set(h.id, m);
      }
      m.position.set(h.x, h.y, h.z);
      this._tmpDir.set(h.vx, h.vy, h.vz).normalize();
      m.quaternion.setFromUnitVectors(this._up, this._tmpDir);
    }
    for (const [id, m] of this.harpoonViews.entries()) {
      if (!liveHIds.has(id)) {
        this.projGroup.remove(m);
        this.harpoonViews.delete(id);
      }
    }

    // 6. Flying overboard gunners!
    while (this.gunnerRagdolls.length < sim.flyingGunners.length && this.assets.gunner) {
      const m = this.assets.gunner.clone(true);
      this.projGroup.add(m);
      this.gunnerRagdolls.push(m);
    }
    for (let i = 0; i < this.gunnerRagdolls.length; i++) {
      const m = this.gunnerRagdolls[i];
      if (i < sim.flyingGunners.length) {
        const g = sim.flyingGunners[i];
        m.visible = true;
        m.position.set(g.x, g.y, g.z);
        m.rotation.set(g.rot, g.rot * 0.6, g.rot * 0.4);
      } else {
        m.visible = false;
      }
    }
  }
}
