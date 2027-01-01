import os
import glob
import math
import shutil
from PIL import Image, ImageFilter

ART_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/bf43185b-ce50-4896-88b9-75899cb04e26"
TEX_OUT = "/home/antigravity/awaatlu/public/textures"
REF_OUT = os.path.join(ART_DIR, "browser_sandbox/references")
SIZE = 512

SETS = [
    ("tex_skimwing_skin", "skimwing_skin", 3.4, 0.34, 0.32),
    ("tex_akula_skin", "akula_skin", 3.2, 0.38, 0.30),
    ("tex_coral_biolume", "coral_biolume", 3.8, 0.62, 0.36),
]


def latest(prefix):
    m = sorted(glob.glob(os.path.join(ART_DIR, f"{prefix}_*.*")))
    if not m:
        raise FileNotFoundError(prefix)
    return m[-1]


def make_seamless(img):
    w, h = img.size
    px = img.load()
    shifted = Image.new("RGB", (w, h))
    spx = shifted.load()
    hw, hh = w // 2, h // 2
    for y in range(h):
        sy = (y + hh) % h
        for x in range(w):
            sx = (x + hw) % w
            spx[x, y] = px[sx, sy]
    out = Image.new("RGB", (w, h))
    opx = out.load()
    for y in range(h):
        dy = abs((y / h) - 0.5) * 2.0
        wy = max(0.0, min(1.0, (dy - 0.58) / 0.42))
        wy = wy * wy * (3.0 - 2.0 * wy)
        for x in range(w):
            dx = abs((x / w) - 0.5) * 2.0
            wx = max(0.0, min(1.0, (dx - 0.58) / 0.42))
            wx = wx * wx * (3.0 - 2.0 * wx)
            t = max(wx, wy)
            r0, g0, b0 = px[x, y]
            r1, g1, b1 = spx[x, y]
            opx[x, y] = (int(r0 * (1 - t) + r1 * t), int(g0 * (1 - t) + g1 * t), int(b0 * (1 - t) + b1 * t))
    return out


def bake(prefix, name, norm_str, r_base, r_con):
    src = latest(prefix)
    img = make_seamless(Image.open(src).convert("RGB").resize((SIZE, SIZE), Image.Resampling.LANCZOS))
    img.save(os.path.join(TEX_OUT, f"{name}_albedo.jpg"), "JPEG", quality=88, optimize=True)

    gray = list(img.convert("L").filter(ImageFilter.GaussianBlur(radius=0.7)).getdata())
    nbytes = bytearray(SIZE * SIZE * 3)
    rbytes = bytearray(SIZE * SIZE)
    inv = 1.0 / 255.0
    for y in range(SIZE):
        ym = ((y - 1) % SIZE) * SIZE
        yc = y * SIZE
        yp = ((y + 1) % SIZE) * SIZE
        for x in range(SIZE):
            xm = (x - 1) % SIZE
            xp = (x + 1) % SIZE
            dx = ((gray[ym + xp] + 2 * gray[yc + xp] + gray[yp + xp]) - (gray[ym + xm] + 2 * gray[yc + xm] + gray[yp + xm])) * inv
            dy = ((gray[yp + xm] + 2 * gray[yp + x] + gray[yp + xp]) - (gray[ym + xm] + 2 * gray[ym + x] + gray[ym + xp])) * inv
            nx, ny, nz = -dx * norm_str, dy * norm_str, 1.0
            il = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            i3 = (yc + x) * 3
            nbytes[i3] = int(max(0, min(255, (nx * il * 0.5 + 0.5) * 255)))
            nbytes[i3 + 1] = int(max(0, min(255, (ny * il * 0.5 + 0.5) * 255)))
            nbytes[i3 + 2] = int(max(0, min(255, (nz * il * 0.5 + 0.5) * 255)))
            hv = gray[yc + x] * inv
            rbytes[yc + x] = int(max(28, min(245, (r_base + (0.5 - hv) * r_con) * 255)))

    Image.frombytes("RGB", (SIZE, SIZE), bytes(nbytes)).save(os.path.join(TEX_OUT, f"{name}_normal.jpg"), "JPEG", quality=88)
    Image.frombytes("L", (SIZE, SIZE), bytes(rbytes)).save(os.path.join(TEX_OUT, f"{name}_rough.jpg"), "JPEG", quality=84)
    print(f"Baked {name}")


def main():
    os.makedirs(TEX_OUT, exist_ok=True)
    os.makedirs(REF_OUT, exist_ok=True)
    for row in SETS:
        bake(*row)
    # Copy locked hero visual target into both artifact root & browser_sandbox/references
    target_src = latest("pandora_reef_target")
    shutil.copy2(target_src, os.path.join(ART_DIR, "pandora_reef_target.jpg"))
    shutil.copy2(target_src, os.path.join(REF_OUT, "pandora_reef_target.jpg"))
    print("Staged locked target:", os.path.basename(target_src))


if __name__ == "__main__":
    main()
