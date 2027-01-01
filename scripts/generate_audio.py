import os
import math
import wave
import struct
import random

OUT_DIR = "/home/antigravity/awaatlu/public/audio"
SR = 22050


def save_wav(name, samples):
    os.makedirs(OUT_DIR, exist_ok=True)
    peak = max(max(abs(s) for s in samples), 1e-6)
    scale = 0.86 / peak
    pcm = bytearray(len(samples) * 2)
    for i, s in enumerate(samples):
        v = int(max(-32767, min(32767, s * scale * 32767)))
        struct.pack_into("<h", pcm, i * 2, v)
    path = os.path.join(OUT_DIR, name)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm)
    print(f"  {name}: {len(samples)/SR:.2f}s ({os.path.getsize(path)/1024:.0f} KB)")


def pink_noise(n, seed=1):
    rng = random.Random(seed)
    b0 = b1 = b2 = b3 = b4 = b5 = b6 = 0.0
    out = []
    for _ in range(n):
        w = rng.uniform(-1, 1)
        b0 = 0.99886 * b0 + w * 0.0555179
        b1 = 0.99332 * b1 + w * 0.0750759
        b2 = 0.96900 * b2 + w * 0.1538520
        b3 = 0.86650 * b3 + w * 0.3104856
        b4 = 0.55000 * b4 + w * 0.5329522
        b5 = -0.7616 * b5 - w * 0.0168980
        out.append((b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11)
        b6 = w * 0.115926
    return out


def lowpass(data, alpha):
    out = []
    y = 0.0
    for x in data:
        y += alpha * (x - y)
        out.append(y)
    return out


def loop_crossfade(data, fade_n):
    n = len(data)
    out = list(data)
    for i in range(fade_n):
        t = i / fade_n
        out[i] = data[i] * t + data[n - fade_n + i] * (1.0 - t)
    return out[: n - fade_n]


def main():
    print("Generating mastered Awa'atlu ocean/creature/SFX audio...")

    # 1. Rolling tropical ocean surf loop (6.0s)
    n = int(SR * 6.5)
    p = lowpass(pink_noise(n, 7), 0.16)
    surf = [p[i] * (0.55 + 0.45 * math.sin(2 * math.pi * i / (SR * 3.0) + 0.4 * math.sin(i / (SR * 1.1)))) for i in range(n)]
    save_wav("ocean_surf.wav", loop_crossfade(surf, int(SR * 0.5)))

    # 2. Underwater muffled hydrophone ambience loop (6.0s)
    p2 = lowpass(pink_noise(n, 13), 0.032)
    uw = [p2[i] * 0.85 + 0.12 * math.sin(2 * math.pi * (46 + 4 * math.sin(i / (SR * 1.8))) * i / SR) for i in range(n)]
    save_wav("underwater_amb.wav", loop_crossfade(uw, int(SR * 0.5)))

    # 3. Crisp water-shearing Skimwing spray rush loop (4.0s)
    ns = int(SR * 4.4)
    raw = pink_noise(ns, 23)
    lp = lowpass(raw, 0.52)
    lp_lo = lowpass(raw, 0.09)
    skim = [lp[i] - lp_lo[i] * 0.85 for i in range(ns)]
    save_wav("skim_rush.wav", loop_crossfade(skim, int(SR * 0.4)))

    # 4. Underwater dive plunge + bubbles (0.95s)
    nd = int(SR * 0.95)
    pd = pink_noise(nd, 31)
    rng = random.Random(31)
    plunge = []
    y = 0.0
    for i in range(nd):
        t = i / nd
        cutoff = max(0.03, 0.55 * (1.0 - t) ** 1.7)
        y += cutoff * (pd[i] - y)
        env = math.sin(min(1.0, t * 9.0) * math.pi * 0.5) * (1.0 - t) ** 0.75
        bub = 0.25 * math.sin(2 * math.pi * (240 + 460 * math.sin(t * 28.0) ** 2) * t) * (1 - t) * (1 if rng.random() < 0.7 else 0.4)
        plunge.append((y * 1.4 + bub * 0.35) * env)
    save_wav("dive_plunge.wav", plunge)

    # 5. Surface breach splash (0.85s)
    nb = int(SR * 0.85)
    pb = pink_noise(nb, 41)
    blp = lowpass(pb, 0.62)
    breach = [blp[i] * math.sin(min(1.0, i / (nb * 0.08)) * math.pi * 0.5) * ((1.0 - i / nb) ** 1.4) for i in range(nb)]
    save_wav("breach_splash.wav", breach)

    # 6. Warm organic reed-gate marimba + harmonic chime (1.1s)
    ng = int(SR * 1.1)
    gate = []
    for i in range(ng):
        t = i / SR
        s = (
            math.sin(2 * math.pi * 392.0 * t) * math.exp(-t * 4.5)
            + 0.65 * math.sin(2 * math.pi * 587.33 * t) * math.exp(-t * 5.2)
            + 0.42 * math.sin(2 * math.pi * 783.99 * t) * math.exp(-t * 3.8)
            + 0.25 * math.sin(2 * math.pi * 1174.66 * t) * math.exp(-t * 6.5)
        )
        gate.append(s * min(1.0, t / 0.008))
    save_wav("gate_chime.wav", gate)

    # 7. Spirit Pearl shimmering glass pickup (0.95s)
    np = int(SR * 0.95)
    pearl = []
    for i in range(np):
        t = i / SR
        s = (
            math.sin(2 * math.pi * 880.0 * t) * math.exp(-t * 5.0)
            + 0.6 * math.sin(2 * math.pi * 1318.5 * max(0.0, t - 0.06)) * (1 if t > 0.06 else 0) * math.exp(-max(0, t - 0.06) * 4.2)
            + 0.45 * math.sin(2 * math.pi * 1760.0 * max(0.0, t - 0.12)) * (1 if t > 0.12 else 0) * math.exp(-max(0, t - 0.12) * 3.6)
        )
        pearl.append(s * min(1.0, t / 0.006))
    save_wav("pearl_pickup.wav", pearl)

    # 8. Baby Ilu pup melodic harmonic call (0.85s)
    nc = int(SR * 0.85)
    call = []
    phase = 0.0
    for i in range(nc):
        t = i / nc
        freq = 760 + 520 * math.sin(t * math.pi * 1.15) + 85 * math.sin(t * 28.0)
        phase += 2 * math.pi * freq / SR
        env = math.sin(t * math.pi) ** 1.15
        call.append((math.sin(phase) + 0.25 * math.sin(phase * 2.0)) * env)
    save_wav("pup_call.wav", call)

    # 9. Majestic Tulkun resonant ocean whale song (2.8s)
    nw = int(SR * 2.8)
    whale = []
    ph = 0.0
    for i in range(nw):
        t = i / nw
        freq = 128 - 44 * t + 14 * math.sin(t * math.pi * 2.5)
        ph += 2 * math.pi * freq / SR
        env = math.sin(t * math.pi) ** 0.8
        whale.append((math.sin(ph) * 0.7 + math.sin(ph * 1.98) * 0.28 + math.sin(ph * 3.01) * 0.12) * env)
    save_wav("tulkun_song.wav", whale)

    # 10. Tide Flow Burst swell (1.4s)
    nf = int(SR * 1.4)
    pf = lowpass(pink_noise(nf, 53), 0.38)
    flow = []
    ph = 0.0
    for i in range(nf):
        t = i / nf
        freq = 196 + 392 * (t ** 1.2)
        ph += 2 * math.pi * freq / SR
        env = math.sin(min(1.0, t * 2.2) * math.pi * 0.5) * (1.0 - t) ** 1.1
        flow.append((pf[i] * 0.7 + 0.38 * math.sin(ph) + 0.22 * math.sin(ph * 1.5)) * env)
    save_wav("flow_burst.wav", flow)


if __name__ == "__main__":
    main()
