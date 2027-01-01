"""
Blender 4.0.2 asset builder for AWA'ATLU v2: Tsurak Reef Hunt & Whaler Ambush.
Exports directly into public/models/ (Blender +Y = forward -> Three.js -Z; +Z = up -> +Y):
  1. skimwing_hero.glb   - ~12.5m razor-sleek Tsurak/Skimwing + 3-joint swimming tail
                           + iridescent RGBA butterfly wings + articulated 3m Na'vi rider
                           (RiderLegL/R, RiderTorso, Quiver, RiderHead + TsaheyluBraid,
                           RiderArmL/R, HeldSpear, HeldBow)
  2. whaling_boats.glb   - PicadorSkiff, MatadorGunboat, RdaGunner, ThrownSpear, ShotArrow
  3. reef_fish_kit.glb   - DartFish, MantleRay, RazorGar (each with animated Tail/Wing nodes)
  4. coral_island_a.glb  - ~36m sandy coral atoll island w/ coastal_cliff_04 + palms + jungle
  5. coral_island_b.glb  - ~34m lagoon atoll island w/ coastal_cliff_02 + palms + jungle
"""

import math
import os
import random
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix

sys.path.insert(0, os.path.dirname(__file__))
import blender_round2_upgrade as r2

ROOT = r2.ROOT
TEX_DIR = r2.TEX_DIR
OUT_DIR = r2.OUT_DIR


def make_alpha_wing_mat(name, albedo_png, normal_jpg=None, roughness=0.34, coat=0.45):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    mat.blend_method = "BLEND"
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (0.06, 0.24, 0.28, 1.0)
    if "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = 0.14

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = r2.load_image_cached(albedo_png, "sRGB", 512)
    tex.extension = "CLIP"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])

    if normal_jpg and os.path.exists(normal_jpg):
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = r2.load_image_cached(normal_jpg, "Non-Color", 512)
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 1.15
        nt.links.new(tn.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_elliptic_loft(name, stations, rings=12, mat=None, cap_ends=True, uv_v_scale=0.35):
    """
    Loft a smooth fish/boat/limb profile from stations:
    [(Vector(cx, cy, cz), rx, rz), ...] oriented roughly along +Y.
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    ring_verts = []
    n = len(stations)
    for i, (center, rx, rz) in enumerate(stations):
        row = []
        for j in range(rings):
            ang = (j / float(rings)) * 2.0 * math.pi
            vx = center.x + math.cos(ang) * rx
            vz = center.z + math.sin(ang) * rz
            row.append(bm.verts.new((vx, center.y, vz)))
        ring_verts.append(row)

    for i in range(n - 1):
        v0 = i * uv_v_scale
        v1 = (i + 1) * uv_v_scale
        for j in range(rings):
            jn = (j + 1) % rings
            f = bm.faces.new((ring_verts[i][j], ring_verts[i][jn], ring_verts[i + 1][jn], ring_verts[i + 1][j]))
            f.smooth = True
            u0 = j / float(rings)
            u1 = (j + 1) / float(rings)
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)

    if cap_ends and n >= 2:
        c0 = bm.verts.new(stations[0][0])
        c1 = bm.verts.new(stations[-1][0])
        for j in range(rings):
            jn = (j + 1) % rings
            f0 = bm.faces.new((c0, ring_verts[0][jn], ring_verts[0][j]))
            f1 = bm.faces.new((c1, ring_verts[-1][j], ring_verts[-1][jn]))
            f0.smooth = True
            f1.smooth = True

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    if mat:
        obj.data.materials.append(mat)
    r2.link_obj(obj)
    r2.set_smooth(obj)
    return obj


def make_wing_membrane(name, side=1.0, span=5.2, root_y=0.95, root_chord=2.15, sweep_back=1.45, tip_lift=0.22, mat=None):
    """
    Create a sweeping butterfly-fish pectoral/pelvic wing extending along side * +X.
    UV matches bake_v2_textures.py: u=0 root -> 1 tip; v=1 leading edge -> 0 scalloped trailing edge.
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    nu, nv = 10, 6
    grid = []
    for iu in range(nu):
        u = iu / float(nu - 1)
        # Sweeping organic leading edge & butterfly rounded outer fan
        lead_x = u * span * side
        lead_y = root_y + math.sin(u * math.pi * 0.72) * 0.52 - (u ** 1.65) * sweep_back
        lead_z = math.sin(u * math.pi * 0.85) * 0.28 + (u ** 1.8) * tip_lift
        # Wide fan chord swelling mid-wing then rounding gracefully at tip
        chord = root_chord * (0.48 + 0.82 * math.sin(u * math.pi * 0.78 + 0.28)) * (1.0 - 0.52 * (u ** 2.4))
        row = []
        for iv in range(nv):
            v_norm = iv / float(nv - 1)  # 0=leading edge, 1=trailing edge
            # Gentle airfoil camber curving downward toward trailing margin
            y = lead_y - v_norm * chord * (0.95 + 0.25 * u)
            z = lead_z + math.sin(v_norm * math.pi) * 0.08 * (1.0 - u * 0.4) - (v_norm ** 1.7) * 0.14
            x = lead_x * (1.0 - v_norm * 0.08 * u)
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)

    for iu in range(nu - 1):
        for iv in range(nv - 1):
            a, b = grid[iu][iv], grid[iu + 1][iv]
            c, d = grid[iu + 1][iv + 1], grid[iu][iv + 1]
            # Keep winding facing roughly +Z on both sides
            f = bm.faces.new((a, b, c, d) if side > 0 else (a, d, c, b))
            f.smooth = True
            u0, u1 = iu / float(nu - 1), (iu + 1) / float(nu - 1)
            # In Blender UV: v=1 is TOP of PNG (leading edge), v=0 is BOTTOM (scalloped margin)
            v0, v1 = 1.0 - iv / float(nv - 1), 1.0 - (iv + 1) / float(nv - 1)
            if side > 0:
                f.loops[0][uv_layer].uv = (u0, v0)
                f.loops[1][uv_layer].uv = (u1, v0)
                f.loops[2][uv_layer].uv = (u1, v1)
                f.loops[3][uv_layer].uv = (u0, v1)
            else:
                f.loops[0][uv_layer].uv = (u0, v0)
                f.loops[1][uv_layer].uv = (u0, v1)
                f.loops[2][uv_layer].uv = (u1, v1)
                f.loops[3][uv_layer].uv = (u1, v0)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    if mat:
        obj.data.materials.append(mat)
    r2.link_obj(obj)
    r2.set_smooth(obj)
    return obj


