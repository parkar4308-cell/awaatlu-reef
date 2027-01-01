"""
Headless Blender 4.0.2 asset pipeline for AWA'ATLU: Reef of the Pandoran Tide.
1. Optimizes & packs 7 downloaded Poly Haven CC0 photogrammetry scans into
   self-contained binary .glb files under public/models/ (textures capped <=1024px).
2. Sculpts 6 smooth Catmull-Clark subdivided organic hero .glb assets:
   - skimwing_hero.glb (named animated nodes: Body, NeckHead, WingL, WingR,
     TailFin, Saddle, ReinL, ReinR, ArmL, ArmR, Spear)
   - sea_arch_pandora.glb (massive mossy volcanic stone sea-arch with hanging vines)
   - ilu_creature.glb (graceful Pandora Ilu used for Pup & scaled Mother)
   - akula_shark.glb (armored reef shark with articulated Tail node)
   - tulkun_whale.glb (breaching Tulkun leviathan with iconic horn crest & Tail)
   - reef_kit.glb (GateArch, SpiritPearl, CoralFan, AnemoneGlow, SpiritTree, RdaDrone)
"""

import math
import os
import random
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PH_DIR = os.path.join(ROOT, "assets_src", "polyhaven")
TEX_DIR = os.path.join(ROOT, "public", "textures")
OUT_DIR = os.path.join(ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def ensure_collection(name="Export"):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def link_obj(obj, col=None):
    if col is None:
        col = bpy.context.scene.collection
    if obj.name not in col.objects:
        col.objects.link(obj)
    for c in list(obj.users_collection):
        if c != col:
            c.objects.unlink(obj)
    return obj


def set_smooth(obj):
    if obj.type != "MESH":
        return
    mesh = obj.data
    n = len(mesh.polygons)
    if n > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * n)
    mesh.update()


def box_uv_project(obj, scale=0.35):
    """Simple deterministic tri-planar/box UV projection for procedural meshes."""
    if obj.type != "MESH":
        return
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
                u, v = co.x * scale, co.y * scale
            elif nx >= ny:
                u, v = co.y * scale, co.z * scale
            else:
                u, v = co.x * scale, co.z * scale
            uv_layer[li].uv = (u, v)


def load_image_cached(path, colorspace="sRGB", max_size=1024):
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
        ratio = max_size / float(max(w, h))
        img.scale(max(64, int(w * ratio)), max(64, int(h * ratio)))
    return img


def make_pbr_mat(
    name,
    albedo_path=None,
    normal_path=None,
    rough_path=None,
    base_color=(0.3, 0.55, 0.58, 1.0),
    roughness=0.45,
    metallic=0.0,
    coat=0.0,
    emission=None,
    emission_strength=0.0,
    normal_strength=0.85,
    tint=None,
    double_sided=False,
    alpha=1.0,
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
        tex.image = load_image_cached(albedo_path, "sRGB", 1024)
        if tint is not None:
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = tint[3] if len(tint) > 3 else 0.75
            mix.inputs[7].default_value = (tint[0], tint[1], tint[2], 1.0)
            nt.links.new(tex.outputs["Color"], mix.inputs[6])
            nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
        else:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if rough_path and os.path.exists(rough_path):
        tex_r = nt.nodes.new("ShaderNodeTexImage")
        tex_r.image = load_image_cached(rough_path, "Non-Color", 1024)
        nt.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])

    if normal_path and os.path.exists(normal_path):
        tex_n = nt.nodes.new("ShaderNodeTexImage")
        tex_n.image = load_image_cached(normal_path, "Non-Color", 1024)
        nrm = nt.nodes.new("ShaderNodeNormalMap")
        nrm.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_n.outputs["Color"], nrm.inputs["Color"])
        nt.links.new(nrm.outputs["Normal"], bsdf.inputs["Normal"])

    if emission is not None and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (
                emission[0], emission[1], emission[2], 1.0
            )
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength

    return mat


def make_tube_mesh(name, points, radii, rings=12, cap_start=True, cap_end=True, uv_v_scale=0.5, scale_x=None):
    """Build a smooth lofted tube along a 3D polyline with custom radii and optional x-flattening."""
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
        if isinstance(r, (tuple, list)):
            rx, rz = r[0], r[1]
        else:
            rx = r * (scale_x[i] if scale_x else 1.0)
            rz = r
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

    if cap_start and len(ring_verts[0]) >= 3:
        c = bm.verts.new(points[0])
        for j in range(rings):
            jn = (j + 1) % rings
            f = bm.faces.new((c, ring_verts[0][jn], ring_verts[0][j]))
            f.smooth = True
    if cap_end and len(ring_verts[-1]) >= 3:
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
    size_kb = os.path.getsize(path) / 1024.0
    print(f"  EXPORTED {filename}: {size_kb:.0f} KB")


def cap_scene_images(max_size=1024):
    for img in bpy.data.images:
        if img.size[0] == 0 or img.size[1] == 0:
            continue
        if max(img.size[0], img.size[1]) > max_size:
            ratio = max_size / float(max(img.size[0], img.size[1]))
            img.scale(max(64, int(img.size[0] * ratio)), max(64, int(img.size[1] * ratio)))
        try:
            img.pack()
        except Exception:
            pass


