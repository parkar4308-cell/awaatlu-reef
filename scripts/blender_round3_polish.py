"""
Round 3 Blender 4.0.2 polish pass for AWA'ATLU: Reef of the Pandoran Tide.
- Builds lush sculpted tropical Pandoran palms (palm_pandora_a.glb, palm_pandora_b.glb)
  with curved segmented trunks and 14 sweeping double-sided emerald fronds.
- Brightens sea_stack_a.glb / sea_stack_b.glb volcanic stone strata so Poly Haven
  normal/diffuse detail shines cleanly instead of crushing black.
- Deepens sea_arch_pandora.glb moss crowns to natural jungle olive.
- Re-exports skimwing_hero.glb & reef_kit.glb picking up warm golden-hemp
  woven_leather_albedo.jpg (no burgundy tint!).
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector

# Reuse helpers from Round 2 script
import sys
sys.path.insert(0, os.path.dirname(__file__))
import blender_round2_upgrade as r2

ROOT = r2.ROOT
TEX_DIR = r2.TEX_DIR
OUT_DIR = r2.OUT_DIR


def build_palm_pandora(out_name, seed=7, height=11.5, curve_x=1.8, curve_y=0.9):
    r2.clear_scene()
    rng = random.Random(seed)
    root = bpy.data.objects.new(out_name.replace(".glb", ""), None)
    r2.link_obj(root)

    lth_alb = os.path.join(TEX_DIR, "woven_leather_albedo.jpg")
    lth_nrm = os.path.join(TEX_DIR, "woven_leather_normal.jpg")
    lth_rgh = os.path.join(TEX_DIR, "woven_leather_rough.jpg")

    mat_trunk = r2.make_pbr_mat(
        f"PalmTrunk_{seed}", lth_alb, lth_nrm, lth_rgh,
        roughness=0.88, normal_strength=1.2, tint=(0.82, 0.72, 0.58, 0.45), tex_size=512,
    )
    mat_frond = r2.make_pbr_mat(
        f"PalmFrond_{seed}", None, None, None,
        base_color=(0.18, 0.36, 0.14, 1.0), roughness=0.52, coat=0.18, double_sided=True,
    )
    mat_frond_lit = r2.make_pbr_mat(
        f"PalmFrondLit_{seed}", None, None, None,
        base_color=(0.25, 0.44, 0.16, 1.0), roughness=0.46, coat=0.22, double_sided=True,
    )

    # Gracefully curved ringed trunk
    segs = 9
    t_pts, t_rads = [], []
    for i in range(segs):
        t = i / float(segs - 1)
        x = math.sin(t * 1.45) * curve_x * t
        y = math.sin(t * 1.1) * curve_y * t
        z = t * height
        t_pts.append(Vector((x, y, z)))
        rad = 0.42 * (1.0 - t * 0.58) + (0.04 if i % 2 == 0 else -0.02)
        t_rads.append(max(0.16, rad))

    trunk = r2.make_tube_mesh("PalmTrunk", t_pts, t_rads, rings=8, uv_v_scale=0.55)
    trunk.data.materials.append(mat_trunk)
    trunk.parent = root

    crown = t_pts[-1]
    # 14 sweeping arched emerald palm fronds across upper & lower tiers
    n_fronds = 14
    for i in range(n_fronds):
        tier = 0 if i < 6 else 1
        ang = (i / (6.0 if tier == 0 else 8.0)) * 2.0 * math.pi + tier * 0.42 + rng.uniform(-0.18, 0.18)
        flen = rng.uniform(3.8, 5.2) if tier == 0 else rng.uniform(4.4, 5.8)
        lift = rng.uniform(1.8, 2.7) if tier == 0 else rng.uniform(0.6, 1.4)
        droop = rng.uniform(1.0, 1.8) if tier == 0 else rng.uniform(2.1, 3.0)
        dx, dy = math.cos(ang), math.sin(ang)
        rx, ry = -dy, dx  # side perpendicular vector

        bm = bmesh.new()
        steps = 7
        rows = []
        for s in range(steps):
            u = s / float(steps - 1)
            dist = u * flen
            z = math.sin(u * math.pi * 0.68) * lift - (u ** 2.1) * droop
            w = math.sin(u * math.pi) * (0.68 if tier == 0 else 0.78)
            center = crown + Vector((dx * dist, dy * dist, z))
            v_left = bm.verts.new(center + Vector((rx * w, ry * w, -w * 0.18)))
            v_mid = bm.verts.new(center + Vector((0, 0, w * 0.08)))
            v_right = bm.verts.new(center + Vector((-rx * w, -ry * w, -w * 0.18)))
            rows.append((v_left, v_mid, v_right))

        for s in range(steps - 1):
            a0, a1, a2 = rows[s]
            b0, b1, b2 = rows[s + 1]
            f1 = bm.faces.new((a0, a1, b1, b0))
            f2 = bm.faces.new((a1, a2, b2, b1))
            f1.smooth = True
            f2.smooth = True

        mesh = bpy.data.meshes.new(f"Frond_{i}")
        bm.to_mesh(mesh)
        bm.free()
        fr = bpy.data.objects.new(f"Frond_{i}", mesh)
        fr.data.materials.append(mat_frond_lit if tier == 0 else mat_frond)
        r2.link_obj(fr)
        r2.set_smooth(fr)
        fr.parent = root

    r2.export_glb([o for o in bpy.context.scene.objects], out_name)


def build_sea_stack_bright(out_name, bundle, seed, base_r=10.0, height=35.0, twist=0.35):
    r2.clear_scene()
    rng = random.Random(seed)
    alb, nrm, rgh = r2.find_ph_tex(bundle)
    mat_rock = r2.make_pbr_mat(
        f"VolcanicStack_{seed}", alb, nrm, rgh,
        base_color=(0.48, 0.46, 0.42, 1.0), roughness=0.88, normal_strength=1.35,
        tint=(1.0, 1.0, 0.96, 0.22), tex_size=768,
    )
    mat_moss = r2.make_pbr_mat(
        f"StackMoss_{seed}", None, None, None,
        base_color=(0.14, 0.26, 0.11, 1.0), roughness=0.94,
    )
    mat_vine = r2.make_pbr_mat(
        f"StackVine_{seed}", None, None, None,
        base_color=(0.13, 0.24, 0.10, 1.0), roughness=0.88, double_sided=True,
    )

    root = bpy.data.objects.new(out_name.replace(".glb", ""), None)
    r2.link_obj(root)

    bm = bmesh.new()
    rings_v, segs = 18, 20
    grid = []
    for i in range(rings_v):
        t = i / float(rings_v - 1)
        z = t * height
        profile = 1.18 * (1.0 - t) ** 1.6 + 0.72 * math.sin(t * math.pi * 0.92) + 0.48 * t
        if t > 0.88:
            profile *= 1.0 - (t - 0.88) * 2.2
        cx = math.sin(t * 2.4 + seed) * 1.15
        cy = math.cos(t * 1.9 + seed) * 0.85
        row = []
        for j in range(segs):
            ang = 2.0 * math.pi * j / segs + t * twist
            ridge = (
                math.sin(ang * 3.0 + seed * 1.3) * 0.18
                + math.cos(ang * 5.0 - t * 6.5) * 0.13
                + math.sin(t * 16.0 + ang * 2.0) * 0.08
                + math.sin(t * 29.0) * 0.05
            )
            r = base_r * max(0.32, profile * (1.0 + ridge))
            row.append(bm.verts.new(Vector((cx + math.cos(ang) * r, cy + math.sin(ang) * r, z))))
        grid.append(row)

    for i in range(rings_v - 1):
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((grid[i][j], grid[i][jn], grid[i + 1][jn], grid[i + 1][j])).smooth = True

    cb = bm.verts.new(Vector((0, 0, 0)))
    for j in range(segs):
        bm.faces.new((cb, grid[0][(j + 1) % segs], grid[0][j])).smooth = True
    ct = bm.verts.new(Vector((math.sin(2.4 + seed) * 1.15, math.cos(1.9 + seed) * 0.85, height + 0.6)))
    for j in range(segs):
        bm.faces.new((ct, grid[-1][j], grid[-1][(j + 1) % segs])).smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("SeaStackMesh")
    bm.to_mesh(mesh)
    bm.free()
    spire = bpy.data.objects.new("SeaStackSpire", mesh)
    r2.link_obj(spire)
    r2.box_uv_project(spire, 0.095)
    spire.data.materials.append(mat_rock)
    r2.set_smooth(spire)
    spire.parent = root

    top_x, top_y = math.sin(2.4 + seed) * 1.15, math.cos(1.9 + seed) * 0.85
    for k in range(5):
        ang = k * (2.0 * math.pi / 5.0) + rng.uniform(-0.3, 0.3)
        rr = rng.uniform(0.0, base_r * 0.35) if k > 0 else 0.0
        pz = height - (0.35 if k == 0 else rng.uniform(0.6, 2.2))
        bpy.ops.mesh.primitive_ico_sphere_add(
            subdivisions=2, radius=rng.uniform(2.6, 3.8) if k == 0 else rng.uniform(1.8, 2.8),
            location=(top_x + math.cos(ang) * rr, top_y + math.sin(ang) * rr, pz),
        )
        cap = bpy.context.active_object
        cap.name = f"MossCap_{k}"
        cap.scale = (1.35, 1.25, 0.38)
        cap.data.materials.append(mat_moss)
        r2.set_smooth(cap)
        cap.parent = root

    for k in range(3):
        ang = rng.uniform(0, 2.0 * math.pi)
        tz = rng.uniform(0.45, 0.72)
        sr = base_r * 0.78
        bpy.ops.mesh.primitive_ico_sphere_add(
            subdivisions=2, radius=rng.uniform(2.0, 2.9),
            location=(math.cos(ang) * sr, math.sin(ang) * sr, tz * height),
        )
        sh = bpy.context.active_object
        sh.name = f"MossLedge_{k}"
        sh.scale = (1.3, 1.2, 0.40)
        sh.data.materials.append(mat_moss)
        r2.set_smooth(sh)
        sh.parent = root

    for k in range(7):
        ang = rng.uniform(0, 2.0 * math.pi)
        vr = base_r * 0.60
        base = Vector((top_x + math.cos(ang) * vr, top_y + math.sin(ang) * vr, height - 1.4))
        vl = rng.uniform(4.5, 10.5)
        vp = [base, base + Vector((math.cos(ang) * 0.4, math.sin(ang) * 0.4, -vl * 0.5)), base + Vector((math.cos(ang) * 0.7, math.sin(ang) * 0.7, -vl))]
        vine = r2.make_tube_mesh(f"StackVine_{k}", vp, [0.16, 0.10, 0.03], rings=5)
        vine.data.materials.append(mat_vine)
        vine.parent = root

    r2.export_glb([o for o in bpy.context.scene.objects], out_name)


def build_sea_arch_r3():
    r2.clear_scene()
    root = bpy.data.objects.new("SeaArchRoot", None)
    r2.link_obj(root)
    alb, nrm, rgh = r2.find_ph_tex("coastal_cliff_04")
    mat_arch = r2.make_pbr_mat(
        "ArchVolcanicMoss", alb, nrm, rgh,
        base_color=(0.46, 0.44, 0.40, 1.0), roughness=0.88, normal_strength=1.25,
        tint=(0.96, 0.96, 0.92, 0.22), tex_size=768,
    )
    mat_moss = r2.make_pbr_mat(
        "ArchMossCrown", None, None, None,
        base_color=(0.14, 0.24, 0.11, 1.0), roughness=0.94,
    )
    mat_vine = r2.make_pbr_mat(
        "ArchVines", None, None, None,
        base_color=(0.13, 0.22, 0.10, 1.0), roughness=0.88, double_sided=True,
    )

    rng = random.Random(42)
    n_seg = 30
    pts, radii = [], []
    span, height = 36.0, 31.0
    for i in range(n_seg):
        t = i / float(n_seg - 1)
        ang = math.pi * (1.0 - t)
        x = math.cos(ang) * span
        z = math.sin(ang) * height - 6.0 + math.sin(t * 9.0) * 1.1
        y = math.sin(t * 6.0) * 2.2
        pts.append(Vector((x, y, z)))
        edge = abs(t - 0.5) * 2.0
        radii.append((5.2 + edge * 5.8 + rng.uniform(-0.8, 0.9), 3.8 + edge * 4.5 + rng.uniform(-0.5, 0.7)))

    arch = r2.make_tube_mesh("SeaArchBody", pts, radii, rings=16, uv_v_scale=0.065)
    for v in arch.data.vertices:
        n1 = math.sin(v.co.x * 0.22 + v.co.z * 0.35) * math.cos(v.co.y * 0.28)
        n2 = math.sin(v.co.x * 0.65 - v.co.y * 0.55 + v.co.z * 0.52)
        strata = math.sin(v.co.z * 0.85) * 0.45
        v.co += v.normal * (n1 * 1.35 + n2 * 0.55 + strata)
    arch.data.update()
    arch.data.materials.append(mat_arch)
    r2.set_smooth(arch)
    arch.parent = root

    for idx in range(7, 23, 2):
        p = pts[idx] + Vector((0, rng.uniform(-1.5, 1.5), radii[idx][1] * 0.82))
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=rng.uniform(2.5, 4.0), location=p)
        cap = bpy.context.active_object
        cap.name = f"ArchMoss_{idx}"
        cap.scale = (1.5, 1.2, 0.36)
        cap.data.materials.append(mat_moss)
        r2.set_smooth(cap)
        cap.parent = root

    for idx in range(9, 22):
        if rng.random() < 0.28:
            continue
        base = pts[idx] + Vector((rng.uniform(-1.2, 1.2), rng.uniform(-1.8, 1.8), -radii[idx][1] * 0.65))
        length = rng.uniform(3.5, 9.5)
        vp = [base, base + Vector((rng.uniform(-0.4, 0.4), rng.uniform(-0.3, 0.3), -length * 0.5)), base + Vector((rng.uniform(-0.7, 0.7), rng.uniform(-0.5, 0.5), -length))]
        vine = r2.make_tube_mesh(f"ArchVine_{idx}", vp, [0.18, 0.11, 0.04], rings=5)
        vine.data.materials.append(mat_vine)
        vine.parent = root

    r2.export_glb([o for o in bpy.context.scene.objects], "sea_arch_pandora.glb")


def main():
    print("=== AWA'ATLU Round 3 Blender Polish ===")
    build_palm_pandora("palm_pandora_a.glb", seed=7, height=11.5, curve_x=1.8, curve_y=0.9)
    build_palm_pandora("palm_pandora_b.glb", seed=23, height=9.8, curve_x=-1.4, curve_y=1.3)
    build_sea_stack_bright("sea_stack_a.glb", "coastal_cliff_04", seed=17, base_r=10.0, height=35.0, twist=0.35)
    build_sea_stack_bright("sea_stack_b.glb", "coastal_cliff_02", seed=41, base_r=9.2, height=31.0, twist=-0.42)
    build_sea_arch_r3()
    # Re-export skimwing_hero & reef_kit picking up the new warm golden-hemp woven_leather_albedo.jpg!
    r2.build_skimwing_hero_r2()
    r2.build_reef_kit_r2()
    print("=== ROUND3_BLENDER_DONE ===")


if __name__ == "__main__":
    main()
