#!/usr/bin/env python3
"""Build local Cobalt fonts, tinted raster symbols, and curated PNG app icons."""
import argparse
import concurrent.futures
import hashlib
import importlib
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "vendor/free-my-tv/upstream"
ASSETS_SRC = ROOT / "assets-src"
CURATED_OUT = ROOT / "curated"


def dependency(name):
    try:
        return importlib.import_module(name)
    except ImportError as error:
        raise RuntimeError("Missing build dependency: " + name) from error


def find_edge():
    for candidate in (
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    ):
        if Path(candidate).is_file():
            return candidate
    return None


def rasterize_svg_edge(svg_text, width, height, target_png, monochrome_white=False):
    image_module = dependency("PIL.Image")
    edge = find_edge()
    if not edge:
        raise RuntimeError("Neither rsvg-convert nor Microsoft Edge found for SVG rasterization")
    with tempfile.TemporaryDirectory(prefix="edge-svg-") as tmpdir:
        tmp = Path(tmpdir)
        html_path = tmp / "render.html"
        raw_png = tmp / "raw.png"
        bg = "#000000" if monochrome_white else "#1A1640"
        html = (
            "<!doctype html><html><body style='margin:0;padding:0;overflow:hidden;"
            f"width:{width}px;height:{height}px;background:{bg};display:flex;"
            "align-items:center;justify-content:center;'>"
            f"<div style='width:{width}px;height:{height}px;'>{svg_text}</div>"
            "</body></html>"
        )
        html_path.write_text(html, encoding="utf-8")
        subprocess.run(
            [
                edge,
                "--headless",
                "--disable-gpu",
                f"--window-size={width},{height}",
                f"--screenshot={raw_png}",
                html_path.as_uri(),
            ],
            check=True,
            capture_output=True,
            timeout=20,
        )
        with image_module.open(raw_png) as img:
            cropped = img.convert("RGBA").crop((0, 0, width, height))
            if monochrome_white:
                # Extract clean alpha from white-on-black luminance
                lum = cropped.convert("L")
                out = image_module.new("RGBA", cropped.size, (255, 255, 255, 255))
                out.putalpha(lum)
                out.save(target_png)
            else:
                # Remove solid dark-indigo chrome key only for transparent cutouts when using --default-background-color?
                # Wait: render white-on-black vs colored icons cleanly using Edge default-background-color=00000000!
                cropped.save(target_png)


def _edge_screenshot(html_text, width, height, target_png):
    edge = find_edge()
    if not edge:
        raise RuntimeError("Neither rsvg-convert nor Microsoft Edge found for SVG rasterization")
    with tempfile.TemporaryDirectory(prefix="edge-svg-") as tmpdir:
        tmp = Path(tmpdir)
        html_path = tmp / "render.html"
        raw_png = tmp / "raw.png"
        html_path.write_text(html_text, encoding="utf-8")
        subprocess.run(
            [
                edge,
                "--headless",
                "--disable-gpu",
                f"--window-size={width},{height}",
                f"--screenshot={raw_png}",
                html_path.as_uri(),
            ],
            check=True,
            capture_output=True,
            timeout=20,
        )
        image_module = dependency("PIL.Image")
        with image_module.open(raw_png) as img:
            return img.convert("RGB").crop((0, 0, width, height))


def rasterize_svg_transparent(svg_path, width, height, target_png):
    """Render any color/translucent SVG with exact RGBA transparency (rsvg-convert or black/white dual matte)."""
    image_module = dependency("PIL.Image")
    rsvg = shutil.which("rsvg-convert")
    if rsvg:
        subprocess.run(
            [rsvg, "-w", str(width), "-h", str(height), "-o", str(target_png), str(svg_path)],
            check=True,
            capture_output=True,
        )
        return
    svg_uri = Path(svg_path).resolve().as_uri()
    html_tpl = (
        "<!doctype html><html><body style='margin:0;padding:0;overflow:hidden;"
        f"width:{width}px;height:{height}px;background:{{bg}};'>"
        f"<img src='{svg_uri}' style='width:100%;height:100%;display:block;object-fit:contain;'>"
        "</body></html>"
    )
    on_black = _edge_screenshot(html_tpl.format(bg="#000000"), width, height, target_png)
    on_white = _edge_screenshot(html_tpl.format(bg="#FFFFFF"), width, height, target_png)
    b_px = on_black.load()
    w_px = on_white.load()
    out = image_module.new("RGBA", (width, height), (0, 0, 0, 0))
    o_px = out.load()
    for y in range(height):
        for x in range(width):
            rb, gb, bb = b_px[x, y]
            rw, gw, bw = w_px[x, y]
            # Exact per-channel alpha recovery from black vs white matte
            alpha_f = 1.0 - ((rw - rb) + (gw - gb) + (bw - bb)) / (3.0 * 255.0)
            if alpha_f <= 0.002:
                o_px[x, y] = (0, 0, 0, 0)
            else:
                alpha_f = min(1.0, alpha_f)
                r = min(255, max(0, int(round(rb / alpha_f))))
                g = min(255, max(0, int(round(gb / alpha_f))))
                b = min(255, max(0, int(round(bb / alpha_f))))
                o_px[x, y] = (r, g, b, int(round(alpha_f * 255)))
    out.save(target_png)


