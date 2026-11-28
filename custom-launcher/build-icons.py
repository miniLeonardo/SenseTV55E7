#!/usr/bin/env python3
"""Baut hochaufgeloeste 16:9-App-Kacheln fuer den SenseTV Custom Launcher.

Die TV-eigenen App-Icons (VIDAA-CDN, nur ~134 px, quadratisch) wuerden im Launcher
als kleines Viereck in der Kachel landen. Dieses Skript macht offline, was das
Upstream-Frontend per Canvas tut (home.js lift()): Hintergrundfarbe erkennen,
Logo freistellen und es gross auf einer Markenfarben-Kachel platzieren. Icons mit
Verlauf/Bild werden seitlich nahtlos auf 16:9 verlaengert.

Zwei Quellen, in dieser Reihenfolge:
  1. logos.json: Vektor-Logos (Simple Icons / Wikimedia Commons) fuer bekannte Apps,
     in Microsoft Edge headless auf eine Markenfarben-Kachel gerendert (gestochen scharf).
  2. Fuer alle anderen Apps das groesste verfuegbare VIDAA-Icon (appInfo.icon oder
     frontPic), freigestellt bzw. als Bild-Kachel aufbereitet.

Eingaben (aus dem TV gezogen, liegen unter custom-launcher/build/ = gitignored):
  build/icon-src/AllAppsData           <- /APPS/hisenseUI_applications/UI/launcher/AllAppsData
  build/icon-src/cache_appindex.json   <- /APPS/hisenseUI_applications/UI/launcher/cache/cache_appindex.json
  build/icon-src/cache/<UUID>          <- /APPS/hisenseUI_applications/UI/launcher/cache/*
  (fehlende Icons/Logos werden einmalig nach build/icon-src/web/ geladen)

Ausgaben:
  build/icons/<hash>.png               -> TV: /APPS/hisenseUI_applications/UI/art/cache/free-my-tv/icons/
  build/icons/icon-map.json            -> wird von build.cjs als self.SenseIconMap eingebettet
     Schluessel: "match:<teilname>" (Vektor), "title:<name>" (Raster), Icon-URLs

Aufruf:  .venv\\Scripts\\python.exe custom-launcher\\build-icons.py [--preview]
"""
import argparse
import hashlib
import io
import json
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "build" / "icon-src"
OUT = ROOT / "build" / "icons"
TV_BASE = "file:///hisenseUI/var/local/artCache/free-my-tv/icons/"

TILE_W, TILE_H = 448, 252          # 2x der Shelf-Kachel (224x126), bleibt beim Fokus-Zoom scharf
LOGO_BOX = (0.74, 0.54)            # Anteil der Kachel fuer das freigestellte Logo
WORK = 4                           # Arbeitsaufloesung: Icon vor dem Freistellen 4x hochskalieren
DEFAULT_BG = (42, 42, 46)


def ring_samples(px, inset):
    h, w = px.shape[:2]
    out = []
    for s in range(64):
        t, side = (s % 16) / 16.0, s >> 4
        if side < 2:
            x = round(inset + t * (w - 2 * inset)); y = inset if side == 0 else h - 1 - inset
        else:
            y = round(inset + t * (h - 2 * inset)); x = inset if side == 2 else w - 1 - inset
        out.append(px[int(y), int(x)])
    return out


def background(px):
    """Haeufigste Farbe knapp innerhalb der Raender; (rgb|None, Anteil der Stimmen)."""
    h, w = px.shape[:2]
    votes, first = {}, {}
    for p in ring_samples(px, round(min(w, h) * 0.08)):
        key = "clear" if p[3] < 128 else (int(p[0]) >> 4, int(p[1]) >> 4, int(p[2]) >> 4)
        votes[key] = votes.get(key, 0) + 1
        first.setdefault(key, p)
    key = max(votes, key=votes.get)
    share = votes[key] / 64.0
    if key == "clear":
        return None, share
    # Mittelwert aller Stichproben dieses Farbclusters
    members = [p for p in ring_samples(px, round(min(w, h) * 0.08))
               if p[3] >= 128 and (int(p[0]) >> 4, int(p[1]) >> 4, int(p[2]) >> 4) == key]
    return tuple(int(v) for v in np.mean(np.array(members)[:, :3], axis=0)), share


