"""
Round 2 Blender 4.0.2 upgrade script for AWA'ATLU: Reef of the Pandoran Tide.
1. Replaces flat open-bottom Poly Haven cliff scans with two closed, solid,
   towering Pandoran volcanic sea-stack spires (sea_stack_a.glb, sea_stack_b.glb)
   UV-mapped with real Poly Haven coastal_cliff_04 / coastal_cliff_02 1K PBR maps,
   emerald moss crowns, and hanging tropical vines.
2. Upgrades skimwing_hero.glb:
   - Sleek low-profile braided leather saddle hugging the torso closely
   - Rich dark woven hemp reins & neck collar (woven_leather_*.jpg)
   - Deeper Metkayina teal rider forearms with tapered wrists & curled gripping fingers
   - Slightly more forward-swept translucent veined wingtips framing FPV view
3. Upgrades reef_kit.glb:
   - Rich dark weathered driftwood & braided cord on GateArch (woven_leather_*.jpg)
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PH_DIR = os.path.join(ROOT, "assets_src", "polyhaven")
TEX_DIR = os.path.join(ROOT, "public", "textures")
OUT_DIR = os.path.join(ROOT, "public", "models")


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def link_obj(obj):
    col = bpy.context.scene.collection
    if obj.name not in col.objects:
        col.objects.link(obj)
    return obj


def set_smooth(obj):
    if obj.type != "MESH":
        return
    m = obj.data
    n = len(m.polygons)
    if n > 0:
        m.polygons.foreach_set("use_smooth", [True] * n)
    m.update()


def load_image_cached(path, colorspace="sRGB", max_size=768):
    if not path or not os.path.exists(path):
        return None
    name = os.path.basename(path)
    img = bpy.data.images.get(name)
    if img is None:
        img = bpy.data.images.load(path)
        img.name = name
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    w, h = img.size[0], img.size[1]
    if max(w, h) > max_size and w > 0 and h > 0:
        r = max_size / float(max(w, h))
        img.scale(max(64, int(w * r)), max(64, int(h * r)))
    try:
        img.pack()
    except Exception:
        pass
    return img


def find_ph_tex(bundle):
    tdir = os.path.join(PH_DIR, bundle, "textures")
    alb = nrm = rgh = None
    if os.path.isdir(tdir):
        for fn in os.listdir(tdir):
            lf = fn.lower()
            p = os.path.join(tdir, fn)
            if "diff" in lf or "col" in lf or "albedo" in lf:
                alb = p
            elif "nor" in lf:
                nrm = p
            elif "rough" in lf or "arm" in lf:
                rgh = p
    return alb, nrm, rgh


def make_pbr_mat(
    name,
    albedo_path=None,
    normal_path=None,
    rough_path=None,
    base_color=(0.3, 0.5, 0.5, 1.0),
    roughness=0.5,
    metallic=0.0,
    coat=0.0,
    emission=None,
    emission_strength=0.0,
    normal_strength=1.0,
    tint=None,
    double_sided=False,
    alpha=1.0,
    tex_size=768,
):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    if double_sided:
        mat.use_backface_culling = False
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if alpha < 0.999 and "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"

    if albedo_path and os.path.exists(albedo_path):
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = load_image_cached(albedo_path, "sRGB", tex_size)
        if tint is not None:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = tint[3] if len(tint) > 3 else 0.65
            mix.inputs[7].default_value = (tint[0], tint[1], tint[2], 1.0)
            nt.links.new(tex.outputs["Color"], mix.inputs[6])
            nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
        else:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if rough_path and os.path.exists(rough_path):
        tex_r = nt.nodes.new("ShaderNodeTexImage")
        tex_r.image = load_image_cached(rough_path, "Non-Color", tex_size)
        nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    if normal_path and os.path.exists(normal_path):
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = load_image_cached(normal_path, "Non-Color", tex_size)
        nrm = nt.nodes.new("ShaderNodeNormalMap")
        nrm.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_n.outputs["Color"], nrm.inputs["Color"])
        nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])

    if emission is not None and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def make_tube_mesh(name, points, radii, rings=12, cap_start=True, cap_end=True, uv_v_scale=0.5):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    ring_verts = []
    n_pts = len(points)
    prev_up = Vector((0, 0, 1))
    dist = 0.0
    dists = [0.0]
    for i in range(1, n_pts):
        dist += (points[i] - points[i - 1]).length
        dists.append(dist)

    for i, p in enumerate(points):
        if i == 0:
            tangent = (points[1] - points[0]).normalized()
        elif i == n_pts - 1:
            tangent = (points[-1] - points[-2]).normalized()
        else:
            tangent = (points[i + 1] - points[i - 1]).normalized()
        if tangent.length < 1e-6:
            tangent = Vector((0, 1, 0))
        right = tangent.cross(prev_up)
        if right.length < 1e-4:
            alt = Vector((1, 0, 0)) if abs(tangent.x) < 0.8 else Vector((0, 1, 0))
            right = tangent.cross(alt)
        right.normalize()
        up = right.cross(tangent).normalized()
        prev_up = up

        r = radii[i]
        rx, rz = (r[0], r[1]) if isinstance(r, (tuple, list)) else (r, r)
        row = []
        for j in range(rings):
            ang = 2.0 * math.pi * j / rings
            pos = p + right * (math.cos(ang) * rx) + up * (math.sin(ang) * rz)
            row.append(bm.verts.new(pos))
        ring_verts.append(row)

    for i in range(n_pts - 1):
        v0 = dists[i] * uv_v_scale
        v1 = dists[i + 1] * uv_v_scale
        for j in range(rings):
            jn = (j + 1) % rings
            u0 = j / float(rings)
            u1 = (j + 1) / float(rings)
            f = bm.faces.new((ring_verts[i][j], ring_verts[i][jn], ring_verts[i + 1][jn], ring_verts[i + 1][j]))
            f.smooth = True
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)

    if cap_start:
        c = bm.verts.new(points[0])
        for j in range(rings):
            jn = (j + 1) % rings
            f = bm.faces.new((c, ring_verts[0][jn], ring_verts[0][j]))
            f.smooth = True
    if cap_end:
        c = bm.verts.new(points[-1])
        for j in range(rings):
            jn = (j + 1) % rings
            f = bm.faces.new((c, ring_verts[-1][j], ring_verts[-1][jn]))
            f.smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj)
    set_smooth(obj)
    return obj


def box_uv_project(obj, scale=0.14):
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    verts = mesh.vertices
    for poly in mesh.polygons:
        nx, ny, nz = abs(poly.normal.x), abs(poly.normal.y), abs(poly.normal.z)
        for li in poly.loop_indices:
            co = verts[mesh.loops[li].vertex_index].co
            if nz >= nx and nz >= ny:
                uv_layer[li].uv = (co.x * scale, co.y * scale)
            elif nx >= ny:
                uv_layer[li].uv = (co.y * scale, co.z * scale)
            else:
                uv_layer[li].uv = (co.x * scale, co.z * scale)


def apply_subsurf(obj, levels=1):
    mod = obj.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def export_glb(objs, filename):
    path = os.path.join(OUT_DIR, filename)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        if o is not None:
            o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_jpeg_quality=80,
    )
    print(f"  EXPORTED {filename}: {os.path.getsize(path)//1024} KB")


def build_sea_stack(out_name, bundle, seed, base_r=10.5, height=34.0, twist=0.35):
    """Build a closed, solid, sculpted vertical Pandoran volcanic sea-stack spire."""
    clear_scene()
    rng = random.Random(seed)
    alb, nrm, rgh = find_ph_tex(bundle)
    mat_rock = make_pbr_mat(
        f"VolcanicStack_{seed}", alb, nrm, rgh,
        base_color=(0.30, 0.30, 0.27, 1.0), roughness=0.90, normal_strength=1.35,
        tint=(0.74, 0.78, 0.68, 0.50), tex_size=768,
    )
    mat_moss = make_pbr_mat(
        f"StackMoss_{seed}", None, None, None,
        base_color=(0.15, 0.26, 0.12, 1.0), roughness=0.94,
    )
    mat_vine = make_pbr_mat(
        f"StackVine_{seed}", None, None, None,
        base_color=(0.13, 0.22, 0.10, 1.0), roughness=0.88, double_sided=True,
    )

    root = bpy.data.objects.new(out_name.replace(".glb", ""), None)
    link_obj(root)

    # Vertical cylinder loft from z = 0 (normalized base) to z = height
    bm = bmesh.new()
    rings_v = 18
    segs = 20
    grid = []
    for i in range(rings_v):
        t = i / float(rings_v - 1)
        z = t * height
        # Wide anchored sea-base tapering into dramatic slightly-bulging Pandoran spire with flat plateau top
        profile = (
            1.18 * (1.0 - t) ** 1.6
            + 0.72 * math.sin(t * math.pi * 0.92)
            + 0.48 * t
        )
        if t > 0.88:
            profile *= 1.0 - (t - 0.88) * 2.2
        cx = math.sin(t * 2.4 + seed) * 1.15
        cy = math.cos(t * 1.9 + seed) * 0.85
        row = []
        for j in range(segs):
            ang = 2.0 * math.pi * j / segs + t * twist
            # Stratified basalt columns & craggy ledges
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
            f = bm.faces.new((grid[i][j], grid[i][jn], grid[i + 1][jn], grid[i + 1][j]))
            f.smooth = True

    # Closed bottom & plateau top caps (zero hollow undersides!)
    cb = bm.verts.new(Vector((0, 0, 0)))
    for j in range(segs):
        jn = (j + 1) % segs
        bm.faces.new((cb, grid[0][jn], grid[0][j])).smooth = True
    ct = bm.verts.new(Vector((math.sin(2.4 + seed) * 1.15, math.cos(1.9 + seed) * 0.85, height + 0.6)))
    for j in range(segs):
        jn = (j + 1) % segs
        bm.faces.new((ct, grid[-1][j], grid[-1][jn])).smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("SeaStackMesh")
    bm.to_mesh(mesh)
    bm.free()
    spire = bpy.data.objects.new("SeaStackSpire", mesh)
    link_obj(spire)
    box_uv_project(spire, 0.095)
    spire.data.materials.append(mat_rock)
    set_smooth(spire)
    spire.parent = root

    # Lush emerald moss cap cushions on upper crown & mid ledges
    top_x = math.sin(2.4 + seed) * 1.15
    top_y = math.cos(1.9 + seed) * 0.85
    for k in range(5):
        ang = k * (2.0 * math.pi / 5.0) + rng.uniform(-0.3, 0.3)
        rr = rng.uniform(0.0, base_r * 0.35) if k > 0 else 0.0
        pz = height - (0.35 if k == 0 else rng.uniform(0.6, 2.2))
        bpy.ops.mesh.primitive_ico_sphere_add(
            subdivisions=2,
            radius=rng.uniform(2.6, 3.8) if k == 0 else rng.uniform(1.8, 2.8),
            location=(top_x + math.cos(ang) * rr, top_y + math.sin(ang) * rr, pz),
        )
        cap = bpy.context.active_object
        cap.name = f"MossCap_{k}"
        cap.scale = (1.35, 1.25, 0.38)
        cap.data.materials.append(mat_moss)
        set_smooth(cap)
        cap.parent = root

    # Secondary mid-cliff moss shoulder pads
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
        set_smooth(sh)
        sh.parent = root

    # Delicate hanging tropical vines draping down from the crown edge
    for k in range(7):
        ang = rng.uniform(0, 2.0 * math.pi)
        vr = base_r * 0.60
        base = Vector((top_x + math.cos(ang) * vr, top_y + math.sin(ang) * vr, height - 1.4))
        vl = rng.uniform(4.5, 10.5)
        vp = [
            base,
            base + Vector((math.cos(ang) * 0.4, math.sin(ang) * 0.4, -vl * 0.5)),
            base + Vector((math.cos(ang) * 0.7, math.sin(ang) * 0.7, -vl)),
        ]
        vine = make_tube_mesh(f"StackVine_{k}", vp, [0.16, 0.10, 0.03], rings=5)
        vine.data.materials.append(mat_vine)
        vine.parent = root

    export_glb([o for o in bpy.context.scene.objects], out_name)


def build_skimwing_hero_r2():
    print("Upgrading skimwing_hero.glb (Round 2)...")
    clear_scene()
    root = bpy.data.objects.new("SkimwingRoot", None)
    link_obj(root)

    skin_alb = os.path.join(TEX_DIR, "skimwing_skin_albedo.jpg")
    skin_nrm = os.path.join(TEX_DIR, "skimwing_skin_normal.jpg")
    skin_rgh = os.path.join(TEX_DIR, "skimwing_skin_rough.jpg")

    lth_alb = os.path.join(TEX_DIR, "woven_leather_albedo.jpg")
    lth_nrm = os.path.join(TEX_DIR, "woven_leather_normal.jpg")
    lth_rgh = os.path.join(TEX_DIR, "woven_leather_rough.jpg")

    mat_skin = make_pbr_mat(
        "SkimwingSkin", skin_alb, skin_nrm, skin_rgh,
        roughness=0.28, coat=0.58, normal_strength=1.1, tint=(0.82, 1.05, 1.04, 0.45),
    )
    mat_wing = make_pbr_mat(
        "SkimwingMembrane", skin_alb, skin_nrm, skin_rgh,
        roughness=0.30, coat=0.36, normal_strength=0.65,
        tint=(1.15, 0.86, 0.68, 0.58), double_sided=True, alpha=0.90,
        emission=(0.14, 0.34, 0.32), emission_strength=0.05,
    )
    mat_vein = make_pbr_mat(
        "SkimwingVein", lth_alb, lth_nrm, lth_rgh,
        roughness=0.55, tint=(0.95, 0.88, 0.72, 0.5), double_sided=True,
    )
    mat_leather = make_pbr_mat(
        "BraidedLeather", lth_alb, lth_nrm, lth_rgh,
        roughness=0.86, normal_strength=1.35, tint=(0.76, 0.60, 0.46, 0.55),
    )
    mat_hemp = make_pbr_mat(
        "BraidedRein", lth_alb, lth_nrm, lth_rgh,
        roughness=0.88, normal_strength=1.45, tint=(0.95, 0.78, 0.58, 0.45),
    )
    mat_shell = make_pbr_mat(
        "SaddleShell", None, None, None,
        base_color=(0.86, 0.80, 0.70, 1.0), roughness=0.28, coat=0.55,
    )
    # Deeper rich oceanic Metkayina teal skin (never pastel baby-blue!)
    mat_navi = make_pbr_mat(
        "NaviSkin", skin_alb, skin_nrm, skin_rgh,
        roughness=0.40, coat=0.28, normal_strength=0.35,
        tint=(0.40, 0.72, 0.82, 0.72),
    )
    mat_eye = make_pbr_mat(
        "SkimwingEye", None, None, None,
        base_color=(0.96, 0.68, 0.16, 1.0), roughness=0.08, coat=0.9,
        emission=(0.85, 0.52, 0.10), emission_strength=0.35,
    )
    mat_claw = make_pbr_mat(
        "WingClaw", None, None, None,
        base_color=(0.16, 0.12, 0.10, 1.0), roughness=0.32, coat=0.4,
    )
    mat_obsidian = make_pbr_mat(
        "SpearObsidian", None, None, None,
        base_color=(0.10, 0.14, 0.18, 1.0), roughness=0.14, metallic=0.35, coat=0.8,
    )

    # 1. Body
    body_pts = [
        Vector((0, -1.85, 0.08)), Vector((0, -1.30, 0.18)), Vector((0, -0.75, 0.30)),
        Vector((0, -0.20, 0.42)), Vector((0, 0.30, 0.50)), Vector((0, 0.80, 0.52)),
        Vector((0, 1.25, 0.48)),
    ]
    body_radii = [
        (0.18, 0.22), (0.30, 0.30), (0.44, 0.38),
        (0.56, 0.44), (0.64, 0.48), (0.58, 0.46),
        (0.42, 0.38),
    ]
    body = make_tube_mesh("Body", body_pts, body_radii, rings=16, uv_v_scale=0.6)
    body.data.materials.append(mat_skin)
    apply_subsurf(body, 1)
    body.parent = root

    dorsal = make_tube_mesh(
        "BodyDorsal",
        [Vector((0, -1.4, 0.45)), Vector((0, -0.5, 0.72)), Vector((0, 0.35, 0.88)), Vector((0, 1.05, 0.84))],
        [(0.05, 0.14), (0.06, 0.18), (0.07, 0.16), (0.05, 0.12)], rings=8, uv_v_scale=0.8,
    )
    dorsal.data.materials.append(mat_skin)
    dorsal.parent = body

    # 2. NeckHead
    neck_obj = bpy.data.objects.new("NeckHead", None)
    link_obj(neck_obj)
    neck_obj.location = Vector((0.0, 1.05, 0.48))
    neck_obj.parent = root

    neck_pts = [
        Vector((0, -0.10, 0.0)), Vector((0, 0.45, 0.14)), Vector((0, 1.05, 0.32)),
        Vector((0, 1.65, 0.52)), Vector((0, 2.25, 0.68)), Vector((0, 2.70, 0.72)),
        Vector((0, 3.15, 0.68)), Vector((0, 3.65, 0.60)), Vector((0, 4.10, 0.52)),
    ]
    neck_radii = [
        (0.40, 0.36), (0.31, 0.30), (0.25, 0.27),
        (0.22, 0.25), (0.23, 0.25), (0.26, 0.22),
        (0.18, 0.15), (0.11, 0.10), (0.04, 0.045),
    ]
    neck_mesh = make_tube_mesh("NeckSnoutMesh", neck_pts, neck_radii, rings=14, uv_v_scale=0.7)
    neck_mesh.data.materials.append(mat_skin)
    apply_subsurf(neck_mesh, 1)
    neck_mesh.parent = neck_obj

    for side in (-1, 1):
        crest = make_tube_mesh(
            f"HeadCrest_{side}",
            [Vector((side * 0.17, 2.48, 0.82)), Vector((side * 0.28, 2.18, 0.90)), Vector((side * 0.34, 1.88, 0.86))],
            [0.068, 0.048, 0.015], rings=8,
        )
        crest.data.materials.append(mat_skin)
        crest.parent = neck_obj

        whisk = make_tube_mesh(
            f"Whisker_{side}",
            [Vector((side * 0.20, 2.38, 0.68)), Vector((side * 0.32, 1.98, 0.60)), Vector((side * 0.42, 1.56, 0.54)), Vector((side * 0.50, 1.24, 0.51))],
            [0.022, 0.016, 0.010, 0.005], rings=6,
        )
        whisk.data.materials.append(mat_leather)
        whisk.parent = neck_obj

        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.046, location=(side * 0.20, 2.66, 0.75))
        eye = bpy.context.active_object
        eye.name = f"Eye_{side}"
        eye.data.materials.append(mat_eye)
        set_smooth(eye)
        eye.parent = neck_obj

    # Tight braided leather neck collar (NOT a giant floating ring!)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.24, minor_radius=0.036, major_segments=20, minor_segments=10,
        location=(0, 1.52, 0.49), rotation=(math.radians(72), 0, 0),
    )
    collar = bpy.context.active_object
    collar.name = "NeckCollar"
    box_uv_project(collar, 2.4)
    collar.data.materials.append(mat_leather)
    set_smooth(collar)
    collar.parent = neck_obj

    # 3. Wings (swept slightly further forward so BOTH veined tips frame the 16:9 FPV edges!)
    for side, wname in ((-1, "WingL"), (1, "WingR")):
        wp = bpy.data.objects.new(wname, None)
        link_obj(wp)
        wp.location = Vector((side * 0.46, 0.58, 0.52))
        wp.parent = root

        arm_pts = [
            Vector((0.0, 0.0, 0.0)),
            Vector((side * 0.90, 0.34, 0.16)),
            Vector((side * 1.85, 0.62, 0.36)),
            Vector((side * 2.75, 0.54, 0.58)),
            Vector((side * 3.55, 0.30, 0.80)),
        ]
        wing_arm = make_tube_mesh(f"{wname}_Arm", arm_pts, [0.22, 0.16, 0.12, 0.095, 0.06], rings=10, uv_v_scale=0.6)
        wing_arm.data.materials.append(mat_skin)
        apply_subsurf(wing_arm, 1)
        wing_arm.parent = wp

        claw = make_tube_mesh(
            f"{wname}_Claw",
            [Vector((side * 2.72, 0.54, 0.58)), Vector((side * 2.86, 0.94, 0.68)), Vector((side * 2.76, 1.28, 0.72))],
            [0.068, 0.040, 0.008], rings=8,
        )
        claw.data.materials.append(mat_claw)
        claw.parent = wp

        spar_tips = [
            Vector((side * 4.65, 1.18, 1.28)),
            Vector((side * 4.30, -0.05, 0.84)),
            Vector((side * 3.45, -0.95, 0.46)),
            Vector((side * 2.30, -1.45, 0.12)),
        ]
        wrist = arm_pts[3]
        for idx, tip in enumerate(spar_tips):
            mid = wrist.lerp(tip, 0.52) + Vector((0, 0.06, 0.08 if idx == 0 else -0.02))
            spar = make_tube_mesh(f"{wname}_Spar{idx}", [wrist, mid, tip], [0.052 if idx == 0 else 0.032, 0.024, 0.010], rings=6)
            spar.data.materials.append(mat_skin if idx == 0 else mat_vein)
            spar.parent = wp

        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new("UVMap")
        le_pts = [
            Vector((0.0, 0.08, 0.02)),
            Vector((side * 0.90, 0.34, 0.16)),
            Vector((side * 1.85, 0.60, 0.35)),
            wrist,
            Vector((side * 3.72, 0.82, 0.92)),
            spar_tips[0],
        ]
        te_pts = [
            Vector((-side * 0.05, -1.45, -0.10)),
            Vector((side * 1.05, -1.62, 0.02)),
            Vector((side * 2.30, -1.45, 0.12)),
            spar_tips[2],
            spar_tips[1],
            spar_tips[0] * 0.94 + Vector((0, -0.22, -0.08)),
        ]
        cols, rows = 6, 5
        grid = []
        for i in range(cols):
            col_v = []
            for j in range(rows):
                t = j / float(rows - 1)
                pos = le_pts[i].lerp(te_pts[i], t)
                pos.z += math.sin(t * math.pi) * 0.10 * (1.0 - 0.35 * (i / float(cols - 1)))
                col_v.append(bm.verts.new(pos))
            grid.append(col_v)

        for i in range(cols - 1):
            for j in range(rows - 1):
                verts = (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]) if side > 0 else (grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j])
                f = bm.faces.new(verts)
                f.smooth = True
                u0, u1 = i / float(cols - 1), (i + 1) / float(cols - 1)
                v0, v1 = j / float(rows - 1), (j + 1) / float(rows - 1)
                f.loops[0][uv_layer].uv = (u0, v0)
                f.loops[1][uv_layer].uv = (u1 if side > 0 else u0, v0 if side > 0 else v1)
                f.loops[2][uv_layer].uv = (u1, v1)
                f.loops[3][uv_layer].uv = (u0 if side > 0 else u1, v1 if side > 0 else v0)

        mesh = bpy.data.meshes.new(f"{wname}_Membrane")
        bm.to_mesh(mesh)
        bm.free()
        mem_obj = bpy.data.objects.new(f"{wname}_Membrane", mesh)
        mem_obj.data.materials.append(mat_wing)
        link_obj(mem_obj)
        set_smooth(mem_obj)
        mem_obj.parent = wp

    # 4. TailFin
    tail_obj = bpy.data.objects.new("TailFin", None)
    link_obj(tail_obj)
    tail_obj.location = Vector((0.0, -1.75, 0.08))
    tail_obj.parent = root
    t_mesh = make_tube_mesh(
        "TailBody",
        [Vector((0, 0, 0)), Vector((0, -0.9, -0.05)), Vector((0, -1.9, -0.02)), Vector((0, -3.0, 0.06)), Vector((0, -4.1, 0.14))],
        [(0.19, 0.22), (0.14, 0.18), (0.09, 0.13), (0.05, 0.10), (0.025, 0.06)], rings=10,
    )
    t_mesh.data.materials.append(mat_skin)
    t_mesh.parent = tail_obj
    fin = make_tube_mesh(
        "TailRudder",
        [Vector((0, -2.5, 0.04)), Vector((0, -3.2, 0.18)), Vector((0, -3.9, 0.34)), Vector((0, -4.35, 0.22)), Vector((0, -4.5, -0.18))],
        [(0.03, 0.10), (0.035, 0.30), (0.03, 0.44), (0.022, 0.32), (0.015, 0.08)], rings=8,
    )
    fin.data.materials.append(mat_wing)
    fin.parent = tail_obj

    # 5. Sleek LOW-PROFILE Contoured Saddle (hugs torso closely; never eats FPV view!)
    saddle_obj = bpy.data.objects.new("Saddle", None)
    link_obj(saddle_obj)
    saddle_obj.location = Vector((0.0, 0.34, 0.68))
    saddle_obj.parent = root

    for side in (-1, 1):
        # Curved saddle pad hugging the upper shoulders
        pad = make_tube_mesh(
            f"SaddlePad_{side}",
            [Vector((side * 0.38, -0.22, -0.10)), Vector((side * 0.26, 0.08, 0.12)), Vector((side * 0.14, 0.36, 0.14))],
            [(0.12, 0.045), (0.14, 0.055), (0.10, 0.04)], rings=10, uv_v_scale=1.8,
        )
        pad.data.materials.append(mat_leather)
        pad.parent = saddle_obj

        # Cross X-lacing braided straps with delicate shell trim
        xs = make_tube_mesh(
            f"SaddleCross_{side}",
            [Vector((side * 0.32, -0.18, 0.02)), Vector((0, 0.14, 0.19)), Vector((-side * 0.28, 0.44, 0.08))],
            [0.028, 0.032, 0.028], rings=8, uv_v_scale=2.5,
        )
        xs.data.materials.append(mat_hemp)
        xs.parent = saddle_obj

        for k in range(3):
            bpy.ops.mesh.primitive_uv_sphere_add(
                segments=8, ring_count=6, radius=0.026,
                location=(side * (0.16 + k * 0.08), 0.20 - k * 0.06, 0.17 - k * 0.03),
            )
            sh = bpy.context.active_object
            sh.name = f"Shell_{side}_{k}"
            sh.scale = (1.0, 1.25, 0.50)
            sh.data.materials.append(mat_shell)
            set_smooth(sh)
            sh.parent = saddle_obj

    # 6. Slim Dark Braided Reins anchored at neck collar -> rider hands
    for side, rname in ((-1, "ReinL"), (1, "ReinR")):
        rp = [
            Vector((side * 0.22, 2.48, 0.96)),
            Vector((side * 0.30, 1.88, 1.00)),
            Vector((side * 0.38, 1.26, 1.02)),
            Vector((side * 0.42, 0.78, 1.01)),
            Vector((side * 0.46, 0.34, 0.90)),
        ]
        rein = make_tube_mesh(rname, rp, [0.024, 0.026, 0.030, 0.032, 0.028], rings=8, uv_v_scale=2.6)
        rein.data.materials.append(mat_hemp)
        rein.parent = root

    # 7. Deeper Metkayina Teal Rider Forearms with Tapered Wrists & Curled Gripping Fingers
    for side, aname in ((-1, "ArmL"), (1, "ArmR")):
        arm_root = bpy.data.objects.new(aname, None)
        link_obj(arm_root)
        arm_root.location = Vector((side * 0.58, 0.20, 0.86))
        arm_root.parent = root

        ap = [
            Vector((0.0, 0.0, 0.0)),
            Vector((-side * 0.06, 0.24, 0.10)),
            Vector((-side * 0.13, 0.52, 0.15)),
            Vector((-side * 0.16, 0.68, 0.16)),
        ]
        arm_m = make_tube_mesh(f"{aname}_Forearm", ap, [0.072, 0.058, 0.044, 0.048], rings=10, uv_v_scale=1.2)
        arm_m.data.materials.append(mat_navi)
        apply_subsurf(arm_m, 1)
        arm_m.parent = arm_root

        # Sculpted palm + 3 curled fingers & thumb wrapping naturally around rein
        palm_pos = Vector((-side * 0.16, 0.72, 0.16))
        bpy.ops.mesh.primitive_cube_add(size=0.08, location=palm_pos)
        palm = bpy.context.active_object
        palm.name = f"{aname}_Palm"
        palm.scale = (1.1, 1.05, 0.68)
        palm.data.materials.append(mat_navi)
        apply_subsurf(palm, 1)
        palm.parent = arm_root

        for fi in range(3):
            fy = palm_pos.y + 0.01 + fi * 0.024
            f_pts = [
                Vector((palm_pos.x - side * 0.03, fy, palm_pos.z + 0.02)),
                Vector((palm_pos.x - side * 0.05, fy + 0.01, palm_pos.z - 0.035)),
                Vector((palm_pos.x - side * 0.01, fy + 0.01, palm_pos.z - 0.055)),
            ]
            fg = make_tube_mesh(f"{aname}_Finger{fi}", f_pts, [0.014, 0.012, 0.009], rings=6)
            fg.data.materials.append(mat_navi)
            fg.parent = arm_root

        thumb_pts = [
            Vector((palm_pos.x + side * 0.035, palm_pos.y - 0.01, palm_pos.z + 0.01)),
            Vector((palm_pos.x + side * 0.01, palm_pos.y + 0.035, palm_pos.z + 0.045)),
        ]
        th = make_tube_mesh(f"{aname}_Thumb", thumb_pts, [0.016, 0.011], rings=6)
        th.data.materials.append(mat_navi)
        th.parent = arm_root

        # Braided wrist wrap
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.046, minor_radius=0.012, major_segments=14, minor_segments=8,
            location=(-side * 0.13, 0.54, 0.15), rotation=(math.radians(78), 0, -side * 0.3),
        )
        wrap = bpy.context.active_object
        wrap.name = f"{aname}_Wrap"
        box_uv_project(wrap, 3.0)
        wrap.data.materials.append(mat_leather)
        set_smooth(wrap)
        wrap.parent = arm_root

    # 8. Spear tucked neatly along right flank
    spear_shaft = make_tube_mesh(
        "Spear",
        [Vector((0.66, -0.9, 0.62)), Vector((0.66, 0.6, 0.70)), Vector((0.64, 2.15, 0.78))],
        [0.020, 0.024, 0.016], rings=8,
    )
    spear_shaft.data.materials.append(mat_leather)
    spear_shaft.parent = root
    spear_tip = make_tube_mesh(
        "SpearTip",
        [Vector((0.64, 2.12, 0.78)), Vector((0.64, 2.38, 0.79)), Vector((0.63, 2.66, 0.80))],
        [(0.020, 0.014), (0.046, 0.016), (0.004, 0.004)], rings=8,
    )
    spear_tip.data.materials.append(mat_obsidian)
    spear_tip.parent = spear_shaft

    export_glb([o for o in bpy.context.scene.objects], "skimwing_hero.glb")


def build_reef_kit_r2():
    print("Upgrading reef_kit.glb (Round 2 driftwood & cord GateArch)...")
    clear_scene()

    lth_alb = os.path.join(TEX_DIR, "woven_leather_albedo.jpg")
    lth_nrm = os.path.join(TEX_DIR, "woven_leather_normal.jpg")
    lth_rgh = os.path.join(TEX_DIR, "woven_leather_rough.jpg")
    coral_alb = os.path.join(TEX_DIR, "coral_biolume_albedo.jpg")
    coral_nrm = os.path.join(TEX_DIR, "coral_biolume_normal.jpg")
    coral_rgh = os.path.join(TEX_DIR, "coral_biolume_rough.jpg")

    mat_wood = make_pbr_mat(
        "Driftwood", lth_alb, lth_nrm, lth_rgh,
        roughness=0.88, normal_strength=1.35, tint=(0.68, 0.56, 0.44, 0.65),
    )
    mat_rope = make_pbr_mat(
        "GateRope", lth_alb, lth_nrm, lth_rgh,
        roughness=0.90, normal_strength=1.45, tint=(0.88, 0.72, 0.52, 0.5),
    )
    mat_glyph = make_pbr_mat(
        "GateGlyphGlow", None, None, None,
        base_color=(0.24, 0.94, 1.0, 1.0), roughness=0.22,
        emission=(0.18, 0.94, 1.0), emission_strength=1.05,
    )
    mat_pearl = make_pbr_mat(
        "SpiritPearlCore", None, None, None,
        base_color=(0.76, 0.98, 1.0, 1.0), roughness=0.06, coat=1.0,
        emission=(0.35, 0.94, 1.0), emission_strength=1.05,
    )
    mat_coral = make_pbr_mat(
        "CoralBiolume", coral_alb, coral_nrm, coral_rgh,
        roughness=0.55, normal_strength=1.0,
        emission=(0.12, 0.45, 0.48), emission_strength=0.18,
    )
    mat_anemone = make_pbr_mat(
        "AnemoneGlow", coral_alb, coral_nrm, coral_rgh,
        roughness=0.35, emission=(0.16, 0.72, 0.85), emission_strength=0.42,
    )
    mat_spirit_leaf = make_pbr_mat(
        "SpiritTendrils", None, None, None,
        base_color=(0.45, 0.86, 1.0, 1.0), roughness=0.38,
        emission=(0.26, 0.80, 1.0), emission_strength=0.65, double_sided=True,
    )
    mat_drone = make_pbr_mat(
        "RdaGunmetal", None, None, None,
        base_color=(0.22, 0.26, 0.28, 1.0), roughness=0.34, metallic=0.82,
    )
    mat_drone_eye = make_pbr_mat(
        "RdaBeacon", None, None, None,
        base_color=(1.0, 0.56, 0.12, 1.0), roughness=0.1,
        emission=(1.0, 0.48, 0.08), emission_strength=1.05,
    )

    # 1. GateArch (dark woven driftwood + braided cord + glowing cyan glyphs)
    gate = bpy.data.objects.new("GateArch", None)
    link_obj(gate)
    n_g = 24
    g_pts, g_rad = [], []
    for i in range(n_g):
        t = i / float(n_g - 1)
        ang = math.pi * (1.0 - t)
        g_pts.append(Vector((math.cos(ang) * 7.2, 0, math.sin(ang) * 10.6 - 0.6)))
        g_rad.append(0.42 + 0.18 * abs(t - 0.5))
    main_arch = make_tube_mesh("GateWoodMain", g_pts, g_rad, rings=10, uv_v_scale=0.55)
    main_arch.data.materials.append(mat_wood)
    main_arch.parent = gate
    for offset in (-0.36, 0.36):
        op = [p + Vector((math.sin(i * 0.9) * 0.18, offset, math.cos(i * 0.8) * 0.14)) for i, p in enumerate(g_pts)]
        rib = make_tube_mesh(f"GateRib_{offset:.2f}", op, [0.16] * n_g, rings=6, uv_v_scale=0.9)
        rib.data.materials.append(mat_rope)
        rib.parent = gate
    for side in (-1, 1):
        for k in range(3):
            idx = 4 + k if side < 0 else n_g - 5 - k
            bpy.ops.mesh.primitive_torus_add(
                major_radius=0.56, minor_radius=0.075, major_segments=14, minor_segments=6,
                location=g_pts[idx], rotation=(math.radians(32 * side), math.radians(65), 0),
            )
            ring = bpy.context.active_object
            ring.name = f"GateGlyph_{side}_{k}"
            ring.data.materials.append(mat_glyph)
            ring.parent = gate

    # 2. SpiritPearl
    pearl = bpy.data.objects.new("SpiritPearl", None)
    link_obj(pearl)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.95, location=(0, 0, 1.2))
    core = bpy.context.active_object
    core.name = "PearlCore"
    core.data.materials.append(mat_pearl)
    set_smooth(core)
    core.parent = pearl
    bpy.ops.mesh.primitive_torus_add(major_radius=1.55, minor_radius=0.09, major_segments=24, minor_segments=8, location=(0, 0, 1.2), rotation=(math.radians(24), math.radians(18), 0))
    halo = bpy.context.active_object
    halo.name = "PearlHalo"
    box_uv_project(halo, 1.2)
    halo.data.materials.append(mat_rope)
    halo.parent = pearl

    # 3. CoralFan
    coral = bpy.data.objects.new("CoralFan", None)
    link_obj(coral)
    rng = random.Random(9)
    for k in range(5):
        ang = k * (2.0 * math.pi / 5.0)
        dx, dy = math.cos(ang) * 0.65, math.sin(ang) * 0.65
        br = make_tube_mesh(
            f"CoralBranch_{k}",
            [Vector((0, 0, 0)), Vector((dx * 0.8, dy * 0.8, 0.9 + rng.uniform(0, 0.4))), Vector((dx * 1.9, dy * 1.9, 1.7 + rng.uniform(0, 0.6)))],
            [0.34, 0.24, 0.08], rings=8,
        )
        br.data.materials.append(mat_coral)
        br.parent = coral
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=1.4, depth=0.35, location=(0, 0, 1.35))
    plate = bpy.context.active_object
    plate.name = "CoralPlate"
    plate.scale = (1.15, 0.92, 0.55)
    box_uv_project(plate, 0.5)
    plate.data.materials.append(mat_coral)
    set_smooth(plate)
    plate.parent = coral

    # 4. AnemoneGlow
    anemone = bpy.data.objects.new("AnemoneGlow", None)
    link_obj(anemone)
    for k in range(7):
        ang = k * (2.0 * math.pi / 7.0)
        rad = 0.0 if k == 0 else 0.72
        base = Vector((math.cos(ang) * rad, math.sin(ang) * rad, 0.0))
        top = base + Vector((math.cos(ang) * 0.28, math.sin(ang) * 0.28, 1.15 if k == 0 else rng.uniform(0.65, 1.05)))
        stalk = make_tube_mesh(f"AnemStalk_{k}", [base, top], [0.16, 0.11], rings=7)
        stalk.data.materials.append(mat_coral)
        stalk.parent = anemone
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.20, location=top)
        bulb = bpy.context.active_object
        bulb.name = f"AnemBulb_{k}"
        bulb.data.materials.append(mat_anemone)
        bulb.parent = anemone

    # 5. SpiritTree
    stree = bpy.data.objects.new("SpiritTree", None)
    link_obj(stree)
    trunk_pts = [Vector((0, 0, 0)), Vector((0.35, 0.2, 3.2)), Vector((-0.25, 0.15, 6.8)), Vector((0.1, -0.1, 9.8))]
    trunk = make_tube_mesh("SpiritTrunk", trunk_pts, [1.05, 0.72, 0.48, 0.26], rings=10)
    trunk.data.materials.append(mat_wood)
    trunk.parent = stree
    for k in range(6):
        ang = k * (2.0 * math.pi / 6.0)
        tip = Vector((math.cos(ang) * 5.6, math.sin(ang) * 5.6, 8.8 + rng.uniform(-0.8, 1.4)))
        b = make_tube_mesh(f"SpiritBough_{k}", [trunk_pts[2], trunk_pts[3].lerp(tip, 0.5) + Vector((0, 0, 1.2)), tip], [0.36, 0.22, 0.10], rings=7)
        b.data.materials.append(mat_wood)
        b.parent = stree
        for j in range(4):
            anchor = trunk_pts[3].lerp(tip, 0.4 + j * 0.2)
            vl = rng.uniform(3.2, 5.8)
            ten = make_tube_mesh(f"SpiritTendril_{k}_{j}", [anchor, anchor + Vector((0, 0, -vl * 0.5)), anchor + Vector((rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4), -vl))], [0.10, 0.06, 0.02], rings=5)
            ten.data.materials.append(mat_spirit_leaf)
            ten.parent = stree

    # 6. RdaDrone
    drone = bpy.data.objects.new("RdaDrone", None)
    link_obj(drone)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
    hull = bpy.context.active_object
    hull.name = "DroneHull"
    hull.scale = (1.1, 1.9, 0.65)
    hull.data.materials.append(mat_drone)
    apply_subsurf(hull, 1)
    hull.parent = drone
    for side in (-1, 1):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.85, minor_radius=0.14, major_segments=16, minor_segments=8, location=(side * 1.45, 0.0, 0.12))
        duct = bpy.context.active_object
        duct.name = f"DroneDuct_{side}"
        duct.data.materials.append(mat_drone)
        duct.parent = drone
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.22, location=(0, 1.25, -0.10))
    beacon = bpy.context.active_object
    beacon.name = "DroneBeacon"
    beacon.data.materials.append(mat_drone_eye)
    beacon.parent = drone

    export_glb([o for o in bpy.context.scene.objects], "reef_kit.glb")


def main():
    print("=== AWA'ATLU Round 2 Blender Asset Upgrade ===")
    build_sea_stack("sea_stack_a.glb", "coastal_cliff_04", seed=17, base_r=10.0, height=35.0, twist=0.35)
    build_sea_stack("sea_stack_b.glb", "coastal_cliff_02", seed=41, base_r=9.2, height=31.0, twist=-0.42)
    build_skimwing_hero_r2()
    build_reef_kit_r2()
    print("=== ROUND2_BLENDER_DONE ===")


if __name__ == "__main__":
    main()