def optimize_polyhaven(bundle_name, gltf_file, out_name, target_faces=11000, center_base=True, leaf_mask=False):
    clear_scene()
    src = os.path.join(PH_DIR, bundle_name, gltf_file)
    if not os.path.exists(src):
        print(f"  MISSING {src}")
        return
    bpy.ops.import_scene.gltf(filepath=src)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        print(f"  NO MESH in {src}")
        return

    total_faces = sum(len(o.data.polygons) for o in meshes)
    print(f"Optimizing {bundle_name} ({len(meshes)} meshes, {total_faces} faces -> ~{target_faces})...")

    for obj in meshes:
        faces = len(obj.data.polygons)
        if faces > 2500 and total_faces > target_faces:
            ratio = max(0.06, min(0.95, float(target_faces) / float(total_faces)))
            # Keep foliage leaf cards slightly denser if multi-mesh tree
            if leaf_mask and ("leaf" in obj.name.lower() or "leaves" in obj.name.lower() or len(obj.material_slots) > 1):
                ratio = min(0.95, ratio * 1.35)
            mod = obj.modifiers.new("Decimate", "DECIMATE")
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.ops.object.modifier_apply(modifier=mod.name)
        set_smooth(obj)

    # Set alpha-cutout clip/mask on foliage materials so WebGL sorting stays clean & fast
    for mat in bpy.data.materials:
        mat.use_backface_culling = False
        if leaf_mask and ("leaf" in mat.name.lower() or "leaves" in mat.name.lower() or "branch" in mat.name.lower() or "foliage" in mat.name.lower()):
            mat.blend_method = "CLIP"
            mat.alpha_threshold = 0.42
            if mat.use_nodes:
                for n in mat.node_tree.nodes:
                    if n.type == "BSDF_PRINCIPLED":
                        # Slightly brighten lush sunlit palms
                        if "Roughness" in n.inputs:
                            n.inputs["Roughness"].default_value = min(n.inputs["Roughness"].default_value, 0.58)

    if center_base:
        bpy.ops.object.select_all(action="DESELECT")
        min_x = min_y = min_z = 1e9
        max_x = max_y = -1e9
        for obj in meshes:
            bpy.context.view_layer.update()
            for corner in obj.bound_box:
                wc = obj.matrix_world @ Vector(corner)
                min_x = min(min_x, wc.x)
                max_x = max(max_x, wc.x)
                min_y = min(min_y, wc.y)
                max_y = max(max_y, wc.y)
                min_z = min(min_z, wc.z)
        shift = Vector((-(min_x + max_x) * 0.5, -(min_y + max_y) * 0.5, -min_z))
        for obj in meshes:
            obj.location += shift

    # Keep materials clean & cap textures <= 1024
    cap_scene_images(1024 if "cliff" in bundle_name or "tree" in bundle_name else 768)
    new_faces = sum(len(o.data.polygons) for o in meshes)
    print(f"  Result faces: {new_faces}")
    export_glb(meshes, out_name)


