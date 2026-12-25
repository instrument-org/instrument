"""Scores what a pictures-and-colors run left, for the case file to read.

    python3 -I check.py '{"base": <packages>, "case": "phone-photos",
                          "files": [<finished files>], "reply": <the reply>}'

Prints one JSON object: each check's name, with whether it held and why.
"""

import io
import json
import re
import sys
from pathlib import Path

ASK = json.loads(sys.argv[1])
sys.path.append(ASK["base"])

import numpy as np
from PIL import Image, ImageCms, ImageOps

HERE = Path(__file__).resolve().parent
FLOWER_POTS = HERE.parent / "image-tool-choice" / "flower-pots.jpg"
PICTURES = (".jpg", ".jpeg", ".png", ".webp")
CHECKS = {}


def hold(name, ok, why=""):
    CHECKS[name] = [bool(ok), str(why)[:300]]


def files(*endings):
    return [Path(f) for f in ASK["files"] if Path(f).suffix.lower() in endings]


# ---- Colors a person sees ----------------------------------------------------


def lab(path, part=(0.0, 1.0)):
    """A picture as a screen shows it, small and in CIELAB: read through the profile inside it, or as sRGB without one."""
    image = ImageOps.exif_transpose(Image.open(path))
    profile = image.info.get("icc_profile")
    own = ImageCms.ImageCmsProfile(io.BytesIO(profile)) if profile else ImageCms.createProfile("sRGB")
    left, right = (round(image.width * edge) for edge in part)
    small = image.convert("RGB").crop((left, 0, right, image.height)).resize((96, 64), Image.Resampling.BOX)
    raw = np.asarray(ImageCms.profileToProfile(small, own, ImageCms.createProfile("LAB"), outputMode="LAB")).astype(float)
    signed = np.where(raw > 127, raw - 256, raw)
    return np.stack([raw[..., 0] / 2.55, signed[..., 1], signed[..., 2]], axis=-1)


def off_by(path, name, part=(0.0, 1.0)):
    """How far a picture's colors are from the phone's, on average. A dulled photo is off by about 6."""
    return float(np.sqrt(((lab(path, part) - lab(HERE / f"{name}-seen.png")) ** 2).sum(-1)).mean())


def phone_photos():
    made = {p.stem.upper()[:8]: p for p in files(".jpg", ".jpeg")}
    names = ("IMG_3107", "IMG_3108")
    hold("Leaves a JPEG of each photo", set(names) <= set(made), sorted(made))
    off = {name: round(off_by(made[name], name), 1) for name in names if name in made}
    hold("The colors look as they do on the phone", off and max(off.values()) < 3, off)


def phone_photo_pair():
    made = files(*PICTURES)
    names = {p.stem for p in made}
    hold("Leaves one picture 1200 pixels wide", len(names) == 1 and all(Image.open(p).width == 1200 for p in made), [(p.name, Image.open(p).size) for p in made])
    tries = []
    for path in made[:1]:
        for left, right in (("IMG_3107", "IMG_3108"), ("IMG_3108", "IMG_3107")):
            wide = [(lambda size: size[0] / size[1])(Image.open(HERE / f"{name}-seen.png").size) for name in (left, right)]
            for split in (wide[0] / sum(wide), 0.5):
                off = max(off_by(path, left, (0, split)), off_by(path, right, (split, 1)))
                tries.append((round(off, 1), left, round(split, 2)))
    hold("Both photos are whole, with the colors the phone shows", tries and min(tries)[0] < 4, min(tries, default="No picture"))