# Performance: statt 19 optischer Groessen (14..32) nur 6 Stufen; compat.js waehlt die naechste.
OPTICAL_SIZES = [14, 17, 20, 24, 28, 32]
WEIGHTS = [200, 300, 400, 500, 600, 700]
# Zeichen-Subset: Latein inkl. Umlaute/Akzente, Satzzeichen, Waehrungen, Pfeile, Formen (▶), Symbole.
# Fehlende Zeichen (z. B. CJK in App-Namen) rendert Cobalt mit der Systemschrift.
FONT_UNICODES = (
    list(range(0x0020, 0x007F)) + list(range(0x00A0, 0x0180)) +      # Basic Latin, Latin-1, Latin Ext-A
    [0x0218, 0x0219, 0x021A, 0x021B, 0x02C6, 0x02C7, 0x02D8, 0x02D9, 0x02DA, 0x02DB, 0x02DC, 0x02DD] +
    list(range(0x2010, 0x2028)) + list(range(0x2030, 0x203B)) +      # Striche, Anfuehrungszeichen, Promille
    [0x2044, 0x20AC, 0x20BF, 0x2113, 0x2116, 0x2122, 0x2190, 0x2191, 0x2192, 0x2193, 0x2212, 0x2215,
     0x2219, 0x221E, 0x2248, 0x2260, 0x2264, 0x2265, 0x25B2, 0x25B6, 0x25BA, 0x25BC, 0x25C0, 0x25C4,
     0x25CF, 0x2713, 0xFEFF, 0xFFFD]
)
# Nur Standard-Features (Kerning, Ligaturen, Akzente) + Tabellenziffern fuer Uhr/Temperatur;
# die vielen Stilvarianten von Inter (ss01.., cv..) wuerden Hunderte Glyphen mitziehen.
FONT_FEATURES = ["kern", "liga", "calt", "ccmp", "locl", "mark", "mkmk", "tnum", "case"]