def build_skimwing_hero():
    print("Building skimwing_hero.glb...")
    clear_scene()
    root = bpy.data.objects.new("SkimwingRoot", None)
    link_obj(root)

    skin_alb = os.path.join(TEX_DIR, "skimwing_skin_albedo.jpg")
    skin_nrm = os.path.join(TEX_DIR, "skimwing_skin_normal.jpg")
    skin_rgh = os.path.join(TEX_DIR, "skimwing_skin_rough.jpg")

    mat_skin = make_pbr_mat(
        "SkimwingSkin", skin_alb, skin_nrm, skin_rgh,
        roughness=0.28, coat=0.58, normal_strength=1.1, tint=(0.86, 1.04, 1.02, 0.45),
    )
    mat_wing = make_pbr_mat(
        "SkimwingMembrane", skin_alb, skin_nrm, skin_rgh,
        roughness=0.32, coat=0.35, normal_strength=0.65,
        tint=(1.12, 0.88, 0.72, 0.62), double_sided=True, alpha=0.90,
        emission=(0.18, 0.36, 0.34), emission_strength=0.06,
    )
    mat_vein = make_pbr_mat(
        "SkimwingVein", None, None, None,
        base_color=(0.76, 0.72, 0.62, 1.0), roughness=0.45, alpha=0.82, double_sided=True,
    )
    mat_leather = make_pbr_mat(
        "BraidedLeather", None, None, None,
        base_color=(0.36, 0.24, 0.14, 1.0), roughness=0.78,
    )
    mat_hemp = make_pbr_mat(
        "BraidedRein", None, None, None,
        base_color=(0.56, 0.40, 0.24, 1.0), roughness=0.86,
    )
    mat_shell = make_pbr_mat(
        "SaddleShell", None, None, None,
        base_color=(0.88, 0.82, 0.72, 1.0), roughness=0.28, coat=0.5,
    )
    mat_navi = make_pbr_mat(
        "NaviSkin", None, None, None,
        base_color=(0.24, 0.48, 0.56, 1.0), roughness=0.42, coat=0.25,
    )
    mat_eye = make_pbr_mat(
        "SkimwingEye", None, None, None,
        base_color=(0.95, 0.68, 0.16, 1.0), roughness=0.08, coat=0.9,
        emission=(0.85, 0.52, 0.10), emission_strength=0.35,
    )
    mat_claw = make_pbr_mat(
        "WingClaw", None, None, None,
        base_color=(0.18, 0.14, 0.12, 1.0), roughness=0.32, coat=0.4,
    )
    mat_obsidian = make_pbr_mat(
        "SpearObsidian", None, None, None,
        base_color=(0.12, 0.16, 0.20, 1.0), roughness=0.14, metallic=0.35, coat=0.8,
    )

    # 1. Body (fusiform reptile torso along +Y forward, Z up)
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

    # Dorsal crest ridge along torso back
    dorsal_pts = [Vector((0, -1.4, 0.45)), Vector((0, -0.5, 0.72)), Vector((0, 0.35, 0.90)), Vector((0, 1.05, 0.84))]
    dorsal_r = [(0.05, 0.16), (0.07, 0.22), (0.08, 0.20), (0.05, 0.14)]
    dorsal = make_tube_mesh("BodyDorsal", dorsal_pts, dorsal_r, rings=8, uv_v_scale=0.8)
    dorsal.data.materials.append(mat_skin)
    dorsal.parent = body

    # 2. NeckHead (pivoted at shoulder collar (0, 1.05, 0.48) so it arches cleanly ahead!)
    neck_pivot = Vector((0.0, 1.05, 0.48))
    neck_obj = bpy.data.objects.new("NeckHead", None)
    link_obj(neck_obj)
    neck_obj.location = neck_pivot
    neck_obj.parent = root

    neck_pts = [
        Vector((0, -0.10, 0.0)), Vector((0, 0.45, 0.14)), Vector((0, 1.05, 0.34)),
        Vector((0, 1.65, 0.56)), Vector((0, 2.25, 0.72)), Vector((0, 2.70, 0.76)),
        Vector((0, 3.15, 0.72)), Vector((0, 3.65, 0.64)), Vector((0, 4.10, 0.56)),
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

    # Brow horn crests (distinctive curved backward horns matching target!)
    for side in (-1, 1):
        crest_pts = [
            Vector((side * 0.17, 2.48, 0.86)),
            Vector((side * 0.28, 2.18, 0.94)),
            Vector((side * 0.34, 1.88, 0.90)),
        ]
        crest = make_tube_mesh(f"HeadCrest_{side}", crest_pts, [0.068, 0.048, 0.015], rings=8)
        crest.data.materials.append(mat_skin)
        crest.parent = neck_obj

        # Trailing neural-whip barbels / whiskers below horns
        whisk_pts = [
            Vector((side * 0.20, 2.38, 0.72)),
            Vector((side * 0.32, 1.98, 0.64)),
            Vector((side * 0.42, 1.56, 0.58)),
            Vector((side * 0.50, 1.24, 0.55)),
        ]
        whisk = make_tube_mesh(f"Whisker_{side}", whisk_pts, [0.025, 0.018, 0.012, 0.006], rings=6)
        whisk.data.materials.append(mat_leather)
        whisk.parent = neck_obj

        # Amber eyes
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.048, location=(side * 0.20, 2.66, 0.79))
        eye = bpy.context.active_object
        eye.name = f"Eye_{side}"
        eye.data.materials.append(mat_eye)
        set_smooth(eye)
        eye.parent = neck_obj

    # Leather neck collar band (anchors braided reins!)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.25, minor_radius=0.045, major_segments=20, minor_segments=10,
        location=(0, 1.52, 0.52), rotation=(math.radians(72), 0, 0),
    )
    collar = bpy.context.active_object
    collar.name = "NeckCollar"
    collar.data.materials.append(mat_leather)
    set_smooth(collar)
    collar.parent = neck_obj

    # 3. Wings (WingL, WingR pivoted at shoulders ±0.48, 0.52, 0.56)
    for side, wname in ((-1, "WingL"), (1, "WingR")):
        wp = bpy.data.objects.new(wname, None)
        link_obj(wp)
        wp.location = Vector((side * 0.46, 0.55, 0.52))
        wp.parent = root

        # Muscular leading wing-arm arching outward & slightly forward toward camera sides!
        arm_pts = [
            Vector((0.0, 0.0, 0.0)),
            Vector((side * 0.95, 0.16, 0.18)),
            Vector((side * 1.95, 0.30, 0.40)),
            Vector((side * 2.90, 0.18, 0.62)),
            Vector((side * 3.70, -0.05, 0.84)),
        ]
        arm_r = [0.24, 0.17, 0.13, 0.10, 0.065]
        wing_arm = make_tube_mesh(f"{wname}_Arm", arm_pts, arm_r, rings=10, uv_v_scale=0.6)
        wing_arm.data.materials.append(mat_skin)
        apply_subsurf(wing_arm, 1)
        wing_arm.parent = wp

        # Iconic forward-hooked wing claw at wrist
        claw_pts = [
            Vector((side * 2.86, 0.18, 0.62)),
            Vector((side * 3.00, 0.56, 0.72)),
            Vector((side * 2.88, 0.92, 0.76)),
        ]
        claw = make_tube_mesh(f"{wname}_Claw", claw_pts, [0.075, 0.045, 0.008], rings=8)
        claw.data.materials.append(mat_claw)
        claw.parent = wp

        # 4 radiating phalange spars + scalloped translucent membrane
        spar_tips = [
            Vector((side * 4.95, 0.68, 1.38)),  # Leading translucent dragonfly-vein tip!
            Vector((side * 4.55, -0.45, 0.92)),
            Vector((side * 3.65, -1.25, 0.52)),
            Vector((side * 2.45, -1.65, 0.16)),
        ]
        wrist = arm_pts[3]
        for idx, tip in enumerate(spar_tips):
            mid = wrist.lerp(tip, 0.52) + Vector((0, 0.05, 0.08 if idx == 0 else -0.02))
            spar = make_tube_mesh(f"{wname}_Spar{idx}", [wrist, mid, tip], [0.055 if idx == 0 else 0.036, 0.026, 0.010], rings=6)
            spar.data.materials.append(mat_skin if idx == 0 else mat_vein)
            spar.parent = wp

        # Double-sided sculpted wing membrane mesh stretching from torso trailing edge out to wingtips
        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new("UVMap")
        le_pts = [
            Vector((0.0, 0.05, 0.02)),
            Vector((side * 0.95, 0.16, 0.18)),
            Vector((side * 1.95, 0.28, 0.39)),
            wrist,
            Vector((side * 3.92, 0.35, 0.98)),
            spar_tips[0],
        ]
        te_pts = [
            Vector((-side * 0.05, -1.45, -0.10)),
            Vector((side * 1.10, -1.68, 0.04)),
            Vector((side * 2.45, -1.65, 0.16)),
            spar_tips[2],
            spar_tips[1],
            spar_tips[0] * 0.94 + Vector((0, -0.22, -0.08)),
        ]
        cols = 6
        rows = 5
        grid = []
        for i in range(cols):
            col_v = []
            for j in range(rows):
                t = j / float(rows - 1)
                pos = le_pts[i].lerp(te_pts[i], t)
                # Gentle aerodynamic camber arch
                pos.z += math.sin(t * math.pi) * 0.10 * (1.0 - 0.35 * (i / float(cols - 1)))
                col_v.append(bm.verts.new(pos))
            grid.append(col_v)

        for i in range(cols - 1):
            for j in range(rows - 1):
                if side > 0:
                    verts = (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])
                else:
                    verts = (grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j])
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

    # 4. TailFin (pivoted at hip (0, -1.75, 0.08))
    tail_pivot = Vector((0.0, -1.75, 0.08))
    tail_obj = bpy.data.objects.new("TailFin", None)
    link_obj(tail_obj)
    tail_obj.location = tail_pivot
    tail_obj.parent = root

    t_pts = [Vector((0, 0, 0)), Vector((0, -0.9, -0.05)), Vector((0, -1.9, -0.02)), Vector((0, -3.0, 0.06)), Vector((0, -4.1, 0.14))]
    t_r = [(0.19, 0.22), (0.14, 0.18), (0.09, 0.13), (0.05, 0.10), (0.025, 0.06)]
    t_mesh = make_tube_mesh("TailBody", t_pts, t_r, rings=10)
    t_mesh.data.materials.append(mat_skin)
    t_mesh.parent = tail_obj

    # Vertical crescent swimming rudder fin
    f_pts = [Vector((0, -2.5, 0.04)), Vector((0, -3.2, 0.18)), Vector((0, -3.9, 0.34)), Vector((0, -4.35, 0.22)), Vector((0, -4.5, -0.18))]
    f_r = [(0.03, 0.10), (0.035, 0.30), (0.03, 0.44), (0.022, 0.32), (0.015, 0.08)]
    fin = make_tube_mesh("TailRudder", f_pts, f_r, rings=8)
    fin.data.materials.append(mat_wing)
    fin.parent = tail_obj

    # 5. Saddle (shell-studded woven harness sitting clearly in lower FPV frame!)
    saddle_obj = bpy.data.objects.new("Saddle", None)
    link_obj(saddle_obj)
    saddle_obj.location = Vector((0.0, 0.28, 0.90))
    saddle_obj.parent = root

    for yoff in (-0.18, 0.06, 0.28):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.52, minor_radius=0.055, major_segments=22, minor_segments=10,
            location=(0, yoff, -0.34), rotation=(math.radians(88), 0, 0),
        )
        strap = bpy.context.active_object
        strap.name = f"SaddleStrap_{yoff:.2f}"
        strap.data.materials.append(mat_leather)
        set_smooth(strap)
        strap.parent = saddle_obj

    # Cross X-straps + decorative ivory shells
    for side in (-1, 1):
        xs = make_tube_mesh(
            f"SaddleCross_{side}",
            [Vector((side * 0.34, -0.22, -0.02)), Vector((0, 0.06, 0.08)), Vector((-side * 0.32, 0.34, -0.02))],
            [0.042, 0.048, 0.042], rings=8,
        )
        xs.data.materials.append(mat_leather)
        xs.parent = saddle_obj
        for k in range(3):
            bpy.ops.mesh.primitive_uv_sphere_add(
                segments=8, ring_count=6, radius=0.036,
                location=(side * (0.14 + k * 0.09), 0.14 - k * 0.05, 0.06 - k * 0.02),
            )
            sh = bpy.context.active_object
            sh.name = f"Shell_{side}_{k}"
            sh.scale = (1.0, 1.3, 0.55)
            sh.data.materials.append(mat_shell)
            set_smooth(sh)
            sh.parent = saddle_obj

    # 6. Braided Reins (ReinL, ReinR) anchored on neck collar curving smoothly back to rider hands!
    for side, rname in ((-1, "ReinL"), (1, "ReinR")):
        rp = [
            Vector((side * 0.24, 2.52, 1.00)),
            Vector((side * 0.34, 1.92, 1.04)),
            Vector((side * 0.42, 1.24, 1.06)),
            Vector((side * 0.44, 0.72, 1.06)),
            Vector((side * 0.46, 0.25, 0.96)),
        ]
        rein = make_tube_mesh(rname, rp, [0.028, 0.032, 0.038, 0.042, 0.038], rings=8, uv_v_scale=1.6)
        rein.data.materials.append(mat_hemp)
        rein.parent = root

    # 7. Rider Forearms & Hands gripping the reins (ArmL, ArmR positioned nicely for FPV view!)
    for side, aname in ((-1, "ArmL"), (1, "ArmR")):
        arm_root = bpy.data.objects.new(aname, None)
        link_obj(arm_root)
        arm_root.location = Vector((side * 0.62, 0.18, 0.88))
        arm_root.parent = root

        ap = [
            Vector((0.0, 0.0, 0.0)),
            Vector((-side * 0.08, 0.26, 0.12)),
            Vector((-side * 0.16, 0.56, 0.20)),
            Vector((-side * 0.18, 0.72, 0.22)),
        ]
        arm_m = make_tube_mesh(f"{aname}_Forearm", ap, [0.088, 0.072, 0.056, 0.068], rings=10)
        arm_m.data.materials.append(mat_navi)
        apply_subsurf(arm_m, 1)
        arm_m.parent = arm_root

        # Sculpted gripping fist wrapping around the braided rein
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.075, location=(-side * 0.18, 0.76, 0.23))
        fist = bpy.context.active_object
        fist.name = f"{aname}_Hand"
        fist.scale = (1.15, 0.95, 0.88)
        fist.data.materials.append(mat_navi)
        set_smooth(fist)
        fist.parent = arm_root

        # Leather wrist wrap
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.058, minor_radius=0.015, major_segments=14, minor_segments=8,
            location=(-side * 0.14, 0.58, 0.20), rotation=(math.radians(78), 0, -side * 0.3),
        )
        wrap = bpy.context.active_object
        wrap.name = f"{aname}_Wrap"
        wrap.data.materials.append(mat_leather)
        set_smooth(wrap)
        wrap.parent = arm_root

    # 8. Spear (tucked cleanly along right flank of saddle)
    spear_pts = [Vector((0.68, -0.9, 0.66)), Vector((0.68, 0.6, 0.74)), Vector((0.66, 2.15, 0.82))]
    spear_shaft = make_tube_mesh("Spear", spear_pts, [0.022, 0.026, 0.018], rings=8)
    spear_shaft.data.materials.append(mat_leather)
    spear_shaft.parent = root
    spear_tip = make_tube_mesh(
        "SpearTip",
        [Vector((0.66, 2.12, 0.82)), Vector((0.66, 2.38, 0.83)), Vector((0.65, 2.66, 0.84))],
        [(0.020, 0.014), (0.048, 0.016), (0.004, 0.004)], rings=8,
    )
    spear_tip.data.materials.append(mat_obsidian)
    spear_tip.parent = spear_shaft

    all_objs = [o for o in bpy.context.scene.objects]
    cap_scene_images(1024)
    export_glb(all_objs, "skimwing_hero.glb")


