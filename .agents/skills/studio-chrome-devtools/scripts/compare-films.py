# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow"]
# ///
"""Puts two builds' films of the same actions side by side in one MP4.

    uv run compare-films.py <scenes.json> <out.mp4>

The films are folders `film.mjs` wrote, one per action. The scenes file:

    {"left": {"label": "Now", "films": "<folder>"},
     "right": {"label": "Proposed", "films": "<folder>"},
     "scenes": [{"film": "sidebar-hide", "title": "Hiding the sidebar",
                 "slow": 4, "until": 340, "times": 2,
                 "crop": [0, 0, 1240, 700]}]}

`until` is the ms the action takes, `slow` how much slower to show it (the
title says so), and `crop` left, top, right, bottom in the film's px. The two
sides start together at each film's first changed frame, since the time from
the press to it differs by a frame or two between takes. Needs ffmpeg.
"""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

FPS = 50
PANE = 1060
GAP = 36
TOP = 120


def font(size):
    return ImageFont.load_default(size)


def frames_of(folder, crop):
    """The film's frames as (ms from the first change, picture)."""
    files = sorted(Path(folder).glob("*.png"), key=lambda file: int(file.stem.split("_")[1]))
    if not files:
        sys.exit(f"no frames in {folder}")
    taken = []
    for file in files:
        picture = Image.open(file).convert("RGB")
        taken.append((int(file.stem.split("_")[1]), picture.crop(crop) if crop else picture))
    before = [picture for ms, picture in taken if ms <= 0]
    still = before[-1] if before else taken[0][1]

    def differs(picture):
        change = ImageChops.difference(picture, still).convert("L")
        return sum(change.histogram()[25:]) > 500

    start = next((ms for ms, picture in taken if ms > 0 and differs(picture)), None)
    if start is None:
        sys.exit(f"nothing changes in {folder}")
    shown = [(-1, still)] + [(ms - start, picture) for ms, picture in taken if ms >= start]
    height = round(PANE * still.height / still.width)
    return [(ms, picture.resize((PANE, height))) for ms, picture in shown]


def main():
    spec = json.loads(Path(sys.argv[1]).read_text())
    sides = [spec["left"], spec["right"]]
    scenes = [
        (scene, [frames_of(Path(side["films"]) / scene["film"], scene.get("crop")) for side in sides])
        for scene in spec["scenes"]
    ]
    tallest = max(films[0][0][1].height for _, films in scenes)
    size = (2 * PANE + 3 * GAP, (TOP + tallest + GAP + 1) // 2 * 2)
    count = 0
    with tempfile.TemporaryDirectory() as folder:
        for scene, films in scenes:
            slow = scene.get("slow", 1)
            moving = round(scene["until"] / 1000 * slow * FPS)
            title = scene["title"] + (f" ({slow}x slower)" if slow != 1 else "")
            # A rest at each end, so the eye has a before and an after.
            moments = [-1] * (FPS * 3 // 5) + [i * 1000 / FPS / slow for i in range(moving)]
            moments += [scene["until"]] * (FPS * 4 // 5)
            for ms in moments * scene.get("times", 1):
                page = Image.new("RGB", size, "#fff")
                draw = ImageDraw.Draw(page)
                draw.text((GAP, 18), title, font=font(34), fill="#1c1c1a")
                for index, (side, film) in enumerate(zip(sides, films)):
                    x = GAP + index * (PANE + GAP)
                    picture = [each for at, each in film if at <= ms][-1]
                    draw.text((x, 72), side["label"], font=font(28), fill="#77776f")
                    page.paste(picture, (x, TOP))
                    edge = (x - 1, TOP - 1, x + PANE, TOP + picture.height)
                    draw.rectangle(edge, outline="#d8d8d4", width=2)
                page.save(f"{folder}/{count:05d}.jpg", quality=92)
                count += 1
        subprocess.run(
            ["ffmpeg", "-loglevel", "error", "-y", "-framerate", str(FPS)]
            + ["-i", f"{folder}/%05d.jpg", "-c:v", "libx264", "-crf", "17"]
            + ["-pix_fmt", "yuv420p", "-movflags", "+faststart", sys.argv[2]],
            check=True,
        )
    print(f"{sys.argv[2]}: {count / FPS:.1f} s")


main()