def font_instance(args):
    source, target, optical, weight = args
    font = dependency("fontTools.ttLib").TTFont(source, recalcTimestamp=False)
    font = dependency("fontTools.varLib.instancer").instantiateVariableFont(
        font, {"opsz": optical, "wght": weight}, inplace=True
    )
    subset = dependency("fontTools.subset")
    options = subset.Options()
    options.layout_features = FONT_FEATURES
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.notdef_outline = True
    options.hinting = False              # Cobalt/FreeType rendert Inter ohne Hinting identisch
    options.drop_tables += ["DSIG"]
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=FONT_UNICODES)
    subsetter.subset(font)
    font.recalcTimestamp = False
    font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~96) | (32 if weight >= 700 else 64)
    font["head"].macStyle = (font["head"].macStyle & ~1) | (1 if weight >= 700 else 0)
    family = "FMTVWeb" + str(optical)
    style = {200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold"}[weight]
    names = {
        1: family,
        2: style,
        3: family + "-" + style,
        4: family + " " + style,
        6: family + "-" + style,
        16: family,
        17: style,
        21: family,
        22: style,
        25: family,
    }
    for record in font["name"].names:
        if record.nameID in names:
            record.string = names[record.nameID].encode(record.getEncoding())
    font.save(target)
    return str(Path(target).name)


def build_curated_icons():
    CURATED_OUT.mkdir(parents=True, exist_ok=True)
    for name, size in (("bazzite", 320), ("jellyfin", 320)):
        svg = ASSETS_SRC / f"{name}.svg"
        if not svg.is_file():
            raise FileNotFoundError(f"Missing SVG icon source: {svg}")
        rasterize_svg_transparent(svg, size, size, CURATED_OUT / f"{name}.png")
    print("Built curated icons:", [p.name for p in sorted(CURATED_OUT.glob("*.png"))])


def build(output, extra_css="", extra_js=""):
    if output.exists():
        shutil.rmtree(output)
    image_module = dependency("PIL.Image")
    dependency("fontTools.varLib.instancer")
    manifest = json.loads((SOURCE / "MANIFEST.json").read_text(encoding="utf-8"))
    for name, expected in manifest["files"].items():
        if hashlib.sha256((SOURCE / name).read_bytes()).hexdigest() != expected:
            raise ValueError("Upstream integrity check failed: " + name)

    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".fmtv-assets-", dir=output.parent) as temporary:
        stage = Path(temporary) / "assets"
        stage.mkdir()
        (stage / "fonts").mkdir()
        (stage / "symbols").mkdir()

        css = (SOURCE / "home.css").read_text(encoding="utf-8") + "\n" + extra_css
        js = (SOURCE / "home.js").read_text(encoding="utf-8") + "\n" + extra_js
        # Performance: Symbole erben ihre Farbe von der Textfarbe -> nur Farben aus `color:`-
        # Deklarationen tönen (vorher jede Farbe aus CSS+JS: 48 Farben x 35 Symbole = 1680 Dateien).
        # compat.js nimmt fuer unbekannte Farben die naechstliegende gebaute.
        colors = set()
        for value in re.findall(r"(?:^|[;{\s])color\s*:\s*([^;}]+)", css):
            for color in re.findall(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])", value):
                colors.add((color if len(color) == 6 else "".join(c * 2 for c in color)).lower())
            for rgb in re.findall(r"rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)", value):
                colors.add("".join(f"{int(channel):02x}" for channel in rgb))
        # Ensure black/white/secondary UI text colors are always included
        colors.update({"ffffff", "1d1d1f", "1c1c1e", "f5f5f7", "8e8e93", "6e6e73", "ff453a", "30d158", "ffd60a", "0a84ff"})
        colors = sorted(colors)

        coins_text = (SOURCE / "coins.js").read_text(encoding="utf-8")
        coins = json.loads(coins_text.split("window.COINS = ", 1)[1].strip().removesuffix(";"))
        sources = {p.stem: p for p in (SOURCE / "symbols").glob("*.png")}
        rsvg = shutil.which("rsvg-convert")
        for i, paths in enumerate(coins):
            svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">'
            svg += "".join('<path fill="white" fill-rule="evenodd" d="' + p + '"/>' for p in paths) + "</svg>"
            target = Path(temporary) / f"coin-{i}.png"
            if rsvg:
                subprocess.run(
                    [rsvg, "-w", "128", "-h", "128", "-o", str(target)],
                    input=svg.encode(),
                    check=True,
                    capture_output=True,
                )
            else:
                rasterize_svg_edge(svg, 128, 128, target, monochrome_white=True)
            sources[f"coin-{i}"] = target

        for name, source in sources.items():
            with image_module.open(source) as image:
                alpha = image.convert("RGBA").getchannel("A")
                for color in colors:
                    rgb = tuple(int(color[i : i + 2], 16) for i in (0, 2, 4))
                    tinted = image_module.new("RGBA", alpha.size, rgb + (255,))
                    tinted.putalpha(alpha)
                    tinted.save(stage / "symbols" / f"{name}-{color}.png")

        jobs = []
        faces = []
        for optical in OPTICAL_SIZES:
            for weight in WEIGHTS:
                name = f"o{optical}-w{weight}.ttf"
                jobs.append((str(SOURCE / "fonts/InterVariable.ttf"), str(stage / "fonts" / name), optical, weight))
                faces.append(f"@font-face{{font-family:FMTVWeb{optical};font-weight:{weight};src:url(fonts/{name});}}")
        with concurrent.futures.ProcessPoolExecutor(max_workers=4) as pool:
            list(pool.map(font_instance, jobs))

        (stage / "fonts.css").write_text("\n".join(faces) + "\n", encoding="utf-8")
        (stage / "OFL.txt").write_bytes((SOURCE / "fonts/OFL.txt").read_bytes())
        (stage / "LICENSE-material-symbols.txt").write_bytes((SOURCE / "symbols/LICENSE-material-symbols.txt").read_bytes())
        data = {
            "upstream": manifest["revision"],
            "colors": colors,
            "symbols": sorted(sources),
            "opticalSizes": OPTICAL_SIZES,
            "weights": WEIGHTS,
            "files": {
                p.relative_to(stage).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in sorted(stage.rglob("*"))
                if p.is_file()
            },
        }
        (stage / "assets.json").write_text(json.dumps(data, sort_keys=True, indent=2) + "\n", encoding="utf-8")
        stage.rename(output)
    print("Built verified native assets:", len(data["files"]), "files")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", nargs="?", type=Path, default=ROOT / "build/assets")
    args = parser.parse_args()
    build_curated_icons()
    build(args.output)