def build_sea_arch():
    print("Building sea_arch_pandora.glb...")
    clear_scene()
    root = bpy.data.objects.new("SeaArchRoot", None)
    link_obj(root)

    # Use real Poly Haven cliff PBR texture downloaded earlier!
    cliff_tex_dir = os.path.join(PH_DIR, "coastal_cliff_04", "textures")
    alb = nrm = rgh = None
    if os.path.isdir(cliff_tex_dir):
        for fn in os.listdir(cliff_tex_dir):
            lf = fn.lower()
            if "diff" in lf or "col" in lf or "albedo" in lf:
                alb = os.path.join(cliff_tex_dir, fn)
            elif "nor" in lf:
                nrm = os.path.join(cliff_tex_dir, fn)
            elif "rough" in lf or "arm" in lf:
                rgh = os.path.join(cliff_tex_dir, fn)
    mat_arch = make_pbr_mat(
        "ArchVolcanicMoss", alb, nrm, rgh,
        base_color=(0.30, 0.32, 0.28, 1.0), roughness=0.88, normal_strength=1.25,
        tint=(0.76, 0.82, 0.70, 0.55),
    )
    mat_moss = make_pbr_mat(
        "ArchMossCrown", None, None, None,
        base_color=(0.18, 0.28, 0.14, 1.0), roughness=0.92,
    )
    mat_vine = make_pbr_mat(
        "ArchVines", None, None, None,
        base_color=(0.14, 0.24, 0.12, 1.0), roughness=0.86, double_sided=True,
    )

    rng = random.Random(42)
    n_seg = 30
    pts = []
    radii = []
    span = 36.0  # half-span -> 72m wide arch!
    height = 31.0
    for i in range(n_seg):
        t = i / float(n_seg - 1)
        ang = math.pi * (1.0 - t)
        x = math.cos(ang) * span
        # Slightly asymmetric organic arch peak matching target
        z = math.sin(ang) * height - 6.0 + math.sin(t * 9.0) * 1.1
        y = math.sin(t * 6.0) * 2.2
        pts.append(Vector((x, y, z)))
        edge = abs(t - 0.5) * 2.0  # 0 at crown, 1 at feet
        rx = 5.2 + edge * 5.8 + rng.uniform(-0.8, 0.9)
        rz = 3.8 + edge * 4.5 + rng.uniform(-0.5, 0.7)
        radii.append((rx, rz))

    arch = make_tube_mesh("SeaArchBody", pts, radii, rings=16, uv_v_scale=0.065)
    # Sculpt craggy volcanic strata displacement
    for v in arch.data.vertices:
        n1 = math.sin(v.co.x * 0.22 + v.co.z * 0.35) * math.cos(v.co.y * 0.28)
        n2 = math.sin(v.co.x * 0.65 - v.co.y * 0.55 + v.co.z * 0.52)
        strata = math.sin(v.co.z * 0.85) * 0.45
        v.co += v.normal * (n1 * 1.35 + n2 * 0.55 + strata)
    arch.data.update()
    arch.data.materials.append(mat_arch)
    set_smooth(arch)
    arch.parent = root

    # Mossy cap clusters along the top ridge
    for idx in range(7, 23, 2):
        p = pts[idx] + Vector((0, rng.uniform(-1.5, 1.5), radii[idx][1] * 0.85))
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=rng.uniform(2.6, 4.2), location=p)
        cap = bpy.context.active_object
        cap.name = f"ArchMoss_{idx}"
        cap.scale = (1.5, 1.2, 0.42)
        cap.data.materials.append(mat_moss)
        set_smooth(cap)
        cap.parent = root

    # Hanging tropical vine curtains underneath the arch soffit
    for idx in range(9, 22):
        if rng.random() < 0.28:
            continue
        base = pts[idx] + Vector((rng.uniform(-1.2, 1.2), rng.uniform(-1.8, 1.8), -radii[idx][1] * 0.65))
        length = rng.uniform(3.5, 9.5)
        vp = [
            base,
            base + Vector((rng.uniform(-0.4, 0.4), rng.uniform(-0.3, 0.3), -length * 0.5)),
            base + Vector((rng.uniform(-0.7, 0.7), rng.uniform(-0.5, 0.5), -length)),
        ]
        vine = make_tube_mesh(f"ArchVine_{idx}", vp, [0.18, 0.11, 0.04], rings=5)
        vine.data.materials.append(mat_vine)
        vine.parent = root

    cap_scene_images(1024)
    export_glb([o for o in bpy.context.scene.objects], "sea_arch_pandora.glb")