def color_to_alpha(px, bg):
    """Port von home.js lift(): Abstand jedes Kanals zum Hintergrund als Deckkraft."""
    rgb = px[..., :3].astype(np.float32)
    a = px[..., 3].astype(np.float32) / 255.0
    if bg is not None:
        o = np.array(bg, dtype=np.float32)
        # Nenner nach unten begrenzt: bei Kanaelen nahe 0/255 (Blau 5,120,255; Gelb 253,226,18)
        # wuerde sonst schon minimales Rauschen zu voller Deckkraft.
        up = (rgb - o) / np.maximum(64.0, 255.0 - o)
        down = (o - rgb) / np.maximum(64.0, o)
        k = np.where(rgb > o, up, down).max(axis=2)
        # Upstream nutzt 0.1; die VIDAA-Icons haben leichte Verlaeufe/JPEG-Rauschen -> 0.2,
        # sonst bleibt ein schwacher Kasten um das Logo stehen.
        k = np.clip((k - 0.2) / 0.8, 0.0, 1.0)
        safe = np.where(k > 0, k, 1.0)[..., None]
        rgb = np.where((k > 0)[..., None], np.clip(o + (rgb - o) / safe, 0, 255), rgb)
        a = a * k
    out = np.dstack([rgb, a * 255.0]).round().astype(np.uint8)
    return out


def bbox(alpha, threshold=0.5 * 255, trim=0.004):
    """Begrenzung der deutlich deckenden Logo-Pixel; Zeilen/Spalten mit nur vereinzelten
    Rauschpixeln (< trim Anteil) am Rand werden ignoriert."""
    strong = alpha > threshold
    if not strong.any():
        return None
    cols, rows = strong.mean(axis=0), strong.mean(axis=1)
    xs, ys = np.nonzero(cols > trim)[0], np.nonzero(rows > trim)[0]
    if len(xs) == 0 or len(ys) == 0:
        return None
    pad = max(2, int(0.01 * alpha.shape[1]))
    return (max(0, xs.min() - pad), max(0, ys.min() - pad),
            min(alpha.shape[1], xs.max() + 1 + pad), min(alpha.shape[0], ys.max() + 1 + pad))


def gradient(top, bottom, w=TILE_W, h=TILE_H):
    t = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None, None]
    g = np.array(top, np.float32) * (1 - t) + np.array(bottom, np.float32) * t
    g = np.repeat(g, w, axis=1)
    return Image.fromarray(np.dstack([g, np.full((h, w, 1), 255, np.float32)]).astype(np.uint8), "RGBA")


def darken(rgb, f):
    return tuple(int(round(c * f)) for c in rgb)


