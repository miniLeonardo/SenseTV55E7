#!/usr/bin/env python3
"""Erzeugt abstrakte Full-HD-Hintergruende (1920x1080) fuer den SenseTV Custom Launcher.

Alle Motive sind prozedural berechnet (eigene Werke, keine Fremdlizenzen). Sie sind bewusst
eher dunkel gehalten, damit Uhr, Titel und Kacheln lesbar bleiben, und werden leicht gedithert,
damit auf dem Panel keine Farbstufen (Banding) entstehen.

Ausgabe: build/wallpapers/<id>.jpg  -> TV: /APPS/hisenseUI_applications/UI/art/cache/free-my-tv/wallpapers/
Die Liste (id + Name) steht in config.js unter `wallpapers`.

Aufruf:  .venv\\Scripts\\python.exe custom-launcher\\build-wallpapers.py [--preview]
"""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "build" / "wallpapers"
W, H = 1920, 1080
Y, X = np.mgrid[0:H, 0:W].astype(np.float32)
X /= W
Y /= H


def hexrgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32)


def fbm(seed, octaves=5, base=4, persistence=0.55):
    """Fraktales Wertrauschen (0..1), glatt per bikubischer Interpolation."""
    rng = np.random.default_rng(seed)
    out = np.zeros((H, W), np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        n = base * (2 ** o)
        grid = rng.random((max(2, round(n * H / W)) + 1, n + 1)).astype(np.float32)
        layer = np.asarray(Image.fromarray(grid, "F").resize((W, H), Image.BICUBIC), np.float32)
        out += amp * layer
        total += amp
        amp *= persistence
    out /= total
    return (out - out.min()) / (out.max() - out.min() + 1e-6)


def palette(t, stops):
    """t (0..1) ueber Farbstopps [(pos, '#hex'), ...] abbilden."""
    t = np.clip(t, 0, 1)
    out = np.zeros(t.shape + (3,), np.float32)
    for (p0, c0), (p1, c1) in zip(stops[:-1], stops[1:]):
        m = (t >= p0) & (t <= p1)
        f = ((t - p0) / max(1e-6, p1 - p0))[..., None]
        out = np.where(m[..., None], hexrgb(c0) * (1 - f) + hexrgb(c1) * f, out)
    return out


def vgrad(top, bottom):
    return hexrgb(top) * (1 - Y[..., None]) + hexrgb(bottom) * Y[..., None]


def blob(cx, cy, rx, ry, color, strength=1.0):
    d = ((X - cx) / rx) ** 2 + ((Y - cy) / ry) ** 2
    return np.exp(-d)[..., None] * hexrgb(color) * strength


def vignette(img, amount=0.35):
    d = np.sqrt(((X - 0.5) / 0.75) ** 2 + ((Y - 0.5) / 0.75) ** 2)
    return img * (1 - amount * np.clip(d, 0, 1) ** 2)[..., None]


def stars(img, seed, count=900, maxb=200):
    rng = np.random.default_rng(seed)
    xs, ys = rng.integers(0, W, count), rng.integers(0, H, count)
    b = rng.random(count) ** 3 * maxb
    img[ys, xs] = np.maximum(img[ys, xs], b[:, None])
    return img


def finish(img, seed):
    rng = np.random.default_rng(seed)
    img = img + rng.uniform(-1.6, 1.6, img.shape).astype(np.float32)   # Dithering gegen Banding
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB")


def polarlicht():
    img = vgrad("#03060F", "#0A1026")
    n1, n2 = fbm(11, 4, 3), fbm(12, 5, 6)
    for i, (col, base, amp, ph) in enumerate([("#19E3B1", 0.34, 0.07, 0.0), ("#3FA9F5", 0.42, 0.06, 1.7),
                                               ("#8A4DFF", 0.28, 0.05, 3.1)]):
        centre = base + amp * np.sin(X * (5 + i) + ph) + 0.06 * (n1 - 0.5)
        # weicher Vorhang: nach oben lang auslaufend, nach unten scharf begrenzt
        d = (Y - centre) / (0.07 + 0.04 * n2)
        band = np.where(d < 0, np.exp(-(d / 2.6) ** 2), np.exp(-d ** 2))
        rays = 0.72 + 0.28 * np.sin(X * 22 + n2 * 5 + i) ** 2
        img += band[..., None] * rays[..., None] * hexrgb(col) * (0.5 - 0.1 * i)
    img = stars(img, 13, 700, 170)
    return finish(vignette(img, 0.3), 14)


def nebel():
    t = fbm(21, 6, 3)
    lanes = fbm(22, 5, 5)
    img = palette(t ** 1.6, [(0, "#04030A"), (0.35, "#1B0B3A"), (0.6, "#5A1F8C"), (0.8, "#D13B8C"), (1, "#FFB38A")])
    img *= (0.35 + 0.65 * np.clip(lanes * 1.4 - 0.2, 0, 1))[..., None]
    img += blob(0.72, 0.38, 0.35, 0.3, "#3A1C7A", 0.35)
    img = stars(img, 23, 1400, 230)
    return finish(vignette(img, 0.4), 24)


def duenen():
    img = vgrad("#0E0824", "#3A1640")
    img += blob(0.62, 0.55, 0.45, 0.22, "#FF7A59", 0.55)
    n = fbm(31, 4, 3)
    layers = [("#5B2A6E", 0.52), ("#432059", 0.60), ("#2D1747", 0.69), ("#1C1035", 0.79), ("#0D0920", 0.90)]
    for i, (col, base) in enumerate(layers):
        ridge = base + 0.045 * np.sin(X * (3.2 + i * 0.9) + i * 1.3) + 0.03 * np.sin(X * (9 + i * 2) + i) \
            + 0.03 * (n[0:1, :] - 0.5)
        mask = np.clip((Y - ridge) * 900, 0, 1)
        shade = hexrgb(col) * (1.0 + 0.25 * (1 - np.clip((Y - ridge) * 6, 0, 1)))[..., None]
        img = img * (1 - mask[..., None]) + shade * mask[..., None]
    return finish(vignette(img, 0.3), 32)


def seide():
    f = np.sin(X * 7.0 + 2.6 * np.sin(Y * 3.4 + X * 1.8)) + 0.6 * np.sin(Y * 5.0 - X * 2.2)
    t = 0.5 + 0.5 * np.sin(f * 2.2)
    t = t ** 2.2
    img = palette(t, [(0, "#020A1C"), (0.45, "#06204A"), (0.8, "#0E5BB0"), (1, "#5FC3FF")])
    img = np.asarray(Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3)),
                     np.float32)
    return finish(vignette(img, 0.45), 42)


