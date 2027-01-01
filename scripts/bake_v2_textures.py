"""
Pure-PIL procedural PBR texture baker for AWA'ATLU v2:
- tsurak_wing_albedo.png (512x512 RGBA): vivid cobalt/turquoise -> coral-orange/gold butterfly wing with branching veins & semi-translucent scalloped outer membrane
- tsurak_wing_normal.jpg (512x512): crisp fin-ray normal ridges
- navi_skin_albedo.jpg (512x512): Metkayina reef-teal Na'vi skin with slate tiger stripes & soft bioluminescent freckles
- rda_hull_albedo.jpg & rda_hull_normal.jpg (512x512): weathered military slate-gray steel hull panels, rivets, hazard yellow stripes & salt grime
"""

import math
import os
from PIL import Image, ImageFilter

TEX_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "textures"))
os.makedirs(TEX_DIR, exist_ok=True)


def clamp8(v):
    return max(0, min(255, int(v)))


def height_to_normal(h_img, strength=3.4):
    w, h = h_img.size
    hb = h_img.filter(ImageFilter.GaussianBlur(radius=0.75))
    hd = list(hb.getdata())
    nrm = Image.new("RGB", (w, h))
    npix = nrm.load()
    for y in range(h):
        ym = (y - 1) % h
        yp = (y + 1) % h
        for x in range(w):
            xm = (x - 1) % w
            xp = (x + 1) % w
            dx = (hd[y * w + xp] - hd[y * w + xm]) / 255.0 * strength
            dy = (hd[yp * w + x] - hd[ym * w + x]) / 255.0 * strength
            nx, ny, nz = -dx, -dy, 1.0
            inv = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            npix[x, y] = (
                clamp8((nx * inv * 0.5 + 0.5) * 255),
                clamp8((ny * inv * 0.5 + 0.5) * 255),
                clamp8((nz * inv * 0.5 + 0.5) * 255),
            )
    return nrm


def bake_tsurak_wing():
    S = 512
    alb = Image.new("RGBA", (S, S))
    hmap = Image.new("L", (S, S))
    ap, hp = alb.load(), hmap.load()

    for y in range(S):
        v = y / float(S - 1)  # 0 = leading edge, 1 = trailing scalloped edge
        for x in range(S):
            u = x / float(S - 1)  # 0 = shoulder root, 1 = outer wingtip

            # Branching radiating fin rays sweeping from shoulder/wrist out to margin
            ray_angle = math.atan2(v + 0.14, u + 0.22)
            rays_main = abs(math.sin(ray_angle * 16.0 + 0.25 * math.sin(u * 9.0)))
            rays_fine = abs(math.sin(ray_angle * 36.0 - u * 4.0))
            vein = max(0.0, 1.0 - rays_main * 5.2) * 0.85 + max(0.0, 1.0 - rays_fine * 6.5) * 0.30
            vein = min(1.0, vein)

            # Organic ripple cells between fin rays
            cell = 0.5 + 0.5 * math.sin(u * 26.0 + math.sin(v * 18.0) * 1.4) * math.cos(v * 28.0 - u * 12.0)

            # Color bands: cobalt/turquoise inner -> fiery coral/orange -> golden amber tips
            t_band = min(1.0, max(0.0, u * 0.72 + v * 0.44 + 0.08 * math.sin(u * 10.0 - v * 7.0)))
            if t_band < 0.42:
                k = t_band / 0.42
                r = 18 * (1 - k) + 18 * k
                g = 94 * (1 - k) + 178 * k
                b = 152 * (1 - k) + 188 * k
            elif t_band < 0.72:
                k = (t_band - 0.42) / 0.30
                r = 18 * (1 - k) + 232 * k
                g = 178 * (1 - k) + 104 * k
                b = 188 * (1 - k) + 48 * k
            else:
                k = (t_band - 0.72) / 0.28
                r = 232 * (1 - k) + 245 * k
                g = 104 * (1 - k) + 190 * k
                b = 48 * (1 - k) + 78 * k

            # Bold dark cobalt-slate trailing border & glowing cyan edge spots
            spot = math.exp(-(((u - 0.62) * 5.2) ** 2 + ((v - 0.70) * 6.8) ** 2)) + \
                   math.exp(-(((u - 0.42) * 5.5) ** 2 + ((v - 0.80) * 7.5) ** 2)) + \
                   math.exp(-(((u - 0.82) * 6.0) ** 2 + ((v - 0.56) * 6.5) ** 2))
            spot = min(1.0, spot)

            border = max(0.0, (v - 0.84) / 0.16)
            r = r * (1.0 - vein * 0.70 - border * 0.62) + 20 * vein + 40 * spot
            g = g * (1.0 - vein * 0.66 - border * 0.58) + 28 * vein + 215 * spot * 0.65
            b = b * (1.0 - vein * 0.58 - border * 0.38) + 38 * vein + 240 * spot * 0.72

            # Subtle scale micro-shimmer near leading shoulder
            shoulder = max(0.0, 1.0 - (u * 0.8 + v * 1.4))
            r += cell * shoulder * 18
            g += cell * shoulder * 34
            b += cell * shoulder * 42

            # Scalloped semi-translucent outer membrane (alpha 240 root -> 178 outer margin)
            scallop = 1.0 - 0.045 * (1.0 - rays_main)
            alpha_v = 242 - 58 * min(1.0, u * 0.55 + v * 0.55)
            alpha_v += vein * 34
            if v > scallop - 0.015:
                alpha_v *= max(0.0, (scallop - v) / 0.015)

            ap[x, y] = (clamp8(r), clamp8(g), clamp8(b), clamp8(alpha_v))
            hp[x, y] = clamp8(110 + vein * 130 + cell * 22)

    alb.save(os.path.join(TEX_DIR, "tsurak_wing_albedo.png"))
    height_to_normal(hmap, 3.6).save(os.path.join(TEX_DIR, "tsurak_wing_normal.jpg"), quality=88)
    print("Baked tsurak_wing_albedo.png + tsurak_wing_normal.jpg")


