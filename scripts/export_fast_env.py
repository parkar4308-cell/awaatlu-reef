#!/usr/bin/env python3
"""
Fast web-optimized Blender 4.0.2 exporter for TIDEBREAKER islands, sea arch, and whaling boats.
Imports each Poly Haven CC0 asset ONCE, decimates ONCE, instances cleanly, and exports <2.5 MB GLBs!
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
V3_SRC = ROOT / "assets_src" / "v3"
PH_DIR = V3_SRC / "polyhaven"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth(obj):
    if obj.type == "MESH" and obj.data:
        for p in obj.data.polygons:
            p.use_smooth = True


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


def load_ph_template(asset_id: str, max_polys=1400, tex_size=512):
    """Import a Poly Haven GLTF ONCE, decimate meshes cleanly, downscale textures, return list of mesh objs."""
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
            dec.ratio = max(0.02, min(0.85, max_polys / float(n_poly)))
            bpy.ops.object.modifier_apply(modifier=dec.name)
            set_smooth(o)
    # Remove any empties so only clean mesh templates remain
    for o in new_objs:
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    # Hide templates by unlinking from scene; we'll link instances!
    for o in meshes:
        if o.name in bpy.context.scene.collection.objects:
            bpy.context.scene.collection.objects.unlink(o)
    return meshes


def place_instance(meshes, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0, name="Inst", parent=None):
    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    root.location = loc
    root.rotation_euler = rot
    root.scale = (scale, scale, scale)
    if parent:
        root.parent = parent
    for i, src in enumerate(meshes):
        inst = bpy.data.objects.new(f"{name}_{i}", src.data)  # Shares mesh + materials (zero duplication!)
        inst.location = src.location
        inst.rotation_euler = src.rotation_euler
        inst.scale = src.scale
        bpy.context.scene.collection.objects.link(inst)
        inst.parent = root
    return root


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
    print(f"  -> Exported {filepath.name} ({filepath.stat().st_size / 1024:.1f} KB)")


def build_island_fast(filename, seed, cliff_id, rock_id, tree_id):
    print(f"[ISLAND] Building {filename}...")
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

    # Smooth organic sand shoal (extends smoothly below -9m so zero seams or floating edges!)
    mesh = bpy.data.meshes.new("IslandShoal")
    obj = bpy.data.objects.new("IslandShoal", mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    n_rad, n_ang = 10, 28
    rings = []
    for r_i in range(n_rad):
        t = r_i / (n_rad - 1)
        rad = 0.8 + t * 18.2
        z_base = 2.8 * math.cos(t * math.pi * 0.65) - (t ** 2.4) * 10.5
        ring = []
        for a_i in range(n_ang):
            ang = (a_i / n_ang) * math.pi * 2.0
            wob = 1.0 + 0.14 * math.sin(ang * 3.0 + seed) + 0.08 * math.cos(ang * 5.0 - seed * 0.7)
            ring.append(bm.verts.new((math.cos(ang) * rad * wob, math.sin(ang) * rad * wob, z_base)))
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

    cliff_tpl = load_ph_template(cliff_id, max_polys=1800, tex_size=512)
    rock_tpl = load_ph_template(rock_id, max_polys=900, tex_size=384)
    tree_tpl = load_ph_template(tree_id, max_polys=1400, tex_size=384)
    fern_tpl = load_ph_template("fern_02", max_polys=500, tex_size=256)

    place_instance(cliff_tpl, loc=(0, 0, -0.5), rot=(0, 0, rng.uniform(0, 6.28)), scale=2.45, name="MainCliff")
    for i in range(3):
        ang = i * 2.1 + rng.uniform(-0.3, 0.3)
        dist = rng.uniform(6.4, 9.6)
        place_instance(rock_tpl, loc=(math.cos(ang) * dist, math.sin(ang) * dist, -0.6), rot=(0, 0, rng.uniform(0, 6.28)), scale=rng.uniform(1.7, 2.4), name=f"ShoreRock_{i}")

    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    for i in range(4):
        ang = (i / 4.0) * math.pi * 2.0 + rng.uniform(-0.25, 0.25)
        dist = rng.uniform(2.8, 8.6)
        tx, ty = math.cos(ang) * dist, math.sin(ang) * dist
        hit, loc, _, _, _, _ = bpy.context.scene.ray_cast(depsgraph, Vector((tx, ty, 30.0)), Vector((0, 0, -1)))
        if hit and loc.z > 0.35:
            place_instance(tree_tpl, loc=(loc.x, loc.y, loc.z - 0.25), rot=(rng.uniform(-0.06, 0.06), rng.uniform(-0.06, 0.06), rng.uniform(0, 6.28)), scale=rng.uniform(0.95, 1.35), name=f"Tree_{i}")

    for i in range(5):
        ang = (i / 5.0) * math.pi * 2.0 + rng.uniform(-0.3, 0.3)
        dist = rng.uniform(3.2, 9.2)
        fx, fy = math.cos(ang) * dist, math.sin(ang) * dist
        hit, loc, _, _, _, _ = bpy.context.scene.ray_cast(depsgraph, Vector((fx, fy, 30.0)), Vector((0, 0, -1)))
        if hit and loc.z > 0.25:
            place_instance(fern_tpl, loc=(loc.x, loc.y, loc.z - 0.08), rot=(0, 0, rng.uniform(0, 6.28)), scale=rng.uniform(1.6, 2.3), name=f"Fern_{i}")

    export_glb(MODELS_OUT / filename)


def build_arch_fast():
    print("[ARCH] Building sea_arch_pandora.glb...")
    clear_scene()
    mat_rock = make_pbr_mat(
        "ArchRock",
        base_color=(0.34, 0.33, 0.30, 1.0),
        roughness=0.86,
        tex_albedo=TEX_DIR / "coral_ground_albedo.jpg",
        tex_normal=TEX_DIR / "coral_ground_normal.jpg",
        tex_rough=TEX_DIR / "coral_ground_rough.jpg",
    )
    mesh = bpy.data.meshes.new("SeaArchMesh")
    obj = bpy.data.objects.new("SeaArchMesh", mesh)
    bpy.context.scene.collection.objects.link(obj)
    bm = bmesh.new()
    rings = []
    n_arc, n_seg = 21, 14
    for i in range(n_arc):
        t = i / (n_arc - 1)
        ang = math.pi * (1.0 - t)
        x = math.cos(ang) * 10.5
        z = -5.5 + math.sin(ang) * 18.0
        base_r = 3.8 - 1.45 * math.sin(ang)
        tx, tz = math.sin(ang), math.cos(ang)
        nx, nz = -tz, tx
        ring = []
        for j in range(n_seg):
            a = (j / n_seg) * math.pi * 2.0
            noise = 1.0 + 0.14 * math.sin(a * 3.0 + i * 0.9) + 0.08 * math.cos(a * 5.0 - i * 1.3)
            rx_l = math.cos(a) * base_r * noise
            ry_l = math.sin(a) * base_r * 1.08 * noise
            ring.append(bm.verts.new((x + nx * rx_l, ry_l, z + nz * rx_l)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for j in range(n_seg):
            jn = (j + 1) % n_seg
            bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj.data.materials.append(mat_rock)
    set_smooth(obj)

    rock_tpl = load_ph_template("coast_rocks_01", max_polys=900, tex_size=384)
    place_instance(rock_tpl, loc=(-10.5, 0.0, -0.8), rot=(0, 0, 0.4), scale=2.2, name="ArchBaseL")
    place_instance(rock_tpl, loc=(10.5, 0.0, -0.8), rot=(0, 0, 2.2), scale=2.2, name="ArchBaseR")

    export_glb(MODELS_OUT / "sea_arch_pandora.glb")


if __name__ == "__main__":
    build_island_fast("coral_island_a.glb", seed=101, cliff_id="coastal_cliff_01", rock_id="coast_rocks_01", tree_id="island_tree_01")
    build_island_fast("coral_island_b.glb", seed=202, cliff_id="coastal_cliff_02", rock_id="coast_rocks_02", tree_id="island_tree_02")
    build_arch_fast()
    print("FAST ENV ASSETS DONE!")