def luminance(rgb):
    lin = [(c / 255 / 12.92) if c <= 10 else ((c / 255 + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def tile_for_logo(icon, bg):
    """Logo freistellen und auf einer Kachel in seiner Hintergrundfarbe platzieren."""
    big = icon.resize((icon.width * WORK, icon.height * WORK), Image.LANCZOS)
    px = color_to_alpha(np.array(big), bg)
    box = bbox(px[..., 3])
    if box is None:
        return None
    logo = Image.fromarray(px, "RGBA").crop(box)
    if bg is None:
        top, bottom = DEFAULT_BG, darken(DEFAULT_BG, 0.55)
    elif luminance(bg) > 0.85:          # weisse Icons: heller, dezenter Verlauf
        top, bottom = bg, darken(bg, 0.91)
    else:
        top, bottom = bg, darken(bg, 0.82)
    tile = gradient(top, bottom)
    bw, bh = TILE_W * LOGO_BOX[0], TILE_H * LOGO_BOX[1]
    scale = min(bw / logo.width, bh / logo.height)
    size = (max(1, round(logo.width * scale)), max(1, round(logo.height * scale)))
    logo = logo.resize(size, Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=1.4, percent=55, threshold=2))
    tile.alpha_composite(logo, ((TILE_W - size[0]) // 2, (TILE_H - size[1]) // 2))
    return tile


def tile_for_picture(icon):
    """Bild-/Verlaufs-Icon: volle Hoehe in der Mitte, seitlich ein weichgezeichneter
    Ambient-Hintergrund aus demselben Icon (keine Streifen/Naehte)."""
    side = TILE_H
    sq = icon.resize((side, side), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=1.2, percent=45, threshold=2))
    cover = icon.convert("RGB").resize((TILE_W, TILE_W), Image.LANCZOS)
    top = (TILE_W - TILE_H) // 2
    ambient = cover.crop((0, top, TILE_W, top + TILE_H)).filter(ImageFilter.GaussianBlur(28))
    ambient = Image.fromarray((np.array(ambient).astype(np.float32) * 0.8).round().astype(np.uint8), "RGB")
    tile = ambient.convert("RGBA")
    left = (TILE_W - side) // 2
    # breiter, weicher Uebergang an den Seiten des Icons
    feather = 56
    mask = np.ones((side, side), np.float32)
    ramp = np.linspace(0.0, 1.0, feather, dtype=np.float32) ** 1.5
    mask[:, :feather] *= ramp
    mask[:, -feather:] *= ramp[::-1]
    sq_rgba = np.array(sq.convert("RGBA")).astype(np.float32)
    sq_rgba[..., 3] *= mask
    tile.alpha_composite(Image.fromarray(sq_rgba.round().astype(np.uint8), "RGBA"), (left, 0))
    return tile


def make_tile(path):
    icon = Image.open(path).convert("RGBA")
    px = np.array(icon)
    bg, share = background(px)
    if bg is None and share >= 0.6:
        return tile_for_logo(icon, None), "logo(transparent)"
    if bg is not None and share >= 0.6:
        tile = tile_for_logo(icon, bg)
        # Nichts entfernt (Logo fuellt alles) -> wie ein Bild behandeln
        if tile is not None:
            return tile, "logo"
    return tile_for_picture(icon), "picture"


UA = {"User-Agent": "sense-icon-builder/1.0 (personal TV launcher)"}
WEB = SRC / "web"
EDGE = [r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"]


def norm(text):
    return re.sub(r"[^a-z0-9]", "", str(text or "").lower())


def fetch(url, pause=0.0):
    """Einmalig laden und unter build/icon-src/web/ zwischenspeichern."""
    WEB.mkdir(parents=True, exist_ok=True)
    cached = WEB / hashlib.sha1(url.encode()).hexdigest()
    if cached.is_file():
        return cached.read_bytes()
    for attempt in range(4):
        try:
            data = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20).read()
            cached.write_bytes(data)
            time.sleep(pause)
            return data
        except urllib.error.HTTPError as exc:
            if exc.code != 429 or attempt == 3:
                raise
            time.sleep(5 * (attempt + 1))
    return None


def svg_source(spec, version):
    kind, _, name = spec.partition(":")
    if kind == "si":
        return "https://cdn.jsdelivr.net/npm/simple-icons@%s/icons/%s.svg" % (version, name), 0.0
    if kind == "commons":
        return "https://commons.wikimedia.org/wiki/Special:FilePath/" + urllib.parse.quote(name), 2.0
    raise ValueError("Unbekannte Logo-Quelle: " + spec)


def render_logo_tile(svg_bytes, entry):
    """Kachel als HTML in Edge rendern (2x), dann auf TILE_W x TILE_H verkleinern."""
    edge = next((p for p in EDGE if Path(p).is_file()), None)
    if not edge:
        raise RuntimeError("Microsoft Edge nicht gefunden (fuer SVG-Rendering noetig)")
    svg = svg_bytes.decode("utf-8", "replace")
    color = entry.get("color")
    style = ""
    if color == "white":
        style = "filter:brightness(0) invert(1);"
    elif color:  # Simple Icons: Pfade ohne fill -> einfaerben
        svg = re.sub(r"<svg\b", '<svg fill="%s"' % color, svg, count=1)
    scale = float(entry.get("scale", 1.0))
    w, h = TILE_W * 2, TILE_H * 2
    bw, bh = w * LOGO_BOX[0] * scale, h * LOGO_BOX[1] * scale
    top, bottom = entry["bg"]
    with tempfile.TemporaryDirectory(prefix="sense-logo-") as tmp:
        tmp = Path(tmp)
        (tmp / "logo.svg").write_text(svg, encoding="utf-8")

        def shoot(name, img_w, img_h, dx=0.0, dy=0.0, logo=True):
            tag = ("<img src=\"logo.svg\" style=\"position:absolute;left:%.1fpx;top:%.1fpx;width:%.1fpx;"
                   "height:%.1fpx;object-fit:contain;%s\">" % ((w - img_w) / 2 + dx, (h - img_h) / 2 + dy,
                                                              img_w, img_h, style)) if logo else ""
            html = ("<!doctype html><html><head><style>html,body{margin:0;padding:0;overflow:hidden}</style>"
                    "</head><body><div style=\"position:relative;overflow:hidden;width:%dpx;height:%dpx;"
                    "background:linear-gradient(%s,%s)\">%s</div></body></html>") % (w, h, top, bottom, tag)
            page, shot = tmp / (name + ".html"), tmp / (name + ".png")
            page.write_text(html, encoding="utf-8")
            subprocess.run([edge, "--headless", "--disable-gpu", "--hide-scrollbars",
                            "--force-device-scale-factor=1", "--window-size=%d,%d" % (w, h),
                            "--screenshot=" + str(shot), page.as_uri()],
                           check=True, capture_output=True, timeout=60)
            return Image.open(shot).convert("RGB").crop((0, 0, w, h))

        # 1. Probe-Rendering: tatsaechliche Logo-Flaeche messen (SVG-viewBox ist oft quadratisch,
        #    das Logo belegt darin nur einen Streifen) ...
        plain = np.array(shoot("bg", 0, 0, logo=False)).astype(np.int16)
        probe = np.array(shoot("probe", bw, bh)).astype(np.int16)
        diff = np.abs(probe - plain).max(axis=2) > 24
        ys, xs = np.nonzero(diff)
        if len(xs) == 0:
            raise RuntimeError("Logo nicht sichtbar gerendert")
        lw, lh = xs.max() - xs.min() + 1, ys.max() - ys.min() + 1
        cx, cy = (xs.min() + xs.max()) / 2 - w / 2, (ys.min() + ys.max()) / 2 - h / 2
        # 2. ... und so vergroessern/zentrieren, dass das Logo die Box ausfuellt.
        f = min(bw / lw, bh / lh)
        img = shoot("tile", bw * f, bh * f, -cx * f, -cy * f)
    return img.resize((TILE_W, TILE_H), Image.LANCZOS).convert("RGBA")


def best_raster(urls, cached_files):
    """Groesstes verfuegbares Icon aus den Kandidaten-URLs (TV-Cache bevorzugt, sonst CDN)."""
    best = None
    for url in urls:
        if not url or not url.startswith("https://img.vidaahub.com/"):
            continue
        try:
            path = cached_files.get(url)
            data = path.read_bytes() if path else fetch(url)
            img = Image.open(io.BytesIO(data))
            img.load()
        except Exception:
            continue
        if best is None or img.width * img.height > best.width * best.height:
            best = img
    return best


def save_tile(tile, seed):
    digest = hashlib.sha1(seed.encode("utf-8")).hexdigest()[:16]
    out = OUT / (digest + ".png")
    tile.convert("RGB").save(out, optimize=True)
    return TV_BASE + out.name


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preview", action="store_true", help="Kontaktbogen build/icons/_preview.png erzeugen")
    args = ap.parse_args()

    apps_path, index_path = SRC / "AllAppsData", SRC / "cache_appindex.json"
    for needed in (apps_path, index_path):
        if not needed.is_file():
            sys.exit("Fehlt: %s (vom TV ziehen, siehe Docstring)" % needed)
    cached_files = {}
    for e in json.loads(index_path.read_text(encoding="utf-8")):
        src = SRC / "cache" / e.get("local_url", "").rsplit("/", 1)[-1]
        if src.is_file():
            cached_files[e.get("original_url", "")] = src
    tiles_meta = []
    for column in json.loads(apps_path.read_text(encoding="utf-8")).get("columns", []):
        for t in column.get("tiles", []):
            info, app = t.get("showInfo") or {}, t.get("appInfo") or {}
            if info.get("title"):
                tiles_meta.append((info["title"], [app.get("icon"), info.get("frontPic")]))

    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.png"):
        old.unlink()
    mapping, previews, stats = {}, [], {}

    # 1. Vektor-Logos
    manifest = json.loads((ROOT / "logos.json").read_text(encoding="utf-8"))
    vector_matches = []
    for entry in manifest["logos"]:
        url, pause = svg_source(entry["svg"], manifest["simpleIconsVersion"])
        try:
            tile = render_logo_tile(fetch(url, pause), entry)
        except Exception as exc:
            print("logo %-14s FEHLER: %s" % (entry["match"], exc))
            continue
        mapping["match:" + norm(entry["match"])] = save_tile(tile, "logo:" + json.dumps(entry, sort_keys=True))
        vector_matches.append(norm(entry["match"]))
        previews.append((entry["match"], tile))
        stats["vector"] = stats.get("vector", 0) + 1

    # 2. Raster-Kacheln fuer alle uebrigen Apps
    for title, urls in tiles_meta:
        key = norm(title)
        if any(m in key for m in vector_matches):
            continue
        img = best_raster(urls, cached_files)
        if img is None:
            continue
        buf = io.BytesIO()
        img.save(buf, "PNG")
        buf.seek(0)
        tile, kind = make_tile(buf)
        if tile is None:
            continue
        src = save_tile(tile, "raster:" + title + ":" + "|".join(u or "" for u in urls))
        mapping["title:" + key] = src
        for u in urls:
            if u:
                mapping[u] = src
        previews.append((title, tile))
        stats[kind] = stats.get(kind, 0) + 1

    (OUT / "icon-map.json").write_text(json.dumps(mapping, indent=1, sort_keys=True), encoding="utf-8")
    print("tiles: %d %s -> %s" % (len(previews), stats, OUT))

    if args.preview and previews:
        cols, pad = 6, 12
        tw, th = TILE_W // 2, TILE_H // 2
        rows = (len(previews) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * (tw + pad) + pad, rows * (th + pad) + pad), (18, 18, 20))
        for i, (_name, t) in enumerate(previews):
            sheet.paste(t.resize((tw, th), Image.LANCZOS).convert("RGB"),
                        (pad + (i % cols) * (tw + pad), pad + (i // cols) * (th + pad)))
        sheet.save(OUT / "_preview.png")
        print("preview:", OUT / "_preview.png")


if __name__ == "__main__":
    main()
