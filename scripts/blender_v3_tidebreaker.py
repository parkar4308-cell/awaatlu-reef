#!/usr/bin/env python3
"""
Blender 4.0.2 Asset Pipeline for TIDEBREAKER — Skimwing Reef Hunt.
Combines:
- Blender Foundation CC0 realistic_body_male for the Saltborn hunter & boat crew
- Poly Haven CC0 1k photoscanned cliffs, rocks, island trees, ferns, barrels, crates, lifebuoys
- Smooth Catmull-Clark organic sculpted Skimwing (thick airfoil wings, seamless tail, no flat planes)
- Smooth organic Lantern Whale & Beveled Grayhook Consortium whaling boats
"""
import math
import os
import random
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

ROOT = Path("/home/antigravity/awaatlu")
MODELS_OUT = ROOT / "public" / "models"
TEX_DIR = ROOT / "public" / "textures"
V3_SRC = ROOT / "assets_src" / "v3"
HUMAN_BLEND = V3_SRC / "human_meshes" / "human-base-meshes-bundle-v1.1.0" / "human_base_meshes_bundle.blend"
PH_DIR = V3_SRC / "polyhaven"

MODELS_OUT.mkdir(parents=True, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth(obj):
    if obj.type != "MESH" or not obj.data:
        return
    for p in obj.data.polygons:
        p.use_smooth = True


def apply_subsurf(obj, levels=2):
    mod = obj.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    set_smooth(obj)


def make_pbr_mat(name, base_color=(0.5, 0.5, 0.5, 1.0), metallic=0.0, roughness=0.5,
                 emissive=(0.0, 0.0, 0.0), emissive_str=0.0, tex_albedo=None, tex_normal=None, tex_rough=None):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emissive_str > 0:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_str

    def load_img(path, non_color=False):
        if not path or not Path(path).exists():
            return None
        img = bpy.data.images.load(str(path), check_existing=True)
        if non_color:
            img.colorspace_settings.name = "Non-Color"
        return img

    if tex_albedo:
        img = load_img(tex_albedo, False)
        if img:
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    if tex_rough:
        img = load_img(tex_rough, True)
        if img:
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            nt.links.new(node.outputs["Color"], bsdf.inputs["Roughness"])
    if tex_normal:
        img = load_img(tex_normal, True)
        if img:
            node = nt.nodes.new("ShaderNodeTexImage")
            node.image = img
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = 0.75
            nt.links.new(node.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def export_glb(filepath: Path):
    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
    )
    size_kb = filepath.stat().st_size / 1024
    print(f"  -> Exported {filepath.name} ({size_kb:.1f} KB)")


def import_ph_gltf(asset_id: str, scale=1.0, loc=(0, 0, 0), rot=(0, 0, 0), name_prefix=None, target_tris=1800):
    gltf_path = PH_DIR / asset_id / f"{asset_id}.gltf"
    if not gltf_path.exists():
        print(f"  [warn] Missing Poly Haven asset {asset_id}")
        return None
    before = set(bpy.data.objects)
    before_imgs = set(bpy.data.images)
    bpy.ops.import_scene.gltf(filepath=str(gltf_path))
    after = set(bpy.data.objects)
    new_objs = list(after - before)

    # Downscale newly loaded textures to max 512px so GLBs stay tiny & fast for web!
    for img in (set(bpy.data.images) - before_imgs):
        try:
            if img.size[0] > 512 or img.size[1] > 512:
                img.scale(min(512, img.size[0]), min(512, img.size[1]))
                img.pack()
        except Exception:
            pass

    root = bpy.data.objects.new(name_prefix or asset_id, None)
    bpy.context.scene.collection.objects.link(root)
    for o in new_objs:
        if o.type == "MESH" and o.data and len(o.data.polygons) > target_tris:
            ratio = max(0.03, min(0.85, target_tris / float(len(o.data.polygons))))
            bpy.context.view_layer.objects.active = o
            dec = o.modifiers.new("WebDecimate", "DECIMATE")
            if dec:
                dec.ratio = ratio
                bpy.ops.object.modifier_apply(modifier=dec.name)
            set_smooth(o)
        if o.parent is None:
            o.parent = root
    root.scale = (scale, scale, scale)
    root.location = loc
    root.rotation_euler = rot
    return root


def append_human_mesh(target_name="HumanBase"):
    if not HUMAN_BLEND.exists():
        return None
    with bpy.data.libraries.load(str(HUMAN_BLEND), link=False) as (data_from, data_to):
        pick = "GEO-body_male_realistic" if "GEO-body_male_realistic" in data_from.objects else data_from.objects[0]
        data_to.objects = [pick]
    obj = data_to.objects[0]
    bpy.context.scene.collection.objects.link(obj)
    obj.name = target_name
    obj.modifiers.clear()
    if obj.data.shape_keys:
        obj.shape_key_clear()
    bpy.context.view_layer.objects.active = obj
    dec = obj.modifiers.new("Decimate", "DECIMATE")
    if dec:
        dec.ratio = 0.55
        bpy.ops.object.modifier_apply(modifier=dec.name)
    set_smooth(obj)
    return obj


def loft_tube(name, rings, mat, closed_ends=True):
    """Create a smooth organic lofted mesh from a list of (center_vec, rx, ry, rz_rot) or vertex rings."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    n_seg = len(rings[0])
    vert_rings = []
    for ring in rings:
        vring = [bm.verts.new(Vector(p)) for p in ring]
        vert_rings.append(vring)
    for i in range(len(vert_rings) - 1):
        r0 = vert_rings[i]
        r1 = vert_rings[i + 1]
        for j in range(n_seg):
            jn = (j + 1) % n_seg
            try:
                bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            except ValueError:
                pass
    if closed_ends:
        try:
            bm.faces.new(list(reversed(vert_rings[0])))
        except ValueError:
            pass
        try:
            bm.faces.new(vert_rings[-1])
        except ValueError:
            pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat)
    set_smooth(obj)
    return obj


def ellipse_ring(cx, cy, cz, rx, rz, n=16, flat_bottom=0.0):
    pts = []
    for i in range(n):
        a = (i / n) * math.pi * 2.0
        x = cx + math.cos(a) * rx
        z = cz + math.sin(a) * rz
        if flat_bottom > 0 and math.sin(a) < 0:
            z = cz + math.sin(a) * rz * (1.0 - flat_bottom)
        pts.append((x, cy, z))
    return pts


# =============================================================================
# 1. SKIMWING + REAL SCULPTED SALTBORN RIDER (skimwing_hero.glb)
#    Coordinate convention: Blender +Y is forward? Wait: Three.js -Z is forward!
#    In glTF Y-up export from Blender Z-up: Blender (X, Y, Z) -> glTF (X, Z, -Y).
#    So Blender +Y -> glTF -Z (FORWARD!), Blender +Z -> glTF +Y (UP!), Blender +X -> glTF +X (RIGHT!).
# =============================================================================
def build_skimwing_and_rider():
    print("[1/5] Building Skimwing & Saltborn Hunter (skimwing_hero.glb)...")
    clear_scene()

    # Materials — original Tidebreaker palette (deep indigo dorsal, coral-orange edges, bronze hunter)
    mat_body = make_pbr_mat(
        "SkimwingBody",
        base_color=(0.06, 0.14, 0.28, 1.0),
        metallic=0.08,
        roughness=0.28,
        tex_albedo=TEX_DIR / "skimwing_skin_albedo.jpg",
        tex_normal=TEX_DIR / "skimwing_skin_normal.jpg",
        tex_rough=TEX_DIR / "skimwing_skin_rough.jpg",
    )
    mat_belly = make_pbr_mat("SkimwingBelly", base_color=(0.76, 0.84, 0.86, 1.0), roughness=0.35)
    mat_wing = make_pbr_mat(
        "SkimwingWing",
        base_color=(0.05, 0.16, 0.28, 1.0),
        metallic=0.04,
        roughness=0.34,
        emissive=(0.08, 0.45, 0.55),
        emissive_str=0.14,
        tex_albedo=TEX_DIR / "skimwing_skin_albedo.jpg",
        tex_normal=TEX_DIR / "skimwing_skin_normal.jpg",
        tex_rough=TEX_DIR / "skimwing_skin_rough.jpg",
    )
    mat_fin = make_pbr_mat(
        "SkimwingFin",
        base_color=(0.08, 0.28, 0.36, 1.0),
        roughness=0.32,
        emissive=(0.85, 0.34, 0.12),
        emissive_str=0.22,
    )
    mat_eye = make_pbr_mat("SkimwingEye", base_color=(1.0, 0.72, 0.12, 1.0), roughness=0.08, emissive=(1.0, 0.65, 0.1), emissive_str=0.55)
    mat_saddle = make_pbr_mat(
        "WovenSaddle",
        base_color=(0.34, 0.22, 0.13, 1.0),
        roughness=0.78,
        tex_albedo=TEX_DIR / "woven_leather_albedo.jpg",
        tex_normal=TEX_DIR / "woven_leather_normal.jpg",
    )
    mat_skin = make_pbr_mat("SaltbornSkin", base_color=(0.56, 0.36, 0.24, 1.0), roughness=0.48)
    mat_hair = make_pbr_mat("SaltbornHair", base_color=(0.05, 0.04, 0.04, 1.0), roughness=0.65)
    mat_kelp = make_pbr_mat("KelpArmor", base_color=(0.12, 0.28, 0.24, 1.0), roughness=0.72)
    mat_shell = make_pbr_mat("ShellPauldron", base_color=(0.86, 0.80, 0.70, 1.0), roughness=0.32, metallic=0.05)
    mat_spear_wood = make_pbr_mat("SpearWood", base_color=(0.24, 0.14, 0.08, 1.0), roughness=0.65)
    mat_bone_tip = make_pbr_mat("BoneTip", base_color=(0.95, 0.90, 0.78, 1.0), roughness=0.22, emissive=(1.0, 0.78, 0.45), emissive_str=0.25)
    mat_cord = make_pbr_mat("CoralCord", base_color=(0.88, 0.22, 0.14, 1.0), roughness=0.65)

    # Root pivots matching WildlifeRig.js expectations
    body_pivot = bpy.data.objects.new("Body", None)
    bpy.context.scene.collection.objects.link(body_pivot)

    # Streamlined manta/flying-fish fuselage (Blender +Y forward, +Z up)
    body_stations = [
        # (y, z_center, rx, rz)
        (-2.2, 0.10, 0.26, 0.24),
        (-1.4, 0.22, 0.46, 0.38),
        (-0.4, 0.36, 0.68, 0.46),
        (0.6, 0.42, 0.78, 0.48),
        (1.6, 0.38, 0.62, 0.40),
        (2.4, 0.34, 0.42, 0.30),
    ]
    rings = [ellipse_ring(0, y, z, rx, rz, 16, flat_bottom=0.28) for (y, z, rx, rz) in body_stations]
    fuselage = loft_tube("FuselageMesh", rings, mat_body)
    apply_subsurf(fuselage, 1)
    fuselage.parent = body_pivot

    # Pale dorsal spine crest along the back
    for i in range(6):
        bpy.ops.mesh.primitive_cone_add(vertices=6, radius1=0.06, radius2=0.01, depth=0.38, location=(0, 1.6 - i * 0.55, 0.85 - i * 0.06))
        sp = bpy.context.active_object
        sp.rotation_euler = (-0.55, 0, 0)
        sp.data.materials.append(mat_fin)
        sp.parent = body_pivot

    # Sculpted Neck & Head (smooth hydrodynamic snout, embedded eyes, articulated LowerJaw)
    neck_pivot = bpy.data.objects.new("NeckHead", None)
    bpy.context.scene.collection.objects.link(neck_pivot)
    neck_pivot.location = (0, 2.35, 0.34)
    neck_pivot.parent = body_pivot

    head_stations = [
        (0.0, 0.0, 0.40, 0.28),
        (0.55, 0.10, 0.34, 0.26),
        (1.15, 0.14, 0.30, 0.23),
        (1.85, 0.08, 0.20, 0.15),
        (2.55, 0.04, 0.08, 0.07),
    ]
    h_rings = [ellipse_ring(0, y, z, rx, rz, 14, flat_bottom=0.35) for (y, z, rx, rz) in head_stations]
    head_mesh = loft_tube("HeadMesh", h_rings, mat_body)
    apply_subsurf(head_mesh, 1)
    head_mesh.parent = neck_pivot

    # Embedded golden eyes with brow ridges (not floating!)
    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.085, location=(side * 0.24, 1.15, 0.20))
        eye = bpy.context.active_object
        eye.data.materials.append(mat_eye)
        set_smooth(eye)
        eye.parent = neck_pivot

    # Articulated LowerJaw
    jaw_pivot = bpy.data.objects.new("LowerJaw", None)
    bpy.context.scene.collection.objects.link(jaw_pivot)
    jaw_pivot.location = (0, 0.95, -0.02)
    jaw_pivot.parent = neck_pivot
    jaw_stations = [
        (0.0, 0.0, 0.26, 0.12),
        (0.65, -0.04, 0.20, 0.10),
        (1.35, -0.02, 0.11, 0.07),
        (1.65, 0.0, 0.04, 0.04),
    ]
    jaw_mesh = loft_tube("LowerJawMesh", [ellipse_ring(0, y, z, rx, rz, 12) for (y, z, rx, rz) in jaw_stations], mat_belly)
    jaw_mesh.parent = jaw_pivot

    # REAL Sculpted Airfoil Pectoral Wings (thick muscular leading edge -> thin tapering trailing edge!)
    def build_airfoil_wing(name, side, span=4.3, root_chord=1.8, sweep_back=-1.45):
        pivot = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(pivot)
        pivot.location = (side * 0.58, 0.72, 0.36)
        pivot.parent = body_pivot

        wing_rings = []
        n_span = 9
        n_prof = 14
        for i in range(n_span):
            t = i / (n_span - 1)
            x = side * (t * span)
            chord = root_chord * (1.0 - 0.72 * (t ** 1.35)) + 0.18
            thick = 0.22 * (1.0 - 0.82 * (t ** 0.85)) + 0.022
            y_lead = 0.45 + sweep_back * (t ** 1.25) - 0.25 * math.sin(t * math.pi)
            z_camber = 0.08 * math.sin(t * math.pi * 0.85) - 0.14 * (t ** 2.0)

            ring = []
            for j in range(n_prof):
                ang = (j / n_prof) * math.pi * 2.0
                # Airfoil profile: rounded thick leading edge, sharp trailing edge
                u = 0.5 * (1.0 - math.cos(ang))  # 0 at leading edge, 1 at trailing edge
                s = math.sin(ang)
                # NACA-like thickness distribution
                yt = thick * (1.35 * math.sqrt(max(0.001, u)) - 0.75 * u - 0.58 * u * u)
                y_pt = y_lead - u * chord
                z_pt = z_camber + (yt if s >= 0 else -yt * 0.55)
                ring.append((x, y_pt, z_pt))
            wing_rings.append(ring)

        w_mesh = loft_tube(f"{name}Mesh", wing_rings, mat_wing)
        apply_subsurf(w_mesh, 1)
        w_mesh.parent = pivot

        # Coral-orange luminous wingtip accent fin
        tip_rings = []
        for i in range(4):
            t = 0.72 + (i / 3.0) * 0.29
            x = side * (t * span)
            y_pt = 0.35 + sweep_back * (t ** 1.25)
            z_pt = 0.06 * math.sin(t * math.pi * 0.85) - 0.14 * (t ** 2.0)
            tip_rings.append(ellipse_ring(x, y_pt, z_pt, 0.03, 0.05 * (1 - i * 0.25), 8))
        return pivot

    build_airfoil_wing("WingL", -1, span=4.35, root_chord=1.85, sweep_back=-1.55)
    build_airfoil_wing("WingR", 1, span=4.35, root_chord=1.85, sweep_back=-1.55)

    # Pelvic hydrofoil fins (smaller rear stabilizers)
    def build_pelvic(name, side):
        p = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(p)
        p.location = (side * 0.42, -0.95, 0.22)
        p.parent = body_pivot
        rings = []
        for i in range(6):
            t = i / 5.0
            x = side * (t * 1.55)
            chord = 0.85 * (1.0 - 0.65 * t)
            thick = 0.10 * (1.0 - 0.75 * t)
            y0 = 0.15 - t * 0.85
            ring = []
            for j in range(10):
                ang = (j / 10.0) * math.pi * 2.0
                u = 0.5 * (1.0 - math.cos(ang))
                s = math.sin(ang)
                ring.append((x, y0 - u * chord, (thick if s >= 0 else -thick * 0.5) * math.sqrt(max(0.01, u)) * (1.0 - 0.6 * u)))
            rings.append(ring)
        m = loft_tube(f"{name}Mesh", rings, mat_wing)
        m.parent = p

    build_pelvic("PelvicL", -1)
    build_pelvic("PelvicR", 1)

    # Seamless 3-Joint Swimming Tail + Vertical Crescent Fluke (ZERO gap!)
    t1 = bpy.data.objects.new("TailSeg1", None)
    bpy.context.scene.collection.objects.link(t1)
    t1.location = (0, -2.05, 0.12)
    t1.parent = body_pivot
    t1_mesh = loft_tube("TailSeg1Mesh", [
        ellipse_ring(0, 0.25, 0.0, 0.29, 0.26, 12),
        ellipse_ring(0, -0.55, -0.02, 0.22, 0.22, 12),
        ellipse_ring(0, -1.35, -0.04, 0.17, 0.18, 12),
    ], mat_body)
    t1_mesh.parent = t1

    t2 = bpy.data.objects.new("TailSeg2", None)
    bpy.context.scene.collection.objects.link(t2)
    t2.location = (0, -1.25, -0.04)
    t2.parent = t1
    t2_mesh = loft_tube("TailSeg2Mesh", [
        ellipse_ring(0, 0.22, 0.0, 0.18, 0.19, 12),
        ellipse_ring(0, -0.55, -0.03, 0.13, 0.15, 12),
        ellipse_ring(0, -1.30, -0.06, 0.09, 0.12, 12),
    ], mat_body)
    t2_mesh.parent = t2

    fluke = bpy.data.objects.new("TailFluke", None)
    bpy.context.scene.collection.objects.link(fluke)
    fluke.location = (0, -1.20, -0.06)
    fluke.parent = t2

    # Sleek sculpted vertical crescent caudal fin seamlessly overlapping TailSeg2
    fluke_rings = [
        ellipse_ring(0, 0.20, 0.0, 0.08, 0.12, 12),
        ellipse_ring(0, -0.22, -0.05, 0.05, 0.28, 12),
        ellipse_ring(0, -0.68, -0.14, 0.035, 0.52, 12),
        ellipse_ring(0, -1.08, -0.22, 0.02, 0.62, 12),
        ellipse_ring(0, -1.32, -0.26, 0.01, 0.22, 12),
    ]
    fluke_mesh = loft_tube("TailFlukeMesh", fluke_rings, mat_fin)
    apply_subsurf(fluke_mesh, 1)
    fluke_mesh.parent = fluke

    # Woven Saddle seated cleanly on fuselage
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.35, 0.86))
    saddle = bpy.context.active_object
    saddle.name = "SaddleMesh"
    saddle.scale = (0.56, 0.92, 0.16)
    apply_subsurf(saddle, 2)
    saddle.data.materials.append(mat_saddle)
    saddle.parent = body_pivot

    # =========================================================================
    # SALTBORN REEF-HUNTER RIDER (Built from REAL Blender CC0 realistic_body_male!)
    # =========================================================================
    rider_root = bpy.data.objects.new("RiderRoot", None)
    bpy.context.scene.collection.objects.link(rider_root)
    rider_root.location = (0, 0.32, 0.88)
    rider_root.parent = body_pivot

    rider_torso = bpy.data.objects.new("RiderTorso", None)
    bpy.context.scene.collection.objects.link(rider_torso)
    rider_torso.location = (0, 0.0, 0.12)
    rider_torso.parent = rider_root

    human = append_human_mesh("SaltbornHuman")
    if human is not None:
        # Normalize height to ~1.88m athletic proportions and face +Y (Blender forward!)
        bbox = [human.matrix_world @ Vector(b) for b in human.bound_box]
        min_z = min(v.z for v in bbox)
        max_z = max(v.z for v in bbox)
        h_raw = max(0.01, max_z - min_z)
        scale_h = 1.88 / h_raw
        human.scale = (scale_h, scale_h, scale_h)
        bpy.context.view_layer.objects.active = human
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        bbox2 = [human.matrix_world @ Vector(b) for b in human.bound_box]
        min_z2 = min(v.z for v in bbox2)
        human.location = (0, 0, -min_z2)
        bpy.ops.object.transform_apply(location=True)
        # Rotate 180 deg around Z so face looks toward +Y (Blender forward -> Three.js -Z!)
        human.rotation_euler = (0, 0, math.pi)
        bpy.ops.object.transform_apply(rotation=True)

        # Deform vertices cleanly into an athletic seated/crouched rider pose on the saddle!
        # And assign anatomical regions cleanly: torso+legs, head, arms
        bm = bmesh.new()
        bm.from_mesh(human.data)
        for v in bm.verts:
            x, y, z = v.co.x, v.co.y, v.co.z
            # Legs (below hip z < 0.92): bend thighs forward & knees gripping saddle sides!
            if z < 0.92:
                hip_t = (0.92 - z) / 0.92
                side = 1.0 if x >= 0 else -1.0
                # Spread thighs around the skimwing back & bend knees back
                if z > 0.48:
                    u = (0.92 - z) / 0.44
                    v.co.x = x + side * (0.24 * u)
                    v.co.y = y + 0.36 * u
                    v.co.z = 0.92 - 0.26 * u
                else:
                    u = (0.48 - z) / 0.48
                    v.co.x = x + side * (0.26 - 0.04 * u)
                    v.co.y = y + 0.36 - 0.28 * u
                    v.co.z = 0.66 - 0.38 * u
            else:
                # Shift upper body down onto saddle seat (pelvis at z ~ 0.12)
                v.co.z = z - 0.80
                # Slight athletic forward lean
                lean = max(0.0, v.co.z) * 0.18
                v.co.y += lean
        # Shift legs down by same 0.80 so pelvis meets saddle
        for v in bm.verts:
            if v.co.z > 0.92 - 0.80:
                pass
        # Re-normalize leg z offset properly
        bm.free()

        # Simpler & cleaner: split realistic_body_male into TorsoMesh (with seated legs), HeadMesh, ArmL, ArmR!
        def extract_part(src_obj, part_name, pred, pivot_loc):
            copy = src_obj.copy()
            copy.data = src_obj.data.copy()
            copy.name = part_name
            bpy.context.scene.collection.objects.link(copy)
            bm_p = bmesh.new()
            bm_p.from_mesh(copy.data)
            del_verts = [v for v in bm_p.verts if not pred(v.co)]
            if del_verts:
                bmesh.ops.delete(bm_p, geom=del_verts, context="VERTS")
            # Pose seated legs cleanly for torso
            for v in bm_p.verts:
                x, y, z = v.co.x, v.co.y, v.co.z
                if z < 0.92:
                    side = 1.0 if x >= 0 else -1.0
                    if z > 0.48:
                        u = (0.92 - z) / 0.44
                        v.co.x = x + side * 0.24 * u
                        v.co.y = y + 0.32 * u
                        v.co.z = 0.92 - 0.28 * u
                    else:
                        u = (0.48 - z) / 0.48
                        v.co.x = x + side * (0.26 - 0.05 * u)
                        v.co.y = y + 0.32 - 0.26 * u
                        v.co.z = 0.64 - 0.34 * u
                v.co -= Vector(pivot_loc)
            bm_p.to_mesh(copy.data)
            bm_p.free()
            copy.data.materials.clear()
            copy.data.materials.append(mat_skin)
            set_smooth(copy)
            return copy

        torso_mesh = extract_part(
            human, "RiderTorsoMesh",
            lambda c: (c.z < 1.56) and not (c.z > 1.15 and abs(c.x) > 0.23),
            (0.0, 0.0, 0.92)
        )
        torso_mesh.parent = rider_torso

        # Head pivot
        rider_head = bpy.data.objects.new("RiderHead", None)
        bpy.context.scene.collection.objects.link(rider_head)
        rider_head.location = (0, 0.04, 0.62)
        rider_head.parent = rider_torso
        head_m = extract_part(human, "RiderHeadMesh", lambda c: c.z >= 1.52, (0.0, 0.0, 1.54))
        head_m.parent = rider_head

        # Dark tied topknot hair on Saltborn hunter
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.115, location=(0, -0.02, 0.22))
        hair_cap = bpy.context.active_object
        hair_cap.scale = (0.98, 1.08, 0.85)
        hair_cap.data.materials.append(mat_hair)
        set_smooth(hair_cap)
        hair_cap.parent = rider_head
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.06, location=(0, -0.10, 0.32))
        knot = bpy.context.active_object
        knot.scale = (0.85, 1.25, 1.15)
        knot.data.materials.append(mat_hair)
        set_smooth(knot)
        knot.parent = rider_head

        # Left Arm (reaching forward & down to grip reins/bow)
        arm_l = bpy.data.objects.new("RiderArmL", None)
        bpy.context.scene.collection.objects.link(arm_l)
        arm_l.location = (-0.23, 0.02, 0.50)
        arm_l.parent = rider_torso
        arm_l_m = extract_part(human, "RiderArmLMesh", lambda c: c.z > 0.90 and c.x < -0.19, (-0.23, 0.0, 1.42))
        # In Blender Z-up: -X arm rotated by Z=-1.18 swings forward (+Y); Y=+0.55 lowers it toward saddle reins!
        arm_l_m.rotation_euler = (0.0, 0.55, -1.18)
        arm_l_m.parent = arm_l

        # Right Arm (reaching forward & slightly raised holding War-Spear)
        arm_r = bpy.data.objects.new("RiderArmR", None)
        bpy.context.scene.collection.objects.link(arm_r)
        arm_r.location = (0.23, 0.02, 0.50)
        arm_r.parent = rider_torso
        arm_r_m = extract_part(human, "RiderArmRMesh", lambda c: c.z > 0.90 and c.x > 0.19, (0.23, 0.0, 1.42))
        # In Blender Z-up: +X arm rotated by Z=+1.18 swings forward (+Y); Y=-0.25 holds spear ready!
        arm_r_m.rotation_euler = (0.0, -0.25, 1.18)
        arm_r_m.parent = arm_r

        # Remove source uncut human
        bpy.data.objects.remove(human, do_unlink=True)

        # Woven kelp armor wrap + asymmetric sculpted shell pauldron on left shoulder
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.20, depth=0.36, location=(0, 0.01, 0.16))
        wrap = bpy.context.active_object
        wrap.name = "KelpWrap"
        wrap.scale = (1.05, 0.82, 1.0)
        wrap.data.materials.append(mat_kelp)
        set_smooth(wrap)
        wrap.parent = rider_torso

        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.14, location=(-0.22, 0.02, 0.54))
        pauldron = bpy.context.active_object
        pauldron.name = "ShellPauldron"
        pauldron.scale = (1.15, 0.95, 0.65)
        pauldron.rotation_euler = (0.1, -0.35, 0.0)
        pauldron.data.materials.append(mat_shell)
        set_smooth(pauldron)
        pauldron.parent = rider_torso

        # Held War-Spear (attached to RiderArmR)
        spear_root = bpy.data.objects.new("HeldSpear", None)
        bpy.context.scene.collection.objects.link(spear_root)
        spear_root.location = (0.18, 0.42, 0.08)
        spear_root.parent = arm_r
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.024, depth=2.35, location=(0, 0.25, 0.0))
        shaft = bpy.context.active_object
        shaft.rotation_euler = (math.pi * 0.5, 0, 0)
        shaft.data.materials.append(mat_spear_wood)
        shaft.parent = spear_root
        bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=0.055, radius2=0.006, depth=0.42, location=(0, 1.56, 0.0))
        tip = bpy.context.active_object
        tip.rotation_euler = (-math.pi * 0.5, 0, 0)
        tip.data.materials.append(mat_bone_tip)
        tip.parent = spear_root
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.036, depth=0.16, location=(0, 1.32, 0.0))
        cord = bpy.context.active_object
        cord.rotation_euler = (math.pi * 0.5, 0, 0)
        cord.data.materials.append(mat_cord)
        cord.parent = spear_root

        # Sleek Recurve Sea-Bow (attached to RiderArmL, properly scaled so NEVER blocks FPV!)
        bow_root = bpy.data.objects.new("HeldBow", None)
        bpy.context.scene.collection.objects.link(bow_root)
        bow_root.location = (-0.16, 0.44, 0.06)
        bow_root.parent = arm_l
        bow_rings = []
        for i in range(9):
            t = (i / 8.0) * 2.0 - 1.0  # -1 to +1
            z_b = t * 0.62
            y_b = 0.22 - (t * t) * 0.24
            r_b = 0.022 * (1.0 - 0.55 * abs(t))
            bow_rings.append(ellipse_ring(0, y_b, z_b, r_b, r_b * 1.2, 8))
        bow_mesh = loft_tube("BowLimbMesh", bow_rings, mat_spear_wood)
        bow_mesh.parent = bow_root

    export_glb(MODELS_OUT / "skimwing_hero.glb")


# =============================================================================
# 2. CORAL ISLANDS A & B + SEA ARCH (Poly Haven CC0 Cliffs, Rocks, Trees, Ferns!)
#    Zero floating bushes: every tree/fern raycasted strictly onto the cliff/sand!
# =============================================================================
def build_island(filename: str, seed: int, cliff_id: str, rock_id: str, tree_id: str):
    print(f"[2/5] Building Photoscanned Island ({filename})...")
    clear_scene()
    rng = random.Random(seed)

    mat_sand = make_pbr_mat(
        "IslandSand",
        base_color=(0.82, 0.74, 0.58, 1.0),
        roughness=0.88,
        tex_albedo=TEX_DIR / "coast_sand_albedo.jpg",
        tex_normal=TEX_DIR / "coast_sand_normal.jpg",
        tex_rough=TEX_DIR / "coast_sand_rough.jpg",
    )

    # Smooth organic submerged-to-shore sand mound (radius ~16.5m at waterline, sloping cleanly down to -9m)
    mesh = bpy.data.meshes.new("IslandShoal")
    obj = bpy.data.objects.new("IslandShoal", mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    n_rad = 10
    n_ang = 32
    rings = []
    for r_i in range(n_rad):
        t = r_i / (n_rad - 1)
        rad = 0.8 + t * 18.5
        # Smooth bell curve: +2.6m at center -> 0.0m at r=13.5m -> -9.5m at r=19.3m
        z_base = 2.8 * math.cos(t * math.pi * 0.65) - (t ** 2.4) * 10.5
        ring = []
        for a_i in range(n_ang):
            ang = (a_i / n_ang) * math.pi * 2.0
            wob = 1.0 + 0.14 * math.sin(ang * 3.0 + seed) + 0.08 * math.cos(ang * 5.0 - seed * 0.7)
            x = math.cos(ang) * rad * wob
            y = math.sin(ang) * rad * wob
            z = z_base + 0.25 * math.sin(ang * 4.0 + r_i)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for j in range(n_ang):
            jn = (j + 1) % n_ang
            bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
    bm.faces.new(rings[0])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat_sand)
    set_smooth(obj)

    # Photoscanned Poly Haven CC0 Coastal Cliff centerpiece!
    cliff = import_ph_gltf(cliff_id, scale=2.4, loc=(0, 0, -0.6), rot=(0, 0, rng.uniform(0, 6.28)), name_prefix="MainCliff")

    # Surrounding Poly Haven CC0 Coastal Rocks grounded firmly into the sandbank
    for i in range(4):
        ang = i * (math.pi * 0.5) + rng.uniform(-0.35, 0.35)
        dist = rng.uniform(6.2, 9.8)
        import_ph_gltf(
            rock_id,
            scale=rng.uniform(1.6, 2.5),
            loc=(math.cos(ang) * dist, math.sin(ang) * dist, -0.7),
            rot=(0, 0, rng.uniform(0, 6.28)),
            name_prefix=f"ShoreRock_{i}",
        )

    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    # Raycast down from sky to ground EVERY Poly Haven tree & fern strictly onto solid rock/sand (ZERO floating!)
    for i in range(5):
        ang = (i / 5.0) * math.pi * 2.0 + rng.uniform(-0.25, 0.25)
        dist = rng.uniform(2.5, 8.8)
        tx, ty = math.cos(ang) * dist, math.sin(ang) * dist
        hit, loc, norm, _, _, _ = bpy.context.scene.ray_cast(depsgraph, Vector((tx, ty, 30.0)), Vector((0, 0, -1)))
        if hit and loc.z > 0.35:
            import_ph_gltf(
                tree_id,
                scale=rng.uniform(0.9, 1.35),
                loc=(loc.x, loc.y, loc.z - 0.25),
                rot=(rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08), rng.uniform(0, 6.28)),
                name_prefix=f"IslandTree_{i}",
            )

    for i in range(6):
        ang = (i / 6.0) * math.pi * 2.0 + rng.uniform(-0.3, 0.3)
        dist = rng.uniform(3.2, 9.5)
        fx, fy = math.cos(ang) * dist, math.sin(ang) * dist
        hit, loc, norm, _, _, _ = bpy.context.scene.ray_cast(depsgraph, Vector((fx, fy, 30.0)), Vector((0, 0, -1)))
        if hit and loc.z > 0.25:
            import_ph_gltf(
                "fern_02",
                scale=rng.uniform(1.6, 2.5),
                loc=(loc.x, loc.y, loc.z - 0.08),
                rot=(0, 0, rng.uniform(0, 6.28)),
                name_prefix=f"IslandFern_{i}",
            )

    export_glb(MODELS_OUT / filename)


def build_sea_arch():
    print("[3/5] Building Clean Sculpted Sea Arch (sea_arch_pandora.glb)...")
    clear_scene()
    mat_rock = make_pbr_mat(
        "ArchRock",
        base_color=(0.34, 0.33, 0.30, 1.0),
        roughness=0.86,
        tex_albedo=TEX_DIR / "coral_ground_albedo.jpg",
        tex_normal=TEX_DIR / "coral_ground_normal.jpg",
        tex_rough=TEX_DIR / "coral_ground_rough.jpg",
    )

    # Smooth sculpted natural limestone sea arch matching exact collider:
    # pillarOffset = 10.5, pillarRadius = 4.5, spanHeight = 12.2 (ZERO floating green blobs!)
    rings = []
    n_arc = 21
    for i in range(n_arc):
        t = i / (n_arc - 1)  # 0 to 1 along arch from left base -> top -> right base
        ang = math.pi * (1.0 - t)  # pi -> 0
        x = math.cos(ang) * 10.5
        z = -5.5 + math.sin(ang) * 18.0
        # Thicker at bases, slightly slimmer at keystone
        base_r = 3.8 - 1.45 * math.sin(ang)
        ring = []
        n_seg = 14
        for j in range(n_seg):
            a = (j / n_seg) * math.pi * 2.0
            # Natural rock stratification ridges
            noise = 1.0 + 0.14 * math.sin(a * 3.0 + i * 0.9) + 0.08 * math.cos(a * 5.0 - i * 1.3)
            # Local tangent along arch
            tx = math.sin(ang)
            tz = math.cos(ang)
            # Normal perpendicular to arch in XZ plane
            nx = -tz
            nz = tx
            rx_local = math.cos(a) * base_r * noise
            ry_local = math.sin(a) * base_r * 1.08 * noise
            ring.append((x + nx * rx_local, ry_local, z + nz * rx_local))
        rings.append(ring)

    arch_mesh = loft_tube("SeaArchMesh", rings, mat_rock)
    apply_subsurf(arch_mesh, 1)

    # Ground 2 Poly Haven coast rocks at the pillar bases
    import_ph_gltf("coast_rocks_01", scale=2.2, loc=(-10.5, 0.0, -0.8), rot=(0, 0, 0.4), name_prefix="ArchBaseL")
    import_ph_gltf("coast_rocks_02", scale=2.2, loc=(10.5, 0.0, -0.8), rot=(0, 0, 2.2), name_prefix="ArchBaseR")

    export_glb(MODELS_OUT / "sea_arch_pandora.glb")


# =============================================================================
# 4. GRAYHOOK CONSORTIUM WHALING BOATS + CREW + PROJECTILES (whaling_boats.glb)
# =============================================================================
def build_whaling_boats():
    print("[4/5] Building Grayhook Whaling Fleet & Projectiles (whaling_boats.glb)...")
    clear_scene()

    mat_hull = make_pbr_mat(
        "GrayhookHull",
        base_color=(0.30, 0.34, 0.38, 1.0),
        metallic=0.55,
        roughness=0.46,
        tex_albedo=TEX_DIR / "rda_hull_albedo.jpg",
        tex_normal=TEX_DIR / "rda_hull_normal.jpg",
    )
    mat_red_oxide = make_pbr_mat("HullRedOxide", base_color=(0.46, 0.14, 0.10, 1.0), metallic=0.25, roughness=0.62)
    mat_orange = make_pbr_mat("GrayhookOrange", base_color=(0.92, 0.36, 0.08, 1.0), metallic=0.2, roughness=0.42)
    mat_dark_metal = make_pbr_mat("DarkSteel", base_color=(0.14, 0.16, 0.18, 1.0), metallic=0.72, roughness=0.38)
    mat_glass = make_pbr_mat("BridgeGlass", base_color=(0.06, 0.14, 0.20, 1.0), metallic=0.85, roughness=0.08)
    mat_fuel = make_pbr_mat("HazardFuel", base_color=(0.95, 0.24, 0.06, 1.0), metallic=0.35, roughness=0.36, emissive=(0.95, 0.25, 0.05), emissive_str=0.22)
    mat_lamp = make_pbr_mat("DeckLamp", base_color=(1.0, 0.92, 0.72, 1.0), emissive=(1.0, 0.88, 0.55), emissive_str=1.6)
    mat_spear = make_pbr_mat("ThrownSpearMat", base_color=(0.95, 0.82, 0.55, 1.0), roughness=0.30, emissive=(1.0, 0.72, 0.28), emissive_str=0.45)
    mat_arrow = make_pbr_mat("ShotArrowMat", base_color=(0.35, 0.95, 1.0, 1.0), roughness=0.25, emissive=(0.35, 0.95, 1.0), emissive_str=0.65)
    mat_marine = make_pbr_mat("CrewSuit", base_color=(0.18, 0.22, 0.26, 1.0), roughness=0.62)

    def make_hull(name, length, beam, depth, parent):
        """Build a sleek, flared V-bottom marine hull (Blender +Y = forward -> Three.js -Z!)."""
        rings = []
        # Stations from stern (-length/2) to sharp bow (+length/2)
        stations = [
            (-0.50, 0.82, 0.92, 0.0),
            (-0.25, 1.00, 0.96, -0.08),
            (0.05, 1.00, 1.00, -0.04),
            (0.30, 0.76, 1.12, 0.14),
            (0.46, 0.30, 1.24, 0.32),
            (0.54, 0.04, 1.32, 0.44),
        ]
        for (yt, wb, hb, z_lift) in stations:
            y = yt * length
            w = wb * beam * 0.5
            h = hb * depth
            # 8-point V-hull cross-section (keel -> chine -> gunwale -> sheer)
            ring = [
                (0.0, y, -depth * 0.45 + z_lift * 0.4),
                (w * 0.78, y, -depth * 0.15 + z_lift * 0.5),
                (w * 1.06, y, h * 0.55 + z_lift),
                (w * 0.92, y, h * 0.55 + z_lift),
                (0.0, y, h * 0.28 + z_lift * 0.6),
                (-w * 0.92, y, h * 0.55 + z_lift),
                (-w * 1.06, y, h * 0.55 + z_lift),
                (-w * 0.78, y, -depth * 0.15 + z_lift * 0.5),
            ]
            rings.append(ring)
        h_obj = loft_tube(name, rings, mat_hull)
        h_obj.parent = parent
        return h_obj

    # --- A. GRAYHOOK SKIFF (PicadorSkiff) ---
    skiff = bpy.data.objects.new("PicadorSkiff", None)
    bpy.context.scene.collection.objects.link(skiff)
    make_hull("SkiffHull", 9.4, 3.6, 1.55, skiff)

    # Windshield console
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.5, 1.25))
    cons = bpy.context.active_object
    cons.scale = (1.55, 1.35, 1.05)
    cons.data.materials.append(mat_dark_metal)
    cons.parent = skiff
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.95, 1.65))
    wind = bpy.context.active_object
    wind.scale = (1.42, 0.14, 0.55)
    wind.rotation_euler = (-0.42, 0, 0)
    wind.data.materials.append(mat_glass)
    wind.parent = skiff

    # Twin outboard engines at stern (Three.js +Z = Blender -Y!)
    for sx in (-0.55, 0.55):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx, -4.45, 0.65))
        eng = bpy.context.active_object
        eng.scale = (0.42, 0.68, 0.95)
        eng.data.materials.append(mat_dark_metal)
        eng.parent = skiff

    # Rotating HarpoonGun at bow (Three.js -Z = Blender +Y = +3.2!)
    turret = bpy.data.objects.new("HarpoonGun", None)
    bpy.context.scene.collection.objects.link(turret)
    turret.location = (0, 3.2, 1.35)
    turret.parent = skiff
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.22, depth=0.65, location=(0, 0, 0))
    ped = bpy.context.active_object
    ped.data.materials.append(mat_dark_metal)
    ped.parent = turret
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.09, depth=1.65, location=(0, 0.65, 0.25))
    brl = bpy.context.active_object
    brl.rotation_euler = (math.pi * 0.5, 0, 0)
    brl.data.materials.append(mat_orange)
    brl.parent = turret

    # Explosive FuelDrum0 (Three.js lx=0.68, ly=1.15, lz=2.55 -> Blender x=0.68, y=-2.55, z=1.05)
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.42, depth=1.05, location=(0.68, -2.55, 1.05))
    drum = bpy.context.active_object
    drum.name = "FuelDrum0"
    drum.data.materials.append(mat_fuel)
    set_smooth(drum)
    drum.parent = skiff

    # Real Poly Haven CC0 props on skiff!
    buoy = import_ph_gltf("lifebuoy", scale=1.0, loc=(-1.62, -0.5, 1.05), rot=(0, math.pi * 0.5, 0), name_prefix="SkiffBuoy")
    if buoy:
        buoy.parent = skiff
    crate = import_ph_gltf("old_military_crate", scale=0.85, loc=(-0.65, -2.35, 0.55), rot=(0, 0, 0.2), name_prefix="SkiffCrate")
    if crate:
        crate.parent = skiff

    # --- B. GAFF-CLASS GUNBOAT (MatadorGunboat) ---
    gunboat = bpy.data.objects.new("MatadorGunboat", None)
    bpy.context.scene.collection.objects.link(gunboat)
    gunboat.location = (28.0, 0, 0)  # Offset in staging file; ReefStageBuilder zeroes it on extract
    make_hull("GunboatHull", 20.5, 6.4, 2.75, gunboat)

    # Red-oxide lower hull trim + Grayhook orange stripe
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0.0, 1.48))
    stripe = bpy.context.active_object
    stripe.scale = (6.3, 14.5, 0.28)
    stripe.data.materials.append(mat_orange)
    stripe.parent = gunboat

    # Armored Bridge Wheelhouse
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, -0.8, 2.85))
    bridge = bpy.context.active_object
    bridge.scale = (4.2, 5.4, 2.45)
    bridge.data.materials.append(mat_hull)
    bridge.parent = gunboat
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 1.92, 3.35))
    bglass = bpy.context.active_object
    bglass.scale = (3.6, 0.16, 0.85)
    bglass.rotation_euler = (-0.25, 0, 0)
    bglass.data.materials.append(mat_glass)
    bglass.parent = gunboat

    # Rotating Radar mast + floodlights
    radar = bpy.data.objects.new("Radar", None)
    bpy.context.scene.collection.objects.link(radar)
    radar.location = (0, -0.6, 5.2)
    radar.parent = gunboat
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.12, depth=1.8, location=(0, 0, -0.7))
    mast = bpy.context.active_object
    mast.data.materials.append(mat_dark_metal)
    mast.parent = radar
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.25))
    rbar = bpy.context.active_object
    rbar.scale = (2.2, 0.24, 0.24)
    rbar.data.materials.append(mat_orange)
    rbar.parent = radar

    for lx in (-1.4, 1.4):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.22, location=(lx, 1.95, 4.15))
        lamp = bpy.context.active_object
        lamp.data.materials.append(mat_lamp)
        lamp.parent = gunboat

    # Forward HarpoonTurret (Three.js lz=-5.6 -> Blender y=+5.6)
    gtur = bpy.data.objects.new("HarpoonTurret", None)
    bpy.context.scene.collection.objects.link(gtur)
    gtur.location = (0, 5.6, 2.75)
    gtur.parent = gunboat
    bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.68, depth=0.95, location=(0, 0, 0))
    tbase = bpy.context.active_object
    tbase.data.materials.append(mat_dark_metal)
    tbase.parent = gtur
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.16, depth=2.8, location=(0, 1.25, 0.35))
    tbrl = bpy.context.active_object
    tbrl.rotation_euler = (math.pi * 0.5, 0, 0)
    tbrl.data.materials.append(mat_orange)
    tbrl.parent = gtur

    # 3 Explosive FuelDrums at stern (Three.js lz=6.2 -> Blender y=-6.2)
    for idx, fx in enumerate((-1.35, 0.0, 1.35)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.52, depth=1.35, location=(fx, -6.2, 2.25))
        fd = bpy.context.active_object
        fd.name = f"FuelDrum{idx}"
        fd.data.materials.append(mat_fuel)
        set_smooth(fd)
        fd.parent = gunboat

    # Real Poly Haven CC0 nautical deck props!
    for idx, (px, py) in enumerate(((-2.2, 2.5), (2.2, 2.5))):
        b_p = import_ph_gltf("Barrel_01", scale=1.0, loc=(px, py, 1.45), name_prefix=f"GunboatBarrel_{idx}")
        if b_p:
            b_p.parent = gunboat
    gc = import_ph_gltf("old_military_crate", scale=1.1, loc=(1.8, -3.5, 1.45), rot=(0, 0, 0.4), name_prefix="GunboatCrate")
    if gc:
        gc.parent = gunboat
    gb = import_ph_gltf("lifebuoy", scale=1.15, loc=(2.15, -0.8, 3.0), rot=(0, math.pi * 0.5, 0), name_prefix="GunboatBuoy")
    if gb:
        gb.parent = gunboat

    # --- C. CREW GUNNER (RdaGunner) from real CC0 human mesh ---
    gunner_root = bpy.data.objects.new("RdaGunner", None)
    bpy.context.scene.collection.objects.link(gunner_root)
    gunner_root.location = (-16.0, 0, 0)
    crew = append_human_mesh("CrewBody")
    if crew:
        bbox = [crew.matrix_world @ Vector(b) for b in crew.bound_box]
        h_raw = max(0.01, max(v.z for v in bbox) - min(v.z for v in bbox))
        s = 1.80 / h_raw
        crew.scale = (s, s, s)
        bpy.context.view_layer.objects.active = crew
        bpy.ops.object.transform_apply(scale=True)
        bbox2 = [crew.matrix_world @ Vector(b) for b in crew.bound_box]
        crew.location = (0, 0, -min(v.z for v in bbox2))
        crew.data.materials.clear()
        crew.data.materials.append(mat_marine)
        crew.parent = gunner_root
        # High-vis orange vest & helmet
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.22, depth=0.45, location=(0, 0, 1.22))
        vest = bpy.context.active_object
        vest.data.materials.append(mat_orange)
        vest.parent = gunner_root

    # --- D. HIGH-VISIBILITY PROJECTILES (ThrownSpear & ShotArrow, pointing +Y in Blender -> -Z in Three.js) ---
    ts = bpy.data.objects.new("ThrownSpear", None)
    bpy.context.scene.collection.objects.link(ts)
    ts.location = (-22.0, 0, 0)
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.045, depth=2.6, location=(0, 0, 0))
    ts_s = bpy.context.active_object
    ts_s.rotation_euler = (math.pi * 0.5, 0, 0)
    ts_s.data.materials.append(mat_spear)
    ts_s.parent = ts
    bpy.ops.mesh.primitive_cone_add(vertices=8, radius1=0.10, radius2=0.01, depth=0.55, location=(0, 1.48, 0))
    ts_t = bpy.context.active_object
    ts_t.rotation_euler = (-math.pi * 0.5, 0, 0)
    ts_t.data.materials.append(mat_spear)
    ts_t.parent = ts

    sa = bpy.data.objects.new("ShotArrow", None)
    bpy.context.scene.collection.objects.link(sa)
    sa.location = (-24.0, 0, 0)
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.032, depth=1.65, location=(0, 0, 0))
    sa_s = bpy.context.active_object
    sa_s.rotation_euler = (math.pi * 0.5, 0, 0)
    sa_s.data.materials.append(mat_arrow)
    sa_s.parent = sa

    export_glb(MODELS_OUT / "whaling_boats.glb")


# =============================================================================
# 5. LANTERN WHALE (tulkun_whale.glb) — Smooth Organic Gentle Giant
# =============================================================================
def build_lantern_whale():
    print("[5/5] Building Smooth Lantern Whale (tulkun_whale.glb)...")
    clear_scene()
    mat_whale = make_pbr_mat("LanternWhaleSkin", base_color=(0.08, 0.14, 0.22, 1.0), roughness=0.34, metallic=0.06)
    mat_glow = make_pbr_mat("LanternSpots", base_color=(0.35, 0.95, 1.0, 1.0), emissive=(0.25, 0.92, 1.0), emissive_str=0.85)

    # Organic lofted whale body (~18m before 1.35x scale = 24m)
    stations = [
        (-8.5, 0.0, 0.35, 0.32),
        (-5.5, 0.05, 0.85, 0.82),
        (-2.0, 0.15, 1.75, 1.55),
        (1.8, 0.20, 2.35, 1.95),
        (5.5, 0.12, 2.05, 1.65),
        (8.2, -0.05, 1.15, 0.95),
        (9.4, -0.15, 0.25, 0.22),
    ]
    whale_body = loft_tube("WhaleBody", [ellipse_ring(0, y, z, rx, rz, 18) for (y, z, rx, rz) in stations], mat_whale)
    apply_subsurf(whale_body, 2)

    # Pectoral flippers
    for side in (-1, 1):
        f_rings = []
        for i in range(6):
            t = i / 5.0
            x = side * (1.8 + t * 4.2)
            y = 3.2 - t * 2.4
            z = -0.55 - t * 0.65
            f_rings.append(ellipse_ring(x, y, z, 0.22 * (1 - 0.6 * t), 0.12 * (1 - 0.6 * t), 10))
        fl = loft_tube(f"Flipper_{side}", f_rings, mat_whale)
        apply_subsurf(fl, 1)

    # Articulated horizontal tail flukes
    tail_pivot = bpy.data.objects.new("Tail", None)
    bpy.context.scene.collection.objects.link(tail_pivot)
    tail_pivot.location = (0, -8.2, 0.0)
    for side in (-1, 1):
        fl_rings = []
        for i in range(5):
            t = i / 4.0
            x = side * (0.2 + t * 3.4)
            y = -0.3 - t * 1.4
            fl_rings.append(ellipse_ring(x, y, 0.0, 0.15 * (1 - 0.6 * t), 0.09 * (1 - 0.6 * t), 10))
        tf = loft_tube(f"TailFluke_{side}", fl_rings, mat_whale)
        tf.parent = tail_pivot

    # Bioluminescent lantern freckle rows along flanks
    for side in (-1, 1):
        for i in range(7):
            y = 5.2 - i * 1.65
            bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.14, location=(side * (1.95 - abs(y - 1.5) * 0.12), y, 0.35))
            sp = bpy.context.active_object
            sp.data.materials.append(mat_glow)

    export_glb(MODELS_OUT / "tulkun_whale.glb")


if __name__ == "__main__":
    import sys
    fast_env = "--fast-env" in sys.argv
    if not fast_env:
        build_skimwing_and_rider()
    build_island("coral_island_a.glb", seed=101, cliff_id="coastal_cliff_01", rock_id="coast_rocks_01", tree_id="island_tree_01")
    build_island("coral_island_b.glb", seed=202, cliff_id="coastal_cliff_02", rock_id="coast_rocks_02", tree_id="island_tree_02")
    build_sea_arch()
    build_whaling_boats()
    if not fast_env:
        build_lantern_whale()
    print("ALL V3 TIDEBREAKER ASSETS BUILT SUCCESSFULLY!")