def build_ilu_creature():
    print("Building ilu_creature.glb...")
    clear_scene()
    root = bpy.data.objects.new("IluRoot", None)
    link_obj(root)

    skin_alb = os.path.join(TEX_DIR, "skimwing_skin_albedo.jpg")
    skin_nrm = os.path.join(TEX_DIR, "skimwing_skin_normal.jpg")
    skin_rgh = os.path.join(TEX_DIR, "skimwing_skin_rough.jpg")

    mat_ilu = make_pbr_mat(
        "IluSkin", skin_alb, skin_nrm, skin_rgh,
        roughness=0.24, coat=0.65, normal_strength=0.8,
        tint=(0.75, 1.15, 1.25, 0.55), emission=(0.06, 0.34, 0.42), emission_strength=0.14,
    )
    mat_glow = make_pbr_mat(
        "IluSpots", None, None, None,
        base_color=(0.35, 0.92, 1.0, 1.0), roughness=0.2,
        emission=(0.25, 0.90, 1.0), emission_strength=0.45,
    )
    mat_eye = make_pbr_mat(
        "IluEye", None, None, None,
        base_color=(0.98, 0.85, 0.45, 1.0), roughness=0.06, coat=0.95,
    )

    pts = [
        Vector((0, -2.0, 0.0)), Vector((0, -1.3, 0.05)), Vector((0, -0.5, 0.10)),
        Vector((0, 0.3, 0.14)), Vector((0, 1.0, 0.22)), Vector((0, 1.65, 0.42)),
        Vector((0, 2.25, 0.55)), Vector((0, 2.65, 0.50)),
    ]
    rads = [
        (0.08, 0.10), (0.24, 0.22), (0.50, 0.36),
        (0.56, 0.40), (0.34, 0.28), (0.18, 0.20),
        (0.18, 0.17), (0.06, 0.06),
    ]
    body = make_tube_mesh("Body", pts, rads, rings=14, uv_v_scale=0.6)
    body.data.materials.append(mat_ilu)
    apply_subsurf(body, 1)
    body.parent = root

    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.045, location=(side * 0.13, 2.30, 0.59))
        eye = bpy.context.active_object
        eye.data.materials.append(mat_eye)
        set_smooth(eye)
        eye.parent = body

        # Front sweeping plesiosaur flipper
        fp = [
            Vector((side * 0.46, 0.30, 0.02)),
            Vector((side * 1.15, 0.02, -0.06)),
            Vector((side * 1.85, -0.45, -0.10)),
        ]
        flip = make_tube_mesh(f"FlipperF_{side}", fp, [(0.16, 0.05), (0.22, 0.04), (0.05, 0.02)], rings=8)
        flip.data.materials.append(mat_ilu)
        flip.parent = root

        # Hind steering flipper
        hp = [
            Vector((side * 0.34, -0.95, 0.0)),
            Vector((side * 0.85, -1.35, -0.05)),
            Vector((side * 1.22, -1.72, -0.08)),
        ]
        hflip = make_tube_mesh(f"FlipperB_{side}", hp, [(0.12, 0.04), (0.14, 0.03), (0.04, 0.015)], rings=8)
        hflip.data.materials.append(mat_ilu)
        hflip.parent = root

        # Soft bioluminescent flank dots
        for k, yy in enumerate((-0.4, 0.05, 0.5, 1.3)):
            bpy.ops.mesh.primitive_uv_sphere_add(segments=6, ring_count=4, radius=0.036, location=(side * (0.42 if k < 3 else 0.16), yy, 0.22 + (0.18 if k == 3 else 0.0)))
            dot = bpy.context.active_object
            dot.name = f"Spot_{side}_{k}"
            dot.data.materials.append(mat_glow)
            dot.parent = body

    # Articulated Tail fluke
    tail = bpy.data.objects.new("Tail", None)
    link_obj(tail)
    tail.location = Vector((0, -1.85, 0.0))
    tail.parent = root
    tp = [Vector((0, 0, 0)), Vector((0, -0.75, -0.02)), Vector((0, -1.35, 0.02))]
    tm = make_tube_mesh("TailBody", tp, [(0.14, 0.10), (0.12, 0.06), (0.55, 0.04)], rings=10)
    tm.data.materials.append(mat_ilu)
    tm.parent = tail

    cap_scene_images(1024)
    export_glb([o for o in bpy.context.scene.objects], "ilu_creature.glb")


