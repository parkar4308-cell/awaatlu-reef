#!/usr/bin/env python3
"""Download CC0 Blender Human Base Meshes and Poly Haven 1k GLTF models into assets_src/v3/."""
import json
import os
import urllib.request
import zipfile
from pathlib import Path

BASE = Path("/home/antigravity/awaatlu/assets_src/v3")
BASE.mkdir(parents=True, exist_ok=True)
UA = {"User-Agent": "TidebreakerAssetFetcher/1.0"}


def download(url: str, dest: Path):
    if dest.exists() and dest.stat().st_size > 1000:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=45) as resp, open(dest, "wb") as f:
        while True:
            chunk = resp.read(65536)
            if not chunk:
                break
            f.write(chunk)


def fetch_human_bundle():
    zip_path = BASE / "human-base-meshes-bundle-v1.1.0.zip"
    out_dir = BASE / "human_meshes"
    if not out_dir.exists() or not any(out_dir.rglob("*.blend")):
        print("Downloading Blender Human Base Meshes CC0 bundle...")
        download(
            "https://download.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.1.0.zip",
            zip_path,
        )
        out_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(out_dir)
    blends = list(out_dir.rglob("*.blend"))
    print(f"Human base meshes ready: {len(blends)} .blend files")


def fetch_polyhaven_model(asset_id: str, res: str = "1k"):
    asset_dir = BASE / "polyhaven" / asset_id
    gltf_path = asset_dir / f"{asset_id}.gltf"
    if gltf_path.exists() and gltf_path.stat().st_size > 500:
        print(f"  [cached] {asset_id}")
        return gltf_path

    api_url = f"https://api.polyhaven.com/files/{asset_id}"
    req = urllib.request.Request(api_url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    gltf_root = data.get("gltf", {})
    chosen = gltf_root.get(res) or gltf_root.get("2k") or next(iter(gltf_root.values()), None)
    if not chosen or "gltf" not in chosen:
        print(f"  [skip] {asset_id}: no gltf entry")
        return None

    main_info = chosen["gltf"]
    asset_dir.mkdir(parents=True, exist_ok=True)
    download(main_info["url"], gltf_path)
    for rel_path, info in (main_info.get("include") or {}).items():
        download(info["url"], asset_dir / rel_path)
    print(f"  [ok] {asset_id}")
    return gltf_path


def main():
    fetch_human_bundle()
    ph_assets = [
        "coastal_cliff_01",
        "coastal_cliff_02",
        "coast_rocks_01",
        "coast_rocks_02",
        "island_tree_01",
        "island_tree_02",
        "fern_02",
        "Barrel_01",
        "lifebuoy",
        "old_military_crate",
    ]
    print("Fetching Poly Haven CC0 1k models...")
    for aid in ph_assets:
        try:
            fetch_polyhaven_model(aid, "1k")
        except Exception as e:
            print(f"  [err] {aid}: {e}")


if __name__ == "__main__":
    main()