def glut():
    img = vgrad("#0B0505", "#050202")
    n = fbm(51, 5, 3)
    for cx, cy, rx, ry, col, s in [(0.25, 0.75, 0.45, 0.4, "#C1121F", 0.55), (0.7, 0.3, 0.4, 0.35, "#FF6A00", 0.45),
                                   (0.85, 0.8, 0.3, 0.3, "#FFB000", 0.3), (0.45, 0.45, 0.5, 0.5, "#5A0A1A", 0.5)]:
        img += blob(cx, cy, rx, ry, col, s) * (0.6 + 0.6 * n)[..., None]
    return finish(vignette(img, 0.4), 52)


def mosaik():
    rng = np.random.default_rng(61)
    cols, rows = 16, 9
    pts = {}
    for j in range(rows + 1):
        for i in range(cols + 1):
            jx = 0 if i in (0, cols) else rng.uniform(-0.38, 0.38)
            jy = 0 if j in (0, rows) else rng.uniform(-0.38, 0.38)
            pts[i, j] = ((i + jx) * W / cols, (j + jy) * H / rows)
    img = Image.new("RGB", (W, H))
    draw = ImageDraw.Draw(img)
    a, b = hexrgb("#141B3A"), hexrgb("#0B3B4A")
    for j in range(rows):
        for i in range(cols):
            quad = [pts[i, j], pts[i + 1, j], pts[i + 1, j + 1], pts[i, j + 1]]
            for tri in ((quad[0], quad[1], quad[2]), (quad[0], quad[2], quad[3])) if (i + j) % 2 else \
                    ((quad[0], quad[1], quad[3]), (quad[1], quad[2], quad[3])):
                cx = sum(p[0] for p in tri) / 3 / W
                cy = sum(p[1] for p in tri) / 3 / H
                base = a * (1 - cx) + b * cx
                light = 1.0 + 0.55 * np.exp(-(((cx - 0.3) / 0.35) ** 2 + ((cy - 0.25) / 0.35) ** 2))
                c = np.clip(base * light * rng.uniform(0.86, 1.14), 0, 255)
                draw.polygon(tri, fill=tuple(int(v) for v in c))
    img = img.filter(ImageFilter.GaussianBlur(0.7))
    return finish(vignette(np.asarray(img, np.float32), 0.35), 62)