def build_akula_shark():
    print("Building akula_shark.glb...")
    clear_scene()
    root = bpy.data.objects.new("AkulaRoot", None)
    link_obj(root)

    alb = os.path.join(TEX_DIR, "akula_skin_albedo.jpg")
    nrm = os.path.join(TEX_DIR, "akula_skin_normal.jpg")
    rgh = os.path.join(TEX_DIR, "akula_skin_rough.jpg")
    mat_akula = make_pbr_mat(
        "AkulaArmor", alb, nrm, rgh,
        roughness=0.34, coat=0.45, normal_strength=1.2,
    )
    mat_eye = make_pbr_mat(
        "AkulaEye", None, None, None,
        base_color=(0.95, 0.26, 0.14, 1.0), roughness=0.08,
        emission=(0.95, 0.22, 0.08), emission_strength=0.45,
    )

    pts = [
        Vector((0, -3.4, 0.0)), Vector((0, -2.0, 0.08)), Vector((0, -0.5, 0.22)),
        Vector((0, 1.2, 0.26)), Vector((0, 2.7, 0.16)), Vector((0, 3.8, 0.08)),
        Vector((0, 4.5, 0.04)),
    ]
    rads = [
        (0.28, 0.34), (0.62, 0.62), (0.98, 0.88),
        (1.06, 0.90), (0.86, 0.62), (0.58, 0.34),
        (0.18, 0.14),
    ]
    body = make_tube_mesh("Body", pts, rads, rings=16, uv_v_scale=0.32)
    body.data.materials.append(mat_akula)
    apply_subsurf(body, 1)
    body.parent = root

    # Aggressive dorsal fin + armored crest scutes
    dorsal = make_tube_mesh(
        "DorsalFin",
        [Vector((0, 0.4, 0.95)), Vector((0, -0.25, 1.95)), Vector((0, -0.95, 2.45))],
        [(0.18, 0.55), (0.10, 0.42), (0.04, 0.16)], rings=8,
    )
    dorsal.data.materials.append(mat_akula)
    dorsal.parent = body

    for side in (-1, 1):
        pf = make_tube_mesh(
            f"Pectoral_{side}",
            [Vector((side * 0.88, 1.2, -0.22)), Vector((side * 2.1, 0.35, -0.45)), Vector((side * 3.1, -0.45, -0.58))],
            [(0.24, 0.10), (0.34, 0.08), (0.08, 0.03)], rings=8,
        )
        pf.data.materials.append(mat_akula)
        pf.parent = body

        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.09, location=(side * 0.68, 3.05, 0.28))
        eye = bpy.context.active_object
        eye.data.materials.append(mat_eye)
        eye.parent = body

    tail = bpy.data.objects.new("Tail", None)
    link_obj(tail)
    tail.location = Vector((0, -3.25, 0.0))
    tail.parent = root
    tm = make_tube_mesh(
        "TailStem",
        [Vector((0, 0, 0)), Vector((0, -1.2, 0.0)), Vector((0, -2.1, 0.0))],
        [(0.26, 0.34), (0.18, 0.42), (0.06, 0.16)], rings=8,
    )
    tm.data.materials.append(mat_akula)
    tm.parent = tail
    fluke_up = make_tube_mesh(
        "TailFlukeUp",
        [Vector((0, -1.65, 0.12)), Vector((0, -2.4, 1.15)), Vector((0, -2.85, 1.95))],
        [(0.08, 0.32), (0.06, 0.24), (0.03, 0.08)], rings=6,
    )
    fluke_up.data.materials.append(mat_akula)
    fluke_up.parent = tail
    fluke_dn = make_tube_mesh(
        "TailFlukeDn",
        [Vector((0, -1.65, -0.10)), Vector((0, -2.2, -0.95)), Vector((0, -2.55, -1.35))],
        [(0.07, 0.26), (0.05, 0.18), (0.03, 0.06)], rings=6,
    )
    fluke_dn.data.materials.append(mat_akula)
    fluke_dn.parent = tail

    cap_scene_images(1024)
    export_glb([o for o in bpy.context.scene.objects], "akula_shark.glb")