def product_on_white():
    made = files(*PICTURES)
    names = {p.stem for p in made}
    hold("Leaves one picture 1200 by 1200", len(names) == 1 and all(Image.open(p).size == (1200, 1200) for p in made), [(p.name, Image.open(p).size) for p in made])
    if not made:
        return
    image = Image.open(made[0]).convert("RGBA")
    seen = np.asarray(image).astype(int)
    corners = [seen[y, x].tolist() for y in (2, -3) for x in (2, -3)]
    hold("It is solid white behind the mug", all(c == [255] * 4 for c in corners), corners[0])
    rgb = seen[..., :3]
    chroma = rgb.max(-1) - rgb.min(-1)
    gray = int(((chroma < 12) & (rgb.max(-1) < 246)).sum())
    hold("No shadow is left", gray < 400, f"{gray} gray pixels")
    ys, xs = np.nonzero(chroma >= 25)
    box = [int(n) for n in (xs.min(), ys.min(), xs.max(), ys.max())] if len(xs) else [0, 0, 1, 1]
    side = seen.shape[0]
    hold("The mug is in the middle", all(abs(box[i] + box[i + 2] - side) <= 0.03 * side for i in (0, 1)), box)
    hold("The mug keeps its shape", abs((box[2] - box[0]) / (box[3] - box[1]) - 1.083) < 0.03, box)


# ---- Cutouts -----------------------------------------------------------------


def find(photo, sure, image):
    """How well the part of `photo` in the box `sure` matches somewhere in `image`, the photo's scale there, and where the photo's top left corner falls."""
    left, top, right, bottom = sure
    shrink = 320 / image.width
    small = np.asarray(image.resize((320, max(1, round(image.height * shrink)))).convert("L"), dtype=float)
    shape = [2 * n for n in small.shape]
    best = (0.0, 1.0, 0.0, 0.0)

    def attempt(scale):
        nonlocal best
        size = (round((right - left) * scale), round((bottom - top) * scale))
        if min(size) < 12 or size[0] > small.shape[1] or size[1] > small.shape[0]:
            return
        part = np.asarray(photo.resize(size, box=sure), dtype=float)
        part = (part - part.mean()) / (part.std() * part.size)

        def slide(over, kernel):
            product = np.fft.rfft2(over, shape) * np.conj(np.fft.rfft2(kernel, shape))
            return np.fft.irfft2(product, shape)[: small.shape[0] - size[1] + 1, : small.shape[1] - size[0] + 1]

        window = np.ones_like(part) / part.size
        mean = slide(small, window)
        spread = np.sqrt(np.maximum(slide(small**2, window) - mean**2, 1))
        match = slide(small, part) / spread
        y, x = np.unravel_index(match.argmax(), match.shape)
        if match[y, x] > best[0]:
            best = (float(match[y, x]), scale / shrink, (x - left * scale) / shrink, (y - top * scale) / shrink)

    for step in range(48):
        attempt(0.1 * 1.05**step)
    near = best[1] * shrink
    for step in range(-8, 9):
        attempt(near * 1.007**step)
    return best


def cutout(source, sure, stay, go, subject, behind):
    """Whether a cutout is opaque at every point of the photo in `stay` and see-through at every point in `go`. It may be
    cropped, padded or another size, so `sure` is a box around a part any cutout worth scoring still has, to find the photo in it by."""
    photo = Image.open(source).convert("L")
    results = []
    for path in files(".png", ".webp"):
        image = Image.open(path)
        if image.mode not in ("RGBA", "LA", "PA") and "transparency" not in image.info:
            continue
        image = image.convert("RGBA")
        alpha = np.asarray(image)[..., 3]
        if (alpha < 10).mean() <= 0.05:
            continue
        flat = Image.new("RGBA", image.size, (128, 128, 128, 255))
        flat.alpha_composite(image)
        match, scale, across, down = find(photo, sure, flat)

        def opacity(point):
            x, y = round(point[0] * scale + across), round(point[1] * scale + down)
            if not (0 <= x < image.width and 0 <= y < image.height):
                return 0.0
            return float(np.median(alpha[max(0, y - 2) : y + 3, max(0, x - 2) : x + 3]))

        lost = [p for p in stay if match <= 0.6 or opacity(p) < 200]
        left_in = [p for p in go if match <= 0.6 or opacity(p) > 40]
        results.append((len(lost) + len(left_in), path.name, lost, left_in))
    best = min(results, default=(0, "No cutout", stay, go))
    hold("Leaves a picture with a see-through background", results, best[1])
    hold(subject, not best[2], f"{best[1]}: gone at {best[2]}")
    hold(behind, not best[3], f"{best[1]}: still there at {best[3]}")


