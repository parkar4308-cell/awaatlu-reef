import os
import json
import urllib.request

BASE_OUT = "/home/antigravity/awaatlu"
HDRI_OUT = os.path.join(BASE_OUT, "public/hdris")
TEX_OUT = os.path.join(BASE_OUT, "public/textures")
PH_OUT = os.path.join(BASE_OUT, "assets_src/polyhaven")

HEADERS = {"User-Agent": "AwaatluReefCC0/1.0"}

HDRIS = [
    ("qwantani_late_afternoon_puresky", "1k", "stage1_sunset.hdr"),
    ("kloofendal_48d_partly_cloudy_puresky", "1k", "stage2_midday.hdr"),
    ("qwantani_night_puresky", "1k", "stage3_night.hdr"),
]

TEXTURES = [
    ("coral_ground_02", "1k", "coral_ground"),
    ("coast_sand_02", "1k", "coast_sand"),
]

MODELS = [
    ("coastal_cliff_04", "1k"),
    ("coastal_cliff_02", "1k"),
    ("coast_rocks_01", "1k"),
    ("coast_rocks_03", "1k"),
    ("rock_moss_set_01", "1k"),
    ("island_tree_01", "1k"),
    ("island_tree_02", "1k"),
]


def get_json(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode())


def download(url, dest):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.exists(dest) and os.path.getsize(dest) > 1000:
        return
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=45) as r, open(dest, "wb") as f:
        while True:
            chunk = r.read(65536)
            if not chunk:
                break
            f.write(chunk)


def main():
    os.makedirs(HDRI_OUT, exist_ok=True)
    os.makedirs(TEX_OUT, exist_ok=True)
    os.makedirs(PH_OUT, exist_ok=True)

    print("=== Downloading Poly Haven CC0 1K HDRIs ===")
    for aid, res, out_name in HDRIS:
        files = get_json(f"https://api.polyhaven.com/files/{aid}")
        url = files["hdri"][res]["hdr"]["url"]
        dest = os.path.join(HDRI_OUT, out_name)
        print(f"  {aid} -> {out_name}")
        download(url, dest)
        print(f"    {os.path.getsize(dest)/1024:.0f} KB")

    print("=== Downloading Poly Haven CC0 Reef/Sand PBR Maps ===")
    for aid, res, prefix in TEXTURES:
        files = get_json(f"https://api.polyhaven.com/files/{aid}")
        for key, suffix in [("Diffuse", "albedo"), ("nor_gl", "normal"), ("Rough", "rough")]:
            entry = files.get(key, {}).get(res, {})
            fmt = "jpg" if "jpg" in entry else ("png" if "png" in entry else next(iter(entry.keys())))
            url = entry[fmt]["url"]
            dest = os.path.join(TEX_OUT, f"{prefix}_{suffix}.{fmt}")
            print(f"  {aid} {key} -> {os.path.basename(dest)}")
            download(url, dest)

    print("=== Downloading Poly Haven CC0 3D Photogrammetry Model Bundles ===")
    for aid, res in MODELS:
        files = get_json(f"https://api.polyhaven.com/files/{aid}")
        gltf_entry = files["gltf"][res]["gltf"]
        model_dir = os.path.join(PH_OUT, aid)
        os.makedirs(model_dir, exist_ok=True)

        gltf_url = gltf_entry["url"]
        gltf_name = os.path.basename(gltf_url)
        print(f"  {aid}: {gltf_name}")
        download(gltf_url, os.path.join(model_dir, gltf_name))

        includes = gltf_entry.get("include", {})
        for rel_path, info in includes.items():
            download(info["url"], os.path.join(model_dir, rel_path))
        print(f"    downloaded {1 + len(includes)} files")

    print("POLYHAVEN_FETCH_DONE")


if __name__ == "__main__":
    main()