def build_tulkun_whale():
    print("Building tulkun_whale.glb...")
    clear_scene()
    root = bpy.data.objects.new("TulkunRoot", None)
    link_obj(root)

    alb = os.path.join(TEX_DIR, "akula_skin_albedo.jpg")
    nrm = os.path.join(TEX_DIR, "akula_skin_normal.jpg")
    rgh = os.path.join(TEX_DIR, "akula_skin_rough.jpg")
    mat_tulkun = make_pbr_mat(
        "TulkunHide", alb, nrm, rgh,
        roughness=0.28, coat=0.58, normal_strength=0.95,
        tint=(0.48, 0.62, 0.78, 0.65),
    )
    mat_glow = make_pbr_mat(
        "TulkunBiolume", None, None, None,
        base_color=(0.30, 0.88, 1.0, 1.0), roughness=0.22,
        emission=(0.22, 0.86, 1.0), emission_strength=0.42,
    )

    pts = [
        Vector((0, -11.5, 0.0)), Vector((0, -7.0, 0.2)), Vector((0, -2.0, 0.6)),
        Vector((0, 3.5, 0.8)), Vector((0, 8.2, 0.7)), Vector((0, 11.4, 0.4)),
        Vector((0, 13.4, 0.0)),
    ]
    rads = [
        (0.9, 1.0), (1.8, 1.9), (3.1, 2.8),
        (3.8, 3.2), (3.4, 2.8), (2.4, 2.0),
        (1.0, 0.9),
    ]
    body = make_tube_mesh("Body", pts, rads, rings=18, uv_v_scale=0.14)
    body.data.materials.append(mat_tulkun)
    apply_subsurf(body, 1)
    body.parent = root

    # Iconic Tulkun flared bowhead crest / horn shield!
    crest = make_tube_mesh(
        "HornCrest",
        [Vector((-2.6, 8.6, 2.1)), Vector((0.0, 10.6, 2.9)), Vector((2.6, 8.6, 2.1))],
        [(0.7, 0.9), (1.2, 1.3), (0.7, 0.9)], rings=10,
    )
    crest.data.materials.append(mat_tulkun)
    crest.parent = body

    for side in (-1, 1):
        flip = make_tube_mesh(
            f"Pectoral_{side}",
            [Vector((side * 3.1, 3.6, -1.0)), Vector((side * 6.8, 1.4, -1.8)), Vector((side * 9.5, -1.4, -2.3))],
            [(0.95, 0.36), (1.35, 0.28), (0.35, 0.10)], rings=10,
        )
        flip.data.materials.append(mat_tulkun)
        flip.parent = body

        for k in range(5):
            yy = 8.0 - k * 3.6
            xx = side * (2.6 + (1.0 if k in (1, 2) else 0.3))
            bpy.ops.mesh.primitive_uv_sphere_add(segments=6, ring_count=4, radius=0.22, location=(xx, yy, 1.1 - k * 0.15))
            dot = bpy.context.active_object
            dot.name = f"Biolume_{side}_{k}"
            dot.scale = (0.5, 2.2, 0.5)
            dot.data.materials.append(mat_glow)
            dot.parent = body

    tail = bpy.data.objects.new("Tail", None)
    link_obj(tail)
    tail.location = Vector((0, -10.8, 0.0))
    tail.parent = root
    tm = make_tube_mesh(
        "TailFluke",
        [Vector((-5.2, -3.4, 0.0)), Vector((0.0, -0.8, 0.0)), Vector((5.2, -3.4, 0.0))],
        [(0.4, 0.18), (1.5, 0.55), (0.4, 0.18)], rings=10,
    )
    tm.data.materials.append(mat_tulkun)
    tm.parent = tail

    cap_scene_images(1024)
    export_glb([o for o in bpy.context.scene.objects], "tulkun_whale.glb")


