#!/usr/bin/env python3
"""
Build a low, warm, sandy tropical atoll island (NO tall dark cliffs!) with
gently sloping golden-white coral sand beach, tropical trees, ferns, and low shore stones.
Exports to public/models/coral_island_b.glb (< 2.5 MB).
"""
import math
import random
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector

ROOT = Path("/home/antigravity/awaatlu")
MODELS_OUT = ROOT / "public" / "models"
TEX_DIR = ROOT / "public" / "textures"
PH_DIR = ROOT / "assets_src" / "v3" / "polyhaven"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth(obj):
    if obj.type == "MESH" and obj.data:
        for p in obj.data.polygons:
            p.use_smooth = True


def make_sand_mat():
    mat = bpy.data.materials.new(name="TropicalBeachSand")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.90, 0.83, 0.67, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.88
    alb = TEX_DIR / "coast_sand_albedo.jpg"
    nrm = TEX_DIR / "coast_sand_normal.jpg"
    if alb.exists():
        img = bpy.data.images.load(str(alb), check_existing=True)
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        # Warm brightening mix so beach sand looks sunlit tropical white-gold
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.inputs["Factor"].default_value = 0.35
        mix.inputs["B"].default_value = (0.96, 0.90, 0.75, 1.0)
        nt.links.new(node.outputs["Color"], mix.inputs["A"])
        nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    if nrm.exists():
        img = bpy.data.images.load(str(nrm), check_existing=True)
        img.colorspace_settings.name = "Non-Color"
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = img
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 0.55
        nt.links.new(node.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_grass_mat():
    mat = bpy.data.materials.new(name="AtollGrass")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.16, 0.38, 0.14, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.85
    return mat


def load_ph_template(asset_id: str, max_polys=1100, tex_size=384):
    gltf_path = PH_DIR / asset_id / f"{asset_id}.gltf"
    if not gltf_path.exists():
        return []
    before = set(bpy.data.objects)
    before_imgs = set(bpy.data.images)
    bpy.ops.import_scene.gltf(filepath=str(gltf_path))
    new_objs = list(set(bpy.data.objects) - before)

    for img in (set(bpy.data.images) - before_imgs):
        try:
            if img.size[0] > tex_size or img.size[1] > tex_size:
                img.scale(min(tex_size, img.size[0]), min(tex_size, img.size[1]))
                img.pack()
        except Exception:
            pass

    meshes = [o for o in new_objs if o.type == "MESH" and o.data]
    for o in meshes:
        n_poly = len(o.data.polygons)
        if n_poly > max_polys:
            bpy.context.view_layer.objects.active = o
            dec = o.modifiers.new("FastDec", "DECIMATE")
            dec.decimate_type = "COLLAPSE"
            dec.ratio = max(0.03, min(0.85, max_polys / float(n_poly)))
            bpy.ops.object.modifier_apply(modifier=dec.name)
            set_smooth(o)
    for o in new_objs:
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    for o in meshes:
        if o.name in bpy.context.scene.collection.objects:
            bpy.context.scene.collection.objects.unlink(o)
    return meshes


def place_instance(meshes, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0, name="Inst"):
    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    root.location = loc
    root.rotation_euler = rot
    root.scale = (scale, scale, scale)
    for i, src in enumerate(meshes):
        inst = bpy.data.objects.new(f"{name}_{i}", src.data)
        inst.location = src.location
        inst.rotation_euler = src.rotation_euler
        inst.scale = src.scale
        bpy.context.scene.collection.objects.link(inst)
        inst.parent = root
    return root


def build_sandy_atoll():
    print("Building low sandy tropical atoll island (coral_island_b.glb)...")
    clear_scene()
    rng = random.Random(42)

    mat_sand = make_sand_mat()
    mat_grass = make_grass_mat()

    # 1. Wide, low, gently sloping golden-white coral sand beach (radius ~26m dry, sloping to -10m submerged)
    mesh = bpy.data.meshes.new("SandyAtollBeach")
    obj = bpy.data.objects.new("SandyAtollBeach", mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    n_rad, n_ang = 14, 36
    rings = []
    for r_i in range(n_rad):
        t = r_i / (n_rad - 1)
        rad = 0.6 + t * 34.0
        # Gentle low dome: +3.2m at center -> 0.0m at r=22m -> -10m at r=34.6m
        if t < 0.65:
            u = t / 0.65
            z_base = 3.2 * math.cos(u * math.pi * 0.5)
        else:
            u = (t - 0.65) / 0.35
            z_base = -10.5 * (u ** 1.45)
        ring = []
        for a_i in range(n_ang):
            ang = (a_i / n_ang) * math.pi * 2.0
            # Natural crescent/oval tropical sandbar shape
            wob = 1.0 + 0.16 * math.cos(ang * 2.0 + 0.4) + 0.09 * math.sin(ang * 3.0 - 0.8)
            x = math.cos(ang) * rad * wob
            y = math.sin(ang) * rad * wob
            z = z_base + 0.18 * math.sin(ang * 4.0 + r_i * 0.5) * (1.0 - t)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)

    for i in range(len(rings) - 1):
        for j in range(n_ang):
            jn = (j + 1) % n_ang
            f = bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
            for loop in f.loops:
                loop[uv_layer].uv = (loop.vert.co.x * 0.12, loop.vert.co.y * 0.12)
    f0 = bm.faces.new(rings[0])
    for loop in f0.loops:
        loop[uv_layer].uv = (loop.vert.co.x * 0.12, loop.vert.co.y * 0.12)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat_sand)
    set_smooth(obj)

    # 2. Soft low grassy tropical crown patch in the center of the sandy island
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=1.0, location=(0, 0, 1.35))
    crown = bpy.context.active_object
    crown.name = "TropicalCrown"
    crown.scale = (14.5, 11.8, 2.05)
    crown.data.materials.append(mat_grass)
    set_smooth(crown)

    # 3. Tropical island trees, lush ferns, and low beach stones (ZERO tall cliffs!)
    tree1 = load_ph_template("island_tree_01", max_polys=1200, tex_size=384)
    tree2 = load_ph_template("island_tree_02", max_polys=1200, tex_size=384)
    fern = load_ph_template("fern_02", max_polys=450, tex_size=256)
    rock = load_ph_template("coast_rocks_01", max_polys=700, tex_size=384)

    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    # Cluster of 9 lush tropical trees across the sandy island crown
    for i in range(9):
        ang = (i / 9.0) * math.pi * 2.0 + rng.uniform(-0.25, 0.25)
        dist = rng.uniform(1.8, 12.5)
        tx, ty = math.cos(ang) * dist, math.sin(ang) * dist
        hit, loc, _, _, _, _ = bpy.context.scene.ray_cast(depsgraph, Vector((tx, ty, 20.0)), Vector((0, 0, -1)))
        if hit and loc.z > 0.6:
            tpl = tree1 if i % 2 == 0 else tree2
            place_instance(
                tpl,
                loc=(loc.x, loc.y, loc.z - 0.25),
                rot=(rng.uniform(-0.08, 0.08), rng.uniform(-0.08, 0.08), rng.uniform(0, 6.28)),
                scale=rng.uniform(1.2, 1.85),
                name=f"AtollTree_{i}",
            )

    # 12 lush tropical ferns tucked around tree trunks
    for i in range(12):
        ang = (i / 12.0) * math.pi * 2.0 + rng.uniform(-0.3, 0.3)
        dist = rng.uniform(2.5, 13.5)
        fx, fy = math.cos(ang) * dist, math.sin(ang) * dist
        hit, loc, _, _, _, _ = bpy.context.scene.ray_cast(depsgraph, Vector((fx, fy, 20.0)), Vector((0, 0, -1)))
        if hit and loc.z > 0.5:
            place_instance(
                fern,
                loc=(loc.x, loc.y, loc.z - 0.08),
                rot=(0, 0, rng.uniform(0, 6.28)),
                scale=rng.uniform(1.8, 2.8),
                name=f"AtollFern_{i}",
            )

    # 6 low shoreline beach rocks (small & natural, never tall cliffs)
    for i in range(6):
        ang = (i / 6.0) * math.pi * 2.0 + rng.uniform(-0.3, 0.3)
        dist = rng.uniform(15.0, 19.5)
        rx, ry = math.cos(ang) * dist, math.sin(ang) * dist
        place_instance(
            rock,
            loc=(rx, ry, -0.35),
            rot=(0, 0, rng.uniform(0, 6.28)),
            scale=rng.uniform(0.65, 1.05),
            name=f"BeachStone_{i}",
        )

    out_path = MODELS_OUT / "coral_island_b.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="JPEG",
    )
    print(f"  -> Exported {out_path.name} ({out_path.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    build_sandy_atoll()