SS = 3  # Ueberabtastung fuer scharfe Kanten/Linien ("Vektor-Look"): 5760x3240 rendern, dann verkleinern


def supersampled(draw_fn, bg_top, bg_bottom):
    w, h = W * SS, H * SS
    t = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    grad = hexrgb(bg_top) * (1 - t) + hexrgb(bg_bottom) * t
    img = Image.fromarray(np.repeat(grad, w, axis=1).astype(np.uint8), "RGB")
    draw_fn(ImageDraw.Draw(img, "RGBA"), w, h)
    return img.resize((W, H), Image.LANCZOS)


def mix(c0, c1, f):
    a, b = hexrgb(c0), hexrgb(c1)
    return tuple(int(round(v)) for v in a * (1 - f) + b * f)


def linien():
    """Feine, fliessende Linienschar (Cyan -> Magenta) auf Nachtblau."""
    def draw(d, w, h):
        n = 70
        for k in range(n):
            f = k / (n - 1)
            col = mix("#22D3EE", "#C026D3", f) + (int(130 + 110 * np.sin(np.pi * f)),)
            pts = []
            for i in range(0, 241):
                x = i / 240
                y = 0.18 + 0.62 * f + 0.10 * np.sin(x * 5.2 + f * 2.4) + 0.05 * np.sin(x * 11 + f * 6)
                pts.append((x * w, y * h))
            d.line(pts, fill=col, width=2 * SS // 2 + 1, joint="curve")
    img = supersampled(draw, "#050A1A", "#0B0620")
    return finish(vignette(np.asarray(img, np.float32), 0.35), 72)


def kreise():
    """Geometrische Kreisbogen (Bauhaus-artig) mit klaren Kanten auf Anthrazit."""
    def draw(d, w, h):
        specs = [(0.78, 0.30, 0.42, "#0F766E", 150), (0.78, 0.30, 0.30, "#14B8A6", 130),
                 (0.78, 0.30, 0.18, "#5EEAD4", 110), (0.18, 0.92, 0.34, "#C2410C", 150),
                 (0.18, 0.92, 0.22, "#F97316", 130), (0.18, 0.92, 0.11, "#FDBA74", 110),
                 (0.47, 0.56, 0.07, "#E5E7EB", 120)]
        for cx, cy, r, col, a in specs:
            rr = r * h
            d.ellipse([cx * w - rr, cy * h - rr, cx * w + rr, cy * h + rr], fill=hexrgb(col).astype(int).tolist() and
                      tuple(int(v) for v in hexrgb(col)) + (a,))
        for i in range(9):  # feine Ringe
            rr = (0.50 + i * 0.035) * h
            d.ellipse([0.78 * w - rr, 0.30 * h - rr, 0.78 * w + rr, 0.30 * h + rr],
                      outline=(255, 255, 255, 26), width=SS)
    img = supersampled(draw, "#17181C", "#0C0D10")
    return finish(vignette(np.asarray(img, np.float32), 0.3), 82)


WALLPAPERS = [("polarlicht", polarlicht), ("nebel", nebel), ("duenen", duenen),
              ("seide", seide), ("glut", glut), ("mosaik", mosaik), ("linien", linien), ("kreise", kreise)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview", action="store_true")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    thumbs = []
    for name, fn in WALLPAPERS:
        img = fn()
        path = OUT / (name + ".jpg")
        img.save(path, "JPEG", quality=95, optimize=True, progressive=False, subsampling=0)
        print("%-11s %4d KB" % (name, path.stat().st_size // 1024))
        thumbs.append(img.resize((480, 270), Image.LANCZOS))
    if args.preview:
        sheet = Image.new("RGB", (3 * 492 + 12, 3 * 282 + 12), (18, 18, 20))
        for i, t in enumerate(thumbs):
            sheet.paste(t, (12 + (i % 3) * 492, 12 + (i // 3) * 282))
        sheet.save(OUT / "_preview.png")
        print("preview:", OUT / "_preview.png")


if __name__ == "__main__":
    main()