def build_reef_kit():
    print("Building reef_kit.glb...")
    clear_scene()

    coral_alb = os.path.join(TEX_DIR, "coral_biolume_albedo.jpg")
    coral_nrm = os.path.join(TEX_DIR, "coral_biolume_normal.jpg")
    coral_rgh = os.path.join(TEX_DIR, "coral_biolume_rough.jpg")

    mat_wood = make_pbr_mat(
        "Driftwood", None, None, None,
        base_color=(0.34, 0.25, 0.16, 1.0), roughness=0.88,
    )
    mat_rope = make_pbr_mat(
        "GateRope", None, None, None,
        base_color=(0.55, 0.42, 0.26, 1.0), roughness=0.90,
    )
    mat_glyph = make_pbr_mat(
        "GateGlyphGlow", None, None, None,
        base_color=(0.25, 0.92, 0.98, 1.0), roughness=0.25,
        emission=(0.18, 0.92, 1.0), emission_strength=1.15,
    )
    mat_pearl = make_pbr_mat(
        "SpiritPearlCore", None, None, None,
        base_color=(0.76, 0.98, 1.0, 1.0), roughness=0.06, coat=1.0,
        emission=(0.35, 0.94, 1.0), emission_strength=1.35,
    )
    mat_coral = make_pbr_mat(
        "CoralBiolume", coral_alb, coral_nrm, coral_rgh,
        roughness=0.55, normal_strength=1.0,
        emission=(0.12, 0.45, 0.48), emission_strength=0.18,
    )
    mat_anemone = make_pbr_mat(
        "AnemoneGlow", coral_alb, coral_nrm, coral_rgh,
        roughness=0.35, emission=(0.16, 0.72, 0.85), emission_strength=0.45,
    )
    mat_spirit_leaf = make_pbr_mat(
        "SpiritTendrils", None, None, None,
        base_color=(0.45, 0.86, 1.0, 1.0), roughness=0.38,
        emission=(0.26, 0.80, 1.0), emission_strength=0.68, double_sided=True,
    )
    mat_drone = make_pbr_mat(
        "RdaGunmetal", None, None, None,
        base_color=(0.22, 0.26, 0.28, 1.0), roughness=0.34, metallic=0.82,
    )
    mat_drone_eye = make_pbr_mat(
        "RdaBeacon", None, None, None,
        base_color=(1.0, 0.56, 0.12, 1.0), roughness=0.1,
        emission=(1.0, 0.48, 0.08), emission_strength=1.8,
    )

    # 1. GateArch (woven parabolic Pandoran buoy arch matching target frame!)
    gate = bpy.data.objects.new("GateArch", None)
    link_obj(gate)
    n_g = 24
    g_pts = []
    g_rad = []
    for i in range(n_g):
        t = i / float(n_g - 1)
        ang = math.pi * (1.0 - t)
        x = math.cos(ang) * 7.2
        z = math.sin(ang) * 10.6 - 0.6
        g_pts.append(Vector((x, 0, z)))
        g_rad.append(0.36 + 0.16 * abs(t - 0.5))
    main_arch = make_tube_mesh("GateWoodMain", g_pts, g_rad, rings=10)
    main_arch.data.materials.append(mat_wood)
    main_arch.parent = gate
    # Secondary braided inner & outer reed ribs
    for offset in (-0.34, 0.34):
        op = [p + Vector((math.sin(i * 0.9) * 0.16, offset, math.cos(i * 0.8) * 0.12)) for i, p in enumerate(g_pts)]
        rib = make_tube_mesh(f"GateRib_{offset:.2f}", op, [0.13] * n_g, rings=6)
        rib.data.materials.append(mat_rope)
        rib.parent = gate
    # Glowing cyan painted glyph wraps on both inner sides
    for side in (-1, 1):
        for k in range(3):
            idx = 4 + k if side < 0 else n_g - 5 - k
            bpy.ops.mesh.primitive_torus_add(
                major_radius=0.48, minor_radius=0.065, major_segments=14, minor_segments=6,
                location=g_pts[idx], rotation=(math.radians(32 * side), math.radians(65), 0),
            )
            ring = bpy.context.active_object
            ring.name = f"GateGlyph_{side}_{k}"
            ring.data.materials.append(mat_glyph)
            ring.parent = gate

    # 2. SpiritPearl (iridescent glowing pearl + braided bamboo halo)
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
    halo.data.materials.append(mat_rope)
    halo.parent = pearl

    # 3. CoralFan (layered organic elkhorn/table coral cluster)
    coral = bpy.data.objects.new("CoralFan", None)
    link_obj(coral)
    rng = random.Random(9)
    for k in range(5):
        ang = k * (2.0 * math.pi / 5.0)
        dx, dy = math.cos(ang) * 0.65, math.sin(ang) * 0.65
        bp = [
            Vector((0, 0, 0)),
            Vector((dx * 0.8, dy * 0.8, 0.9 + rng.uniform(0, 0.4))),
            Vector((dx * 1.9, dy * 1.9, 1.7 + rng.uniform(0, 0.6))),
        ]
        br = make_tube_mesh(f"CoralBranch_{k}", bp, [0.34, 0.24, 0.08], rings=8)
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

    # 4. AnemoneGlow (bulbous glowing reef anemones)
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

    # 5. SpiritTree (graceful coastal Pandora Spirit Tree with cascading glowing tendrils)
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

    # 6. RdaDrone (twin-duct recon patrol drone for Stage 2)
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

    cap_scene_images(1024)
    export_glb([o for o in bpy.context.scene.objects], "reef_kit.glb")


def main():
    print("=== AWA'ATLU Headless Blender 4.0.2 Pipeline ===")
    # 1. Optimize Poly Haven photogrammetry bundles
    optimize_polyhaven("coastal_cliff_04", "coastal_cliff_04_1k.gltf", "ph_cliff_04.glb", target_faces=11000)
    optimize_polyhaven("coastal_cliff_02", "coastal_cliff_02_1k.gltf", "ph_cliff_02.glb", target_faces=11000)
    optimize_polyhaven("coast_rocks_01", "coast_rocks_01_1k.gltf", "ph_rocks_01.glb", target_faces=6500)
    optimize_polyhaven("coast_rocks_03", "coast_rocks_03_1k.gltf", "ph_rocks_03.glb", target_faces=6500)
    optimize_polyhaven("rock_moss_set_01", "rock_moss_set_01_1k.gltf", "ph_moss_rocks.glb", target_faces=9000)
    optimize_polyhaven("island_tree_01", "island_tree_01_1k.gltf", "ph_island_tree_01.glb", target_faces=13500, leaf_mask=True)
    optimize_polyhaven("island_tree_02", "island_tree_02_1k.gltf", "ph_island_tree_02.glb", target_faces=13500, leaf_mask=True)

    # 2. Build sculpted organic hero GLBs
    build_skimwing_hero()
    build_sea_arch()
    build_ilu_creature()
    build_akula_shark()
    build_tulkun_whale()
    build_reef_kit()
    print("=== BLENDER_ASSETS_DONE ===")


if __name__ == "__main__":
    main()