def make_fin_blade(name, pts_outline, thickness=0.04, mat=None):
    """Build a crisp flat/beveled vertical fin blade (for dorsal fin, crests, tail fluke)."""
    bm = bmesh.new()
    left_v = [bm.verts.new((-thickness * 0.5, y, z)) for (y, z) in pts_outline]
    right_v = [bm.verts.new((thickness * 0.5, y, z)) for (y, z) in pts_outline]
    bm.faces.new(left_v)
    bm.faces.new(list(reversed(right_v)))
    n = len(pts_outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((left_v[i], right_v[i], right_v[j], left_v[j]))
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    if mat:
        obj.data.materials.append(mat)
    r2.link_obj(obj)
    r2.set_smooth(obj)
    return obj


def make_box(name, size, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    if mat:
        obj.data.materials.append(mat)
    r2.link_obj(obj)
    if parent:
        obj.parent = parent
    return obj


def make_cyl(name, r1, r2_rad, depth, segs=12, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2_rad, depth=depth)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    obj.rotation_euler = rot
    if mat:
        obj.data.materials.append(mat)
    r2.link_obj(obj)
    r2.set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def make_sphere(name, r, scale=(1, 1, 1), segs=12, rings=8, loc=(0, 0, 0), mat=None, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=r)
    bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = loc
    if mat:
        obj.data.materials.append(mat)
    r2.link_obj(obj)
    r2.set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


# ==============================================================================
# 1. SKIMWING (TSURAK) + FULL ARTICULATED 3m NA'VI RIDER
# ==============================================================================
def build_skimwing_hero():
    r2.clear_scene()
    root = bpy.data.objects.new("SkimwingRoot", None)
    r2.link_obj(root)

    skin_alb = os.path.join(TEX_DIR, "skimwing_skin_albedo.jpg")
    skin_nrm = os.path.join(TEX_DIR, "skimwing_skin_normal.jpg")
    skin_rgh = os.path.join(TEX_DIR, "skimwing_skin_rough.jpg")
    wing_alb = os.path.join(TEX_DIR, "tsurak_wing_albedo.png")
    wing_nrm = os.path.join(TEX_DIR, "tsurak_wing_normal.jpg")
    navi_alb = os.path.join(TEX_DIR, "navi_skin_albedo.jpg")
    lth_alb = os.path.join(TEX_DIR, "woven_leather_albedo.jpg")
    lth_nrm = os.path.join(TEX_DIR, "woven_leather_normal.jpg")
    lth_rgh = os.path.join(TEX_DIR, "woven_leather_rough.jpg")

    mat_body = r2.make_pbr_mat(
        "TsurakBody", skin_alb, skin_nrm, skin_rgh,
        roughness=0.28, coat=0.58, normal_strength=1.2,
        tint=(0.74, 0.96, 1.0, 0.35), tex_size=512,
    )
    mat_belly = r2.make_pbr_mat(
        "TsurakBelly", base_color=(0.78, 0.88, 0.86, 1.0), roughness=0.30, coat=0.42
    )
    mat_wing = make_alpha_wing_mat("TsurakWing", wing_alb, wing_nrm, roughness=0.30, coat=0.52)
    mat_crest = r2.make_pbr_mat(
        "TsurakCrest", base_color=(0.88, 0.42, 0.16, 1.0), roughness=0.38, coat=0.35,
        emission=(0.35, 0.14, 0.04), emission_strength=0.18, double_sided=True,
    )
    mat_eye = r2.make_pbr_mat(
        "TsurakEye", base_color=(0.98, 0.68, 0.12, 1.0), roughness=0.12, coat=0.85,
        emission=(0.96, 0.58, 0.10), emission_strength=0.32,
    )
    mat_tooth = r2.make_pbr_mat("TsurakTooth", base_color=(0.90, 0.88, 0.80, 1.0), roughness=0.32)
    mat_saddle = r2.make_pbr_mat(
        "BraidedSaddle", lth_alb, lth_nrm, lth_rgh,
        roughness=0.72, normal_strength=1.15, tex_size=512,
    )
    mat_navi = r2.make_pbr_mat(
        "NaviSkin", navi_alb, None, None,
        roughness=0.42, coat=0.22, tex_size=512,
    )
    mat_hair = r2.make_pbr_mat("NaviHair", base_color=(0.06, 0.07, 0.09, 1.0), roughness=0.62)
    mat_cloth = r2.make_pbr_mat("NaviCloth", base_color=(0.48, 0.32, 0.18, 1.0), roughness=0.82, double_sided=True)
    mat_bone = r2.make_pbr_mat("WeaponBone", base_color=(0.92, 0.89, 0.79, 1.0), roughness=0.35)
    mat_wood = r2.make_pbr_mat("WeaponWood", base_color=(0.38, 0.24, 0.13, 1.0), roughness=0.72)
    mat_feather = r2.make_pbr_mat(
        "CyanFeather", base_color=(0.14, 0.86, 0.88, 1.0), roughness=0.42,
        emission=(0.12, 0.82, 0.88), emission_strength=0.26, double_sided=True,
    )
    mat_queue = r2.make_pbr_mat(
        "NeuralQueue", base_color=(0.95, 0.56, 0.28, 1.0), roughness=0.42,
        emission=(0.95, 0.52, 0.22), emission_strength=0.28,
    )

    # --- Torpedo razor-sleek Body (~5.0m long, laterally compressed like a flying fish / gar) ---
    body_stations = [
        (Vector((0, -2.55, 0.06)), 0.19, 0.30),
        (Vector((0, -1.85, 0.09)), 0.29, 0.44),
        (Vector((0, -1.05, 0.11)), 0.36, 0.52),
        (Vector((0, -0.15, 0.12)), 0.42, 0.58),
        (Vector((0, 0.65, 0.12)), 0.44, 0.60),
        (Vector((0, 1.35, 0.15)), 0.37, 0.52),
        (Vector((0, 2.00, 0.18)), 0.27, 0.40),
        (Vector((0, 2.45, 0.22)), 0.21, 0.31),
    ]
    body = make_elliptic_loft("Body", body_stations, rings=14, mat=mat_body, uv_v_scale=0.32)
    body.parent = root

    # Ventral silver-white keel underbelly so it looks genuinely marine from underwater!
    belly_pts = [
        (Vector((0, -1.9, -0.22)), 0.16, 0.12),
        (Vector((0, -0.5, -0.34)), 0.25, 0.16),
        (Vector((0, 0.9, -0.34)), 0.27, 0.15),
        (Vector((0, 1.9, -0.12)), 0.16, 0.10),
    ]
    belly = make_elliptic_loft("BellyKeel", belly_pts, rings=10, mat=mat_belly, uv_v_scale=0.4)
    belly.parent = body

    # Dorsal fin running behind saddle along spine
    dorsal = make_fin_blade("DorsalFin", [
        (-0.55, 0.58), (-0.85, 1.18), (-1.45, 0.96), (-2.15, 0.68), (-2.42, 0.32), (-0.52, 0.45)
    ], thickness=0.055, mat=mat_crest)
    dorsal.parent = body

    # --- Neck & Toothed Gar Head + Articulated LowerJaw ---
    neck_head = bpy.data.objects.new("NeckHead", None)
    neck_head.location = (0, 2.18, 0.18)
    r2.link_obj(neck_head)
    neck_head.parent = body

    neck_st = [
        (Vector((0, -0.22, -0.02)), 0.23, 0.32),
        (Vector((0, 0.35, 0.08)), 0.20, 0.27),
        (Vector((0, 0.95, 0.18)), 0.24, 0.29),
        (Vector((0, 1.48, 0.22)), 0.22, 0.24),
        (Vector((0, 1.98, 0.20)), 0.15, 0.16),
        (Vector((0, 2.75, 0.17)), 0.09, 0.10),
        (Vector((0, 3.65, 0.14)), 0.045, 0.055),
    ]
    nh_mesh = make_elliptic_loft("SkullUpper", neck_st, rings=12, mat=mat_body, uv_v_scale=0.38)
    nh_mesh.parent = neck_head

    # Articulated LowerJaw (opens wide during breach war-cry!)
    lower_jaw = bpy.data.objects.new("LowerJaw", None)
    lower_jaw.location = (0, 1.18, 0.08)
    r2.link_obj(lower_jaw)
    lower_jaw.parent = neck_head

    jaw_st = [
        (Vector((0, 0.0, 0.0)), 0.16, 0.08),
        (Vector((0, 0.72, -0.03)), 0.12, 0.065),
        (Vector((0, 1.55, -0.02)), 0.075, 0.045),
        (Vector((0, 2.38, 0.0)), 0.035, 0.028),
    ]
    jaw_mesh = make_elliptic_loft("LowerJawMesh", jaw_st, rings=10, mat=mat_belly, uv_v_scale=0.45)
    jaw_mesh.parent = lower_jaw

    # Needle teeth rows along upper snout & lower jaw
    for i in range(7):
        ty = 1.65 + i * 0.25
        tx = 0.105 * (1.0 - i * 0.09)
        for s in (-1, 1):
            t_up = make_cyl(f"ToothU_{i}_{s}", 0.016, 0.002, 0.11, segs=6,
                            loc=(s * tx, ty, 0.11 - i * 0.008), rot=(math.pi, 0, 0),
                            mat=mat_tooth, parent=neck_head)
            t_lo = make_cyl(f"ToothL_{i}_{s}", 0.013, 0.002, 0.085, segs=6,
                            loc=(s * tx * 0.85, 0.45 + i * 0.24, 0.035), rot=(0, 0, 0),
                            mat=mat_tooth, parent=lower_jaw)

    # 4 swept head crests (iconic Tsurak fiery coral-orange fins)
    for idx, (sx, z_off, h_fin, len_fin, tilt) in enumerate([
        (-0.14, 0.36, 0.56, 1.15, -0.24),
        (0.14, 0.36, 0.56, 1.15, 0.24),
        (-0.22, 0.22, 0.42, 0.92, -0.62),
        (0.22, 0.22, 0.42, 0.92, 0.62),
    ]):
        cfin = make_fin_blade(f"HeadCrest_{idx}", [
            (1.30, z_off), (0.85, z_off + h_fin), (0.15, z_off + h_fin * 0.72), (-0.18, z_off + 0.12), (1.12, z_off - 0.06)
        ], thickness=0.035, mat=mat_crest)
        cfin.location = (sx, 0.0, 0.0)
        cfin.rotation_euler = (0, tilt, 0)
        cfin.parent = neck_head

    # Amber predatory eyes
    for s in (-1, 1):
        make_sphere(f"Eye_{s}", 0.075, scale=(0.8, 1.15, 0.95), loc=(s * 0.20, 1.38, 0.28),
                    mat=mat_eye, parent=neck_head)

    # Twin trailing neural queues (Tsaheylu whips)
    for s, qname in ((-1, "QueueL"), (1, "QueueR")):
        qpts = [
            Vector((s * 0.20, 1.12, 0.24)),
            Vector((s * 0.36, 0.32, 0.12)),
            Vector((s * 0.44, -0.42, 0.06)),
            Vector((s * 0.38, -1.08, 0.12)),
        ]
        q = r2.make_tube_mesh(qname, qpts, [0.048, 0.038, 0.028, 0.018], rings=8)
        q.data.materials.append(mat_queue)
        q.parent = neck_head

    # --- Sweeping Butterfly Pectoral Wings (WingL, WingR) ---
    for s, wname in ((-1, "WingL"), (1, "WingR")):
        wpivot = bpy.data.objects.new(wname, None)
        wpivot.location = (s * 0.40, 0.72, 0.18)
        r2.link_obj(wpivot)
        wpivot.parent = body

        # Muscular leading wing spar bone
        spar_pts = [
            Vector((0, 0.05, 0.0)),
            Vector((s * 1.4, 0.44, 0.24)),
            Vector((s * 3.1, 0.15, 0.30)),
            Vector((s * 4.75, -0.82, 0.22)),
        ]
        spar = r2.make_tube_mesh(f"{wname}Spar", spar_pts, [0.13, 0.09, 0.055, 0.025], rings=8)
        spar.data.materials.append(mat_body)
        spar.parent = wpivot

        # Translucent iridescent scalloped butterfly membrane
        mem = make_wing_membrane(f"{wname}Membrane", side=s, span=5.15, root_y=0.0, root_chord=2.35, sweep_back=1.42, tip_lift=0.22, mat=mat_wing)
        mem.parent = wpivot

    # --- Rear Pelvic Stabilizer Wings (PelvicL, PelvicR) ---
    for s, pname in ((-1, "PelvicL"), (1, "PelvicR")):
        ppivot = bpy.data.objects.new(pname, None)
        ppivot.location = (s * 0.30, -1.32, -0.04)
        r2.link_obj(ppivot)
        ppivot.parent = body

        pmem = make_wing_membrane(f"{pname}Membrane", side=s, span=2.15, root_y=0.0, root_chord=1.22, sweep_back=0.82, tip_lift=-0.06, mat=mat_wing)
        pmem.parent = ppivot

    # --- 3-Joint Swimming Propulsion Tail (TailSeg1 -> TailSeg2 -> TailFluke) ---
    tail1 = bpy.data.objects.new("TailSeg1", None)
    tail1.location = (0, -2.35, 0.05)
    r2.link_obj(tail1)
    tail1.parent = body
    t1_mesh = make_elliptic_loft("TailSeg1Mesh", [
        (Vector((0, 0.15, 0.0)), 0.21, 0.31),
        (Vector((0, -0.88, -0.02)), 0.16, 0.26),
        (Vector((0, -1.85, -0.05)), 0.12, 0.22),
    ], rings=10, mat=mat_body, uv_v_scale=0.45)
    t1_mesh.parent = tail1

    tail2 = bpy.data.objects.new("TailSeg2", None)
    tail2.location = (0, -1.78, -0.05)
    r2.link_obj(tail2)
    tail2.parent = tail1
    t2_mesh = make_elliptic_loft("TailSeg2Mesh", [
        (Vector((0, 0.12, 0.0)), 0.12, 0.21),
        (Vector((0, -0.95, -0.04)), 0.08, 0.15),
        (Vector((0, -1.82, -0.08)), 0.055, 0.12),
    ], rings=10, mat=mat_body, uv_v_scale=0.5)
    t2_mesh.parent = tail2

    tail_fluke = bpy.data.objects.new("TailFluke", None)
    tail_fluke.location = (0, -1.75, -0.08)
    r2.link_obj(tail_fluke)
    tail_fluke.parent = tail2
    # Iconic asymmetric flying-fish scythe caudal fin: LONG lower lobe dipping -1.35m INTO the water!
    fluke_mesh = make_fin_blade("TailFlukeBlade", [
        (0.18, 0.12),
        (-0.85, 0.88),     # shorter swept upper lobe
        (-0.55, 0.22),
        (-0.35, -0.18),
        (-1.25, -1.42),    # dramatic long lower propulsion lobe!
        (-0.48, -0.68),
        (0.16, -0.14),
    ], thickness=0.045, mat=mat_crest)
    fluke_mesh.parent = tail_fluke

    # --- Low-Profile Braided Saddle & Reins ---
    saddle = make_elliptic_loft("Saddle", [
        (Vector((0, 0.18, 0.56)), 0.42, 0.18),
        (Vector((0, 0.68, 0.60)), 0.46, 0.21),
        (Vector((0, 1.18, 0.58)), 0.36, 0.17),
    ], rings=10, mat=mat_saddle, uv_v_scale=0.7)
    saddle.parent = body

    # Neck collar + reins
    collar = r2.make_tube_mesh("NeckCollar", [
        Vector((math.cos(a) * 0.29, 2.02, 0.20 + math.sin(a) * 0.37))
        for a in [i / 12.0 * 2.0 * math.pi for i in range(13)]
    ], [0.04] * 13, rings=6, cap_start=False, cap_end=False)
    collar.data.materials.append(mat_saddle)
    collar.parent = body

    for s, rname in ((-1, "ReinL"), (1, "ReinR")):
        rpts = [
            Vector((s * 0.28, 2.02, 0.30)),
            Vector((s * 0.36, 1.55, 0.58)),
            Vector((s * 0.26, 1.05, 0.92)),
        ]
        rn = r2.make_tube_mesh(rname, rpts, [0.026, 0.024, 0.024], rings=6)
        rn.data.materials.append(mat_saddle)
        rn.parent = body

    # --- Full Articulated 3m Na'vi Warrior Rider ---
    rider_root = bpy.data.objects.new("RiderRoot", None)
    rider_root.location = (0, 0.72, 0.68)  # Three.js (0, +0.68, -0.72) right in saddle!
    r2.link_obj(rider_root)
    rider_root.parent = body

    # Legs hugging saddle flanks
    for s, lname in ((-1, "RiderLegL"), (1, "RiderLegR")):
        lpts = [
            Vector((s * 0.20, -0.04, 0.08)),
            Vector((s * 0.44, 0.26, -0.08)),
            Vector((s * 0.46, 0.05, -0.52)),
            Vector((s * 0.42, -0.10, -0.78)),
        ]
        leg = r2.make_tube_mesh(lname, lpts, [0.115, 0.095, 0.072, 0.058], rings=8)
        leg.data.materials.append(mat_navi)
        leg.parent = rider_root
        # Shin wrap
        make_cyl(f"{lname}Wrap", 0.074, 0.068, 0.24, segs=8, loc=(s * 0.45, -0.01, -0.56),
                 rot=(0.24, 0, 0), mat=mat_cloth, parent=rider_root)

    # Dynamic forward-leaning Torso pivot
    torso = bpy.data.objects.new("RiderTorso", None)
    torso.location = (0, 0.02, 0.14)
    torso.rotation_euler = (-0.28, 0, 0)  # athletic crouch leaning forward
    r2.link_obj(torso)
    torso.parent = rider_root

    t_mesh = make_elliptic_loft("RiderTorsoMesh", [
        (Vector((0, 0.0, 0.0)), 0.16, 0.14),
        (Vector((0, 0.0, 0.28)), 0.18, 0.14),
        (Vector((0, 0.0, 0.62)), 0.23, 0.16),
        (Vector((0, 0.0, 0.80)), 0.17, 0.12),
    ], rings=10, mat=mat_navi, uv_v_scale=1.0)
    # Wait: loft stations vary in Z, rotate vertically by constructing torso with tube mesh!
    bpy.data.objects.remove(t_mesh, do_unlink=True)

    torso_mesh = r2.make_tube_mesh("RiderTorsoMesh", [
        Vector((0, 0, 0.0)),
        Vector((0, 0.02, 0.28)),
        Vector((0, 0.05, 0.62)),
        Vector((0, 0.04, 0.78)),
    ], [0.165, 0.155, 0.215, 0.145], rings=10)
    torso_mesh.scale = (1.08, 0.78, 1.0)
    torso_mesh.data.materials.append(mat_navi)
    torso_mesh.parent = torso

    # Loincloth flaps & chest bandolier
    make_box("LoinBelt", (0.36, 0.26, 0.09), loc=(0, 0, 0.06), mat=mat_saddle, parent=torso)
    make_box("LoinFlapF", (0.18, 0.04, 0.36), loc=(0, 0.15, -0.14), rot=(0.25, 0, 0), mat=mat_cloth, parent=torso)
    make_box("LoinFlapB", (0.20, 0.04, 0.42), loc=(0, -0.16, -0.18), rot=(-0.32, 0, 0), mat=mat_cloth, parent=torso)
    make_box("Bandolier", (0.07, 0.28, 0.68), loc=(0.0, 0.03, 0.38), rot=(0, 0.58, 0), mat=mat_saddle, parent=torso)

    # Na'vi slender tail swinging behind rider
    rt_pts = [Vector((0, -0.14, 0.04)), Vector((0, -0.45, -0.18)), Vector((0, -0.82, -0.26))]
    r_tail = r2.make_tube_mesh("RiderTail", rt_pts, [0.038, 0.024, 0.015], rings=6)
    r_tail.data.materials.append(mat_navi)
    r_tail.parent = torso

    # Back Quiver with 3 spare feathered arrows + backup harpoon dart
    quiver = bpy.data.objects.new("Quiver", None)
    quiver.location = (-0.08, -0.18, 0.48)
    quiver.rotation_euler = (-0.18, -0.48, 0.12)
    r2.link_obj(quiver)
    quiver.parent = torso
    make_cyl("QuiverTube", 0.068, 0.082, 0.68, segs=8, mat=mat_saddle, parent=quiver)
    for k, ox in enumerate((-0.03, 0.0, 0.03)):
        make_cyl(f"SpareArrow_{k}", 0.010, 0.010, 0.28, segs=6, loc=(ox, 0.01, 0.42), mat=mat_wood, parent=quiver)
        make_box(f"SpareFletch_{k}", (0.04, 0.01, 0.09), loc=(ox, 0.01, 0.52), mat=mat_feather, parent=quiver)

    # --- RiderHead (hidden in FPV!) + pointed ears + topknot + TsaheyluBraid ---
    r_head = bpy.data.objects.new("RiderHead", None)
    r_head.location = (0, 0.05, 0.96)
    r2.link_obj(r_head)
    r_head.parent = torso

    make_sphere("Skull", 0.145, scale=(0.88, 1.06, 1.15), mat=mat_navi, parent=r_head)
    # Swept feline pointed ears
    for s in (-1, 1):
        make_cyl(f"Ear_{s}", 0.032, 0.008, 0.22, segs=6, loc=(s * 0.145, -0.02, 0.05),
                 rot=(-0.45, s * 1.18, 0), mat=mat_navi, parent=r_head)
        make_sphere(f"RiderEye_{s}", 0.026, loc=(s * 0.065, 0.125, 0.02), mat=mat_eye, parent=r_head)
    # Dark braided warrior hair + topknot
    make_sphere("HairCap", 0.148, scale=(0.94, 1.08, 0.92), loc=(0, -0.03, 0.06), mat=mat_hair, parent=r_head)
    make_cyl("Topknot", 0.065, 0.042, 0.22, segs=7, loc=(0, -0.10, 0.18), rot=(-0.65, 0, 0), mat=mat_hair, parent=r_head)
    # Tsaheylu neural braid curving toward Tsurak neck queue!
    bpts = [
        Vector((0.02, -0.12, -0.04)),
        Vector((0.18, -0.06, -0.22)),
        Vector((0.28, 0.28, -0.34)),
        Vector((0.36, 0.72, -0.44)),
    ]
    braid = r2.make_tube_mesh("TsaheyluBraid", bpts, [0.036, 0.030, 0.026, 0.022], rings=6)
    braid.data.materials.append(mat_hair)
    braid.parent = r_head

    # --- RiderArmL (rein hand / bow riser grip) ---
    arm_l = bpy.data.objects.new("RiderArmL", None)
    arm_l.location = (-0.23, 0.05, 0.66)
    r2.link_obj(arm_l)
    arm_l.parent = torso
    al_pts = [Vector((0, 0, 0)), Vector((-0.09, 0.22, -0.16)), Vector((-0.04, 0.56, -0.14))]
    al_mesh = r2.make_tube_mesh("ArmLMesh", al_pts, [0.072, 0.056, 0.048], rings=8)
    al_mesh.data.materials.append(mat_navi)
    al_mesh.parent = arm_l

    # --- RiderArmR (shoulder throwing/drawing arm carrying HeldSpear & HeldBow!) ---
    arm_r = bpy.data.objects.new("RiderArmR", None)
    arm_r.location = (0.23, 0.05, 0.66)
    r2.link_obj(arm_r)
    arm_r.parent = torso
    ar_pts = [Vector((0, 0, 0)), Vector((0.14, 0.14, 0.16)), Vector((0.12, 0.36, 0.30))]
    ar_mesh = r2.make_tube_mesh("ArmRMesh", ar_pts, [0.074, 0.058, 0.050], rings=8)
    ar_mesh.data.materials.append(mat_navi)
    ar_mesh.parent = arm_r

    # HeldSpear (2.85m barbed Na'vi War-Spear aimed forward along +Y!)
    held_spear = bpy.data.objects.new("HeldSpear", None)
    held_spear.location = (0.12, 0.34, 0.32)
    r2.link_obj(held_spear)
    held_spear.parent = arm_r
    make_cyl("SpearShaft", 0.024, 0.020, 2.55, segs=8, loc=(0, 0.25, 0), rot=(math.pi * 0.5, 0, 0), mat=mat_wood, parent=held_spear)
    make_cyl("SpearTip", 0.062, 0.005, 0.44, segs=6, loc=(0, 1.66, 0), rot=(-math.pi * 0.5, 0, 0), mat=mat_bone, parent=held_spear)
    make_box("SpearBarbL", (0.11, 0.18, 0.022), loc=(-0.06, 1.44, 0), rot=(0, 0, 0.52), mat=mat_bone, parent=held_spear)
    make_box("SpearBarbR", (0.11, 0.18, 0.022), loc=(0.06, 1.44, 0), rot=(0, 0, -0.52), mat=mat_bone, parent=held_spear)
    make_box("SpearFletch1", (0.16, 0.36, 0.015), loc=(0, -0.84, 0), mat=mat_feather, parent=held_spear)
    make_box("SpearFletch2", (0.015, 0.36, 0.16), loc=(0, -0.84, 0), mat=mat_feather, parent=held_spear)

    # HeldBow (1.8m recurve Na'vi heavy bow attached to ArmL/ArmR visual toggle)
    held_bow = bpy.data.objects.new("HeldBow", None)
    held_bow.location = (-0.02, 0.58, -0.02)
    r2.link_obj(held_bow)
    held_bow.parent = arm_l
    bow_pts = [
        Vector((0, -0.26, -0.88)),
        Vector((0, -0.08, -0.54)),
        Vector((0, 0.04, 0.0)),
        Vector((0, -0.08, 0.54)),
        Vector((0, -0.26, 0.88)),
    ]
    bow_arc = r2.make_tube_mesh("BowLimbs", bow_pts, [0.020, 0.032, 0.044, 0.032, 0.020], rings=6)
    bow_arc.data.materials.append(mat_wood)
    bow_arc.parent = held_bow
    make_cyl("BowString", 0.008, 0.008, 1.76, segs=5, loc=(0, -0.26, 0), mat=mat_bone, parent=held_bow)
    make_cyl("NockedArrow", 0.012, 0.012, 1.22, segs=6, loc=(0, 0.30, 0), rot=(math.pi * 0.5, 0, 0), mat=mat_wood, parent=held_bow)
    make_cyl("NockedTip", 0.030, 0.003, 0.16, segs=5, loc=(0, 0.94, 0), rot=(-math.pi * 0.5, 0, 0), mat=mat_feather, parent=held_bow)

    r2.export_glb([o for o in bpy.context.scene.objects], "skimwing_hero.glb")


# ==============================================================================
# 2. RDA WHALING BOATS + GUNNER + PROJECTILES
# ==============================================================================
def build_whaling_boats():
    r2.clear_scene()
    kit_root = bpy.data.objects.new("WhalingKit", None)
    r2.link_obj(kit_root)

    hull_alb = os.path.join(TEX_DIR, "rda_hull_albedo.jpg")
    hull_nrm = os.path.join(TEX_DIR, "rda_hull_normal.jpg")

    mat_hull = r2.make_pbr_mat(
        "RdaSteelHull", hull_alb, hull_nrm, None,
        roughness=0.50, metallic=0.45, normal_strength=1.2, tex_size=512,
    )
    mat_rubber = r2.make_pbr_mat("RdaRubber", base_color=(0.11, 0.13, 0.15, 1.0), roughness=0.72)
    mat_yellow = r2.make_pbr_mat("RdaHazardYellow", base_color=(0.88, 0.64, 0.08, 1.0), roughness=0.42, metallic=0.25)
    mat_dark = r2.make_pbr_mat("RdaGunMetal", base_color=(0.16, 0.18, 0.20, 1.0), roughness=0.38, metallic=0.75)
    mat_glass = r2.make_pbr_mat("RdaGlass", base_color=(0.10, 0.24, 0.30, 1.0), roughness=0.08, metallic=0.65, coat=0.9)
    mat_fuel = r2.make_pbr_mat(
        "FuelDrumRed", base_color=(0.84, 0.14, 0.10, 1.0), roughness=0.36, metallic=0.25,
        emission=(0.88, 0.18, 0.06), emission_strength=0.24,
    )
    mat_lamp = r2.make_pbr_mat(
        "FloodLamp", base_color=(1.0, 0.96, 0.85, 1.0), roughness=0.1,
        emission=(1.0, 0.94, 0.78), emission_strength=0.95,
    )
    mat_armor = r2.make_pbr_mat("MarineArmor", base_color=(0.24, 0.29, 0.25, 1.0), roughness=0.58, metallic=0.28)
    mat_visor = r2.make_pbr_mat(
        "GunnerVisor", base_color=(0.95, 0.48, 0.12, 1.0), roughness=0.15,
        emission=(0.95, 0.42, 0.10), emission_strength=0.42,
    )
    mat_wood = r2.make_pbr_mat("ProjWood", base_color=(0.40, 0.25, 0.13, 1.0), roughness=0.7)
    mat_bone = r2.make_pbr_mat("ProjBone", base_color=(0.95, 0.92, 0.82, 1.0), roughness=0.3)
    mat_feather = r2.make_pbr_mat(
        "ProjFeather", base_color=(0.16, 0.92, 0.95, 1.0), roughness=0.38,
        emission=(0.18, 0.88, 0.95), emission_strength=0.45, double_sided=True,
    )

    # --- PicadorSkiff (~9.6m x 3.6m fast RDA patrol/harpoon skiff) ---
    pic = bpy.data.objects.new("PicadorSkiff", None)
    pic.location = (0, 0, 0)
    r2.link_obj(pic)
    pic.parent = kit_root

    # Twin rubberized sponsons + flat steel deck
    for s in (-1, 1):
        sp = make_cyl(f"PicSponson_{s}", 0.56, 0.44, 8.8, segs=10, loc=(s * 1.48, 0.0, 0.22),
                      rot=(math.pi * 0.5, 0, 0), mat=mat_rubber, parent=pic)
        make_sphere(f"PicNose_{s}", 0.44, scale=(1.0, 1.9, 0.95), loc=(s * 1.48, 4.4, 0.34), mat=mat_rubber, parent=pic)
    make_box("PicDeck", (2.65, 8.2, 0.48), loc=(0, -0.1, 0.24), mat=mat_hull, parent=pic)
    make_box("PicBow", (2.35, 1.4, 0.56), loc=(0, 4.0, 0.55), rot=(0.24, 0, 0), mat=mat_yellow, parent=pic)
    # Console helm + windshield + grab bar
    make_box("PicConsole", (1.28, 1.35, 1.32), loc=(0, -0.35, 1.12), mat=mat_hull, parent=pic)
    make_box("PicWindshield", (1.22, 0.14, 0.58), loc=(0, 0.28, 1.92), rot=(-0.38, 0, 0), mat=mat_glass, parent=pic)
    make_box("PicRadar", (1.55, 0.24, 0.14), loc=(0, -0.65, 2.38), mat=mat_yellow, parent=pic)
    make_cyl("PicMastL", 0.055, 0.045, 1.15, segs=6, loc=(-0.56, -0.65, 1.85), mat=mat_dark, parent=pic)
    make_cyl("PicMastR", 0.055, 0.045, 1.15, segs=6, loc=(0.56, -0.65, 1.85), mat=mat_dark, parent=pic)
    make_box("PicSpotLamp", (0.45, 0.18, 0.20), loc=(0, -0.52, 2.48), mat=mat_lamp, parent=pic)
    # Weakpoint: EngineMesh (stern twin outboard!)
    eng = make_box("EngineMesh", (1.75, 0.92, 1.05), loc=(0, -4.38, 0.62), mat=mat_dark, parent=pic)
    make_box("EngineStripe", (1.78, 0.94, 0.20), loc=(0, -4.38, 0.95), mat=mat_yellow, parent=eng)
    # Weakpoint: FuelDrum (bright red aft drum!)
    make_cyl("FuelDrum", 0.44, 0.44, 1.25, segs=12, loc=(0.68, -2.55, 1.12), mat=mat_fuel, parent=pic)
    # Weakpoint: HarpoonGun (swivel bow mount)
    hgun = bpy.data.objects.new("HarpoonGun", None)
    hgun.location = (0, 2.95, 0.95)
    r2.link_obj(hgun)
    hgun.parent = pic
    make_cyl("PicGunPost", 0.18, 0.14, 0.92, segs=8, loc=(0, 0, 0.25), mat=mat_dark, parent=hgun)
    make_box("PicGunBody", (0.34, 1.95, 0.30), loc=(0, 0.55, 0.78), mat=mat_dark, parent=hgun)
    make_cyl("PicGunBarrel", 0.065, 0.048, 2.35, segs=8, loc=(0, 1.38, 0.80), rot=(math.pi * 0.5, 0, 0), mat=mat_yellow, parent=hgun)

    # --- MatadorGunboat (~18.5m x 6.4m armored whaling ship!) ---
    mat_boat = bpy.data.objects.new("MatadorGunboat", None)
    mat_boat.location = (24, 0, 0)
    r2.link_obj(mat_boat)
    mat_boat.parent = kit_root

    make_box("MatHullMain", (6.0, 15.6, 2.1), loc=(0, -0.8, 0.75), mat=mat_hull, parent=mat_boat)
    make_box("MatBow", (4.8, 4.4, 2.45), loc=(0, 7.6, 1.18), rot=(0.14, 0, 0), mat=mat_hull, parent=mat_boat)
    for s in (-1, 1):
        make_box(f"MatBumper_{s}", (0.68, 16.5, 0.72), loc=(s * 3.15, -0.4, 0.65), mat=mat_rubber, parent=mat_boat)
        make_box(f"MatRail_{s}", (0.14, 13.5, 0.92), loc=(s * 2.86, 0.4, 2.25), mat=mat_yellow, parent=mat_boat)
    # Armored wheelhouse & radar mast
    make_box("MatBridge", (4.6, 5.2, 2.85), loc=(0, -2.2, 3.15), mat=mat_hull, parent=mat_boat)
    make_box("MatBridgeGlass", (4.25, 0.25, 1.05), loc=(0, 0.42, 3.65), mat=mat_glass, parent=mat_boat)
    make_box("MatBridgeStripe", (4.72, 5.32, 0.34), loc=(0, -2.2, 2.15), mat=mat_yellow, parent=mat_boat)
    make_cyl("MatMast", 0.22, 0.14, 3.1, segs=8, loc=(0, -2.5, 5.85), mat=mat_dark, parent=mat_boat)
    make_box("MatRadarBar", (3.2, 0.28, 0.28), loc=(0, -2.5, 7.2), mat=mat_yellow, parent=mat_boat)
    make_box("MatFlood1", (0.72, 0.22, 0.34), loc=(-1.35, 0.35, 4.75), mat=mat_lamp, parent=mat_boat)
    make_box("MatFlood2", (0.72, 0.22, 0.34), loc=(1.35, 0.35, 4.75), mat=mat_lamp, parent=mat_boat)
    # Weakpoint: HarpoonTurret (massive foredeck railgun!)
    turret = bpy.data.objects.new("HarpoonTurret", None)
    turret.location = (0, 5.25, 2.25)
    r2.link_obj(turret)
    turret.parent = mat_boat
    make_cyl("TurretBase", 1.25, 1.02, 1.15, segs=12, loc=(0, 0, 0.42), mat=mat_dark, parent=turret)
    make_box("TurretShield", (2.1, 1.4, 1.25), loc=(0, 0.25, 1.25), mat=mat_yellow, parent=turret)
    make_cyl("TurretCannon", 0.22, 0.14, 4.2, segs=10, loc=(0, 2.1, 1.28), rot=(math.pi * 0.5, 0, 0), mat=mat_dark, parent=turret)
    # Weakpoint: 3 Aft FuelDrums cluster!
    for idx, (fx, fy) in enumerate([(-1.35, -6.2), (0.0, -6.4), (1.35, -6.2)]):
        make_cyl(f"FuelDrum_{idx}", 0.58, 0.58, 1.65, segs=12, loc=(fx, fy, 2.65), mat=mat_fuel, parent=mat_boat)
    # Weakpoint: EngineMesh (twin aft jet-stacks)
    meng = bpy.data.objects.new("EngineMesh", None)
    meng.location = (0, -8.85, 1.35)
    r2.link_obj(meng)
    meng.parent = mat_boat
    for s in (-1, 1):
        make_cyl(f"MatExhaust_{s}", 0.52, 0.42, 2.6, segs=10, loc=(s * 1.45, 0.4, 2.2), mat=mat_dark, parent=meng)
        make_box(f"MatThruster_{s}", (1.55, 1.4, 1.5), loc=(s * 1.55, -0.25, -0.3), mat=mat_dark, parent=meng)

    # --- RdaGunner (1.85m armored marine) ---
    gunner = bpy.data.objects.new("RdaGunner", None)
    gunner.location = (44, 0, 0)
    r2.link_obj(gunner)
    gunner.parent = kit_root
    make_box("GunnerLegL", (0.20, 0.22, 0.88), loc=(-0.15, 0, 0.44), mat=mat_armor, parent=gunner)
    make_box("GunnerLegR", (0.20, 0.22, 0.88), loc=(0.15, 0, 0.44), mat=mat_armor, parent=gunner)
    make_box("GunnerChest", (0.52, 0.34, 0.68), loc=(0, 0, 1.18), mat=mat_armor, parent=gunner)
    make_sphere("GunnerHelmet", 0.19, loc=(0, 0, 1.68), mat=mat_dark, parent=gunner)
    make_box("GunnerVisor", (0.26, 0.14, 0.10), loc=(0, 0.14, 1.68), mat=mat_visor, parent=gunner)
    make_box("GunnerRifle", (0.10, 0.95, 0.16), loc=(0.24, 0.42, 1.24), mat=mat_dark, parent=gunner)

    # --- Standalone Projectiles: ThrownSpear & ShotArrow ---
    tspear = bpy.data.objects.new("ThrownSpear", None)
    tspear.location = (50, 0, 0)
    r2.link_obj(tspear)
    tspear.parent = kit_root
    make_cyl("TSShaft", 0.032, 0.024, 2.55, segs=8, rot=(math.pi * 0.5, 0, 0), mat=mat_wood, parent=tspear)
    make_cyl("TSTip", 0.082, 0.006, 0.48, segs=6, loc=(0, 1.46, 0), rot=(-math.pi * 0.5, 0, 0), mat=mat_bone, parent=tspear)
    make_box("TSFletch1", (0.24, 0.46, 0.02), loc=(0, -1.04, 0), mat=mat_feather, parent=tspear)
    make_box("TSFletch2", (0.02, 0.46, 0.24), loc=(0, -1.04, 0), mat=mat_feather, parent=tspear)

    sarrow = bpy.data.objects.new("ShotArrow", None)
    sarrow.location = (54, 0, 0)
    r2.link_obj(sarrow)
    sarrow.parent = kit_root
    make_cyl("SAShaft", 0.020, 0.016, 1.38, segs=6, rot=(math.pi * 0.5, 0, 0), mat=mat_wood, parent=sarrow)
    make_cyl("SATip", 0.056, 0.004, 0.28, segs=5, loc=(0, 0.78, 0), rot=(-math.pi * 0.5, 0, 0), mat=mat_feather, parent=sarrow)
    make_box("SAFletch1", (0.16, 0.28, 0.015), loc=(0, -0.58, 0), mat=mat_feather, parent=sarrow)
    make_box("SAFletch2", (0.015, 0.28, 0.16), loc=(0, -0.58, 0), mat=mat_feather, parent=sarrow)

    r2.export_glb([o for o in bpy.context.scene.objects], "whaling_boats.glb")


# ==============================================================================
# 3. REEF FISH KIT (DartFish, MantleRay, RazorGar)
# ==============================================================================
def build_reef_fish_kit():
    r2.clear_scene()
    root = bpy.data.objects.new("FishKit", None)
    r2.link_obj(root)

    mat_dart = r2.make_pbr_mat(
        "DartFishMat", base_color=(0.14, 0.78, 0.96, 1.0), roughness=0.22, coat=0.65,
        emission=(0.08, 0.45, 0.62), emission_strength=0.22, double_sided=True,
    )
    mat_dart_fin = r2.make_pbr_mat(
        "DartFinMat", base_color=(0.98, 0.76, 0.16, 1.0), roughness=0.35, double_sided=True,
    )
    mat_ray = r2.make_pbr_mat(
        "MantleRayMat", base_color=(0.24, 0.46, 0.78, 1.0), roughness=0.34, coat=0.45,
        emission=(0.08, 0.26, 0.48), emission_strength=0.20, double_sided=True,
    )
    mat_gar = r2.make_pbr_mat(
        "RazorGarMat", base_color=(0.56, 0.88, 0.84, 1.0), roughness=0.24, metallic=0.32, coat=0.55,
        emission=(0.10, 0.36, 0.38), emission_strength=0.16, double_sided=True,
    )

    # DartFish (~0.98m glowing turquoise/gold reef fish)
    df = bpy.data.objects.new("DartFish", None)
    r2.link_obj(df)
    df.parent = root
    make_elliptic_loft("DFBody", [
        (Vector((0, -0.34, 0)), 0.06, 0.14),
        (Vector((0, 0.0, 0)), 0.14, 0.26),
        (Vector((0, 0.32, 0)), 0.10, 0.19),
        (Vector((0, 0.56, 0)), 0.02, 0.05),
    ], rings=10, mat=mat_dart, uv_v_scale=1.0).parent = df
    make_fin_blade("DFDorsal", [(0.18, 0.20), (-0.18, 0.36), (-0.28, 0.14)], thickness=0.02, mat=mat_dart_fin).parent = df
    dft = bpy.data.objects.new("Tail", None)
    dft.location = (0, -0.32, 0)
    r2.link_obj(dft)
    dft.parent = df
    make_fin_blade("DFTailBlade", [(0, 0), (-0.34, 0.28), (-0.16, 0), (-0.34, -0.28)], thickness=0.02, mat=mat_dart_fin).parent = dft

    # MantleRay (~2.0m graceful Pandoran spotted ray)
    mr = bpy.data.objects.new("MantleRay", None)
    mr.location = (4, 0, 0)
    r2.link_obj(mr)
    mr.parent = root
    make_elliptic_loft("MRBody", [
        (Vector((0, -0.68, 0)), 0.22, 0.10),
        (Vector((0, 0.0, 0)), 0.52, 0.18),
        (Vector((0, 0.58, 0)), 0.34, 0.12),
    ], rings=10, mat=mat_ray, uv_v_scale=1.0).parent = mr
    for s, wname in ((-1, "WingL"), (1, "WingR")):
        wp = bpy.data.objects.new(wname, None)
        wp.location = (s * 0.36, 0.05, 0)
        r2.link_obj(wp)
        wp.parent = mr
        wmesh = make_wing_membrane(f"MR{wname}", side=s, span=1.18, root_y=0.25, root_chord=1.05, sweep_back=0.58, tip_lift=0.04, mat=mat_ray)
        wmesh.parent = wp
    mrt = bpy.data.objects.new("Tail", None)
    mrt.location = (0, -0.64, 0)
    r2.link_obj(mrt)
    mrt.parent = mr
    make_cyl("MRTailRod", 0.045, 0.008, 1.45, segs=6, loc=(0, -0.72, 0), rot=(math.pi * 0.5, 0, 0), mat=mat_ray, parent=mrt)

    # RazorGar (~2.7m sleek jumping predator fish)
    rg = bpy.data.objects.new("RazorGar", None)
    rg.location = (10, 0, 0)
    r2.link_obj(rg)
    rg.parent = root
    make_elliptic_loft("RGBody", [
        (Vector((0, -1.05, 0)), 0.09, 0.16),
        (Vector((0, -0.25, 0)), 0.20, 0.28),
        (Vector((0, 0.58, 0)), 0.18, 0.24),
        (Vector((0, 1.15, 0)), 0.08, 0.11),
        (Vector((0, 1.58, 0)), 0.025, 0.032),
    ], rings=10, mat=mat_gar, uv_v_scale=0.6).parent = rg
    make_fin_blade("RGDorsal", [(0.15, 0.24), (-0.45, 0.52), (-0.78, 0.18)], thickness=0.025, mat=mat_dart_fin).parent = rg
    rgt = bpy.data.objects.new("Tail", None)
    rgt.location = (0, -1.02, 0)
    r2.link_obj(rgt)
    rgt.parent = rg
    make_fin_blade("RGTailBlade", [(0, 0.06), (-0.58, 0.44), (-0.28, 0), (-0.64, -0.48), (0, -0.06)], thickness=0.025, mat=mat_dart_fin).parent = rgt

    r2.export_glb([o for o in bpy.context.scene.objects], "reef_fish_kit.glb")


# ==============================================================================
# 4. SANDY CORAL ATOLL ISLANDS (coral_island_a.glb, coral_island_b.glb)
# ==============================================================================
def add_embedded_palm(parent, base_pos, height, curve_x, curve_y, seed, mat_trunk, mat_frond):
    rng = random.Random(seed)
    t_pts, t_rads = [], []
    for i in range(6):
        t = i / 5.0
        t_pts.append(base_pos + Vector((math.sin(t * 1.4) * curve_x * t, math.sin(t * 1.1) * curve_y * t, t * height)))
        t_rads.append(max(0.18, 0.44 * (1.0 - t * 0.56)))
    tr = r2.make_tube_mesh(f"IPalmTrunk_{seed}", t_pts, t_rads, rings=6, uv_v_scale=0.6)
    tr.data.materials.append(mat_trunk)
    tr.parent = parent

    crown = t_pts[-1]
    for i in range(9):
        ang = (i / 9.0) * 2.0 * math.pi + rng.uniform(-0.22, 0.22)
        flen = rng.uniform(3.6, 5.2)
        lift = rng.uniform(1.1, 2.2)
        droop = rng.uniform(1.8, 2.8)
        dx, dy = math.cos(ang), math.sin(ang)
        rx, ry = -dy, dx
        bm = bmesh.new()
        rows = []
        for s in range(5):
            u = s / 4.0
            c = crown + Vector((dx * u * flen, dy * u * flen, math.sin(u * math.pi * 0.65) * lift - (u ** 2.0) * droop))
            w = math.sin(u * math.pi) * 0.85
            rows.append((
                bm.verts.new(c + Vector((rx * w, ry * w, -w * 0.16))),
                bm.verts.new(c + Vector((0, 0, w * 0.08))),
                bm.verts.new(c + Vector((-rx * w, -ry * w, -w * 0.16))),
            ))
        for s in range(4):
            a0, a1, a2 = rows[s]
            b0, b1, b2 = rows[s + 1]
            bm.faces.new((a0, a1, b1, b0)).smooth = True
            bm.faces.new((a1, a2, b2, b1)).smooth = True
        mesh = bpy.data.meshes.new(f"IPalmFrond_{seed}_{i}")
        bm.to_mesh(mesh)
        bm.free()
        fo = bpy.data.objects.new(f"IPalmFrond_{seed}_{i}", mesh)
        fo.data.materials.append(mat_frond)
        r2.link_obj(fo)
        r2.set_smooth(fo)
        fo.parent = parent


def build_coral_island(out_name, cliff_bundle, seed=11, beach_r=19.0, cliff_h=17.5):
    r2.clear_scene()
    rng = random.Random(seed)
    root = bpy.data.objects.new(out_name.replace(".glb", ""), None)
    r2.link_obj(root)

    sand_alb = os.path.join(TEX_DIR, "coast_sand_albedo.jpg")
    sand_nrm = os.path.join(TEX_DIR, "coast_sand_normal.jpg")
    sand_rgh = os.path.join(TEX_DIR, "coast_sand_rough.jpg")
    cl_alb, cl_nrm, cl_rgh = r2.find_ph_tex(cliff_bundle)
    lth_alb = os.path.join(TEX_DIR, "woven_leather_albedo.jpg")

    mat_sand = r2.make_pbr_mat(
        f"IslandSand_{seed}", sand_alb, sand_nrm, sand_rgh,
        roughness=0.84, normal_strength=0.85, tint=(1.0, 0.94, 0.82, 0.35), tex_size=512,
    )
    mat_cliff = r2.make_pbr_mat(
        f"IslandCliff_{seed}", cl_alb, cl_nrm, cl_rgh,
        base_color=(0.56, 0.52, 0.44, 1.0), roughness=0.88, normal_strength=1.25,
        tint=(0.94, 0.88, 0.78, 0.38), tex_size=512,
    )
    mat_jungle = r2.make_pbr_mat(
        f"IslandJungle_{seed}", base_color=(0.15, 0.33, 0.12, 1.0), roughness=0.68, double_sided=True,
    )
    mat_frond = r2.make_pbr_mat(
        f"IslandFrond_{seed}", base_color=(0.20, 0.42, 0.15, 1.0), roughness=0.50, coat=0.18, double_sided=True,
    )
    mat_trunk = r2.make_pbr_mat(
        f"IslandTrunk_{seed}", lth_alb, None, None, roughness=0.88, tint=(0.76, 0.66, 0.50, 0.45), tex_size=256,
    )

    # 1. Wide gentle sloping golden-white coral sand beach apron (-5.5m underwater -> +2.1m berm!)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    rings_n, segs_n = 6, 20
    radii_z = [
        (beach_r * 1.18, -5.5),
        (beach_r * 0.96, -2.0),
        (beach_r * 0.78, 0.35),
        (beach_r * 0.60, 1.45),
        (beach_r * 0.38, 2.25),
        (beach_r * 0.12, 2.65),
    ]
    rows = []
    for ri, (rad, z) in enumerate(radii_z):
        row = []
        for si in range(segs_n):
            a = (si / float(segs_n)) * 2.0 * math.pi
            lobe = 1.0 + 0.16 * math.sin(a * 3.0 + seed) + 0.09 * math.cos(a * 5.0 - seed * 0.7)
            r = rad * lobe
            row.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, z + rng.uniform(-0.14, 0.14))))
        rows.append(row)
    for ri in range(rings_n - 1):
        for si in range(segs_n):
            sn = (si + 1) % segs_n
            f = bm.faces.new((rows[ri][si], rows[ri][sn], rows[ri + 1][sn], rows[ri + 1][si]))
            f.smooth = True
            for lp in f.loops:
                lp[uv].uv = (lp.vert.co.x * 0.12, lp.vert.co.y * 0.12)
    top_c = bm.verts.new((0, 0, 2.8))
    for si in range(segs_n):
        sn = (si + 1) % segs_n
        bm.faces.new((rows[-1][si], rows[-1][sn], top_c)).smooth = True
    sm = bpy.data.meshes.new("BeachApron")
    bm.to_mesh(sm)
    bm.free()
    sand_obj = bpy.data.objects.new("BeachApron", sm)
    sand_obj.data.materials.append(mat_sand)
    r2.link_obj(sand_obj)
    r2.set_smooth(sand_obj)
    sand_obj.parent = root

    # 2. Terraced volcanic-limestone cliff massif rising from center of beach (+0.8m -> +cliff_h)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    crings = [
        (beach_r * 0.44, 0.8),
        (beach_r * 0.40, cliff_h * 0.34),
        (beach_r * 0.34, cliff_h * 0.62),
        (beach_r * 0.28, cliff_h * 0.86),
        (beach_r * 0.16, cliff_h),
    ]
    crows = []
    for ri, (rad, z) in enumerate(crings):
        row = []
        for si in range(16):
            a = (si / 16.0) * 2.0 * math.pi
            lobe = 1.0 + 0.20 * math.sin(a * 4.0 + seed * 1.3) + 0.11 * math.cos(a * 6.0 - ri * 0.8)
            r = rad * lobe
            ox = math.sin(ri * 0.6 + seed) * 1.1
            row.append(bm.verts.new((math.cos(a) * r + ox, math.sin(a) * r, z + rng.uniform(-0.4, 0.45))))
        crows.append(row)
    for ri in range(len(crings) - 1):
        for si in range(16):
            sn = (si + 1) % 16
            f = bm.faces.new((crows[ri][si], crows[ri][sn], crows[ri + 1][sn], crows[ri + 1][si]))
            f.smooth = True
            for lp in f.loops:
                lp[uv].uv = (math.atan2(lp.vert.co.y, lp.vert.co.x) / math.pi * 2.2, lp.vert.co.z * 0.10)
    cc = bm.verts.new((math.sin(seed) * 0.8, 0, cliff_h + 0.9))
    for si in range(16):
        sn = (si + 1) % 16
        bm.faces.new((crows[-1][si], crows[-1][sn], cc)).smooth = True
    cm = bpy.data.meshes.new("CliffMassif")
    bm.to_mesh(cm)
    bm.free()
    cliff_obj = bpy.data.objects.new("CliffMassif", cm)
    cliff_obj.data.materials.append(mat_cliff)
    r2.link_obj(cliff_obj)
    r2.set_smooth(cliff_obj)
    cliff_obj.parent = root

    # 3. Lush layered emerald jungle canopy tufts on cliff crest & lower terrace
    for idx in range(7):
        ang = idx * 0.95 + seed
        rad = rng.uniform(0.6, beach_r * 0.24) if idx < 4 else rng.uniform(beach_r * 0.22, beach_r * 0.36)
        cz = cliff_h * rng.uniform(0.86, 1.03) if idx < 4 else rng.uniform(2.8, 5.2)
        make_sphere(
            f"JungleCanopy_{idx}",
            rng.uniform(2.4, 3.8),
            scale=(1.25, 1.15, 0.56),
            segs=9, rings=6,
            loc=(math.cos(ang) * rad, math.sin(ang) * rad, cz),
            mat=mat_jungle,
            parent=root,
        )

    # 4. Integrated leaning tropical palms right along the golden sand beach & cliff shoulder!
    palm_spots = [
        (beach_r * 0.54, 0.6, 1.25, 10.5, 2.2, 0.8),
        (-beach_r * 0.48, beach_r * 0.24, 1.30, 11.4, -2.1, 1.3),
        (beach_r * 0.14, -beach_r * 0.52, 1.20, 9.8, 1.4, -2.0),
        (0.5, 0.8, cliff_h * 0.92, 8.2, 1.6, 1.1),
    ]
    for pi, (px, py, pz, ph, cx, cy) in enumerate(palm_spots):
        add_embedded_palm(root, Vector((px, py, pz)), ph, cx, cy, seed * 17 + pi, mat_trunk, mat_frond)

    r2.export_glb([o for o in bpy.context.scene.objects], out_name)


def main():
    print("=== Building AWA'ATLU v2 Hunting Assets ===")
    build_skimwing_hero()
    build_whaling_boats()
    build_reef_fish_kit()
    build_coral_island("coral_island_a.glb", "coastal_cliff_04", seed=11, beach_r=19.0, cliff_h=18.0)
    build_coral_island("coral_island_b.glb", "coastal_cliff_02", seed=29, beach_r=17.5, cliff_h=14.0)
    print("=== ALL V2 MODELS EXPORTED ===")


if __name__ == "__main__":
    main()