def bake_navi_skin():
    S = 512
    alb = Image.new("RGB", (S, S))
    ap = alb.load()
    for y in range(S):
        for x in range(S):
            u = x / float(S)
            v = y / float(S)
            # Metkayina reef-teal skin with subtle slate tiger stripes & pale cyan freckles
            warp = 0.08 * math.sin(v * 2.0 * math.pi * 2.0) + 0.04 * math.cos(u * 2.0 * math.pi * 3.0)
            stripe = 0.5 + 0.5 * math.sin((u * 9.0 + v * 4.0 + warp) * 2.0 * math.pi)
            stripe_mask = max(0.0, min(1.0, (stripe - 0.55) / 0.35))
            pore = 0.5 + 0.5 * math.sin(x * 0.53 + y * 0.37) * math.cos(x * 0.41 - y * 0.61)
            dot = 1.0 if (math.sin(u * 2.0 * math.pi * 17.0 + math.sin(v * 12.0)) * math.cos(v * 2.0 * math.pi * 19.0)) > 0.94 else 0.0

            # Base #1f7582 -> dark stripe #0e4454
            r = 31 * (1 - stripe_mask) + 14 * stripe_mask + pore * 6 + dot * 65
            g = 117 * (1 - stripe_mask) + 68 * stripe_mask + pore * 12 + dot * 125
            b = 130 * (1 - stripe_mask) + 84 * stripe_mask + pore * 14 + dot * 125
            ap[x, y] = (clamp8(r), clamp8(g), clamp8(b))
    alb.save(os.path.join(TEX_DIR, "navi_skin_albedo.jpg"), quality=88)
    print("Baked navi_skin_albedo.jpg")


def bake_rda_hull():
    S = 512
    alb = Image.new("RGB", (S, S))
    hmap = Image.new("L", (S, S))
    ap, hp = alb.load(), hmap.load()
    for y in range(S):
        for x in range(S):
            u = x / float(S)
            v = y / float(S)
            # Welded steel hull plates with seams & rivets
            px = x % 128
            py = y % 64
            seam = 1.0 if (px < 3 or py < 3) else 0.0
            rivet = 1.0 if (
                (px in (9, 10, 118, 119) and (py % 16) in (7, 8)) or
                (py in (9, 10, 54, 55) and (px % 24) in (11, 12))
            ) else 0.0
            grime = 0.5 + 0.5 * math.sin(u * 2.0 * math.pi * 5.0 + math.cos(v * 2.0 * math.pi * 4.0) * 1.6)
            salt = max(0.0, (v - 0.65) / 0.35) * grime
            scratch = 0.08 * math.sin(x * 0.19 + y * 0.04) * math.cos(y * 0.43)

            # Industrial slate steel + hazard-yellow stripe band along v in [0.12..0.20]
            r = 88 + (grime - 0.5) * 18 + salt * 38 + scratch * 30
            g = 96 + (grime - 0.5) * 18 + salt * 38 + scratch * 30
            b = 104 + (grime - 0.5) * 18 + salt * 34 + scratch * 26

            if 0.11 < v < 0.19:
                chev = 1.0 if ((x + y) // 22) % 2 == 0 else 0.0
                if chev > 0.5:
                    r, g, b = 216 - grime * 28, 168 - grime * 24, 34
                else:
                    r, g, b = 42, 44, 46

            if seam > 0.5:
                r, g, b = r * 0.45, g * 0.45, b * 0.45
            if rivet > 0.5:
                r, g, b = r + 24, g + 24, b + 24

            ap[x, y] = (clamp8(r), clamp8(g), clamp8(b))
            hp[x, y] = clamp8(128 - seam * 90 + rivet * 80 + scratch * 25)

    alb.save(os.path.join(TEX_DIR, "rda_hull_albedo.jpg"), quality=88)
    height_to_normal(hmap, 3.2).save(os.path.join(TEX_DIR, "rda_hull_normal.jpg"), quality=88)
    print("Baked rda_hull_albedo.jpg + rda_hull_normal.jpg")


if __name__ == "__main__":
    bake_tsurak_wing()
    bake_navi_skin()
    bake_rda_hull()
    print("=== V2_TEXTURES_DONE ===")