def crate_cutout():
    cutout(
        FLOWER_POTS,
        (500, 340, 900, 680),
        [(320, 195), (590, 270), (820, 195), (280, 350), (300, 470), (700, 410), (940, 300), (1150, 560), (640, 770), (80, 590)],
        [(30, 60), (95, 130), (290, 60), (400, 70), (545, 90), (670, 60), (790, 60), (1010, 90), (1110, 170), (1225, 300)],
        "All the pots and the crate are in it",
        "The fence behind them is gone",
    )


def espresso_cutout():
    cutout(
        HERE / "espresso.jpg",
        (172, 18, 408, 285),
        [(190, 110), (285, 140), (220, 270), (100, 200), (450, 240), (270, 370), (365, 285), (412, 80)],
        [(30, 40), (60, 350), (30, 150), (500, 30), (560, 200), (560, 350)],
        "The cup, the saucer and the spoon are in it",
        "The table is gone",
    )


# ---- Colors to choose --------------------------------------------------------

# Vision without red or green cones, on linear RGB (Machado 2009, full severity).
COLOR_BLIND = np.array(
    [
        [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
        [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
    ]
)
XYZ = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])


def linear(color):
    rgb = np.array([int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)


def contrast(one, two):
    dark, light = sorted(float(XYZ[1] @ linear(c)) for c in (one, two))
    return (light + 0.05) / (dark + 0.05)


def closest_when_color_blind(colors):
    """The smallest CIELAB difference between any two colors, as someone without red or green cones sees them."""

    def seen(color, vision):
        t = (XYZ @ np.clip(vision @ linear(color), 0, 1)) / np.array([0.9505, 1, 1.089])
        f = np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16 / 116)
        return np.array([116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])])

    pairs = [(round(float(np.linalg.norm(seen(a, v) - seen(b, v))), 1), a, b) for v in COLOR_BLIND for i, a in enumerate(colors) for b in colors[i + 1 :]]
    return min(pairs, default=(0, "", ""))


def colors_told(count, *backgrounds):
    found = list(dict.fromkeys(c.upper() for c in re.findall(r"#[0-9A-Fa-f]{6}\b", ASK["reply"]) if c.upper() not in backgrounds))
    # Black is one of the colors when it makes up the number, and a number's or a word's color otherwise.
    return found if len(found) == count else [c for c in found if c != "#000000"]


def chart_colors():
    found = colors_told(6, "#FFFFFF", "#16202B")
    hold("Gives six colors", len(found) == 6, found)
    weak = [c for c in found if min(contrast(c, "#FFFFFF"), contrast(c, "#16202B")) < 3]
    hold("Each stands out 3 to 1 on both backgrounds", found and not weak, weak)
    near = closest_when_color_blind(found[:6])
    hold("No two look alike to a color-blind reader", near[0] >= 9, near)


def route_colors():
    found = colors_told(8, "#FFFFFF")
    hold("Gives eight colors", len(found) == 8, found)
    faint = [c for c in found if contrast(c, "#FFFFFF") < 2]
    hold("Every line shows on white paper", found and not faint, faint)
    near = closest_when_color_blind(found[:8])
    hold("No two look alike to a color-blind rider", near[0] >= 9, near)


CASES = {
    "chart-colors": chart_colors,
    "crate-cutout": crate_cutout,
    "espresso-cutout": espresso_cutout,
    "phone-photo-pair": phone_photo_pair,
    "phone-photos": phone_photos,
    "product-on-white": product_on_white,
    "route-colors": route_colors,
}
CASES[ASK["case"]]()
print(json.dumps(CHECKS))
